-- Phase 2.1.5: the remaining Finance operations follow the feature that owns them (owner decisions B2 and B4, 2026-12-22).
--
-- Each function below is replaced from its effective definition in a fully migrated database
-- (every migration through 20261222160000 applied), not from the migration that first created it.
-- The only change in each is the feature check named in its comment; guards, grants, ownership,
-- security mode and search_path are those of the live definition. CREATE OR REPLACE keeps the
-- existing grants.
--
-- - Issuing a subscription invoice by hand needs Subscriptions as well as Invoices. Standalone invoices,
--   payments, provider settlement and refunds are unchanged.
-- - A member pricing Work (adding a priced line) and sending a proposal need Quoting (`quote_creation`,
--   "priced lines on a job, before invoicing"), in the row rules. `add_work_item_priced_line` itself is
--   unchanged: a booking copies its published price through it inside `create_booking`, which a
--   customer or a business without Quoting may run, and that path does not pass through the row rule. Removing a priced line, a customer accepting or declining a
--   proposal, invoicing an accepted proposal (Invoices) and creating Work from it are unchanged: they
--   complete what was already started.
-- - A catalog item's expected costs need the item's own catalog feature, as its prices do.
-- - Mapping a catalog price or an agreed price to the billing provider needs that price's feature.

create function app.quoting_allowed(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_organization_id in (select app.current_tenant_ids())
     and app.feature_available(p_organization_id, 'quote_creation');
$$;

comment on function app.quoting_allowed(uuid) is
  'True when the caller belongs to the business and it holds Quoting (quote_creation). For row rules and invoker functions, which cannot call app.feature_available.';

revoke all on function app.quoting_allowed(uuid) from public, anon;
grant execute on function app.quoting_allowed(uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.issue_subscription_invoice(p_subscription_id uuid, p_due_at timestamp with time zone, p_issuance_key uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor    uuid := (select auth.uid());
  v_sub      public.subscriptions;
  v_customer public.contacts;
  v_start    date;
  v_end      date;
  v_number   integer;
  v_existing public.invoices;
  v_fp       text;
  v_invoice  uuid;
  v_line     record;
  v_position integer := 0;
  v_unpriced integer;
begin
  select * into v_sub from public.subscriptions where id = p_subscription_id;
  if v_actor is null or v_sub.id is null
     or v_sub.organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(v_sub.organization_id, 'invoice.issue') then
    raise exception 'You cannot issue invoices for this subscription.' using errcode = '42501';
  end if;
  perform app.require_feature(v_sub.organization_id, 'invoices');
  -- Starting a new subscription invoice by hand is subscription billing: it needs Subscriptions as well
  -- as Invoices. Settlement, refunds and provider-collected invoices never come through here.
  perform app.require_feature(v_sub.organization_id, 'subscriptions');
  if p_issuance_key is null then
    raise exception 'An issuance needs its own key, so a retry is the same request.' using errcode = '22023';
  end if;
  if v_sub.collection = 'provider' then
    raise exception 'The billing provider invoices this subscription.' using errcode = 'GD046';
  end if;

  v_number := app.allocate_invoice_number(v_sub.organization_id);

  select * into v_existing from public.invoices
   where organization_id = v_sub.organization_id and issuance_key = p_issuance_key;
  if v_existing.id is not null then
    if v_existing.subscription_id = v_sub.id then return v_existing.id; end if;
    raise exception 'That issuance key was already used for a different invoice.' using errcode = 'GD014';
  end if;

  v_start := coalesce((select max(i.period_end) from public.invoices i
                        where i.organization_id = v_sub.organization_id and i.subscription_id = v_sub.id
                          and i.provider is null),
                      v_sub.starts_on);
  if v_sub.ends_on is not null and v_start >= v_sub.ends_on then
    raise exception 'Every period of this subscription is already invoiced.' using errcode = 'GD047';
  end if;
  if v_start > current_date then
    raise exception 'The next period starts on %; invoice it then.', v_start using errcode = 'GD048';
  end if;
  v_end := (v_start + case when v_sub.billing_interval = 'year' then interval '1 year' else interval '1 month' end)::date;
  if v_sub.ends_on is not null then v_end := least(v_end, v_sub.ends_on); end if;
  if p_due_at is not null and p_due_at < now() - interval '1 minute' then
    raise exception 'The due date is before the invoice date.' using errcode = '22023';
  end if;

  select count(*) into v_unpriced
    from public.subscription_lines l
   where l.organization_id = v_sub.organization_id and l.subscription_id = v_sub.id
     and l.starts_on <= v_start and (l.ends_on is null or l.ends_on > v_start)
     and not exists (select 1 from app.subscription_line_price(l.id, greatest(v_start::timestamptz, v_sub.created_at)));
  if v_unpriced > 0 then
    raise exception 'A line of this subscription has no price for this period.' using errcode = 'GD042';
  end if;

  select * into v_customer from public.contacts where organization_id = v_sub.organization_id and id = v_sub.customer_id;
  v_fp := md5(jsonb_build_object('subscription', v_sub.id, 'period_start', v_start)::text);

  insert into public.invoices
    (organization_id, source, subscription_id, period_start, period_end, customer_id, billed_to, number, currency,
     issued_at, due_at, created_by, issuance_key, issuance_fingerprint)
  values (v_sub.organization_id, 'subscription', v_sub.id, v_start, v_end, v_sub.customer_id,
          left(coalesce(nullif(btrim(v_customer.name), ''), 'Customer'), 200), v_number, v_sub.currency,
          now(), p_due_at, v_actor, p_issuance_key, v_fp)
  returning id into v_invoice;

  for v_line in
    select l.id, l.quantity, l.starts_on, b.name, b.unit, p.amount_minor, p.currency, p.billing_interval
      from public.subscription_lines l
      join public.price_book_items b on b.organization_id = l.organization_id and b.id = l.item_id
      cross join lateral app.subscription_line_price(l.id, greatest(greatest(l.starts_on, v_start)::timestamptz, v_sub.created_at)) p
     where l.organization_id = v_sub.organization_id and l.subscription_id = v_sub.id
       and ((p.billing_interval <> 'one_time' and l.starts_on <= v_start and (l.ends_on is null or l.ends_on > v_start))
            or (p.billing_interval = 'one_time' and l.starts_on >= v_start and l.starts_on < v_end
                and not exists (select 1 from public.invoices i where i.organization_id = v_sub.organization_id
                                   and i.subscription_id = v_sub.id and i.id <> v_invoice and i.provider is null
                                   and l.starts_on >= i.period_start and l.starts_on < i.period_end)))
     order by l.role desc, l.starts_on, l.id
  loop
    v_position := v_position + 1;
    insert into public.invoice_lines
      (organization_id, invoice_id, description, unit, unit_amount_minor, currency, quantity, position)
    values (v_sub.organization_id, v_invoice,
            left(v_line.name || case when v_line.billing_interval = 'one_time' then '' else
                   ' (' || to_char(v_start, 'YYYY-MM-DD') || ' to ' || to_char(v_end - 1, 'YYYY-MM-DD') || ')' end, 500),
            v_line.unit, v_line.amount_minor, v_line.currency, v_line.quantity, v_position);
  end loop;
  if v_position = 0 then
    raise exception 'Nothing on this subscription is billed for this period.' using errcode = 'GD002';
  end if;

  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (v_sub.organization_id, v_actor, 'invoice', v_invoice, 'invoice.issued',
          jsonb_build_object('invoice_id', v_invoice, 'number', v_number, 'currency', v_sub.currency, 'source', 'subscription',
                             'subscription_id', v_sub.id, 'customer_id', v_sub.customer_id,
                             'period_start', v_start, 'period_end', v_end));
  return v_invoice;
end $function$;


CREATE OR REPLACE FUNCTION public.record_item_provider_price(p_organization_id uuid, p_item_price_id uuid, p_environment text, p_product_reference text, p_price_reference text, p_provider text DEFAULT 'stripe'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actor uuid := app.require_price_manager(p_organization_id); v_id uuid;
begin
  if p_organization_id is distinct from app.platform_seller_id() then
    raise exception 'Only GildOps'' own prices are provisioned with its billing provider.' using errcode = '42501';
  end if;
  -- The price's own catalog feature: the Price book for a one-off item, Recurring items for a recurring one.
  if not app.price_book_change_allowed(p_organization_id, (
       select i.pricing_model from public.price_book_item_prices pr
         join public.price_book_items i on i.organization_id = pr.organization_id and i.id = pr.item_id
        where pr.organization_id = p_organization_id and pr.id = p_item_price_id)) then
    raise exception 'This business does not have that feature.'
      using errcode = '42501', detail = 'feature_unavailable';
  end if;
  if not exists (select 1 from public.price_book_item_prices where organization_id = p_organization_id and id = p_item_price_id) then
    raise exception 'No such price in this business.' using errcode = '23503';
  end if;
  insert into public.price_book_item_provider_prices
    (organization_id, plan_price_id, environment, provider, product_reference, price_reference, provisioned_by)
  values (p_organization_id, p_item_price_id, p_environment, p_provider, p_product_reference, p_price_reference, v_actor)
  on conflict (organization_id, plan_price_id, environment) do update
    set product_reference = excluded.product_reference, price_reference = excluded.price_reference, provider = excluded.provider
  returning id into v_id;
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION public.record_agreement_provider_price(p_agreement_id uuid, p_environment text, p_billing_interval text, p_product_reference text, p_price_reference text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_org uuid;
  v_id  uuid;
begin
  perform app.require_platform_seller('subscription.manage');
  -- An agreed price is a subscription's: GildOps' own Finance needs Subscriptions to map it.
  perform app.require_feature(app.platform_seller_id(), 'subscriptions');

  select organization_id into v_org from app.plan_agreed_prices where id = p_agreement_id;
  if v_org is null then
    raise exception 'no such agreement' using errcode = '23503';
  end if;

  -- Never an update: a recorded mapping is history. Recording the same agreement again returns
  -- the mapping already there.
  insert into public.organization_plan_agreement_provider_prices (
    organization_id, agreement_id, environment, billing_interval, product_reference, price_reference, provisioned_by
  )
  values (v_org, p_agreement_id, p_environment, p_billing_interval, p_product_reference, p_price_reference, (select auth.uid()))
  on conflict (organization_id, agreement_id, environment, billing_interval) do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id from public.organization_plan_agreement_provider_prices
     where organization_id = v_org and agreement_id = p_agreement_id
       and environment = p_environment and billing_interval = p_billing_interval;
  end if;

  return v_id;
end;
$function$;

alter policy work_item_priced_lines_insert on public.work_item_priced_lines
  with check (
    organization_id in (select app.current_tenant_ids())
    and created_by = (select auth.uid())
    and app.has_capability(organization_id, 'work_item.price')
    and app.quoting_allowed(organization_id));

alter policy customer_commercial_proposals_update on public.customer_commercial_proposals
  with check (
    organization_id in (select app.current_tenant_ids())
    and app.has_capability(organization_id, 'price.manage')
    and app.quoting_allowed(organization_id));

alter policy price_book_item_expected_costs_insert on public.price_book_item_expected_costs
  with check (
    organization_id in (select app.current_tenant_ids())
    and created_by = (select auth.uid())
    and app.has_capability(organization_id, 'cost.manage')
    and app.price_book_change_allowed(organization_id, (select i.pricing_model from public.price_book_items i where i.organization_id = price_book_item_expected_costs.organization_id and i.id = price_book_item_expected_costs.item_id)));

alter policy price_book_item_expected_costs_update on public.price_book_item_expected_costs
  using (
    organization_id in (select app.current_tenant_ids())
    and app.has_capability(organization_id, 'cost.manage'))
  with check (
    organization_id in (select app.current_tenant_ids())
    and app.has_capability(organization_id, 'cost.manage')
    and app.price_book_change_allowed(organization_id, (select i.pricing_model from public.price_book_items i where i.organization_id = price_book_item_expected_costs.organization_id and i.id = price_book_item_expected_costs.item_id)));
