-- Saved offerings in Finance → Planning (Phase 2.1.6B, ADR-074).
--
-- An offering is a business's planned bundle of products and services: one-time fees, monthly or
-- annual fees, usage-based prices with included units, and the direct costs of delivering them. It is
-- planning, never a commercial fact: saving one changes no catalog price, quote, subscription,
-- customer plan, entitlement, invoice or provisioning. Components are independent of one another: no
-- component requires another, so an email, SMS, chat or voice line is chosen on its own.
--
-- Revisions follow saved pricing scenarios (ADR-073): each save is an immutable revision holding the
-- offering's name, its currency and decimal places, every component as entered (with the catalog and
-- pricing scenario evidence read when saved) and results the database computes itself (calculation
-- version 1). The client sends the figures it showed; a save whose computed figures differ is refused.
-- Saves are atomic, refuse a stale expected revision, and a repeated request answers with what the
-- first one saved.
--
-- Rights are those of saved pricing scenarios, through the same two checks: reading needs an active
-- membership, a pricing Feature and `cost.read` (`app.pricing_scenarios_readable`); every change also
-- needs `price.manage` (`app.require_pricing_scenario_manager`). Offerings hold direct costs, so they are
-- as confidential as scenarios, and a referenced scenario's cost is read only by someone who may read it.

create table public.pricing_offerings (
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  id               uuid not null default gen_random_uuid(),
  name             text not null check (length(btrim(name)) between 1 and 120),
  current_revision integer not null check (current_revision >= 1),
  created_by       uuid not null references auth.users(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  primary key (organization_id, id)
);

-- The open list: most recently updated first, the identifier breaking ties so pages never overlap.
create index pricing_offerings_listing on public.pricing_offerings (organization_id, updated_at desc, id);

create table public.pricing_offering_revisions (
  organization_id     uuid not null,
  offering_id         uuid not null,
  revision            integer not null check (revision >= 1),
  -- The offering's name as it was when this revision was saved.
  offering_name       text not null check (length(btrim(offering_name)) between 1 and 120),
  currency            text not null check (currency ~ '^[A-Z]{3}$'),
  -- Decimal places of `currency` when saved: how the minor units below read, whatever changes later.
  currency_digits     smallint not null check (currency_digits between 0 and 4),
  -- Every component as entered, normalized by the database, with its evidence (see
  -- `app.pricing_offering_components`).
  components          jsonb not null check (jsonb_typeof(components) = 'array'),
  rationale           text check (rationale is null or length(rationale) <= 2000),
  results             jsonb not null,
  calculation_version integer not null check (calculation_version = 1),
  request_id          uuid not null,
  created_by          uuid not null references auth.users(id),
  created_at          timestamptz not null default now(),
  primary key (organization_id, offering_id, revision),
  constraint pricing_offering_revisions_request unique (organization_id, request_id),
  foreign key (organization_id, offering_id) references public.pricing_offerings(organization_id, id) on delete cascade
);

-- A revision is history: nothing rewrites it, whoever asks.
create function app.pricing_offering_revision_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'an offering revision cannot be changed; save a new revision' using errcode = '55000';
end
$$;
revoke all on function app.pricing_offering_revision_immutable() from public, anon, authenticated, service_role;

create trigger pricing_offering_revisions_immutable before update on public.pricing_offering_revisions
  for each row execute function app.pricing_offering_revision_immutable();

alter table public.pricing_offerings enable row level security;
alter table public.pricing_offerings force row level security;
alter table public.pricing_offering_revisions enable row level security;
alter table public.pricing_offering_revisions force row level security;

create policy pricing_offerings_read on public.pricing_offerings for select to authenticated using (
  organization_id in (select app.current_tenant_ids()) and app.pricing_scenarios_readable(organization_id)
);
create policy pricing_offering_revisions_read on public.pricing_offering_revisions for select to authenticated using (
  organization_id in (select app.current_tenant_ids()) and app.pricing_scenarios_readable(organization_id)
);

revoke all on public.pricing_offerings, public.pricing_offering_revisions from public, anon, authenticated, service_role;
grant select on public.pricing_offerings, public.pricing_offering_revisions to authenticated;

-- One component as stored. Raises on anything outside the rules the calculator applies, so a saved
-- component always reads back as it was entered:
--   key, name (1–120), source ('catalog' or 'custom'), inclusion ('included' or 'optional'),
--   selected (an optional component is counted only while selected), quantity (1–1,000,000);
--   one_time_minor; recurring_minor with recurring_interval ('month' or 'year'), both or neither;
--   usage: unit (1–40), included_units, rate_micros (price per unit beyond those included, in
--   millionths of a minor unit) and expected_units (a month's assumed use), or none;
--   one_time_cost_minor, monthly_cost_minor and usage_cost_micros: direct costs per unit, each
--   absent (unknown) or a stated amount, zero included.
create function app.pricing_offering_component(p_component jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  v_max     constant numeric := 9007199254740991;
  v_usage   jsonb := p_component -> 'usage';
  v_name    text := btrim(coalesce(p_component ->> 'name', ''));
  v_number  text;
  v_key     text;
  v_value   numeric;
  v_amounts jsonb := '{}'::jsonb;
begin
  if jsonb_typeof(p_component) is distinct from 'object' then
    raise exception 'Each component is a set of fields.' using errcode = '22023';
  end if;
  if length(v_name) not between 1 and 120 then
    raise exception 'Name each component, in up to 120 characters.' using errcode = '22023';
  end if;
  if coalesce(p_component ->> 'key', '') !~ '^[A-Za-z0-9_-]{1,40}$' then
    raise exception 'A component has no key.' using errcode = '22023';
  end if;
  if coalesce(p_component ->> 'source', '') not in ('catalog', 'custom')
     or coalesce(p_component ->> 'inclusion', '') not in ('included', 'optional')
     or jsonb_typeof(p_component -> 'selected') is distinct from 'boolean' then
    raise exception 'Say where % comes from and whether it is included or optional.', v_name using errcode = '22023';
  end if;
  if jsonb_typeof(p_component -> 'quantity') is distinct from 'number'
     or (p_component ->> 'quantity')::numeric not between 1 and 1000000
     or (p_component ->> 'quantity')::numeric <> trunc((p_component ->> 'quantity')::numeric) then
    raise exception 'The quantity of % is a whole number from 1 to 1,000,000.', v_name using errcode = '22023';
  end if;
  -- Every amount is absent or a whole, non-negative number within the safe range.
  foreach v_key in array array['one_time_minor', 'recurring_minor', 'one_time_cost_minor', 'monthly_cost_minor', 'usage_cost_micros'] loop
    if p_component -> v_key is null or jsonb_typeof(p_component -> v_key) = 'null' then
      v_amounts := v_amounts || jsonb_build_object(v_key, null);
      continue;
    end if;
    if jsonb_typeof(p_component -> v_key) is distinct from 'number' then
      raise exception 'An amount of % is not a number.', v_name using errcode = '22023';
    end if;
    v_value := (p_component ->> v_key)::numeric;
    if v_value < 0 or v_value > v_max or v_value <> trunc(v_value) then
      raise exception 'An amount of % is out of range.', v_name using errcode = '22023';
    end if;
    v_amounts := v_amounts || jsonb_build_object(v_key, v_value);
  end loop;
  if (v_amounts -> 'recurring_minor' = 'null'::jsonb) <> (coalesce(p_component ->> 'recurring_interval', '') = '') then
    raise exception 'A recurring price of % needs its interval, monthly or annual.', v_name using errcode = '22023';
  end if;
  if coalesce(p_component ->> 'recurring_interval', '') not in ('', 'month', 'year') then
    raise exception 'A recurring price is monthly or annual.' using errcode = '22023';
  end if;
  if v_usage is not null and jsonb_typeof(v_usage) <> 'null' then
    if jsonb_typeof(v_usage) <> 'object' or length(btrim(coalesce(v_usage ->> 'unit', ''))) not between 1 and 40 then
      raise exception 'Name the usage unit of %, in up to 40 characters.', v_name using errcode = '22023';
    end if;
    foreach v_key in array array['included_units', 'rate_micros', 'expected_units'] loop
      v_number := v_usage ->> v_key;
      if jsonb_typeof(v_usage -> v_key) is distinct from 'number' or v_number::numeric < 0 or v_number::numeric > v_max
         or v_number::numeric <> trunc(v_number::numeric) then
        raise exception 'Usage of % needs included units, a price per unit and expected units, each a whole number of at least zero.', v_name using errcode = '22023';
      end if;
    end loop;
    v_usage := jsonb_build_object('unit', btrim(v_usage ->> 'unit'), 'included_units', (v_usage ->> 'included_units')::numeric,
      'rate_micros', (v_usage ->> 'rate_micros')::numeric, 'expected_units', (v_usage ->> 'expected_units')::numeric);
  else
    v_usage := null;
    if v_amounts ->> 'usage_cost_micros' is not null then
      raise exception 'A usage cost of % needs usage.', v_name using errcode = '22023';
    end if;
  end if;
  if v_amounts ->> 'one_time_minor' is null and v_amounts ->> 'recurring_minor' is null and v_usage is null
     and v_amounts ->> 'one_time_cost_minor' is null and v_amounts ->> 'monthly_cost_minor' is null then
    raise exception 'Give % a price or a direct cost.', v_name using errcode = '22023';
  end if;
  return jsonb_build_object(
    'key', p_component ->> 'key', 'name', v_name, 'source', p_component ->> 'source',
    'inclusion', p_component ->> 'inclusion', 'selected', (p_component -> 'selected')::boolean,
    'quantity', (p_component ->> 'quantity')::numeric,
    'one_time_minor', v_amounts -> 'one_time_minor',
    'recurring_minor', v_amounts -> 'recurring_minor',
    'recurring_interval', nullif(p_component ->> 'recurring_interval', ''),
    'usage', v_usage,
    'one_time_cost_minor', v_amounts -> 'one_time_cost_minor',
    'monthly_cost_minor', v_amounts -> 'monthly_cost_minor',
    'usage_cost_micros', v_amounts -> 'usage_cost_micros');
end
$$;
revoke all on function app.pricing_offering_component(jsonb) from public, anon, authenticated, service_role;

-- The calculation, version 1, over normalized components. Integer arithmetic only, matching
-- `calculateOffering`. A component counts when included, or optional and selected. Per counted
-- component, with q its quantity:
--   one-time revenue  q × one-time price;            one-time cost  q × one-time cost
--   monthly fees      q × monthly price, or q × annual price ÷ 12 rounded half up
--   usage revenue     max(0, expected − included) × price per unit, rounded half up to a minor unit
--   monthly cost      q × monthly cost + expected × usage cost per unit (rounded half up)
-- A cost is needed for each priced part (a one-time price needs a one-time cost, a recurring price a
-- monthly cost, usage a usage cost); a missing one makes the total unknown and is counted, never
-- read as zero. Margin = (monthly revenue − monthly cost) ÷ monthly revenue, truncated to four decimal
-- places of a percent; none without monthly revenue or while a cost is missing.
create function app.pricing_offering_results(p_components jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  v_max          constant numeric := 9007199254740991;
  c              jsonb;
  q              numeric;
  v_lines        jsonb := '[]'::jsonb;
  v_one_rev      numeric := 0;
  v_one_cost     numeric := 0;
  v_one_missing  integer := 0;
  v_fees         numeric := 0;
  v_usage_rev    numeric := 0;
  v_cost         numeric := 0;
  v_missing      integer := 0;
  v_line_fees    numeric;
  v_line_usage   numeric;
  v_line_cost    numeric;
  v_line_missing integer;
  v_billable     numeric;
  v_revenue      numeric;
  v_profit       numeric;
begin
  for c in select value from jsonb_array_elements(p_components) loop
    if (c ->> 'inclusion') = 'optional' and not (c -> 'selected')::boolean then
      continue;
    end if;
    q := (c ->> 'quantity')::numeric;
    v_line_fees := 0; v_line_usage := 0; v_line_cost := 0; v_line_missing := 0; v_billable := 0;
    if c ->> 'one_time_minor' is not null then
      v_one_rev := v_one_rev + q * (c ->> 'one_time_minor')::numeric;
      if c ->> 'one_time_cost_minor' is null then v_one_missing := v_one_missing + 1; end if;
    end if;
    if c ->> 'one_time_cost_minor' is not null then
      v_one_cost := v_one_cost + q * (c ->> 'one_time_cost_minor')::numeric;
    end if;
    if c ->> 'recurring_minor' is not null then
      v_line_fees := case when c ->> 'recurring_interval' = 'year'
        then div(q * (c ->> 'recurring_minor')::numeric * 2 + 12, 24)
        else q * (c ->> 'recurring_minor')::numeric end;
      if c ->> 'monthly_cost_minor' is null then v_line_missing := v_line_missing + 1; end if;
    end if;
    if c ->> 'monthly_cost_minor' is not null then
      v_line_cost := v_line_cost + q * (c ->> 'monthly_cost_minor')::numeric;
    end if;
    if c -> 'usage' is not null and jsonb_typeof(c -> 'usage') = 'object' then
      v_billable := greatest(0, (c -> 'usage' ->> 'expected_units')::numeric - (c -> 'usage' ->> 'included_units')::numeric);
      v_line_usage := div(v_billable * (c -> 'usage' ->> 'rate_micros')::numeric * 2 + 1000000, 2000000);
      if c ->> 'usage_cost_micros' is null then
        v_line_missing := v_line_missing + 1;
      else
        v_line_cost := v_line_cost + div((c -> 'usage' ->> 'expected_units')::numeric * (c ->> 'usage_cost_micros')::numeric * 2 + 1000000, 2000000);
      end if;
    end if;
    v_fees := v_fees + v_line_fees;
    v_usage_rev := v_usage_rev + v_line_usage;
    v_cost := v_cost + v_line_cost;
    v_missing := v_missing + v_line_missing;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'key', c ->> 'key', 'fees_minor', v_line_fees, 'usage_minor', v_line_usage, 'billable_units', v_billable,
      'monthly_cost_minor', case when v_line_missing > 0 then null else v_line_cost end,
      'monthly_cost_known_minor', v_line_cost, 'missing_costs', v_line_missing));
  end loop;

  v_revenue := v_fees + v_usage_rev;
  if greatest(v_one_rev, v_one_cost, v_revenue, v_cost) > v_max then
    raise exception 'These amounts are too large to calculate.' using errcode = '22003';
  end if;
  v_profit := v_revenue - v_cost;
  return jsonb_build_object(
    'one_time_revenue_minor', v_one_rev,
    'one_time_cost_minor', case when v_one_missing > 0 then null else v_one_cost end,
    'one_time_cost_known_minor', v_one_cost,
    'one_time_missing_costs', v_one_missing,
    'monthly_fees_minor', v_fees,
    'monthly_usage_minor', v_usage_rev,
    'monthly_revenue_minor', v_revenue,
    'monthly_cost_minor', case when v_missing > 0 then null else v_cost end,
    'monthly_cost_known_minor', v_cost,
    'monthly_missing_costs', v_missing,
    'monthly_profit_minor', case when v_missing > 0 then null else v_profit end,
    'margin_percent', case when v_missing > 0 or v_revenue = 0 then null else round(div(v_profit * 1000000, v_revenue) / 10000.0, 4) end,
    'lines', v_lines);
end
$$;
revoke all on function app.pricing_offering_results(jsonb) from public, anon, authenticated, service_role;

-- Creates an offering (no offering id) or saves its next revision. A stale expected revision is a
-- conflict naming the current one; the same request twice answers with what the first one saved.
-- `p_reviewed` is required: the figures the person saw, checked against what the database computes.
-- A catalog component's evidence (the item's name, its pricing model and when it was read) and a
-- referenced scenario's cost are read here, in this business; a referenced scenario revision supplies
-- the component's one-time cost per unit, in the offering's currency.
create function public.save_pricing_offering(
  p_organization_id uuid, p_offering_id uuid, p_expected_revision integer, p_request_id uuid,
  p_name text, p_currency text, p_currency_digits integer, p_components jsonb, p_rationale text, p_reviewed jsonb)
returns table (offering_id uuid, revision integer)
language plpgsql security definer set search_path = '' as $$
declare
  v_actor      uuid := app.require_pricing_scenario_manager(p_organization_id);
  v_offering   public.pricing_offerings;
  v_id         uuid;
  v_next       integer;
  v_component  jsonb;
  v_raw        jsonb;
  v_components jsonb := '[]'::jsonb;
  v_item       record;
  v_scenario   record;
  v_results    jsonb;
  v_keys       text[] := '{}';
begin
  select r.offering_id, r.revision into v_id, v_next
    from public.pricing_offering_revisions r
   where r.organization_id = p_organization_id and r.request_id = p_request_id;
  if v_id is not null then
    return query select v_id, v_next;
    return;
  end if;
  if p_reviewed is null or jsonb_typeof(p_reviewed) is distinct from 'object' then
    raise exception 'Review the figures before saving.' using errcode = '22023';
  end if;
  if p_name is null or length(btrim(p_name)) not between 1 and 120 then
    raise exception 'Name the offering, in up to 120 characters.' using errcode = '22023';
  end if;
  if p_currency is null or p_currency !~ '^[A-Z]{3}$' or p_currency_digits is null or p_currency_digits not between 0 and 4 then
    raise exception 'Choose the offering''s currency.' using errcode = '22023';
  end if;
  if p_components is null or jsonb_typeof(p_components) <> 'array' or jsonb_array_length(p_components) not between 1 and 60 then
    raise exception 'An offering has from 1 to 60 components.' using errcode = '22023';
  end if;

  if p_offering_id is null then
    insert into public.pricing_offerings (organization_id, name, current_revision, created_by)
    values (p_organization_id, btrim(p_name), 1, v_actor)
    returning * into v_offering;
    v_next := 1;
  else
    select * into v_offering from public.pricing_offerings o
     where o.organization_id = p_organization_id and o.id = p_offering_id
     for update;
    if v_offering.id is null then
      raise exception 'no such offering in this business' using errcode = '22023';
    end if;
    if p_expected_revision is distinct from v_offering.current_revision then
      raise exception 'This offering was saved elsewhere as revision %.', v_offering.current_revision
        using errcode = '40001', detail = 'pricing_offering_conflict', hint = v_offering.current_revision::text;
    end if;
    v_next := v_offering.current_revision + 1;
  end if;

  for v_raw in select value from jsonb_array_elements(p_components) loop
    v_component := app.pricing_offering_component(v_raw);
    if v_component ->> 'key' = any (v_keys) then
      raise exception 'Two components share a key.' using errcode = '22023';
    end if;
    v_keys := v_keys || (v_component ->> 'key');
    -- Catalog evidence, read in this business: what the component was planned from.
    if v_component ->> 'source' = 'catalog' then
      select i.id, i.name, i.pricing_model into v_item
        from public.price_book_items i
       where i.organization_id = p_organization_id and i.id = (v_raw ->> 'catalog_item_id')::uuid;
      if v_item.id is null then
        raise exception 'The catalog item for % is not in this business.', v_component ->> 'name' using errcode = '22023';
      end if;
      v_component := v_component || jsonb_build_object('catalog',
        jsonb_build_object('item_id', v_item.id, 'name', v_item.name, 'pricing_model', v_item.pricing_model, 'read_at', now()));
    else
      v_component := v_component || jsonb_build_object('catalog', null);
    end if;
    -- A referenced scenario revision supplies the one-time cost per unit.
    if v_raw -> 'scenario' is not null and jsonb_typeof(v_raw -> 'scenario') = 'object' then
      select s.id, s.name, r.revision, r.currency, (r.results ->> 'cost_minor')::numeric as cost_minor into v_scenario
        from public.pricing_scenario_revisions r
        join public.pricing_scenarios s on s.organization_id = r.organization_id and s.id = r.scenario_id
       where r.organization_id = p_organization_id
         and r.scenario_id = (v_raw -> 'scenario' ->> 'scenario_id')::uuid
         and r.revision = (v_raw -> 'scenario' ->> 'revision')::integer;
      if v_scenario.id is null then
        raise exception 'The pricing scenario revision for % is not in this business.', v_component ->> 'name' using errcode = '22023';
      end if;
      if v_scenario.currency <> p_currency then
        raise exception 'The pricing scenario for % is in %, not %.', v_component ->> 'name', v_scenario.currency, p_currency using errcode = '22023';
      end if;
      v_component := v_component || jsonb_build_object(
        'one_time_cost_minor', v_scenario.cost_minor,
        'scenario', jsonb_build_object('scenario_id', v_scenario.id, 'name', v_scenario.name, 'revision', v_scenario.revision, 'cost_minor', v_scenario.cost_minor));
    else
      v_component := v_component || jsonb_build_object('scenario', null);
    end if;
    v_components := v_components || jsonb_build_array(v_component);
  end loop;

  v_results := app.pricing_offering_results(v_components);
  if (p_reviewed ->> 'one_time_revenue_minor')::numeric is distinct from (v_results ->> 'one_time_revenue_minor')::numeric
     or (p_reviewed ->> 'one_time_cost_minor')::numeric is distinct from (v_results ->> 'one_time_cost_minor')::numeric
     or (p_reviewed ->> 'monthly_revenue_minor')::numeric is distinct from (v_results ->> 'monthly_revenue_minor')::numeric
     or (p_reviewed ->> 'monthly_cost_minor')::numeric is distinct from (v_results ->> 'monthly_cost_minor')::numeric then
    raise exception 'These figures changed since they were shown. Review them before saving.'
      using errcode = '40001', detail = 'pricing_offering_figures_changed';
  end if;

  insert into public.pricing_offering_revisions (organization_id, offering_id, revision, offering_name, currency, currency_digits,
    components, rationale, results, calculation_version, request_id, created_by)
  values (p_organization_id, v_offering.id, v_next, btrim(p_name), p_currency, p_currency_digits,
    v_components, nullif(btrim(coalesce(p_rationale, '')), ''), v_results, 1, p_request_id, v_actor);

  update public.pricing_offerings o
     set current_revision = v_next, name = btrim(p_name), updated_at = now()
   where o.organization_id = p_organization_id and o.id = v_offering.id;

  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'pricing_offering', v_offering.id,
          case when v_next = 1 then 'pricing_offering.created' else 'pricing_offering.revised' end,
          jsonb_build_object('revision', v_next));

  return query select v_offering.id, v_next;
end
$$;

revoke all on function public.save_pricing_offering(uuid, uuid, integer, uuid, text, text, integer, jsonb, text, jsonb) from public, anon, service_role;
grant execute on function public.save_pricing_offering(uuid, uuid, integer, uuid, text, text, integer, jsonb, text, jsonb) to authenticated;

comment on table public.pricing_offerings is 'Saved offerings in Finance → Planning: planned bundles of products and services, never commercial facts (ADR-074).';
comment on table public.pricing_offering_revisions is 'Immutable revisions of an offering, with results the database computed (calculation version 1).';
