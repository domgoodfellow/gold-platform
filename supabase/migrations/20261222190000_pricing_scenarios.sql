-- Saved Product pricing scenarios (Phase 2.1.6A, ADR-073).
--
-- A pricing scenario is an organization's named estimate of what one unit of a service costs to
-- deliver and what it should sell for. It is planning, never a commercial fact: saving one changes
-- no catalog price, quote, subscription, customer plan, entitlement, invoice, recorded-financials
-- report or AI access. The operator package drafts (`package_draft_scenarios`) are untouched.
--
-- Each save is an immutable revision holding what explains the decision when it was made: the
-- scenario's name and decision note at that moment, the priced unit, the currency and its decimal
-- places, the whole cost model, all three strategies, the chosen one, the zero-cost explanation, the
-- catalog evidence read at that moment and results the database computes itself (calculation
-- version 1). A client sends inputs and the figures it showed; the database computes the figures and
-- refuses the save when they differ from what was reviewed, so it never stores a figure nobody saw. A
-- historical revision never changes: restoring one copies it forward as a new revision. Saves are
-- atomic, refuse a stale expected revision, and a repeated request returns what the first one saved.
--
-- Saved scenarios hold an organization's costs and margins, so they are confidential beyond the
-- scratch calculator (owner decision, Phase 2.1.6A.1): reading, history and comparison need an active
-- membership, a pricing Feature (Price book or Quoting) and `cost.read`; every change needs those and
-- `price.manage`. The scratch calculator keeps its own rule (ADR-072) and reads none of this.

create table public.pricing_scenarios (
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  id               uuid not null default gen_random_uuid(),
  name             text not null check (length(btrim(name)) between 1 and 120),
  priced_unit      text not null check (length(btrim(priced_unit)) between 1 and 40),
  lifecycle        text not null default 'active' check (lifecycle in ('active', 'archived')),
  current_revision integer not null check (current_revision >= 1),
  decision_note    text check (decision_note is null or length(decision_note) <= 2000),
  created_by       uuid not null references auth.users(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  archived_at      timestamptz,
  archived_by      uuid references auth.users(id),
  primary key (organization_id, id),
  check ((lifecycle = 'archived') = (archived_at is not null))
);

-- The open list: most recently updated first, the identifier breaking ties so pages never overlap.
create index pricing_scenarios_listing on public.pricing_scenarios (organization_id, lifecycle, updated_at desc, id);

create table public.pricing_scenario_revisions (
  organization_id      uuid not null,
  scenario_id          uuid not null,
  revision             integer not null check (revision >= 1),
  -- The scenario's name and decision note as they were when this revision was saved.
  scenario_name        text not null check (length(btrim(scenario_name)) between 1 and 120),
  decision_note        text check (decision_note is null or length(decision_note) <= 2000),
  priced_unit          text not null check (length(btrim(priced_unit)) between 1 and 40),
  currency             text not null check (currency ~ '^[A-Z]{3}$'),
  -- Decimal places of `currency` when saved: how the minor units below read, whatever changes later.
  currency_digits      smallint not null check (currency_digits between 0 and 4),
  -- The cost model as entered, in minor units of `currency`; labor hours in thousandths.
  labor_hours_milli    bigint not null check (labor_hours_milli between 0 and 9007199254740991),
  labor_rate_minor     bigint not null check (labor_rate_minor between 0 and 9007199254740991),
  materials_minor      bigint not null check (materials_minor between 0 and 9007199254740991),
  supplier_minor       bigint not null check (supplier_minor between 0 and 9007199254740991),
  other_minor          bigint not null check (other_minor between 0 and 9007199254740991),
  conservative_bp      integer not null check (conservative_bp between 0 and 9999),
  balanced_bp          integer not null check (balanced_bp between 0 and 9999),
  premium_bp           integer not null check (premium_bp between 0 and 9999),
  selected_strategy    text not null check (selected_strategy in ('conservative', 'balanced', 'premium')),
  zero_cost_note       text check (zero_cost_note is null or length(zero_cost_note) <= 500),
  -- Catalog evidence as read when this revision was saved; nothing links back to change it.
  catalog_item_id      uuid,
  catalog_item_name    text,
  catalog_unit         text,
  catalog_amount_minor bigint,
  catalog_currency     text,
  catalog_read_at      timestamptz,
  -- A conversion used to compare across currencies. Calculation version 1 never converts.
  fx_rate              numeric,
  fx_source_date       date,
  rationale            text check (rationale is null or length(rationale) <= 2000),
  results              jsonb not null,
  calculation_version  integer not null check (calculation_version = 1),
  restored_from        integer,
  request_id           uuid not null,
  created_by           uuid not null references auth.users(id),
  created_at           timestamptz not null default now(),
  primary key (organization_id, scenario_id, revision),
  constraint pricing_scenario_revisions_request unique (organization_id, request_id),
  foreign key (organization_id, scenario_id) references public.pricing_scenarios(organization_id, id) on delete cascade,
  check ((fx_rate is null) = (fx_source_date is null)),
  check (fx_rate is null or fx_rate > 0),
  check ((catalog_item_id is null) = (catalog_read_at is null)),
  check (restored_from is null or restored_from < revision)
);

-- A revision is history: nothing rewrites it, whoever asks.
create function app.pricing_scenario_revision_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'a pricing scenario revision cannot be changed; save a new revision' using errcode = '55000';
end
$$;
revoke all on function app.pricing_scenario_revision_immutable() from public, anon, authenticated, service_role;

create trigger pricing_scenario_revisions_immutable before update on public.pricing_scenario_revisions
  for each row execute function app.pricing_scenario_revision_immutable();

alter table public.pricing_scenarios enable row level security;
alter table public.pricing_scenarios force row level security;
alter table public.pricing_scenario_revisions enable row level security;
alter table public.pricing_scenario_revisions force row level security;

-- Reading needs an active membership, `cost.read` and a pricing Feature. Whether a Feature is
-- available is answered by a definer function signed-in people may not call directly, so the check
-- is one definer function, as `app.expenses_allowed` is for expenses. It answers only about the
-- caller's own memberships and permissions; a suspended or removed member holds neither.
create function app.pricing_scenarios_readable(p_organization_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null
    and p_organization_id in (select app.current_tenant_ids())
    and app.has_capability(p_organization_id, 'cost.read')
    and (app.feature_available(p_organization_id, 'price_book')
         or app.feature_available(p_organization_id, 'quote_creation'))
$$;
revoke all on function app.pricing_scenarios_readable(uuid) from public, anon, authenticated, service_role;
grant execute on function app.pricing_scenarios_readable(uuid) to authenticated;

create policy pricing_scenarios_read on public.pricing_scenarios for select to authenticated using (
  organization_id in (select app.current_tenant_ids()) and app.pricing_scenarios_readable(organization_id)
);
create policy pricing_scenario_revisions_read on public.pricing_scenario_revisions for select to authenticated using (
  organization_id in (select app.current_tenant_ids()) and app.pricing_scenarios_readable(organization_id)
);

revoke all on public.pricing_scenarios, public.pricing_scenario_revisions from public, anon, authenticated, service_role;
grant select on public.pricing_scenarios, public.pricing_scenario_revisions to authenticated;

-- The calculation, version 1. Integer arithmetic only, matching `calculatePricingScenario`:
-- labor = hours × rate rounded half up once; cost = labor + materials + suppliers + other;
-- price = the lowest whole minor amount whose margin over cost meets the target (rounded up);
-- margin = profit ÷ price, truncated to four decimal places of a percent; no margin at price zero.
create function app.pricing_scenario_results(
  p_labor_hours_milli bigint, p_labor_rate_minor bigint, p_materials_minor bigint, p_supplier_minor bigint, p_other_minor bigint,
  p_margins_bp integer[], p_catalog_amount_minor bigint)
returns jsonb
language sql immutable set search_path = '' as $$
  with parts as (
    select div(p_labor_hours_milli::numeric * p_labor_rate_minor * 2 + 1000, 2000) as labor
  ), cost as (
    select labor, labor + p_materials_minor + p_supplier_minor + p_other_minor as cost from parts
  ), strategies as (
    select s.key, s.bp, c.cost,
           div(c.cost * 10000 + (10000 - s.bp) - 1, 10000 - s.bp) as price
      from cost c,
           (values ('conservative', p_margins_bp[1]), ('balanced', p_margins_bp[2]), ('premium', p_margins_bp[3])) as s(key, bp)
  )
  select jsonb_build_object(
    'labor_minor', (select labor from cost),
    'cost_minor', (select cost from cost),
    'strategies', (select jsonb_object_agg(key, jsonb_build_object(
        'margin_bp', bp,
        'price_minor', price,
        'profit_minor', price - cost,
        'margin_percent', case when price = 0 then null else round(div((price - cost) * 1000000, price) / 10000.0, 4) end,
        'catalog_difference_minor', case when p_catalog_amount_minor is null then null else price - p_catalog_amount_minor end))
      from strategies));
$$;
revoke all on function app.pricing_scenario_results(bigint, bigint, bigint, bigint, bigint, integer[], bigint) from public, anon, authenticated, service_role;

-- Who may change scenarios in a business: an active member with `price.manage` and `cost.read`, under
-- a pricing Feature. Raises rather than answers, so every command refuses the same way.
create function app.require_pricing_scenario_manager(p_organization_id uuid) returns uuid
language plpgsql stable set search_path = '' as $$
declare
  v_actor uuid := (select auth.uid());
begin
  if v_actor is null or p_organization_id is null
     or p_organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(p_organization_id, 'price.manage')
     or not app.has_capability(p_organization_id, 'cost.read') then
    raise exception 'you may not change pricing scenarios in this business' using errcode = '42501';
  end if;
  if not (app.feature_available(p_organization_id, 'price_book') or app.feature_available(p_organization_id, 'quote_creation')) then
    raise exception 'Product pricing is not part of this business''s plan'
      using errcode = '42501', detail = 'feature_unavailable';
  end if;
  return v_actor;
end
$$;
revoke all on function app.require_pricing_scenario_manager(uuid) from public, anon, authenticated, service_role;

-- Writes one revision from inputs, computing its results and reading its catalog evidence here.
-- Internal: the caller has checked who may save and holds the scenario row locked. `p_reviewed`
-- carries the figures the person was shown (cost, and each strategy's price and catalog difference);
-- when given, a revision whose computed figures differ from them is refused, so a save can never
-- store a figure nobody reviewed. A copy forward (restore, duplicate) passes none.
create function app.write_pricing_scenario_revision(
  p_organization_id uuid, p_scenario_id uuid, p_revision integer, p_actor uuid, p_request_id uuid,
  p_scenario_name text, p_decision_note text, p_priced_unit text, p_currency text, p_currency_digits integer,
  p_labor_hours_milli bigint, p_labor_rate_minor bigint, p_materials_minor bigint, p_supplier_minor bigint, p_other_minor bigint,
  p_margins_bp integer[], p_selected_strategy text, p_zero_cost_note text, p_catalog_item_id uuid, p_rationale text,
  p_restored_from integer,
  p_catalog jsonb default null,
  p_reviewed jsonb default null)
returns void
language plpgsql set search_path = '' as $$
declare
  v_note    text := nullif(btrim(coalesce(p_zero_cost_note, '')), '');
  v_cat_id       uuid;
  v_cat_name     text;
  v_cat_unit     text;
  v_cat_amount   bigint;
  v_cat_currency text;
  v_cat_read_at  timestamptz;
  v_cat_status   text;
  v_labor   numeric;
  v_results jsonb;
begin
  if p_request_id is null then
    raise exception 'a save needs its request identifier' using errcode = '22023';
  end if;
  if p_currency is null or p_currency !~ '^[A-Z]{3}$' or p_currency_digits is null or p_currency_digits not between 0 and 4 then
    raise exception 'Choose a supported currency.' using errcode = '22023';
  end if;
  if p_priced_unit is null or length(btrim(p_priced_unit)) not between 1 and 40 then
    raise exception 'Name what one estimate prices, in up to 40 characters.' using errcode = '22023';
  end if;
  if p_labor_hours_milli is null or p_labor_rate_minor is null or p_materials_minor is null or p_supplier_minor is null or p_other_minor is null
     or least(p_labor_hours_milli, p_labor_rate_minor, p_materials_minor, p_supplier_minor, p_other_minor) < 0
     or greatest(p_labor_hours_milli, p_labor_rate_minor, p_materials_minor, p_supplier_minor, p_other_minor) > 9007199254740991 then
    raise exception 'Every cost needs a known, non-negative amount before it is saved.' using errcode = '22023';
  end if;
  if p_margins_bp is null or array_length(p_margins_bp, 1) is distinct from 3
     or exists (select 1 from unnest(p_margins_bp) m where m is null or m < 0 or m > 9999) then
    raise exception 'Each strategy needs a target margin from 0 to less than 100%%.' using errcode = '22023';
  end if;
  if p_selected_strategy is null or p_selected_strategy not in ('conservative', 'balanced', 'premium') then
    raise exception 'Choose a strategy.' using errcode = '22023';
  end if;

  v_labor := div(p_labor_hours_milli::numeric * p_labor_rate_minor * 2 + 1000, 2000);
  if v_note is null and (v_labor = 0 or p_materials_minor = 0 or p_supplier_minor = 0 or p_other_minor = 0) then
    raise exception 'Explain each zero-cost assumption before saving.' using errcode = '22023';
  end if;
  if v_labor + p_materials_minor + p_supplier_minor + p_other_minor > 9007199254740991 then
    raise exception 'Total estimated cost exceeds the supported range.' using errcode = '22023';
  end if;

  -- Catalog evidence comes from the catalog itself, or from a revision being copied forward; never
  -- from the caller. New evidence is read only from a one-off item still in the catalog.
  if p_catalog is not null then
    v_cat_id := (p_catalog->>'item_id')::uuid;
    v_cat_name := p_catalog->>'name';
    v_cat_unit := p_catalog->>'unit';
    v_cat_amount := (p_catalog->>'amount_minor')::bigint;
    v_cat_currency := p_catalog->>'currency';
    v_cat_read_at := (p_catalog->>'read_at')::timestamptz;
  elsif p_catalog_item_id is not null then
    select i.id, i.name, i.unit, i.unit_amount_minor, i.currency, now(), i.sale_status
      into v_cat_id, v_cat_name, v_cat_unit, v_cat_amount, v_cat_currency, v_cat_read_at, v_cat_status
      from public.price_book_items i
     where i.organization_id = p_organization_id and i.id = p_catalog_item_id and i.pricing_model = 'unit';
    if v_cat_id is null then
      raise exception 'no such catalog item in this business' using errcode = '22023';
    end if;
    if v_cat_status = 'archived' or v_cat_amount is null or v_cat_currency is null then
      raise exception 'That catalog item is no longer sold. Compare with another item, or none.' using errcode = '22023';
    end if;
  end if;

  v_results := app.pricing_scenario_results(p_labor_hours_milli, p_labor_rate_minor, p_materials_minor, p_supplier_minor, p_other_minor,
    p_margins_bp, case when v_cat_id is not null and v_cat_currency = p_currency then v_cat_amount end);
  if exists (select 1 from jsonb_each(v_results->'strategies') s where (s.value->>'price_minor')::numeric > 9007199254740991) then
    raise exception 'Suggested price exceeds the supported range; reduce the target or costs.' using errcode = '22023';
  end if;
  if p_reviewed is not null and (
       (p_reviewed->>'cost_minor')::numeric is distinct from (v_results->>'cost_minor')::numeric
       or exists (select 1 from jsonb_each(v_results->'strategies') s
                   where (p_reviewed->'strategies'->s.key->>'price_minor')::numeric is distinct from (s.value->>'price_minor')::numeric
                      or (p_reviewed->'strategies'->s.key->>'catalog_difference_minor')::numeric is distinct from (s.value->>'catalog_difference_minor')::numeric)) then
    raise exception 'These figures changed since they were shown. Review them again before saving.'
      using errcode = '40001', detail = 'pricing_scenario_figures_changed';
  end if;

  insert into public.pricing_scenario_revisions (
    organization_id, scenario_id, revision, scenario_name, decision_note, priced_unit, currency, currency_digits,
    labor_hours_milli, labor_rate_minor, materials_minor, supplier_minor, other_minor,
    conservative_bp, balanced_bp, premium_bp, selected_strategy, zero_cost_note,
    catalog_item_id, catalog_item_name, catalog_unit, catalog_amount_minor, catalog_currency, catalog_read_at,
    rationale, results, calculation_version, restored_from, request_id, created_by)
  values (
    p_organization_id, p_scenario_id, p_revision, btrim(p_scenario_name), nullif(btrim(coalesce(p_decision_note, '')), ''), btrim(p_priced_unit), p_currency, p_currency_digits,
    p_labor_hours_milli, p_labor_rate_minor, p_materials_minor, p_supplier_minor, p_other_minor,
    p_margins_bp[1], p_margins_bp[2], p_margins_bp[3], p_selected_strategy, v_note,
    v_cat_id, v_cat_name, v_cat_unit, v_cat_amount, v_cat_currency, v_cat_read_at,
    nullif(btrim(coalesce(p_rationale, '')), ''), v_results, 1, p_restored_from, p_request_id, p_actor);
end
$$;
revoke all on function app.write_pricing_scenario_revision(uuid, uuid, integer, uuid, uuid, text, text, text, text, integer, bigint, bigint, bigint, bigint, bigint, integer[], text, text, uuid, text, integer, jsonb, jsonb)
  from public, anon, authenticated, service_role;

-- Creates a scenario (no scenario id) or saves its next revision. A stale expected revision is a
-- conflict naming the current one; the same request twice answers with what the first one saved.
-- `p_reviewed` is required: the figures the person saw, checked against what the database computes.
-- A revision compared with a catalog item carries that comparison forward as it was saved
-- (`p_catalog_from_revision`, the revision the edit started from) until a refresh reads the catalog
-- again, so a catalog change never enters a new revision unseen.
create function public.save_pricing_scenario(
  p_organization_id uuid, p_scenario_id uuid, p_expected_revision integer, p_request_id uuid,
  p_name text, p_priced_unit text, p_currency text, p_currency_digits integer,
  p_labor_hours_milli bigint, p_labor_rate_minor bigint, p_materials_minor bigint, p_supplier_minor bigint, p_other_minor bigint,
  p_margins_bp integer[], p_selected_strategy text, p_zero_cost_note text, p_catalog_item_id uuid, p_rationale text,
  p_reviewed jsonb, p_catalog_from_revision integer)
returns table (scenario_id uuid, revision integer)
language plpgsql security definer set search_path = '' as $$
declare
  v_actor    uuid := app.require_pricing_scenario_manager(p_organization_id);
  v_scenario public.pricing_scenarios;
  v_catalog  jsonb;
  v_id       uuid;
  v_next     integer;
begin
  select r.scenario_id, r.revision into v_id, v_next
    from public.pricing_scenario_revisions r
   where r.organization_id = p_organization_id and r.request_id = p_request_id;
  if v_id is not null then
    return query select v_id, v_next;
    return;
  end if;
  if p_reviewed is null or jsonb_typeof(p_reviewed) is distinct from 'object' then
    raise exception 'Review the figures before saving.' using errcode = '22023';
  end if;

  if p_scenario_id is null then
    if p_name is null or length(btrim(p_name)) not between 1 and 120 then
      raise exception 'Name the scenario, in up to 120 characters.' using errcode = '22023';
    end if;
    if p_priced_unit is null or length(btrim(p_priced_unit)) not between 1 and 40 then
      raise exception 'Name what one estimate prices, in up to 40 characters.' using errcode = '22023';
    end if;
    insert into public.pricing_scenarios (organization_id, name, priced_unit, current_revision, created_by)
    values (p_organization_id, btrim(p_name), btrim(p_priced_unit), 1, v_actor)
    returning * into v_scenario;
    v_next := 1;
  else
    select * into v_scenario from public.pricing_scenarios s
     where s.organization_id = p_organization_id and s.id = p_scenario_id
     for update;
    if v_scenario.id is null then
      raise exception 'no such pricing scenario in this business' using errcode = '22023';
    end if;
    if v_scenario.lifecycle = 'archived' then
      raise exception 'This scenario is archived. Restore it before saving.' using errcode = '55000';
    end if;
    if p_expected_revision is distinct from v_scenario.current_revision then
      raise exception 'This scenario was saved elsewhere as revision %.', v_scenario.current_revision
        using errcode = '40001', detail = 'pricing_scenario_conflict', hint = v_scenario.current_revision::text;
    end if;
    v_next := v_scenario.current_revision + 1;
  end if;

  if p_catalog_from_revision is not null then
    select jsonb_build_object('item_id', r.catalog_item_id, 'name', r.catalog_item_name, 'unit', r.catalog_unit,
             'amount_minor', r.catalog_amount_minor, 'currency', r.catalog_currency, 'read_at', r.catalog_read_at)
      into v_catalog
      from public.pricing_scenario_revisions r
     where r.organization_id = p_organization_id and r.scenario_id = v_scenario.id and r.revision = p_catalog_from_revision
       and p_scenario_id is not null and r.catalog_item_id = p_catalog_item_id;
    if v_catalog is null then
      raise exception 'that revision has no such catalog comparison' using errcode = '22023';
    end if;
  end if;

  perform app.write_pricing_scenario_revision(p_organization_id, v_scenario.id, v_next, v_actor, p_request_id,
    v_scenario.name, v_scenario.decision_note, coalesce(p_priced_unit, v_scenario.priced_unit), p_currency, p_currency_digits,
    p_labor_hours_milli, p_labor_rate_minor, p_materials_minor, p_supplier_minor, p_other_minor,
    p_margins_bp, p_selected_strategy, p_zero_cost_note, p_catalog_item_id, p_rationale, null, v_catalog, p_reviewed);

  update public.pricing_scenarios s
     set current_revision = v_next, priced_unit = btrim(coalesce(p_priced_unit, v_scenario.priced_unit)), updated_at = now()
   where s.organization_id = p_organization_id and s.id = v_scenario.id;

  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'pricing_scenario', v_scenario.id,
          case when v_next = 1 then 'pricing_scenario.created' else 'pricing_scenario.revised' end,
          jsonb_build_object('revision', v_next));

  return query select v_scenario.id, v_next;
end
$$;

-- Copies a past revision forward as the next one. History is never rewritten.
create function public.restore_pricing_scenario_revision(
  p_organization_id uuid, p_scenario_id uuid, p_revision integer, p_expected_revision integer, p_request_id uuid)
returns table (scenario_id uuid, revision integer)
language plpgsql security definer set search_path = '' as $$
declare
  v_actor    uuid := app.require_pricing_scenario_manager(p_organization_id);
  v_scenario public.pricing_scenarios;
  v_source   public.pricing_scenario_revisions;
  v_id       uuid;
  v_next     integer;
begin
  select r.scenario_id, r.revision into v_id, v_next
    from public.pricing_scenario_revisions r
   where r.organization_id = p_organization_id and r.request_id = p_request_id;
  if v_id is not null then
    return query select v_id, v_next;
    return;
  end if;

  select * into v_scenario from public.pricing_scenarios s
   where s.organization_id = p_organization_id and s.id = p_scenario_id
   for update;
  if v_scenario.id is null then
    raise exception 'no such pricing scenario in this business' using errcode = '22023';
  end if;
  if v_scenario.lifecycle = 'archived' then
    raise exception 'This scenario is archived. Restore it before saving.' using errcode = '55000';
  end if;
  if p_expected_revision is distinct from v_scenario.current_revision then
    raise exception 'This scenario was saved elsewhere as revision %.', v_scenario.current_revision
      using errcode = '40001', detail = 'pricing_scenario_conflict', hint = v_scenario.current_revision::text;
  end if;
  select * into v_source from public.pricing_scenario_revisions r
   where r.organization_id = p_organization_id and r.scenario_id = p_scenario_id and r.revision = p_revision;
  if v_source.revision is null then
    raise exception 'no such revision of this scenario' using errcode = '22023';
  end if;
  v_next := v_scenario.current_revision + 1;

  perform app.write_pricing_scenario_revision(p_organization_id, p_scenario_id, v_next, v_actor, p_request_id,
    v_scenario.name, v_scenario.decision_note, v_source.priced_unit, v_source.currency, v_source.currency_digits,
    v_source.labor_hours_milli, v_source.labor_rate_minor, v_source.materials_minor, v_source.supplier_minor, v_source.other_minor,
    array[v_source.conservative_bp, v_source.balanced_bp, v_source.premium_bp], v_source.selected_strategy, v_source.zero_cost_note,
    null, v_source.rationale, v_source.revision,
    case when v_source.catalog_item_id is null then null else jsonb_build_object(
      'item_id', v_source.catalog_item_id, 'name', v_source.catalog_item_name, 'unit', v_source.catalog_unit,
      'amount_minor', v_source.catalog_amount_minor, 'currency', v_source.catalog_currency, 'read_at', v_source.catalog_read_at) end,
    v_source.results);

  update public.pricing_scenarios s
     set current_revision = v_next, priced_unit = v_source.priced_unit, updated_at = now()
   where s.organization_id = p_organization_id and s.id = p_scenario_id;

  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'pricing_scenario', p_scenario_id, 'pricing_scenario.revision_restored',
          jsonb_build_object('revision', v_next, 'restored_from', p_revision));

  return query select p_scenario_id, v_next;
end
$$;

-- A new scenario whose first revision copies one revision of another (catalog evidence as it was).
create function public.duplicate_pricing_scenario(
  p_organization_id uuid, p_scenario_id uuid, p_revision integer, p_name text, p_request_id uuid)
returns table (scenario_id uuid, revision integer)
language plpgsql security definer set search_path = '' as $$
declare
  v_actor  uuid := app.require_pricing_scenario_manager(p_organization_id);
  v_source public.pricing_scenario_revisions;
  v_id     uuid;
  v_next   integer;
begin
  select r.scenario_id, r.revision into v_id, v_next
    from public.pricing_scenario_revisions r
   where r.organization_id = p_organization_id and r.request_id = p_request_id;
  if v_id is not null then
    return query select v_id, v_next;
    return;
  end if;
  if p_name is null or length(btrim(p_name)) not between 1 and 120 then
    raise exception 'Name the scenario, in up to 120 characters.' using errcode = '22023';
  end if;
  select * into v_source from public.pricing_scenario_revisions r
   where r.organization_id = p_organization_id and r.scenario_id = p_scenario_id and r.revision = p_revision;
  if v_source.revision is null then
    raise exception 'no such revision of this scenario' using errcode = '22023';
  end if;

  insert into public.pricing_scenarios (organization_id, name, priced_unit, current_revision, created_by)
  values (p_organization_id, btrim(p_name), v_source.priced_unit, 1, v_actor)
  returning id into v_id;

  perform app.write_pricing_scenario_revision(p_organization_id, v_id, 1, v_actor, p_request_id,
    p_name, null, v_source.priced_unit, v_source.currency, v_source.currency_digits,
    v_source.labor_hours_milli, v_source.labor_rate_minor, v_source.materials_minor, v_source.supplier_minor, v_source.other_minor,
    array[v_source.conservative_bp, v_source.balanced_bp, v_source.premium_bp], v_source.selected_strategy, v_source.zero_cost_note,
    null, v_source.rationale, null,
    case when v_source.catalog_item_id is null then null else jsonb_build_object(
      'item_id', v_source.catalog_item_id, 'name', v_source.catalog_item_name, 'unit', v_source.catalog_unit,
      'amount_minor', v_source.catalog_amount_minor, 'currency', v_source.catalog_currency, 'read_at', v_source.catalog_read_at) end,
    v_source.results);

  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'pricing_scenario', v_id, 'pricing_scenario.duplicated',
          jsonb_build_object('from_scenario', p_scenario_id, 'from_revision', p_revision));

  return query select v_id, 1;
end
$$;

-- Renames a scenario and sets its decision note. Neither changes a revision: each revision keeps the
-- name and note it was saved under, and the event keeps what they were before.
create function public.rename_pricing_scenario(p_organization_id uuid, p_scenario_id uuid, p_name text, p_decision_note text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_actor  uuid := app.require_pricing_scenario_manager(p_organization_id);
  v_before public.pricing_scenarios;
begin
  if p_name is null or length(btrim(p_name)) not between 1 and 120 then
    raise exception 'Name the scenario, in up to 120 characters.' using errcode = '22023';
  end if;
  if p_decision_note is not null and length(p_decision_note) > 2000 then
    raise exception 'Keep the decision note to 2,000 characters.' using errcode = '22023';
  end if;
  select * into v_before from public.pricing_scenarios s
   where s.organization_id = p_organization_id and s.id = p_scenario_id
   for update;
  if v_before.id is null then
    raise exception 'no such pricing scenario in this business' using errcode = '22023';
  end if;
  update public.pricing_scenarios s
     set name = btrim(p_name), decision_note = nullif(btrim(coalesce(p_decision_note, '')), ''), updated_at = now()
   where s.organization_id = p_organization_id and s.id = p_scenario_id;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'pricing_scenario', p_scenario_id, 'pricing_scenario.renamed',
          jsonb_build_object('name', btrim(p_name), 'previous_name', v_before.name,
                             'decision_note', nullif(btrim(coalesce(p_decision_note, '')), ''), 'previous_decision_note', v_before.decision_note));
end
$$;

-- Archives a scenario or brings it back. Archiving keeps every revision; it only leaves the open list.
create function public.set_pricing_scenario_archived(p_organization_id uuid, p_scenario_id uuid, p_archived boolean)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := app.require_pricing_scenario_manager(p_organization_id);
begin
  if p_archived is null then
    raise exception 'say whether to archive' using errcode = '22023';
  end if;
  update public.pricing_scenarios s
     set lifecycle = case when p_archived then 'archived' else 'active' end,
         archived_at = case when p_archived then coalesce(s.archived_at, now()) end,
         archived_by = case when p_archived then coalesce(s.archived_by, v_actor) end,
         updated_at = now()
   where s.organization_id = p_organization_id and s.id = p_scenario_id;
  if not found then
    raise exception 'no such pricing scenario in this business' using errcode = '22023';
  end if;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'pricing_scenario', p_scenario_id,
          case when p_archived then 'pricing_scenario.archived' else 'pricing_scenario.restored' end, '{}'::jsonb);
end
$$;

revoke all on function
  public.save_pricing_scenario(uuid, uuid, integer, uuid, text, text, text, integer, bigint, bigint, bigint, bigint, bigint, integer[], text, text, uuid, text, jsonb, integer),
  public.restore_pricing_scenario_revision(uuid, uuid, integer, integer, uuid),
  public.duplicate_pricing_scenario(uuid, uuid, integer, text, uuid),
  public.rename_pricing_scenario(uuid, uuid, text, text),
  public.set_pricing_scenario_archived(uuid, uuid, boolean)
  from public, anon, service_role;
grant execute on function
  public.save_pricing_scenario(uuid, uuid, integer, uuid, text, text, text, integer, bigint, bigint, bigint, bigint, bigint, integer[], text, text, uuid, text, jsonb, integer),
  public.restore_pricing_scenario_revision(uuid, uuid, integer, integer, uuid),
  public.duplicate_pricing_scenario(uuid, uuid, integer, text, uuid),
  public.rename_pricing_scenario(uuid, uuid, text, text),
  public.set_pricing_scenario_archived(uuid, uuid, boolean)
  to authenticated;

comment on table public.pricing_scenarios is 'Saved Product pricing scenarios: planning estimates, never commercial facts (ADR-073).';
comment on table public.pricing_scenario_revisions is 'Immutable revisions of a pricing scenario, with results the database computed (calculation version 1).';
