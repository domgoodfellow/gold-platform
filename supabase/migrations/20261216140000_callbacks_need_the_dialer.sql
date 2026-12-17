-- Callbacks belong to the Dialer, and the database now says so (ADR-066, owner work order
-- "GildOps — Callback foundation finalization", 2026-12-16). Until now only the application
-- refused callback work in a business without the Dialer; a member holding the permissions could
-- still schedule, change or work a callback by calling the database directly.
--
-- 1. `app.feature_available`: whether one catalogue Feature is available to a business, by the
--    rule of the authoritative resolver (`organizationResolvedFeatureStates` and
--    `availableFeatureKeys` in apps/web): implemented; entitled by the current Plan and Add-ons
--    when the business holds a base Plan, otherwise by the legacy wanted-and-paid term of the
--    module the Feature maps to; and not switched off by the business. Not permission, and not
--    granted to any signed-in role: it is asked only from inside the definer functions below.
--    `app.module_entitled` answers per module and cannot be used here, because the Dialer's module
--    (`reception`) also carries Tasks and Pipeline, so a business with Tasks alone would pass.
-- 2. `app.dialer_available`: the Dialer is open when any of its calling Features is available,
--    the same Features the Dialer's navigation area names (`AREAS`, segment `calls`, in
--    apps/web/lib/navigation/workspaces.ts). No plan name, no subscription state and no separate
--    callback entitlement.
-- 3. `callback_requires_dialer` on `crm_tasks`: a signed-in caller cannot create or change a
--    callback (a Call task that names its call) in a business without the Dialer, whichever path
--    they take: `schedule_callback`, `remove_from_call_list`, `link_call_customer` moving a
--    callback, `create_contact_for_call`, or a plain update through the task policies. Ordinary
--    tasks are not callbacks and are untouched. Work with no signed-in person behind it (carrier
--    ingestion, finalization, reconciliation, migrations) is not a member using the Dialer and is
--    not refused. Nothing is changed or removed when access is lost, so restoring it restores
--    the callbacks as they were.
-- 4. `record_call_attempt` refuses an attempt at a callback, and `dismiss_call_follow_up` refuses
--    No further action, in a business without the Dialer; both write calls, not tasks.
--
-- Refusals are permission errors (42501) worded for a person: "Callbacks need the Dialer, which
-- this business does not have."

-- 1. One Feature, the resolver's way.
create function app.feature_available(p_organization_id uuid, p_feature_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $fn$
  select exists (
    select 1 from public.platform_catalog_features f
     where f.key = p_feature_key
       and f.implementation_state = 'available'
       and not exists (
             select 1 from public.organization_feature_activation_overrides o
              where o.organization_id = p_organization_id and o.feature_id = f.id)
       and case
             when exists (
                    select 1 from public.organization_plan_assignments a
                     where a.organization_id = p_organization_id and a.plan_kind = 'plan'
                       and a.period_start <= current_date and a.period_end > current_date)
             then exists (
                    select 1 from public.organization_plan_assignments a
                     where a.organization_id = p_organization_id
                       and a.period_start <= current_date and a.period_end > current_date
                       and coalesce(app.plan_grants_feature(a.plan_id, f.id), false))
             else exists (
                    select 1 from public.platform_catalog_runtime_mappings rm
                     where rm.feature_id = f.id and rm.mapping_kind = 'module_key'
                       and rm.mapping_value in (select public.usable_modules(p_organization_id)))
           end
  )
$fn$;
comment on function app.feature_available(uuid, text) is
  'Whether a catalogue Feature is available to an organization: implemented, entitled (current Plan and Add-ons, else the legacy wanted-and-paid module it maps to) and not switched off. The authoritative resolver''s rule for one Feature. Not permission. Not granted to any signed-in role.';
revoke all on function app.feature_available(uuid, text) from public, anon, authenticated;

-- 2. The Dialer.
create function app.dialer_available(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $fn$
  select exists (
    select 1 from unnest(array['inbound_calling', 'outbound_calling', 'recording', 'call_dispositions']) k(key)
     where app.feature_available(p_organization_id, k.key)
  )
$fn$;
comment on function app.dialer_available(uuid) is
  'Whether an organization has the Dialer: any of the calling Features its navigation area names is available. Callbacks need it. Not permission. Not granted to any signed-in role.';
revoke all on function app.dialer_available(uuid) from public, anon, authenticated;

-- 3. Every write to a callback.
create function app.callback_requires_dialer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  -- No signed-in person: carrier ingestion, finalization, reconciliation and migrations.
  if (select auth.uid()) is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.callback_of_call_id is null then
      return new;
    end if;
  elsif (old.callback_of_call_id is null and new.callback_of_call_id is null) or new is not distinct from old then
    return new;
  end if;
  if not app.dialer_available(new.organization_id) then
    raise exception 'Callbacks need the Dialer, which this business does not have.' using errcode = '42501';
  end if;
  return new;
end
$fn$;
revoke all on function app.callback_requires_dialer() from public, anon, authenticated;

create trigger callback_requires_dialer
  before insert or update on public.crm_tasks
  for each row execute function app.callback_requires_dialer();

-- 4. An attempt at a callback, and No further action.
create or replace function public.record_call_attempt(p_organization_id uuid, p_call_id uuid, p_task_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null
     or p_organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(p_organization_id, 'call.place') then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  -- Only the member's own business is asked, so this says nothing about anyone else's tasks.
  if exists (select 1 from public.crm_tasks t
              where t.organization_id = p_organization_id and t.id = p_task_id and t.callback_of_call_id is not null)
     and not app.dialer_available(p_organization_id) then
    raise exception 'Callbacks need the Dialer, which this business does not have.' using errcode = '42501';
  end if;
  update public.calls c set call_task_id = p_task_id
   where c.organization_id = p_organization_id and c.id = p_call_id and c.direction = 'outbound'
     and c.created_by = (select auth.uid()) and c.call_task_id is null
     and exists (
       select 1 from public.crm_tasks t
         left join public.calls origin on origin.organization_id = t.organization_id and origin.id = t.callback_of_call_id
         left join public.contacts k on k.organization_id = t.organization_id and k.id = t.customer_id
        where t.organization_id = p_organization_id and t.id = p_task_id and t.status = 'open' and t.kind = 'call'
          and app.normalize_phone(c.to_number) in (
                app.call_return_number(origin.direction, origin.from_number, origin.to_number),
                app.normalize_phone(k.phone)));
  if not found then
    raise exception 'This call list entry is closed, or this is not its number. Choose it again from the call list.' using errcode = '42501';
  end if;
end $$;

create or replace function public.dismiss_call_follow_up(p_organization_id uuid, p_call_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null
     or p_organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(p_organization_id, 'call.place') then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  if not app.dialer_available(p_organization_id) then
    raise exception 'Callbacks need the Dialer, which this business does not have.' using errcode = '42501';
  end if;
  if exists (select 1 from public.crm_tasks t
              where t.organization_id = p_organization_id and t.callback_of_call_id = p_call_id and t.status = 'open') then
    raise exception 'This call has a callback scheduled. Complete or cancel it instead.' using errcode = '55000';
  end if;
  update public.calls set follow_up_dismissed_at = now(), follow_up_dismissed_by = v_actor
   where organization_id = p_organization_id and id = p_call_id and direction = 'inbound'
     and status in ('no_answer', 'busy', 'failed') and follow_up_dismissed_at is null;
  if not found then
    raise exception 'That call is not a missed call waiting for review.' using errcode = 'P0002';
  end if;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'call', p_call_id, 'call.follow_up_dismissed', '{}'::jsonb);
end $$;
