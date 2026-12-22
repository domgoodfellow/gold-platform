-- Finance commands follow the Feature each one needs (owner work order Phase 2.1.4, 2026-12-22,
-- continuing 20261222120000; ADR-013, ADR-057).
--
-- 20261222120000 made issuing an invoice and recording a payment ask the `invoices` Feature by the
-- one commercial rule (`app.feature_available`, refused through `app.require_feature`). The rest of
-- Finance still asked the legacy wanted-and-paid Billing module, which knows nothing of Plans, so a
-- business whose Plan includes quoting, its catalog, subscriptions or expenses was refused unless it
-- also held an old Billing term, and one whose Plan leaves them out kept them while that term was
-- paid. Adding a one-off catalog item asked nothing commercial at all.
--
-- Each operation now asks its own registered Feature, after its existing permission checks and
-- before anything is written:
--
--   quote_creation   building a customer quote from the catalog (`build_catalog_proposal`)
--   price_book       adding or changing a one-off catalog item, through the commands or the table,
--                    and choosing how an item is delivered (`set_catalog_delivery_type`)
--   recurring_items  creating a recurring item (or a GildOps plan or add-on, which is one),
--                    recording its prices and usage prices, offering its add-ons, and changing it
--                    through the table
--   subscriptions    every subscription command (`app.require_subscription_manager`)
--   expenses         every expense command and the expense read policies (`app.expenses_allowed`,
--                    which also carried a private copy of the Plan rule)
--   invoices         emailing an issued invoice (`app.may_email_invoices`), with `invoice.issue`
--                    and `message.send` as before
--
-- Nothing else changes: permissions, prerequisites, idempotency, transactions and grants are kept.
-- Issuing a subscription's invoice keeps the `invoices` Feature only; whether it should also need
-- `subscriptions` after a business loses it is an owner decision (it would stop billing service
-- already delivered). Processor settlement, the billing provider's events and every read of quotes,
-- catalog items, subscriptions and invoices are unchanged. Reading expenses follows the `expenses`
-- Feature, as the Expenses page already did.
--
-- Each function is redefined from its live definition in a fully migrated database
-- (`pg_get_functiondef`, so in-place patches by earlier migrations are kept), with only the purchase
-- check changed; `create or replace` keeps grants, owners and settings.

-- The catalog's table policies and its two caller-rights commands cannot run `app.require_feature`
-- (no signed-in role may), so they ask this. It answers only for a business the caller belongs to,
-- so it tells nobody what another business holds.
create function app.price_book_change_allowed(p_organization_id uuid, p_pricing_model text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $fn$
  select p_organization_id in (select app.current_tenant_ids())
     and app.feature_available(p_organization_id,
           case when p_pricing_model = 'recurring' then 'recurring_items' else 'price_book' end);
$fn$;
comment on function app.price_book_change_allowed(uuid, text) is
  'Whether the caller''s own business holds the Feature that changing a catalog item of this pricing model needs: price_book for one-off items, recurring_items for recurring ones (app.feature_available). False for a business the caller is not a member of. Used by the price_book_items policies and the caller-rights catalog commands.';
revoke all on function app.price_book_change_allowed(uuid, text) from public, anon;
grant execute on function app.price_book_change_allowed(uuid, text) to authenticated;

alter policy price_book_items_insert on public.price_book_items
  with check (
    organization_id in (select app.current_tenant_ids())
    and created_by = (select auth.uid())
    and app.has_capability(organization_id, 'price.manage')
    and pricing_model = 'unit'
    and app.price_book_change_allowed(organization_id, pricing_model));

alter policy price_book_items_update on public.price_book_items
  using (
    organization_id in (select app.current_tenant_ids())
    and app.has_capability(organization_id, 'price.manage')
    and app.price_book_change_allowed(organization_id, pricing_model))
  with check (
    organization_id in (select app.current_tenant_ids())
    and app.has_capability(organization_id, 'price.manage')
    and app.price_book_change_allowed(organization_id, pricing_model));

-- Expenses: the `expenses` Feature by the one rule, replacing legacy Billing plus a private copy of the Plan rule. Reading follows it too, as Finance → Expenses already does.
CREATE OR REPLACE FUNCTION app.expenses_allowed(p_org uuid, p_manage boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select auth.uid() is not null and p_org in (select app.current_tenant_ids())
    and app.has_capability(p_org,'financial_record.read')
    and (not p_manage or app.has_capability(p_org,'financial_record.manage'))
    and app.feature_available(p_org, 'expenses')
$function$;

-- Emailing an issued invoice: invoicing (`invoices`) plus both permissions, as before.
CREATE OR REPLACE FUNCTION app.may_email_invoices(p_organization_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select auth.uid()) is not null
     and p_organization_id in (select app.current_tenant_ids())
     and app.has_capability(p_organization_id, 'invoice.issue')
     and app.has_capability(p_organization_id, 'message.send')
     and app.feature_available(p_organization_id, 'invoices');
$function$;

-- Managing subscriptions: the `subscriptions` Feature, after the permission check. Every subscription command calls this.
CREATE OR REPLACE FUNCTION app.require_subscription_manager(p_organization_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null or p_organization_id is null
     or p_organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(p_organization_id, 'subscription.manage') then
    raise exception 'You cannot change this business''s subscriptions.' using errcode = '42501';
  end if;
  perform app.require_feature(p_organization_id, 'subscriptions');
  return v_actor;
end $function$;

-- Building a customer quote from the catalog: `quote_creation`.
CREATE OR REPLACE FUNCTION public.build_catalog_proposal(p_organization_id uuid, p_customer_id uuid, p_lines jsonb, p_notes text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor    uuid := (select auth.uid());
  v_currency text;
  v_customer public.contacts;
  v_lines    jsonb;
  v_line     jsonb;
  v_count    integer;
  v_matched  integer;
  v_valid    boolean;
  v_previous public.customer_commercial_proposals;
  v_version  integer;
  v_total    bigint;
  v_proposal uuid;
  v_notes    text := btrim(coalesce(p_notes, ''));
begin
  if v_actor is null then
    raise exception 'build_catalog_proposal requires an authenticated caller'
      using errcode = '42501';
  end if;
  -- The same authority that already decided who may build a proposal (`price.manage`), now
  -- checked here rather than by the insert policy this migration retires. Building a quote needs
  -- the business's quoting Feature (`quote_creation`; 20261222160000).
  if p_organization_id is null
     or p_organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(p_organization_id, 'price.manage') then
    raise exception 'you may not build proposals for this business'
      using errcode = '42501';
  end if;
  perform app.require_feature(p_organization_id, 'quote_creation');
  if length(v_notes) > 4000 then
    raise exception 'notes are at most 4,000 characters' using errcode = '22023';
  end if;

  -- The request's shape, refused whole rather than partly honoured -- the rule
  -- `issue_direct_invoice` follows, for the same reason: any key beyond an item and a quantity
  -- is a request to set something the catalog decides.
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    raise exception 'lines must be a list' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(p_lines);
  if v_count < 1 or v_count > 100 then
    raise exception 'a proposal has between 1 and 100 lines' using errcode = '22023';
  end if;
  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_valid := jsonb_typeof(v_line) = 'object';
    if v_valid then
      v_valid := not exists (select 1 from jsonb_object_keys(v_line) k where k not in ('price_book_item_id', 'quantity'));
    end if;
    if v_valid then
      v_valid := coalesce(
        jsonb_typeof(v_line -> 'price_book_item_id') = 'string'
        and (v_line ->> 'price_book_item_id') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
        and jsonb_typeof(v_line -> 'quantity') = 'number',
        false);
    end if;
    if v_valid then
      v_valid := (v_line ->> 'quantity') ~ '^[0-9]{1,7}$';
    end if;
    if v_valid then
      v_valid := (v_line ->> 'quantity')::integer between 1 and 1000000;
    end if;
    if not v_valid then
      raise exception 'each line is a catalog item and a whole quantity from 1 to 1,000,000, and nothing else'
        using errcode = '22023';
    end if;
  end loop;

  select jsonb_agg(jsonb_build_object('price_book_item_id', lower(e.value ->> 'price_book_item_id'), 'quantity', (e.value ->> 'quantity')::integer) order by e.ordinality)
    into v_lines
    from jsonb_array_elements(p_lines) with ordinality as e(value, ordinality);

  select * into v_customer
    from public.contacts c
   where c.organization_id = p_organization_id
     and c.id = p_customer_id;
  if v_customer.id is null then
    raise exception 'no such customer in this business'
      using errcode = 'GD011';
  end if;

  perform app.require_one_off_items(p_organization_id,
    array(select (e ->> 'price_book_item_id')::uuid from jsonb_array_elements(v_lines) e));

  select count(*) into v_matched
    from public.price_book_items b
   where b.organization_id = p_organization_id
     and b.id in (select (e ->> 'price_book_item_id')::uuid from jsonb_array_elements(v_lines) e);
  if v_matched <> (select count(distinct e ->> 'price_book_item_id') from jsonb_array_elements(v_lines) e) then
    raise exception 'a line names a catalog item this business does not have'
      using errcode = 'GD012';
  end if;

  select o.currency into v_currency from public.organizations o where o.id = p_organization_id;
  if v_currency is null
     or exists (
       select 1 from public.price_book_items b
        where b.organization_id = p_organization_id
          and b.id in (select (e ->> 'price_book_item_id')::uuid from jsonb_array_elements(v_lines) e)
          and b.currency <> v_currency
     ) then
    raise exception 'every line must be priced in this business''s trading currency'
      using errcode = 'GD013';
  end if;

  -- Serializes this customer's proposals from here to commit, so two at once take consecutive
  -- versions instead of one failing on the version's unique key.
  perform pg_advisory_xact_lock(hashtext('commercial_proposal:' || p_organization_id::text || ':' || p_customer_id::text));

  select * into v_previous
    from public.customer_commercial_proposals p
   where p.organization_id = p_organization_id
     and p.customer_id = p_customer_id
   order by p.version desc
   limit 1;
  v_version := coalesce(v_previous.version, 0) + 1;

  select coalesce(sum((e.value ->> 'quantity')::bigint * b.unit_amount_minor), 0) into v_total
    from jsonb_array_elements(v_lines) e
    join public.price_book_items b
      on b.organization_id = p_organization_id
     and b.id = (e.value ->> 'price_book_item_id')::uuid;
  if v_total > 100000000000000 then
    raise exception 'that proposal''s total is beyond what one proposal can hold'
      using errcode = '22023';
  end if;

  insert into public.customer_commercial_proposals
    (organization_id, customer_id, basis, plan_id, plan_label, currency, billing_interval,
     plan_price_minor, addon_price_minor, discount_minor, discount_reason, catalog_total_minor,
     notes, status, version, supersedes_id, created_by)
  values
    (p_organization_id, v_customer.id, 'catalog', null, null, v_currency, 'one_time',
     0, 0, 0, null, v_total,
     v_notes, 'draft', v_version, v_previous.id, v_actor)
  returning id into v_proposal;

  insert into public.customer_commercial_proposal_lines
    (organization_id, proposal_id, position, price_book_item_id, name, unit, currency,
     quantity, unit_amount_minor, amount_minor)
  select
    p_organization_id, v_proposal, e.ordinality, b.id, b.name, b.unit, b.currency,
    (e.value ->> 'quantity')::integer, b.unit_amount_minor,
    (e.value ->> 'quantity')::bigint * b.unit_amount_minor
  from jsonb_array_elements(v_lines) with ordinality as e(value, ordinality)
  join public.price_book_items b
    on b.organization_id = p_organization_id
   and b.id = (e.value ->> 'price_book_item_id')::uuid;

  insert into public.events
    (organization_id, actor_id, entity_type, entity_id, action, payload)
  values
    (p_organization_id, v_actor, 'customer', v_customer.id, 'commercial_proposal.built',
     jsonb_build_object('proposal_id', v_proposal, 'version', v_version, 'basis', 'catalog',
                        'currency', v_currency, 'total_minor', v_total));

  return v_proposal;
end;
$function$;

-- Choosing how a catalog item is delivered: `price_book`.
CREATE OR REPLACE FUNCTION public.set_catalog_delivery_type(p_item_id uuid, p_type_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_org uuid;
begin
  select organization_id into v_org from public.price_book_items where id=p_item_id for update;
  if auth.uid() is null or v_org is null or v_org not in (select app.current_tenant_ids())
     or not app.has_capability(v_org,'price.manage') then
    raise insufficient_privilege using message='You cannot manage this catalog.';
  end if;
  perform app.require_feature(v_org, 'price_book');
  if p_type_id is not null and not exists(select 1 from public.work_item_types
      where id=p_type_id and organization_id=v_org and archived_at is null) then
    raise exception 'Choose an active Work type in this business.' using errcode='22023';
  end if;
  update public.price_book_items set delivery_type_id=p_type_id where id=p_item_id;
end $function$;

-- Recording a recurring item's price: `recurring_items`, after `price.manage` (the declaration).
CREATE OR REPLACE FUNCTION public.record_item_price(p_organization_id uuid, p_item_id uuid, p_currency text, p_amount_minor bigint, p_billing_interval text, p_effective_from timestamp with time zone DEFAULT now(), p_note text DEFAULT ''::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actor uuid := app.require_price_manager(p_organization_id); v_id uuid;
begin
  perform app.require_feature(p_organization_id, 'recurring_items');
  perform app.require_recurring_item(p_organization_id, p_item_id);
  insert into public.price_book_item_prices
    (organization_id, item_id, currency, amount_minor, billing_interval, effective_from, source, recorded_by, note)
  values
    (p_organization_id, p_item_id, upper(btrim(p_currency)), p_amount_minor, p_billing_interval,
     coalesce(p_effective_from, now()), 'finance', v_actor, coalesce(p_note, ''))
  returning id into v_id;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'price_book_item', p_item_id, 'price_book_item.price_recorded',
          jsonb_build_object('priceId', v_id, 'currency', upper(btrim(p_currency)), 'amountMinor', p_amount_minor,
                             'billingInterval', p_billing_interval, 'effectiveFrom', coalesce(p_effective_from, now())));
  return v_id;
end $function$;

-- Offering or removing an add-on: `recurring_items`, after `price.manage`.
CREATE OR REPLACE FUNCTION public.set_item_addon(p_organization_id uuid, p_item_id uuid, p_addon_item_id uuid, p_attached boolean, p_included_by_default boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actor uuid := app.require_price_manager(p_organization_id); v_base_kind text; v_addon_kind text;
begin
  perform app.require_feature(p_organization_id, 'recurring_items');
  perform app.require_recurring_item(p_organization_id, p_item_id);
  perform app.require_recurring_item(p_organization_id, p_addon_item_id);
  if p_item_id = p_addon_item_id then
    raise exception 'An item cannot be its own add-on.' using errcode = '22023';
  end if;
  -- Plan-linked items keep the platform's rule: a plan carries add-ons, an add-on carries nothing.
  select kind into v_base_kind from public.platform_plans where price_book_item_id = p_item_id;
  select kind into v_addon_kind from public.platform_plans where price_book_item_id = p_addon_item_id;
  if (v_base_kind is not null or v_addon_kind is not null)
     and (v_base_kind is distinct from 'plan' or v_addon_kind is distinct from 'addon') then
    raise exception 'A plan carries add-ons; an add-on carries none.' using errcode = '22023';
  end if;
  if p_attached then
    insert into public.price_book_item_addons (organization_id, item_id, addon_item_id, included_by_default, created_by)
    values (p_organization_id, p_item_id, p_addon_item_id, coalesce(p_included_by_default, false), v_actor)
    on conflict (organization_id, item_id, addon_item_id) do update set included_by_default = excluded.included_by_default;
  else
    delete from public.price_book_item_addons
     where organization_id = p_organization_id and item_id = p_item_id and addon_item_id = p_addon_item_id;
  end if;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'price_book_item', p_item_id,
          case when p_attached then 'price_book_item.addon_attached' else 'price_book_item.addon_detached' end,
          jsonb_build_object('addonItemId', p_addon_item_id));
end $function$;

-- A recurring item's usage price: `recurring_items`, after `price.manage`.
CREATE OR REPLACE FUNCTION public.record_item_usage_price(p_organization_id uuid, p_item_id uuid, p_meter_id text, p_currency text, p_unit_amount_micros bigint, p_effective_from timestamp with time zone DEFAULT now(), p_note text DEFAULT ''::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actor uuid := app.require_price_manager(p_organization_id); v_id uuid;
begin
  perform app.require_feature(p_organization_id, 'recurring_items');
  perform app.require_recurring_item(p_organization_id, p_item_id);
  if not exists (select 1 from public.platform_plans where price_book_item_id = p_item_id) then
    raise exception 'This item sells no plan, so it has no metered usage.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.platform_meters where id = p_meter_id) then
    raise exception 'No such meter.' using errcode = '23503';
  end if;
  if p_unit_amount_micros is null or p_unit_amount_micros < 0 then
    raise exception 'A usage price is zero or more.' using errcode = '22023';
  end if;
  if coalesce(p_effective_from, now()) < now() - interval '1 minute' then
    raise exception 'A usage price cannot start in the past: a price is appended, never rewritten backwards.' using errcode = '22023';
  end if;
  insert into public.price_book_item_usage_prices
    (organization_id, item_id, meter_id, currency, unit_amount_micros, effective_from, approval_state, source, recorded_by, note)
  values (p_organization_id, p_item_id, p_meter_id, upper(btrim(p_currency)), p_unit_amount_micros,
          coalesce(p_effective_from, now()), 'approved', 'finance', v_actor, coalesce(p_note, ''))
  returning id into v_id;
  return v_id;
end $function$;

-- Creating a GildOps plan or add-on, which is a recurring item: `recurring_items`, after `price.manage`.
CREATE OR REPLACE FUNCTION public.create_plan_item(p_organization_id uuid, p_kind text, p_name text, p_description text DEFAULT ''::text, p_billable boolean DEFAULT true)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := app.require_price_manager(p_organization_id);
  v_name text := btrim(coalesce(p_name, ''));
  v_base text;
  v_key text;
  v_n integer := 1;
  v_plan uuid;
  v_item uuid;
begin
  perform app.require_feature(p_organization_id, 'recurring_items');
  if p_organization_id is distinct from app.operating_organization_id() then
    raise exception 'Only the business that sells GildOps creates GildOps plans.' using errcode = '42501';
  end if;
  if p_kind not in ('plan', 'addon') then
    raise exception 'Choose a plan or an add-on.' using errcode = '22023';
  end if;
  if length(v_name) < 1 or length(v_name) > 120 then
    raise exception 'Name the plan in 1 to 120 characters.' using errcode = '22023';
  end if;
  if exists (select 1 from public.price_book_items x
              where x.organization_id = p_organization_id and lower(btrim(x.name)) = lower(v_name)) then
    raise exception 'Another item is already called %.', v_name using errcode = '23505';
  end if;

  -- The plan's key is its stable technical name, taken from the first name it was given.
  v_base := left(regexp_replace(regexp_replace(lower(v_name), '[^a-z0-9]+', '_', 'g'), '^_+|_+$', '', 'g'), 50);
  if v_base !~ '^[a-z]' then v_base := 'plan_' || v_base; end if;
  if length(v_base) < 2 then v_base := v_base || '_plan'; end if;
  v_key := v_base;
  while exists (select 1 from public.platform_plans where key = v_key) loop
    v_n := v_n + 1;
    v_key := v_base || '_' || v_n;
  end loop;

  insert into public.platform_plans (key, kind, label, description, billable, sale_status, display_order, created_by)
  values (v_key, p_kind, v_name, coalesce(p_description, ''), coalesce(p_billable, true), 'unlisted',
          coalesce((select max(display_order) + 1 from public.platform_plans where kind = p_kind), 0), v_actor)
  returning id into v_plan;

  -- `platform_plans_catalog_item_on_create` has given it its recurring item.
  select price_book_item_id into v_item from public.platform_plans where id = v_plan;
  if v_item is null then
    raise exception 'The plan''s catalog item was not created.' using errcode = 'P0001';
  end if;
  return v_item;
end $function$;

-- Creating a recurring item: `recurring_items`, after `price.manage`.
CREATE OR REPLACE FUNCTION public.create_recurring_price_book_item(p_organization_id uuid, p_name text, p_unit text, p_description text DEFAULT ''::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := (select auth.uid());
  v_id uuid;
begin
  if v_actor is null or not app.has_capability(p_organization_id, 'price.manage') then
    raise exception 'You cannot set what this business charges.' using errcode = '42501';
  end if;
  perform app.require_feature(p_organization_id, 'recurring_items');
  insert into public.price_book_items (organization_id, name, unit, pricing_model, description, created_by)
  values (p_organization_id, btrim(p_name), btrim(p_unit), 'recurring', coalesce(btrim(p_description), ''), v_actor)
  returning id into v_id;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'price_book_item', v_id, 'price_book_item.created',
          jsonb_build_object('name', btrim(p_name), 'unit', btrim(p_unit), 'pricing_model', 'recurring'));
  return v_id;
end $function$;

-- Adding a one-off catalog item: `price_book`. Runs as the caller, so it asks the policy's own helper.
CREATE OR REPLACE FUNCTION public.create_price_book_item(p_organization_id uuid, p_name text, p_unit text, p_unit_amount_minor bigint)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_actor    uuid := (select auth.uid());
  v_org      uuid;
  v_currency text;
  v_id       uuid;
begin
  if v_actor is null then
    raise exception 'create_price_book_item requires an authenticated caller'
      using errcode = '42501';
  end if;

  -- Read from the organization and written onto the row, exactly as record_work_item_cost
  -- does. A caller does not get to assert what currency a business prices in, and the
  -- snapshot is the point rather than a side effect.
  select o.id, o.currency into v_org, v_currency
    from public.organizations o
   where o.id = p_organization_id;

  if v_org is null then
    raise exception 'no such organization, or you may not price for it'
      using errcode = '42501';
  end if;

  -- The policy refuses the insert too; this says why, as `app.require_feature` would.
  if not app.price_book_change_allowed(p_organization_id, 'unit') then
      raise exception 'This business does not have that feature.'
        using errcode = '42501', detail = 'feature_unavailable';
  end if;

  if v_currency is null then
    raise exception 'this business has not said what it trades in'
      using errcode = '23514';
  end if;

  insert into public.price_book_items
    (organization_id, name, unit, unit_amount_minor, currency, created_by)
  values
    (p_organization_id, p_name, p_unit, p_unit_amount_minor, v_currency, v_actor)
  returning id into v_id;

  insert into public.events
    (organization_id, actor_id, entity_type, entity_id, action, payload)
  values
    (p_organization_id, v_actor, 'price_book_item', v_id, 'price_book_item.created',
     jsonb_build_object(
       'name', p_name,
       'unit', p_unit,
       'unit_amount_minor', p_unit_amount_minor,
       'currency', v_currency
     ));

  return v_id;
end;
$function$;

-- Changing a one-off catalog item: `price_book`. Runs as the caller, so it asks the policy's own helper.
CREATE OR REPLACE FUNCTION public.update_price_book_item(p_id uuid, p_name text, p_unit text, p_unit_amount_minor bigint)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := (select auth.uid());
  v_org   uuid;
begin
  if v_actor is null then
    raise exception 'update_price_book_item requires an authenticated caller'
      using errcode = '42501';
  end if;

  -- Re-pricing the catalogue is expected and safe, and it is safe for a reason worth stating
  -- rather than assuming: nothing that has already been priced reads this row again. The
  -- lines on a work item copy what they need at the moment they are added, so this update
  -- changes what the next job is quoted and nothing about any job that exists (I8).
  if exists (select 1 from public.price_book_items where id = p_id and pricing_model <> 'unit') then
    raise exception 'A recurring item''s prices are recorded as its price history.' using errcode = '22023';
  end if;

  -- The policy refuses the update too; this says why. An item the caller cannot read is left to
  -- the update below, which refuses it as before.
  select i.organization_id into v_org from public.price_book_items i where i.id = p_id;
  if v_org is not null and not app.price_book_change_allowed(v_org, 'unit') then
      raise exception 'This business does not have that feature.'
        using errcode = '42501', detail = 'feature_unavailable';
  end if;

  update public.price_book_items
     set name              = p_name,
         unit              = p_unit,
         unit_amount_minor = p_unit_amount_minor
   where id = p_id
  returning organization_id into v_org;

  if v_org is null then
    raise exception 'no such item, or you may not change it'
      using errcode = '42501';
  end if;

  insert into public.events
    (organization_id, actor_id, entity_type, entity_id, action, payload)
  values
    (v_org, v_actor, 'price_book_item', p_id, 'price_book_item.updated',
     jsonb_build_object('name', p_name, 'unit', p_unit, 'unit_amount_minor', p_unit_amount_minor));
end;
$function$;
