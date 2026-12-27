-- A supplier cost can be removed from a unit of usage (roadmap 2.1.6C).
--
-- `set_meter_cost_model_component` adds and changes one; nothing took one away, so a cost added by
-- mistake stayed in every package estimate. The cost model is a planning mapping and nothing
-- references it: usage already recorded keeps its own cost components (`usage_cost_components`).

create function public.remove_meter_cost_model_component(p_meter_id text, p_component_key text)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
begin
  perform app.require_platform_seller('cost.manage');
  delete from public.platform_meter_cost_model_components
   where meter_id = p_meter_id and component_key = p_component_key;
  if not found then
    raise exception 'that cost is no longer here' using errcode = 'P0002';
  end if;
end $function$;

revoke all on function public.remove_meter_cost_model_component(text, text) from public, anon;
grant execute on function public.remove_meter_cost_model_component(text, text) to authenticated;
