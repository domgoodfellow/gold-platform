-- Saved forecasts in Finance → Planning (Phase 2.1.7, ADR-077).
--
-- A forecast is one set of assumptions (what is sold, leads, the share won, the share who leave, hours
-- and costs) followed for twelve months. It is planning, never a commercial fact: saving one changes no
-- lead, job, catalog price, subscription, invoice or expense.
--
-- Revisions follow saved offerings (ADR-074): each save is an immutable revision holding every
-- assumption as entered and results the database computes itself (calculation version 1). The client
-- sends the figures it showed; a save whose computed figures differ is refused.
--
-- Offered to the business that holds Package economics (GildOps' own plan). Reading needs `cost.read`;
-- saving also needs `price.manage`.

create table public.pricing_forecasts (
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  id               uuid not null default gen_random_uuid(),
  name             text not null check (length(btrim(name)) between 1 and 120),
  current_revision integer not null check (current_revision >= 1),
  created_by       uuid not null references auth.users(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  primary key (organization_id, id)
);
create index pricing_forecasts_listing on public.pricing_forecasts (organization_id, updated_at desc, id);

create table public.pricing_forecast_revisions (
  organization_id     uuid not null,
  forecast_id         uuid not null,
  revision            integer not null check (revision >= 1),
  forecast_name       text not null check (length(btrim(forecast_name)) between 1 and 120),
  currency            text not null check (currency ~ '^[A-Z]{3}$'),
  currency_digits     smallint not null check (currency_digits between 0 and 4),
  -- Every assumption as entered, normalized by `app.pricing_forecast_assumptions`, with the offering it started from.
  assumptions         jsonb not null check (jsonb_typeof(assumptions) = 'object'),
  rationale           text check (rationale is null or length(rationale) <= 2000),
  results             jsonb not null,
  calculation_version integer not null check (calculation_version = 1),
  request_id          uuid not null,
  created_by          uuid not null references auth.users(id),
  created_at          timestamptz not null default now(),
  primary key (organization_id, forecast_id, revision),
  constraint pricing_forecast_revisions_request unique (organization_id, request_id),
  foreign key (organization_id, forecast_id) references public.pricing_forecasts(organization_id, id) on delete cascade
);

create function app.pricing_forecast_revision_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'a forecast revision cannot be changed; save a new revision' using errcode = '55000';
end
$$;
revoke all on function app.pricing_forecast_revision_immutable() from public, anon, authenticated, service_role;
create trigger pricing_forecast_revisions_immutable before update on public.pricing_forecast_revisions
  for each row execute function app.pricing_forecast_revision_immutable();

create function app.pricing_forecasts_readable(p_organization_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null
    and p_organization_id in (select app.current_tenant_ids())
    and app.has_capability(p_organization_id, 'cost.read')
    and app.feature_available(p_organization_id, 'package_economics')
$$;
revoke all on function app.pricing_forecasts_readable(uuid) from public, anon, authenticated, service_role;
grant execute on function app.pricing_forecasts_readable(uuid) to authenticated;

alter table public.pricing_forecasts enable row level security;
alter table public.pricing_forecasts force row level security;
alter table public.pricing_forecast_revisions enable row level security;
alter table public.pricing_forecast_revisions force row level security;
create policy pricing_forecasts_read on public.pricing_forecasts for select to authenticated using (
  organization_id in (select app.current_tenant_ids()) and app.pricing_forecasts_readable(organization_id)
);
create policy pricing_forecast_revisions_read on public.pricing_forecast_revisions for select to authenticated using (
  organization_id in (select app.current_tenant_ids()) and app.pricing_forecasts_readable(organization_id)
);
revoke all on public.pricing_forecasts, public.pricing_forecast_revisions from public, anon, authenticated, service_role;
grant select on public.pricing_forecasts, public.pricing_forecast_revisions to authenticated;

-- The assumptions as stored. Amounts are minor units, shares are basis points (12.5% is 1,250) and hours
-- are hundredths of an hour. A price, a cost or hours left out is unknown (null), never read as zero.
create function app.pricing_forecast_assumptions(p jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  v_max    constant numeric := 9007199254740991;
  v_out    jsonb := '{}'::jsonb;
  v_rule   record;
  v_value  numeric;
  v_niche  text := btrim(coalesce(p ->> 'niche', ''));
  v_prices jsonb := '[]'::jsonb;
  c        jsonb;
begin
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'A forecast is a set of assumptions.' using errcode = '22023';
  end if;
  for v_rule in select * from (values
      ('starting_customers', true, 1000000::numeric), ('leads', true, 1000000), ('win_bp', true, 10000), ('leave_bp', true, 10000),
      ('one_time_price_minor', false, v_max), ('monthly_price_minor', false, v_max),
      ('one_time_cost_minor', false, v_max), ('monthly_cost_minor', false, v_max),
      ('marketing_minor', false, v_max), ('fixed_minor', false, v_max),
      ('setup_hours', false, 10000000), ('monthly_hours', false, 10000000), ('available_hours', false, 1000000000)) as r(key, required, most) loop
    if p -> v_rule.key is null or jsonb_typeof(p -> v_rule.key) = 'null' then
      if v_rule.required then
        raise exception 'Enter customers today, leads, the share won and the share who leave.' using errcode = '22023';
      end if;
      v_out := v_out || jsonb_build_object(v_rule.key, null);
      continue;
    end if;
    if jsonb_typeof(p -> v_rule.key) is distinct from 'number' then
      raise exception 'An assumption is not a number.' using errcode = '22023';
    end if;
    v_value := (p ->> v_rule.key)::numeric;
    if v_value < 0 or v_value > v_rule.most or v_value <> trunc(v_value) then
      raise exception 'An assumption is out of range.' using errcode = '22023';
    end if;
    v_out := v_out || jsonb_build_object(v_rule.key, v_value);
  end loop;
  if v_out ->> 'one_time_price_minor' is null and v_out ->> 'monthly_price_minor' is null then
    raise exception 'Enter a one-time price or a monthly price.' using errcode = '22023';
  end if;
  if length(v_niche) > 120 then
    raise exception 'Name the niche in up to 120 characters.' using errcode = '22023';
  end if;
  if p -> 'competitors' is not null and jsonb_typeof(p -> 'competitors') <> 'null' then
    if jsonb_typeof(p -> 'competitors') <> 'array' or jsonb_array_length(p -> 'competitors') > 12 then
      raise exception 'A forecast compares up to 12 prices.' using errcode = '22023';
    end if;
    for c in select value from jsonb_array_elements(p -> 'competitors') loop
      if jsonb_typeof(c) is distinct from 'object' or length(btrim(coalesce(c ->> 'name', ''))) not between 1 and 120
         or length(btrim(coalesce(c ->> 'source', ''))) > 500 or jsonb_typeof(c -> 'price_minor') is distinct from 'number'
         or (c ->> 'price_minor')::numeric not between 0 and v_max or (c ->> 'price_minor')::numeric <> trunc((c ->> 'price_minor')::numeric) then
        raise exception 'Give each competitor a name and a monthly price.' using errcode = '22023';
      end if;
      v_prices := v_prices || jsonb_build_array(jsonb_build_object('name', btrim(c ->> 'name'),
        'price_minor', (c ->> 'price_minor')::numeric, 'source', nullif(btrim(coalesce(c ->> 'source', '')), '')));
    end loop;
  end if;
  return v_out || jsonb_build_object('niche', nullif(v_niche, ''), 'competitors', v_prices);
end
$$;
revoke all on function app.pricing_forecast_assumptions(jsonb) from public, anon, authenticated, service_role;

-- The calculation, version 1, matching `calculateForecast`. Customers are ten-thousandths of a customer,
-- so a share of a lead is carried from month to month and never rounded away. Each month:
--   new       = leads × share won
--   left      = customers at the start × share who leave (rounded half up)
--   customers = start − left + new: who is billed this month
--   recurring = customers × monthly price;  one-time = new × one-time price
--   direct    = customers × monthly cost + new × one-time cost
--   costs     = direct + marketing + fixed;  profit = recurring + one-time − costs
--   hours     = new × setup hours + customers × monthly hours
-- Every product is rounded half up once. A priced part without its cost, or no marketing or fixed amount,
-- leaves profit unknown and is counted, never read as zero.
create function app.pricing_forecast_results(a jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  v_max        constant numeric := 9007199254740991;
  v_new        numeric := (a ->> 'leads')::numeric * (a ->> 'win_bp')::numeric;
  v_leave      numeric := (a ->> 'leave_bp')::numeric;
  v_customers  numeric := (a ->> 'starting_customers')::numeric * 10000;
  v_marketing  numeric := coalesce((a ->> 'marketing_minor')::numeric, 0);
  v_fixed      numeric := coalesce((a ->> 'fixed_minor')::numeric, 0);
  v_missing    integer := (a ->> 'one_time_price_minor' is not null and a ->> 'one_time_cost_minor' is null)::integer
                        + (a ->> 'monthly_price_minor' is not null and a ->> 'monthly_cost_minor' is null)::integer
                        + (a ->> 'marketing_minor' is null)::integer + (a ->> 'fixed_minor' is null)::integer;
  v_hours_known boolean := a ->> 'setup_hours' is not null and a ->> 'monthly_hours' is not null;
  v_left       numeric;
  v_recurring  numeric;
  v_one_time   numeric;
  v_direct     numeric;
  v_costs      numeric;
  v_hours      numeric;
  v_months     jsonb := '[]'::jsonb;
  t_recurring  numeric := 0;
  t_one_time   numeric := 0;
  t_costs      numeric := 0;
  v_first      integer;
  v_over       integer;
begin
  for m in 1..12 loop
    v_left := div(v_customers * v_leave * 2 + 10000, 20000);
    v_customers := v_customers - v_left + v_new;
    v_recurring := div(v_customers * coalesce((a ->> 'monthly_price_minor')::numeric, 0) * 2 + 10000, 20000);
    v_one_time := div(v_new * coalesce((a ->> 'one_time_price_minor')::numeric, 0) * 2 + 10000, 20000);
    v_direct := div(v_customers * coalesce((a ->> 'monthly_cost_minor')::numeric, 0) * 2 + 10000, 20000)
              + div(v_new * coalesce((a ->> 'one_time_cost_minor')::numeric, 0) * 2 + 10000, 20000);
    v_costs := v_direct + v_marketing + v_fixed;
    v_hours := case when v_hours_known then div((v_new * (a ->> 'setup_hours')::numeric + v_customers * (a ->> 'monthly_hours')::numeric) * 2 + 10000, 20000) end;
    t_recurring := t_recurring + v_recurring;
    t_one_time := t_one_time + v_one_time;
    t_costs := t_costs + v_costs;
    if v_missing = 0 and v_first is null and v_recurring + v_one_time > v_costs then v_first := m; end if;
    if v_over is null and v_hours > (a ->> 'available_hours')::numeric then v_over := m; end if;
    v_months := v_months || jsonb_build_array(jsonb_build_object(
      'month', m, 'new', v_new, 'left', v_left, 'customers', v_customers, 'recurring_minor', v_recurring, 'one_time_minor', v_one_time,
      'direct_minor', v_direct, 'costs_minor', v_costs,
      'profit_minor', case when v_missing = 0 then v_recurring + v_one_time - v_costs end, 'hours', v_hours));
  end loop;
  if greatest(t_recurring + t_one_time, t_costs, v_customers) > v_max then
    raise exception 'These amounts are too large to calculate.' using errcode = '22003';
  end if;
  return jsonb_build_object(
    'months', v_months, 'missing_costs', v_missing,
    'customers', v_customers, 'recurring_minor', v_recurring,
    'year_revenue_minor', t_recurring + t_one_time, 'year_recurring_minor', t_recurring, 'year_one_time_minor', t_one_time,
    'year_costs_minor', t_costs,
    'year_profit_minor', case when v_missing = 0 then t_recurring + t_one_time - t_costs end,
    'cost_to_win_minor', case when a ->> 'marketing_minor' is not null and v_new > 0 then div(v_marketing * 10000 * 2 + v_new, v_new * 2) end,
    'first_profitable_month', v_first, 'first_month_over_hours', v_over);
end
$$;
revoke all on function app.pricing_forecast_results(jsonb) from public, anon, authenticated, service_role;

-- Creates a forecast (no forecast id) or saves its next revision. A stale expected revision is a conflict
-- naming the current one; the same request twice answers with what the first one saved. The offering a
-- forecast started from is read here, in this business: the assumptions keep what the person entered, and
-- the revision keeps which offering revision they came from and its figures at that time.
create function public.save_pricing_forecast(
  p_organization_id uuid, p_forecast_id uuid, p_expected_revision integer, p_request_id uuid,
  p_name text, p_currency text, p_currency_digits integer, p_assumptions jsonb, p_rationale text, p_reviewed jsonb)
returns table (forecast_id uuid, revision integer)
language plpgsql security definer set search_path = '' as $$
declare
  v_actor       uuid := (select auth.uid());
  v_forecast    public.pricing_forecasts;
  v_id          uuid;
  v_next        integer;
  v_assumptions jsonb;
  v_offering    record;
  v_results     jsonb;
  v_key         text;
begin
  if v_actor is null or p_organization_id is null
     or p_organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(p_organization_id, 'price.manage')
     or not app.has_capability(p_organization_id, 'cost.read') then
    raise exception 'you may not change forecasts in this business' using errcode = '42501';
  end if;
  if not app.feature_available(p_organization_id, 'package_economics') then
    raise exception 'Forecasts are not part of this business''s plan' using errcode = '42501', detail = 'feature_unavailable';
  end if;

  select r.forecast_id, r.revision into v_id, v_next
    from public.pricing_forecast_revisions r
   where r.organization_id = p_organization_id and r.request_id = p_request_id;
  if v_id is not null then
    return query select v_id, v_next;
    return;
  end if;
  if p_reviewed is null or jsonb_typeof(p_reviewed) is distinct from 'object' then
    raise exception 'Review the figures before saving.' using errcode = '22023';
  end if;
  if p_name is null or length(btrim(p_name)) not between 1 and 120 then
    raise exception 'Name the forecast, in up to 120 characters.' using errcode = '22023';
  end if;
  if p_currency is null or p_currency !~ '^[A-Z]{3}$' or p_currency_digits is null or p_currency_digits not between 0 and 4 then
    raise exception 'Choose the forecast''s currency.' using errcode = '22023';
  end if;

  v_assumptions := app.pricing_forecast_assumptions(p_assumptions);
  if p_assumptions -> 'offering' is not null and jsonb_typeof(p_assumptions -> 'offering') = 'object' then
    select r.offering_id, r.offering_name, r.revision, r.currency, r.results into v_offering
      from public.pricing_offering_revisions r
     where r.organization_id = p_organization_id
       and r.offering_id = (p_assumptions -> 'offering' ->> 'offering_id')::uuid
       and r.revision = (p_assumptions -> 'offering' ->> 'revision')::integer;
    if v_offering.offering_id is null then
      raise exception 'That offering revision is not in this business.' using errcode = '22023';
    end if;
    if v_offering.currency <> p_currency then
      raise exception 'That offering is in %, not %.', v_offering.currency, p_currency using errcode = '22023';
    end if;
    v_assumptions := v_assumptions || jsonb_build_object('offering', jsonb_build_object(
      'offering_id', v_offering.offering_id, 'revision', v_offering.revision, 'name', v_offering.offering_name,
      'one_time_price_minor', v_offering.results -> 'one_time_revenue_minor', 'monthly_price_minor', v_offering.results -> 'monthly_revenue_minor',
      'one_time_cost_minor', v_offering.results -> 'one_time_cost_minor', 'monthly_cost_minor', v_offering.results -> 'monthly_cost_minor'));
  else
    v_assumptions := v_assumptions || jsonb_build_object('offering', null);
  end if;

  v_results := app.pricing_forecast_results(v_assumptions);
  foreach v_key in array array['customers', 'recurring_minor', 'year_revenue_minor', 'year_costs_minor', 'year_profit_minor'] loop
    if (p_reviewed ->> v_key)::numeric is distinct from (v_results ->> v_key)::numeric then
      raise exception 'These figures changed since they were shown. Review them before saving.'
        using errcode = '40001', detail = 'pricing_forecast_figures_changed';
    end if;
  end loop;

  if p_forecast_id is null then
    insert into public.pricing_forecasts (organization_id, name, current_revision, created_by)
    values (p_organization_id, btrim(p_name), 1, v_actor)
    returning * into v_forecast;
    v_next := 1;
  else
    select * into v_forecast from public.pricing_forecasts f
     where f.organization_id = p_organization_id and f.id = p_forecast_id
     for update;
    if v_forecast.id is null then
      raise exception 'no such forecast in this business' using errcode = '22023';
    end if;
    if p_expected_revision is distinct from v_forecast.current_revision then
      raise exception 'This forecast was saved elsewhere as revision %.', v_forecast.current_revision
        using errcode = '40001', detail = 'pricing_forecast_conflict', hint = v_forecast.current_revision::text;
    end if;
    v_next := v_forecast.current_revision + 1;
  end if;

  insert into public.pricing_forecast_revisions (organization_id, forecast_id, revision, forecast_name, currency, currency_digits,
    assumptions, rationale, results, calculation_version, request_id, created_by)
  values (p_organization_id, v_forecast.id, v_next, btrim(p_name), p_currency, p_currency_digits,
    v_assumptions, nullif(btrim(coalesce(p_rationale, '')), ''), v_results, 1, p_request_id, v_actor);
  update public.pricing_forecasts f
     set current_revision = v_next, name = btrim(p_name), updated_at = now()
   where f.organization_id = p_organization_id and f.id = v_forecast.id;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'pricing_forecast', v_forecast.id,
          case when v_next = 1 then 'pricing_forecast.created' else 'pricing_forecast.revised' end,
          jsonb_build_object('revision', v_next));
  return query select v_forecast.id, v_next;
end
$$;
revoke all on function public.save_pricing_forecast(uuid, uuid, integer, uuid, text, text, integer, jsonb, text, jsonb) from public, anon, service_role;
grant execute on function public.save_pricing_forecast(uuid, uuid, integer, uuid, text, text, integer, jsonb, text, jsonb) to authenticated;

comment on table public.pricing_forecasts is 'Saved forecasts in Finance → Planning: assumptions followed for twelve months, never commercial facts (ADR-077).';
comment on table public.pricing_forecast_revisions is 'Immutable revisions of a forecast, with results the database computed (calculation version 1).';
