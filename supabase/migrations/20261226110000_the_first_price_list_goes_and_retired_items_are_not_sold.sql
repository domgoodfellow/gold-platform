-- GildOps' first price list leaves new databases, an unused Work type can be deleted, a retired item
-- cannot be sold, and initializing GildOps never adds a second administrator role.
--
-- Production already has none of these plans (removed 2026-12-25), so section 1 changes nothing there.
-- Function signatures and privileges are unchanged. The functions are redefined from their live
-- definitions with only the change each comment names.

-- 1. The first price list: five retired plans and nine add-ons that switched nothing on or were never
-- sold. One that anything uses (a business, a subscription, a quote, a checkout, a provider price) is
-- left exactly as it is.
do $$
declare v_plan record;
begin
  for v_plan in
    select p.id, p.key, p.price_book_item_id as item_id
      from public.platform_plans p
     where (p.kind = 'plan' and p.sale_status = 'archived'
            and p.key in ('platform', 'sales_os_founding', 'sales_os', 'operations_os', 'business_managed'))
        or (p.kind = 'addon'
            and p.key in ('additional_user', 'additional_caller', 'local_phone_number', 'ai_lite', 'ai_pro',
                          'advanced_routing', 'premium_support', 'standard_implementation', 'advanced_migration'))
  loop
    -- These would be removed with the price or the item instead of refusing.
    if exists (select 1 from public.price_book_item_provider_prices r
                 join public.price_book_item_prices x on x.id = r.plan_price_id
                where x.plan_id = v_plan.id or x.item_id = v_plan.item_id)
       or exists (select 1 from public.price_book_item_expected_costs c where c.item_id = v_plan.item_id) then
      raise notice 'plan % is in use and was kept', v_plan.key;
      continue;
    end if;
    begin
      delete from public.price_book_item_addons
       where v_plan.id in (plan_id, addon_plan_id) or v_plan.item_id in (item_id, addon_item_id);
      delete from public.price_book_item_prices where plan_id = v_plan.id or item_id = v_plan.item_id;
      delete from public.platform_plans where id = v_plan.id;
      delete from public.price_book_items where id = v_plan.item_id;
    exception when foreign_key_violation then
      raise notice 'plan % is in use and was kept', v_plan.key;
    end;
  end loop;
end $$;

-- 2. A Work type's own stages, moves, checklist and requirements are removed with it, so they no longer
-- count as something using it. Work, catalog items, expenses and automations still do, including an
-- automation that names one of its stages.

CREATE OR REPLACE FUNCTION public.work_type_deletable(p_type_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_org uuid; r record; v_used boolean; v_predicate text;
begin
  select organization_id into v_org from public.work_item_types where id=p_type_id and archived_at is not null;
  if auth.uid() is null or v_org is null or v_org not in(select app.current_tenant_ids())
      or not app.has_capability(v_org,'field.manage') then return false; end if;
  for r in select c.conrelid, c.conkey, c.confkey from pg_catalog.pg_constraint c
      where c.contype='f' and c.confrelid='public.work_item_types'::regclass and c.confdeltype<>'c' loop
    select string_agg(format('%I = %L::%s',a.attname,
        case when b.attname='id' then p_type_id else v_org end,
        pg_catalog.format_type(a.atttypid,a.atttypmod)), ' and ')
      into v_predicate
      from unnest(r.conkey,r.confkey) k(child,parent)
      join pg_catalog.pg_attribute a on a.attrelid=r.conrelid and a.attnum=k.child
      join pg_catalog.pg_attribute b on b.attrelid='public.work_item_types'::regclass and b.attnum=k.parent;
    execute format('select exists(select 1 from %s where %s)',r.conrelid::regclass,v_predicate) into v_used;
    if v_used then return false; end if;
  end loop;
  -- Automations can also hold type and stage IDs without foreign keys to this type.
  if exists(select 1
      from (select p_type_id as id union all select s.id from public.work_item_statuses s where s.organization_id=v_org and s.type_id=p_type_id) own
      join (select to_jsonb(rule)::text as body from public.automation_rules rule where rule.organization_id=v_org
            union all select to_jsonb(act)::text from public.automation_actions act where act.organization_id=v_org) held
        on held.body like '%'||own.id::text||'%') then return false; end if;
  return true;
end $function$;

-- 3. A retired item is not sold again. New subscriptions, plan changes, add-ons, quotes, direct invoices
-- and prices added to Work refuse it. What was already agreed carries on: running subscriptions, accepted
-- quotes, and a Work type that customers already book at that price.
create function app.require_items_on_sale(p_organization_id uuid, p_item_ids uuid[])
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if exists (select 1 from public.price_book_items i
              where i.organization_id = p_organization_id and i.id = any (coalesce(p_item_ids, '{}')) and i.sale_status = 'archived') then
    raise exception 'That item is retired and is no longer sold.' using errcode = 'GD055';
  end if;
end $$;
revoke all on function app.require_items_on_sale(uuid, uuid[]) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.create_subscription(p_organization_id uuid, p_customer_id uuid, p_item_id uuid, p_currency text, p_billing_interval text, p_starts_on date, p_ends_on date DEFAULT NULL::date, p_quantity integer DEFAULT 1, p_agreed_amount_minor bigint DEFAULT NULL::bigint, p_note text DEFAULT ''::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor    uuid := app.require_subscription_manager(p_organization_id);
  v_currency text;
  v_sub      uuid;
  v_line     uuid;
begin
  perform app.require_recurring_item(p_organization_id, p_item_id);
  perform app.require_items_on_sale(p_organization_id, array[p_item_id]);
  if not exists (select 1 from public.contacts c where c.organization_id = p_organization_id and c.id = p_customer_id) then
    raise exception 'That customer is not in this business.' using errcode = 'GD011';
  end if;
  v_currency := upper(btrim(coalesce(nullif(btrim(p_currency), ''),
                                     (select o.currency from public.organizations o where o.id = p_organization_id))));
  if v_currency is null or v_currency !~ '^[A-Z]{3}$' then
    raise exception 'A subscription is in one currency.' using errcode = '22023';
  end if;
  if p_billing_interval not in ('month', 'year') or p_starts_on is null
     or (p_ends_on is not null and p_ends_on <= p_starts_on)
     or coalesce(p_quantity, 1) not between 1 and 1000000 then
    raise exception 'A subscription bills monthly or yearly, from a start date, ending after it if at all.' using errcode = '22023';
  end if;

  v_sub := app.write_subscription(p_organization_id, p_customer_id, v_currency, p_billing_interval,
                                  p_starts_on, p_ends_on, v_actor, p_note);
  v_line := app.write_subscription_line(p_organization_id, v_sub, p_item_id, 'primary', p_quantity,
                                        p_starts_on, p_ends_on, v_actor, p_note);
  if p_agreed_amount_minor is not null then
    perform app.write_subscription_agreed_price(p_organization_id, v_line, p_agreed_amount_minor,
                                                p_starts_on::timestamptz, v_actor, p_note);
  end if;
  perform app.require_priced_line(v_line, greatest(p_starts_on::timestamptz, least(now(), coalesce(p_ends_on::timestamptz, now()))));
  return v_sub;
end $function$;

CREATE OR REPLACE FUNCTION public.change_subscription_item(p_subscription_id uuid, p_item_id uuid, p_effective_on date, p_agreed_amount_minor bigint DEFAULT NULL::bigint, p_note text DEFAULT ''::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_sub     public.subscriptions;
  v_actor   uuid;
  v_current public.subscription_lines;
  v_line    uuid;
begin
  select * into v_sub from public.subscriptions where id = p_subscription_id;
  v_actor := app.require_subscription_manager(v_sub.organization_id);
  perform app.require_recurring_item(v_sub.organization_id, p_item_id);
  perform app.require_items_on_sale(v_sub.organization_id, array[p_item_id]);
  select * into v_current from public.subscription_lines l
   where l.organization_id = v_sub.organization_id and l.subscription_id = v_sub.id and l.role = 'primary'
     and l.starts_on < p_effective_on and (l.ends_on is null or l.ends_on > p_effective_on);
  if v_current.id is null then
    raise exception 'Nothing this subscription is for is in force before that date to change.' using errcode = 'GD044';
  end if;
  if v_current.item_id = p_item_id then
    raise exception 'The subscription is already for that item; agree a price to change what it pays.' using errcode = 'GD044';
  end if;
  update public.subscription_lines set ends_on = p_effective_on where id = v_current.id;
  v_line := app.write_subscription_line(v_sub.organization_id, v_sub.id, p_item_id, 'primary', v_current.quantity,
                                        p_effective_on, null, v_actor, p_note);
  if p_agreed_amount_minor is not null then
    perform app.write_subscription_agreed_price(v_sub.organization_id, v_line, p_agreed_amount_minor,
                                                p_effective_on::timestamptz, v_actor, p_note);
  end if;
  perform app.require_priced_line(v_line, greatest(p_effective_on::timestamptz, now()));
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (v_sub.organization_id, v_actor, 'subscription', v_sub.id, 'subscription.item_changed',
          jsonb_build_object('fromLineId', v_current.id, 'toLineId', v_line, 'itemId', p_item_id, 'effectiveOn', p_effective_on));
  return v_line;
end $function$;

CREATE OR REPLACE FUNCTION public.add_subscription_addon(p_subscription_id uuid, p_item_id uuid, p_starts_on date, p_quantity integer DEFAULT 1, p_agreed_amount_minor bigint DEFAULT NULL::bigint, p_note text DEFAULT ''::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_sub     public.subscriptions;
  v_actor   uuid;
  v_primary uuid;
  v_line    uuid;
begin
  select * into v_sub from public.subscriptions where id = p_subscription_id;
  v_actor := app.require_subscription_manager(v_sub.organization_id);
  perform app.require_recurring_item(v_sub.organization_id, p_item_id);
  perform app.require_items_on_sale(v_sub.organization_id, array[p_item_id]);
  if p_starts_on is null or coalesce(p_quantity, 1) not between 1 and 1000000 then
    raise exception 'An add-on starts on a date, in a whole quantity.' using errcode = '22023';
  end if;
  select l.item_id into v_primary from public.subscription_lines l
   where l.organization_id = v_sub.organization_id and l.subscription_id = v_sub.id and l.role = 'primary'
     and l.starts_on <= p_starts_on and (l.ends_on is null or l.ends_on > p_starts_on);
  if v_primary is null or not exists (
       select 1 from public.price_book_item_addons x
        where x.organization_id = v_sub.organization_id and x.item_id = v_primary and x.addon_item_id = p_item_id) then
    raise exception 'That item is not an add-on of what this subscription is for on that date.' using errcode = 'GD043';
  end if;
  v_line := app.write_subscription_line(v_sub.organization_id, v_sub.id, p_item_id, 'addon', p_quantity,
                                        p_starts_on, null, v_actor, p_note);
  if p_agreed_amount_minor is not null then
    perform app.write_subscription_agreed_price(v_sub.organization_id, v_line, p_agreed_amount_minor,
                                                p_starts_on::timestamptz, v_actor, p_note);
  end if;
  perform app.require_priced_line(v_line, greatest(p_starts_on::timestamptz, now()));
  return v_line;
end $function$;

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
  perform app.require_items_on_sale(p_organization_id,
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

CREATE OR REPLACE FUNCTION public.issue_direct_invoice(p_organization_id uuid, p_customer_id uuid, p_lines jsonb, p_issued_at timestamp with time zone, p_due_at timestamp with time zone, p_issuance_key uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor       uuid := (select auth.uid());
  v_currency    text;
  v_customer    public.contacts;
  v_issued      timestamptz := coalesce(p_issued_at, now());
  v_lines       jsonb;
  v_fingerprint text;
  v_existing    public.invoices;
  v_number      integer;
  v_invoice     uuid;
  v_line        jsonb;
  v_count       integer;
  v_matched     integer;
  v_valid       boolean;
begin
  if v_actor is null then
    raise exception 'issue_direct_invoice requires an authenticated caller'
      using errcode = '42501';
  end if;

  -- The same authority as issuing from Work: a member of this business holding `invoice.issue`,
  -- in a business that has invoicing (the line after; the database half of `financeMutation`'s check).
  if p_organization_id is null
     or p_organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(p_organization_id, 'invoice.issue') then
    raise exception 'you may not issue invoices for this business'
      using errcode = '42501';
  end if;
  perform app.require_feature(p_organization_id, 'invoices');

  if p_issuance_key is null then
    raise exception 'an issuance needs its own key, so a retry is the same request'
      using errcode = '22023';
  end if;
  if p_due_at is not null and p_due_at < v_issued then
    raise exception 'the due date is before the invoice date'
      using errcode = '22023';
  end if;

  -- The request's shape, refused whole rather than partly honoured. A line is exactly a catalog
  -- item and a whole quantity: any other key -- a price, an amount, a discount, a description --
  -- is a request to set something the catalog decides, and is refused rather than ignored.
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    raise exception 'lines must be a list' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(p_lines);
  if v_count < 1 or v_count > 100 then
    raise exception 'an invoice has between 1 and 100 lines' using errcode = '22023';
  end if;
  -- One test at a time: SQL does not promise to evaluate `or` left to right, and a cast reached
  -- before its shape check would fail with a different error than the refusal meant.
  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_valid := jsonb_typeof(v_line) = 'object';
    if v_valid then
      v_valid := not exists (select 1 from jsonb_object_keys(v_line) k where k not in ('price_book_item_id', 'quantity'));
    end if;
    -- `coalesce` because a missing key is null, and a null test would read as neither valid nor invalid.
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

  -- Normalized, so the fingerprint is of what was asked rather than how it was spelled.
  select jsonb_agg(jsonb_build_object('price_book_item_id', lower(e.value ->> 'price_book_item_id'), 'quantity', (e.value ->> 'quantity')::integer) order by e.ordinality)
    into v_lines
    from jsonb_array_elements(p_lines) with ordinality as e(value, ordinality);
  v_fingerprint := md5(jsonb_build_object(
    'customer', p_customer_id, 'lines', v_lines, 'issued_at', p_issued_at, 'due_at', p_due_at
  )::text);

  -- Serializes this business's issuance (both sources) from here to commit, so the retry check
  -- below and the number cannot race a concurrent request.
  v_number := app.allocate_invoice_number(p_organization_id);

  select * into v_existing
    from public.invoices i
   where i.organization_id = p_organization_id
     and i.issuance_key = p_issuance_key;
  if v_existing.id is not null then
    if v_existing.issuance_fingerprint = v_fingerprint then
      return v_existing.id;
    end if;
    raise exception 'that issuance key was already used for a different invoice'
      using errcode = 'GD014';
  end if;

  select * into v_customer
    from public.contacts c
   where c.organization_id = p_organization_id
     and c.id = p_customer_id;
  if v_customer.id is null then
    raise exception 'no such customer in this business'
      using errcode = 'GD011';
  end if;

  -- Every item must be this business's own. Counted against the distinct ids asked for, so a
  -- repeated item is fine and a foreign or missing one is not.
  perform app.require_one_off_items(p_organization_id,
    array(select (e ->> 'price_book_item_id')::uuid from jsonb_array_elements(v_lines) e));
  perform app.require_items_on_sale(p_organization_id,
    array(select (e ->> 'price_book_item_id')::uuid from jsonb_array_elements(v_lines) e));

  select count(*) into v_matched
    from public.price_book_items b
   where b.organization_id = p_organization_id
     and b.id in (select (e ->> 'price_book_item_id')::uuid from jsonb_array_elements(v_lines) e);
  if v_matched <> (select count(distinct e ->> 'price_book_item_id') from jsonb_array_elements(v_lines) e) then
    raise exception 'a line names a catalog item this business does not have'
      using errcode = 'GD012';
  end if;

  -- One currency, and it is the business's own. An item priced in a currency the business no
  -- longer trades in is not invoiced at a converted amount; it is refused.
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

  insert into public.invoices
    (organization_id, source, work_item_id, customer_id, billed_to, number, currency,
     issued_at, due_at, created_by, issuance_key, issuance_fingerprint)
  values
    (p_organization_id, 'direct', null, v_customer.id, left(coalesce(nullif(btrim(v_customer.name), ''), 'Customer'), 200),
     v_number, v_currency, v_issued, p_due_at, v_actor, p_issuance_key, v_fingerprint)
  returning id into v_invoice;

  -- The copy, in the order asked for.
  insert into public.invoice_lines
    (organization_id, invoice_id, description, unit, unit_amount_minor, currency, quantity, position)
  select
    p_organization_id, v_invoice, b.name, b.unit, b.unit_amount_minor, b.currency,
    (e.value ->> 'quantity')::integer, e.ordinality
  from jsonb_array_elements(v_lines) with ordinality as e(value, ordinality)
  join public.price_book_items b
    on b.organization_id = p_organization_id
   and b.id = (e.value ->> 'price_book_item_id')::uuid;

  insert into public.events
    (organization_id, actor_id, entity_type, entity_id, action, payload)
  values
    (p_organization_id, v_actor, 'invoice', v_invoice, 'invoice.issued',
     jsonb_build_object(
       'invoice_id', v_invoice,
       'number', v_number,
       'currency', v_currency,
       'issued_at', v_issued,
       'source', 'direct',
       'customer_id', v_customer.id
     ));

  return v_invoice;
end;
$function$;

CREATE OR REPLACE FUNCTION public.add_work_item_priced_line(p_work_item_id uuid, p_price_book_item_id uuid, p_quantity integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := (select auth.uid());
  v_org   uuid;
begin
  if v_actor is null then
    raise exception 'add_work_item_priced_line requires an authenticated caller'
      using errcode = '42501';
  end if;

  -- The job decides which business this is, and only a member of that business reaches it:
  -- there is no organization argument to be tampered with.
  select w.organization_id into v_org
    from public.work_items w
   where w.id = p_work_item_id
     and w.organization_id in (select app.current_tenant_ids());

  if v_org is null or not app.has_capability(v_org, 'work_item.price') then
    raise exception 'no such work item, or you may not price it'
      using errcode = '42501';
  end if;
  -- Pricing Work is Quoting's (ADR-072). A booking copies its price through create_booking instead.
  perform app.require_feature(v_org, 'quote_creation');
  perform app.require_items_on_sale(v_org, array[p_price_book_item_id]);

  return app.copy_catalog_price_to_work(v_org, p_work_item_id, p_price_book_item_id, p_quantity, v_actor);
end;
$function$;

-- 4. When the named role exists with other permissions, initializing GildOps says so instead of adding a
-- "GildOps Admin" role beside it.

CREATE OR REPLACE FUNCTION public.bootstrap_gold_internal_workspace(p_organization_id uuid, p_role text, p_capabilities text[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := (select auth.uid());
  v_plan uuid;
  v_operating uuid;
  v_designated boolean := false;
  v_plan_assigned boolean := false;
  v_current_plan uuid;
  v_role uuid;
  v_membership uuid;
  v_display_name text;
  v_role_name text := coalesce(nullif(btrim(p_role), ''), 'Admin');
  v_capabilities text[];
  v_existing_named_role uuid;
  v_existing public.memberships;
  v_existing_capabilities text[];
  v_membership_changed boolean := false;
begin
  perform app.require_platform_capability('platform.organizations');

  if v_actor is null then
    raise exception 'bootstrap_gold_internal_workspace requires an authenticated caller'
      using errcode = '42501';
  end if;

  select coalesce(array_agg(distinct capability order by capability), '{}'::text[])
    into v_capabilities
    from unnest(coalesce(p_capabilities, '{}'::text[])) as capability;

  if cardinality(v_capabilities) = 0 then
    raise exception 'bootstrap_gold_internal_workspace requires canonical capabilities'
      using errcode = '23514';
  end if;

  if not exists (select 1 from public.organizations where id = p_organization_id) then
    raise exception 'no such organization: %', p_organization_id
      using errcode = '23503';
  end if;

  select id into v_plan
    from public.platform_plans
   where key = 'gold_internal'
     and kind = 'plan';

  if v_plan is null then
    raise exception 'gold_internal plan is not installed'
      using errcode = '23503';
  end if;

  -- Locked so two concurrent first bootstraps cannot both see an unset identity.
  select ps.operating_organization_id into v_operating
    from public.platform_settings ps
   where ps.singleton
     for update;

  if not found then
    raise exception 'platform_settings has no singleton row' using errcode = '55000';
  end if;

  if v_operating is not null and v_operating <> p_organization_id then
    raise exception 'another organization is already the GildOps operating organization'
      using errcode = '23505';
  end if;

  select * into v_existing
    from public.memberships m
   where m.organization_id = p_organization_id and m.user_id = v_actor
     for update;

  if v_existing.id is not null and v_existing.status <> 'active' then
    raise exception 'your membership of this organization is %; a role manager restores or re-admits it in Access', v_existing.status
      using errcode = '42501', detail = 'membership_inactive';
  end if;

  select opa.plan_id into v_current_plan
    from public.organization_plan_assignments opa
   where opa.organization_id = p_organization_id
     and opa.plan_kind = 'plan'
     and opa.period_start <= current_date
     and opa.period_end > current_date
   order by opa.period_start desc
   limit 1;

  if v_operating is null then
    -- A business already on another base Plan is a customer, not an empty organization made for
    -- GildOps. Refuse rather than make it GildOps permanently by mistake.
    if v_current_plan is not null and v_current_plan <> v_plan then
      raise exception 'target organization already has a conflicting current base Plan'
        using errcode = '23P01';
    end if;

    v_designated := true;
  end if;

  -- Once designated, the operating organization's Plan is a subscription its own Finance
  -- records (ADR-057). A Plan already in place is left alone.
  if v_current_plan is null then
    insert into public.organization_plan_assignments
      (organization_id, plan_id, plan_kind, period_start, period_end, assigned_by, note)
    values
      (p_organization_id, v_plan, 'plan', current_date, '9999-12-31'::date, v_actor,
       'GildOps operating organization bootstrap');
    v_plan_assigned := true;
  end if;

  if v_existing.id is not null then
    select r.capabilities into v_existing_capabilities
      from public.roles r
     where r.id = v_existing.role_id and r.organization_id = p_organization_id;
  end if;

  if v_existing.id is not null and v_existing_capabilities @> v_capabilities then
    -- Already admitted with at least these permissions: nothing to repair.
    v_role := v_existing.role_id;
    v_membership := v_existing.id;
  else
    select id into v_role
      from public.roles
     where organization_id = p_organization_id
       and capabilities @> v_capabilities
       and v_capabilities @> capabilities
     order by created_at
     limit 1;

    if v_role is null then
      select id into v_existing_named_role
        from public.roles
       where organization_id = p_organization_id
         and lower(name) = lower(v_role_name)
       limit 1;

      if v_existing_named_role is null then
        insert into public.roles (organization_id, name, capabilities, created_by)
        values (p_organization_id, v_role_name, v_capabilities, v_actor)
        returning id into v_role;
      else
        raise exception 'The % role already exists with different permissions. Give it every permission in Access, then try again.', v_role_name
          using errcode = '23505', detail = 'role_conflict';
      end if;
    end if;

    if v_existing.id is not null then
      update public.memberships set role_id = v_role where id = v_existing.id;
      v_membership := v_existing.id;
    else
      select coalesce(nullif(btrim(u.email), ''), 'GildOps staff') into v_display_name
        from auth.users u
       where u.id = v_actor;

      insert into public.memberships
        (organization_id, user_id, role_id, display_name, created_by)
      values
        (p_organization_id, v_actor, v_role, left(v_display_name, 120), v_actor)
      returning id into v_membership;
    end if;
    v_membership_changed := true;
  end if;

  if v_designated then
    update public.platform_settings
       set operating_organization_id = p_organization_id
     where singleton;
  end if;

  insert into public.events
    (organization_id, actor_id, entity_type, entity_id, action, payload)
  values
    (p_organization_id, v_actor, 'organization', p_organization_id, 'gold_internal.bootstrap',
     jsonb_build_object(
       'membership_id', v_membership,
       'role_id', v_role,
       'membership_changed', v_membership_changed,
       'operating_organization_designated', v_designated,
       'plan_id', case when v_plan_assigned then v_plan end
     ));

  return v_membership;
end;
$function$;
