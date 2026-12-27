-- The cost written on a usage record uses a rate for the whole unit, never a part of it.
--
-- `app.provider_rate_at` took the newest approved rate of a meter whatever service it was for. A
-- meter can now have several (a call minute is an outbound minute, a browser minute and conference
-- minutes), so recording a conference price made it the recorded price of a whole call. It also
-- ignored `effective_to`.
--
-- A rate recorded for the meter itself (its service has the meter's own key) comes first. Without
-- one, a rate is used only when the meter has a single service in force; with several, no one of
-- them is the cost of the unit, so the usage is recorded as not costed and its parts carry the
-- cost (`usage_cost_components`, which already match by service, region and direction).

create or replace function app.provider_rate_at(p_provider_key text, p_meter_id text, p_at timestamptz default now())
returns table (id uuid, unit_amount_micros bigint, currency text)
language sql stable security definer set search_path to ''
as $function$
  with in_force as (
    select r.id, r.unit_amount_micros, r.currency, r.cost_meter_key, r.effective_from
      from public.platform_provider_rates r
     where r.provider_key = p_provider_key
       and r.meter_id = p_meter_id
       and r.approval_state = 'approved'
       and r.effective_from <= p_at
       and (r.effective_to is null or r.effective_to > p_at)
  )
  select f.id, f.unit_amount_micros, f.currency
    from in_force f
   where f.cost_meter_key = p_meter_id
      or (select count(distinct s.cost_meter_key) from in_force s) = 1
   order by (f.cost_meter_key = p_meter_id) desc, f.effective_from desc
   limit 1;
$function$;
