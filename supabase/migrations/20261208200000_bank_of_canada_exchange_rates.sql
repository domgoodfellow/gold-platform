-- Bank of Canada daily exchange rates, recorded in the one rate table there is.
--
-- **`platform_fx_rates` stays the only place a rate lives.** It was created as "one effective-dated
-- conversion rate and its source" and nothing has ever written to it. This adds the first writer:
-- the Bank of Canada's published daily rate of a currency against the Canadian dollar, as the Bank
-- states it (`FXUSDCAD` is how many Canadian dollars one US dollar buys). An inverse or a cross rate
-- is never stored; whoever converts derives it, and says which published rate it used.
--
-- **Only the runtime that asked the Bank may record what the Bank said.** A function a staff JWT
-- could call, that staff member could call from a browser console with any number in it. So the
-- writer is granted to `exchange_rate_importer` alone, a machine role holding no table grant, for
-- which `apps/api` mints a 60-second token after it has fetched the rate itself. The same role reads
-- the latest published rate back, so `apps/api` can tell a fresh rate from one that is due for
-- another look without widening `platform_fx_rates`' own read policy (`cost.read`).
--
-- **A published rate is a dated fact.** It takes effect at the start of its observation date in
-- Toronto, where the Bank publishes, and the previous open rate for the pair ends there. Recording
-- the same date twice changes nothing.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'exchange_rate_importer') then
    create role exchange_rate_importer nologin noinherit;
  end if;
end
$$;

grant exchange_rate_importer to authenticator;
grant usage on schema public to exchange_rate_importer;

-- The exchange-rate importer's own auth.users row. No email, no password: the only way to act as it
-- is to hold the JWT secret.
insert into auth.users (id)
values ('00000000-0000-4000-8000-0000000000d1')
on conflict (id) do nothing;

create function public.latest_published_exchange_rate(p_base text, p_quote text)
returns table (
  base_currency  text,
  quote_currency text,
  rate           numeric,
  observed_on    date,
  source         text,
  imported_at    timestamptz
)
language sql
stable
security definer
set search_path = ''
as $fn$
  select f.base_currency,
         f.quote_currency,
         f.rate,
         (f.effective_from at time zone 'America/Toronto')::date,
         f.source,
         f.imported_at
    from public.platform_fx_rates f
   where f.base_currency = upper(btrim(p_base))
     and f.quote_currency = upper(btrim(p_quote))
     and f.source = 'Bank of Canada FX' || upper(btrim(p_base)) || upper(btrim(p_quote))
   order by f.effective_from desc
   limit 1
$fn$;

comment on function public.latest_published_exchange_rate(text, text) is
  'The latest Bank of Canada rate recorded for a pair, for exchange_rate_importer alone.';

revoke all on function public.latest_published_exchange_rate(text, text) from public, anon, authenticated;
grant execute on function public.latest_published_exchange_rate(text, text) to exchange_rate_importer;

create function public.record_published_exchange_rate(
  p_base        text,
  p_rate        numeric,
  p_observed_on date
)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_base   text := upper(btrim(coalesce(p_base, '')));
  v_from   timestamptz;
  v_next   timestamptz;
  v_source text;
begin
  if v_base !~ '^[A-Z]{3}$' or v_base = 'CAD' then
    raise exception 'A Bank of Canada rate is one currency against the Canadian dollar.' using errcode = '22023';
  end if;
  if p_rate is null or p_rate <= 0 then
    raise exception 'A rate is a positive number.' using errcode = '22023';
  end if;
  if p_observed_on is null or p_observed_on > (now() at time zone 'America/Toronto')::date then
    raise exception 'A published rate has an observation date that has already begun.' using errcode = '22023';
  end if;

  v_from := p_observed_on::timestamp at time zone 'America/Toronto';
  v_source := 'Bank of Canada FX' || v_base || 'CAD';

  -- A later observation recorded first bounds this one.
  select min(f.effective_from) into v_next
    from public.platform_fx_rates f
   where f.base_currency = v_base and f.quote_currency = 'CAD' and f.source = v_source and f.effective_from > v_from;

  insert into public.platform_fx_rates (base_currency, quote_currency, rate, effective_from, effective_to, source, recorded_by)
  values (v_base, 'CAD', p_rate, v_from, v_next, v_source, auth.uid())
  on conflict (base_currency, quote_currency, effective_from) do nothing;

  update public.platform_fx_rates f
     set effective_to = v_from
   where f.base_currency = v_base
     and f.quote_currency = 'CAD'
     and f.source = v_source
     and f.effective_from < v_from
     and (f.effective_to is null or f.effective_to > v_from);
end;
$fn$;

comment on function public.record_published_exchange_rate(text, numeric, date) is
  'Records one Bank of Canada daily rate (currency per CAD) fetched by apps/api. Granted to exchange_rate_importer alone.';

revoke all on function public.record_published_exchange_rate(text, numeric, date) from public, anon, authenticated;
grant execute on function public.record_published_exchange_rate(text, numeric, date) to exchange_rate_importer;
