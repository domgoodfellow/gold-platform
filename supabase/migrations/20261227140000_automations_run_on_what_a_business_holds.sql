-- Automations and public booking run on what a business holds, and only real changes start a rule (ADR-078).
--
-- Both used to ask whether an `organization_modules` row existed. A Plan never writes that row, so a
-- business entitled by its Plan had rules that never ran and a booking page that never opened, while a
-- business that had lost access, or switched the feature off, kept both. They now ask the resolvers
-- everything else asks. One migration, because the rules that would otherwise wake up are held in the
-- same transaction that changes the answer.

-- ---------------------------------------------------------------------------------------------------
-- 1. Whether a business may use something right now
-- ---------------------------------------------------------------------------------------------------

-- The database's reading of `resolveServiceAccess` (apps/web/lib/domain/platform-billing/service-access.ts):
-- the same table, held to it by tests/integration/database/automation-commercial-access.test.ts. The
-- application asks before it opens a page; work with nobody present has to be asked about here.
-- The database does not know which billing environment a deployment uses, so a live subscription, where
-- there is one, is the one that counts.
create function app.service_access_permitted(p_organization_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  with plan as (
    select p.billable
      from public.organization_plan_assignments a
      join public.platform_plans p on p.id = a.plan_id
     where a.organization_id = p_organization_id and a.plan_kind = 'plan'
       and a.period_start <= current_date and a.period_end > current_date
     order by a.period_start desc
     limit 1
  ), held as (
    select s.status
      from public.organization_platform_subscriptions s
     where s.organization_id = p_organization_id
       and (s.environment = 'live' or not exists (
             select 1 from public.organization_platform_subscriptions l
              where l.organization_id = p_organization_id and l.environment = 'live'))
  )
  select not coalesce((select billable from plan), false)
      or exists (select 1 from held where status in ('active', 'trialing'))
      or (exists (select 1 from public.organizations o where o.id = p_organization_id and o.operational_state = 'setup')
          and not exists (select 1 from held where status not in ('incomplete', 'incomplete_expired')))
$$;
revoke all on function app.service_access_permitted(uuid) from public;

-- Held, built, not switched off by the business (`app.feature_available`), and in service.
create function app.feature_operational(p_organization_id uuid, p_feature_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.feature_available(p_organization_id, p_feature_key)
     and app.service_access_permitted(p_organization_id)
$$;
revoke all on function app.feature_operational(uuid, text) from public;

create function app.feature_switched_off(p_organization_id uuid, p_feature_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.organization_feature_activation_overrides o
      join public.platform_catalog_features f on f.id = o.feature_id
     where o.organization_id = p_organization_id and f.key = p_feature_key)
$$;
revoke all on function app.feature_switched_off(uuid, text) from public;

create function app.automation_action_feature(p_action_kind text, p_channel text)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_action_kind = 'notify' and p_channel = 'email' then 'email_action'
    when p_action_kind = 'notify' then 'sms_action'
    when p_action_kind = 'create_work_item' then 'create_work_action'
    when p_action_kind in ('change_status', 'shift_schedule') then 'update_work_action'
  end
$$;
revoke all on function app.automation_action_feature(text, text) from public;

-- `rule_authoring` is the Feature a business holds Automations by, under a Plan and under the older
-- per-module terms alike. A trigger or a step is asked only whether the business switched it off:
-- most have no older mapping and one that runs is still catalogued as planned.
create function app.automation_permitted(p_organization_id uuid, p_trigger_kind text default null)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.feature_operational(p_organization_id, 'rule_authoring')
     and not app.feature_switched_off(p_organization_id, case p_trigger_kind
           when 'event' then 'domain_event_trigger'
           when 'schedule' then 'schedule_trigger'
           when 'external_reading' then 'external_condition_trigger'
           when 'counter_threshold' then 'counter_trigger' end)
$$;
revoke all on function app.automation_permitted(uuid, text) from public;

-- ---------------------------------------------------------------------------------------------------
-- 2. Rules that never ran are held for their owner
-- ---------------------------------------------------------------------------------------------------

alter table public.automation_rules
  add column held_for_review_at timestamptz,
  add constraint automation_rules_held_is_off check (held_for_review_at is null or not enabled);
comment on column public.automation_rules.held_for_review_at is
  'Switched off by GildOps, not by the business: this rule was on but could not run before 20261227140000. Cleared when someone switches it on.';

create function app.release_held_automation_rule()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.enabled then new.held_for_review_at := null; end if;
  return new;
end $$;
revoke all on function app.release_held_automation_rule() from public;
create trigger automation_rules_release_hold before update of enabled on public.automation_rules
  for each row execute function app.release_held_automation_rule();

-- Judged by the check the engine made until now, never by whether a run was recorded: with no
-- `organization_modules` row the engine passed over every rule the business had. One whose business
-- could not run it today either is held too, since it would otherwise start the day access is bought.
-- A rule that was running is left alone; where its business no longer holds Automations it now waits.
with held as (
  update public.automation_rules r
     set enabled = false, held_for_review_at = now()
   where r.enabled
     and not exists (select 1 from public.organization_modules m
                      where m.organization_id = r.organization_id and m.module_key = 'automations')
  returning r.id
)
-- Counting starts afresh when the owner switches one on.
delete from public.automation_counter_marks m using held where m.rule_id = held.id;

-- ---------------------------------------------------------------------------------------------------
-- 3. Only a real change to Work starts an event rule
-- ---------------------------------------------------------------------------------------------------

-- What a rule may start from; the same six `automation_rules_trigger_event_action_check` admits.
create function app.automation_event_actions()
returns text[] language sql immutable set search_path = '' as $$
  select array['work_item.created', 'work_item.booked', 'work_item.status_changed',
               'work_item.scheduled', 'work_item.unscheduled', 'work_item.updated']
$$;
revoke all on function app.automation_event_actions() from public;
grant execute on function app.automation_event_actions() to authenticated;

-- A member may still record ordinary activity as themselves. These six are written by the operation
-- they describe and by nothing else: a rule acts with the business's authority, so a member who could
-- write one by hand could start work their role does not allow.
drop policy events_insert on public.events;
create policy events_insert on public.events for insert to authenticated
  with check (
    organization_id in (select app.current_tenant_ids())
    and actor_id = (select auth.uid())
    and action <> all (app.automation_event_actions())
  );

-- The writer those operations use. Not in an exposed schema, so no API caller can reach it. The actor
-- is the signed-in person unless a rule is running, and a rule's own name goes on whatever it writes.
create function app.record_work_item_event(
  p_organization_id uuid, p_work_item_id uuid, p_actor uuid, p_action text, p_payload jsonb
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_rule uuid := app.acting_automation();
begin
  if not (p_action = any (app.automation_event_actions())) then
    raise exception 'record_work_item_event does not write %', p_action using errcode = '22023';
  end if;
  if v_rule is null and p_actor is distinct from (select auth.uid()) then
    raise exception 'an event names the person who made the change' using errcode = '42501';
  end if;
  if not exists (select 1 from public.work_items w where w.organization_id = p_organization_id and w.id = p_work_item_id) then
    raise exception 'no such work item in this organization' using errcode = '42501';
  end if;

  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, p_actor, 'work_item', p_work_item_id, p_action,
    p_payload || case when v_rule is null then '{}'::jsonb else jsonb_build_object(
      'automation_rule_id', v_rule,
      'automation_rule_name', (select r.name from public.automation_rules r where r.id = v_rule)) end);
end $$;
revoke all on function app.record_work_item_event(uuid, uuid, uuid, text, jsonb) from public;
grant execute on function app.record_work_item_event(uuid, uuid, uuid, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 4. One operation each, for a person and for a rule
-- ---------------------------------------------------------------------------------------------------
-- None of these is SECURITY DEFINER. Called for a person they run as that person, so every policy and
-- capability check still decides; called by the engine they run as the engine. The lifecycle, the diary
-- and the custom fields are guarded by the table's own triggers and constraints for both.

create function app.copy_work_type_checklist(p_organization_id uuid, p_work_item_id uuid, p_type_id uuid, p_actor uuid)
returns integer language plpgsql set search_path = '' as $$
declare
  v_steps integer;
begin
  -- Position and label as they are now; nothing links back, so editing the type cannot reach this job (I8).
  insert into public.work_item_checklist_items (organization_id, work_item_id, label, position, created_by)
  select t.organization_id, p_work_item_id, t.label, t.position, p_actor
    from public.work_item_type_checklist_items t
   where t.organization_id = p_organization_id and t.type_id = p_type_id
   order by t.position;
  get diagnostics v_steps = row_count;
  return v_steps;
end $$;
revoke all on function app.copy_work_type_checklist(uuid, uuid, uuid, uuid) from public;
grant execute on function app.copy_work_type_checklist(uuid, uuid, uuid, uuid) to authenticated;

create function app.write_work_item(
  p_organization_id uuid, p_title text, p_status_id uuid, p_customer_id uuid, p_location_id uuid,
  p_resource_ids uuid[], p_asset_id uuid, p_custom jsonb, p_actor uuid
) returns uuid language plpgsql set search_path = '' as $$
declare
  v_type  uuid;
  v_id    uuid;
  v_steps integer;
begin
  -- For a person this read is their own: another tenant's status comes back null, exactly as one that
  -- does not exist at all does.
  select s.type_id into v_type
    from public.work_item_statuses s
   where s.id = p_status_id and s.organization_id = p_organization_id;
  if v_type is null then
    raise exception 'no such work item status in this organization' using errcode = '23503';
  end if;

  insert into public.work_items
    (organization_id, type_id, title, status_id, customer_id, location_id, asset_id, custom, created_by)
  values
    (p_organization_id, v_type, p_title, p_status_id, p_customer_id, p_location_id,
     p_asset_id, coalesce(p_custom, '{}'::jsonb), p_actor)
  returning id into v_id;

  -- Who is on it, from the start. Allowed to the creator for exactly this job and this
  -- transaction (`app.creating_work_item`); anyone changing it later needs `work_item.schedule`.
  if p_resource_ids is not null and cardinality(p_resource_ids) > 0 then
    perform set_config('app.creating_work_item', v_id::text, true);
    perform app.reconcile_work_item_resources(p_organization_id, v_id, p_resource_ids);
    perform set_config('app.creating_work_item', '', true);
  end if;

  v_steps := app.copy_work_type_checklist(p_organization_id, v_id, v_type, p_actor);

  perform app.record_work_item_event(p_organization_id, v_id, p_actor, 'work_item.created',
    jsonb_build_object(
      'title', p_title,
      'type_id', v_type,
      'status_id', p_status_id,
      'customer_id', p_customer_id,
      'resource_ids', to_jsonb(coalesce(p_resource_ids, '{}'::uuid[])),
      'asset_id', p_asset_id,
      'checklist_items', v_steps));
  return v_id;
end $$;
revoke all on function app.write_work_item(uuid, text, uuid, uuid, uuid, uuid[], uuid, jsonb, uuid) from public;
grant execute on function app.write_work_item(uuid, text, uuid, uuid, uuid, uuid[], uuid, jsonb, uuid) to authenticated;

create function app.move_work_item(p_work_item_id uuid, p_status_id uuid, p_actor uuid)
returns void language plpgsql set search_path = '' as $$
declare
  v_org  uuid;
  v_from uuid;
begin
  -- Read first: the event needs the status being left, and no `update ... returning` hands it back.
  select w.organization_id, w.status_id into v_org, v_from
    from public.work_items w where w.id = p_work_item_id;
  if v_org is null then
    raise exception 'no such work item, or you may not move it' using errcode = '42501';
  end if;

  -- Refused rather than ignored: the caller and the database disagree about where the item is.
  if v_from = p_status_id then
    raise exception 'work item % is already in status %', p_work_item_id, p_status_id using errcode = '23514';
  end if;

  -- Whether this move is allowed lives in work_items_update and app.check_status_transition. A row a
  -- policy refuses is not an error but nothing at all, so `returning` is what tells the two apart.
  update public.work_items set status_id = p_status_id where id = p_work_item_id
  returning organization_id into v_org;
  if v_org is null then
    raise exception 'you may not move work item %', p_work_item_id using errcode = '42501';
  end if;

  perform app.record_work_item_event(v_org, p_work_item_id, p_actor, 'work_item.status_changed',
    jsonb_build_object('from_status_id', v_from, 'to_status_id', p_status_id));
end $$;
revoke all on function app.move_work_item(uuid, uuid, uuid) from public;
grant execute on function app.move_work_item(uuid, uuid, uuid) to authenticated;

create function app.set_work_item_window(
  p_work_item_id uuid, p_resource_ids uuid[], p_starts_at timestamptz, p_ends_at timestamptz,
  p_actor uuid, p_detail jsonb default '{}'::jsonb
) returns void language plpgsql set search_path = '' as $$
declare
  v_org uuid;
  v_ids uuid[];
begin
  if p_starts_at is null or p_ends_at is null then
    raise exception 'a scheduled window needs both a start and an end' using errcode = '23514';
  end if;
  if p_ends_at <= p_starts_at then
    raise exception 'a scheduled window must end after it starts' using errcode = '23514';
  end if;

  -- Half-open, always. The window moves first: its assignments follow it through
  -- `app.sync_assignment_occupies`, so everyone already on the job is tested against the new time.
  update public.work_items set scheduled_during = tstzrange(p_starts_at, p_ends_at, '[)')
   where id = p_work_item_id
  returning organization_id into v_org;
  if v_org is null then
    raise exception 'no such work item, or you may not schedule it' using errcode = '42501';
  end if;

  -- Null leaves who is on the job alone; an empty list clears it.
  if p_resource_ids is not null then
    perform app.reconcile_work_item_resources(v_org, p_work_item_id, p_resource_ids);
  end if;
  select coalesce(array_agg(a.resource_id order by a.resource_id), '{}'::uuid[]) into v_ids
    from public.work_item_resource_assignments a
   where a.organization_id = v_org and a.work_item_id = p_work_item_id;

  perform app.record_work_item_event(v_org, p_work_item_id, p_actor, 'work_item.scheduled',
    p_detail || jsonb_build_object('resource_ids', to_jsonb(v_ids), 'starts_at', p_starts_at, 'ends_at', p_ends_at));
end $$;
revoke all on function app.set_work_item_window(uuid, uuid[], timestamptz, timestamptz, uuid, jsonb) from public;
grant execute on function app.set_work_item_window(uuid, uuid[], timestamptz, timestamptz, uuid, jsonb) to authenticated;

create or replace function public.create_work_item(
  p_organization_id uuid, p_title text, p_status_id uuid, p_customer_id uuid, p_location_id uuid,
  p_resource_ids uuid[], p_asset_id uuid, p_custom jsonb
) returns uuid language plpgsql set search_path = '' as $$
declare
  v_actor uuid := (select auth.uid());
begin
  if v_actor is null then
    raise exception 'create_work_item requires an authenticated caller' using errcode = '42501';
  end if;
  return app.write_work_item(p_organization_id, p_title, p_status_id, p_customer_id, p_location_id,
                             p_resource_ids, p_asset_id, p_custom, v_actor);
end $$;

create or replace function public.change_work_item_status(p_work_item_id uuid, p_status_id uuid)
returns void language plpgsql set search_path = '' as $$
declare
  v_actor uuid := (select auth.uid());
begin
  if v_actor is null then
    raise exception 'change_work_item_status requires an authenticated caller' using errcode = '42501';
  end if;
  perform app.move_work_item(p_work_item_id, p_status_id, v_actor);
end $$;

create or replace function public.schedule_work_item(
  p_work_item_id uuid, p_resource_ids uuid[], p_starts_at timestamptz, p_ends_at timestamptz
) returns void language plpgsql set search_path = '' as $$
declare
  v_actor uuid := (select auth.uid());
begin
  if v_actor is null then
    raise exception 'schedule_work_item requires an authenticated caller' using errcode = '42501';
  end if;
  perform app.set_work_item_window(p_work_item_id, p_resource_ids, p_starts_at, p_ends_at, v_actor);
end $$;

-- These two have no rule action, so only their event writer changes.
create or replace function public.unschedule_work_item(p_work_item_id uuid)
returns void language plpgsql set search_path = '' as $$
declare
  v_actor uuid := (select auth.uid());
  v_org   uuid;
begin
  if v_actor is null then
    raise exception 'unschedule_work_item requires an authenticated caller' using errcode = '42501';
  end if;
  update public.work_items set scheduled_during = null where id = p_work_item_id
  returning organization_id into v_org;
  if v_org is null then
    raise exception 'no such work item, or you may not schedule it' using errcode = '42501';
  end if;
  perform app.record_work_item_event(v_org, p_work_item_id, v_actor, 'work_item.unscheduled', '{}'::jsonb);
end $$;

create or replace function public.update_work_item(
  p_id uuid, p_title text, p_customer_id uuid, p_location_id uuid, p_asset_id uuid, p_custom jsonb
) returns void language plpgsql set search_path = '' as $$
declare
  v_actor uuid := (select auth.uid());
  v_org   uuid;
begin
  if v_actor is null then
    raise exception 'update_work_item requires an authenticated caller' using errcode = '42501';
  end if;

  -- One statement, so the custom-field trigger, the per-column capability trigger and the four
  -- composite references all judge the same row version. Nulling a reference is a real edit, so
  -- these are passed straight through rather than coalesced to the old value.
  update public.work_items
     set title = p_title, customer_id = p_customer_id, location_id = p_location_id,
         asset_id = p_asset_id, custom = p_custom
   where id = p_id
  returning organization_id into v_org;
  if v_org is null then
    raise exception 'no such work item, or you may not change it' using errcode = '42501';
  end if;
  perform app.record_work_item_event(v_org, p_id, v_actor, 'work_item.updated',
    jsonb_build_object('title', p_title, 'customer_id', p_customer_id,
                       'location_id', p_location_id, 'asset_id', p_asset_id));
end $$;

-- ---------------------------------------------------------------------------------------------------
-- 5. The engine
-- ---------------------------------------------------------------------------------------------------

create or replace function app.run_automation(p_rule_id uuid, p_subject_type text, p_subject_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c_actor constant uuid := '00000000-0000-4000-8000-0000000000a2';
  v_rule      public.automation_rules;
  v_action    public.automation_actions;
  v_item      public.work_items;
  v_template  public.message_templates;
  v_recipient text;
  v_sender    uuid;
  v_asset     public.assets;
  v_new       uuid;
  v_acted     boolean := false;
begin
  select * into v_rule from public.automation_rules where id = p_rule_id;
  if v_rule.id is null or not v_rule.enabled then
    return false;
  end if;

  -- Decided here, whichever trigger called: the one place every rule passes through.
  if not app.automation_permitted(v_rule.organization_id, v_rule.trigger_kind) then
    return false;
  end if;

  if p_subject_type = 'work_item' then
    select * into v_item
      from public.work_items
     where id = p_subject_id and organization_id = v_rule.organization_id;
    if v_item.id is null then
      return false;
    end if;
    if not app.automation_conditions_hold(v_rule.id, v_item) then
      return false;
    end if;
  elsif p_subject_type = 'asset' then
    select * into v_asset
      from public.assets
     where id = p_subject_id and organization_id = v_rule.organization_id;
    if v_asset.id is null then
      return false;
    end if;
  else
    return false;
  end if;

  perform set_config('app.automation_rule_id', v_rule.id::text, true);

  for v_action in
    select * from public.automation_actions
     where rule_id = v_rule.id
     order by position, created_at
  loop
    if app.feature_switched_off(v_rule.organization_id, app.automation_action_feature(v_action.action_kind, v_action.channel)) then
      raise exception 'this business has switched off the feature this step uses';
    end if;

    if v_action.action_kind = 'create_work_item' then
      -- **The job is titled with the rule's name**, which is the business's own sentence about
      -- why this work exists -- "Service the compressor every five hundred hours". There is
      -- deliberately no separate title field: a second place to write the same thing is a second
      -- place for it to go stale, and the platform has no title of its own to offer.
      perform app.write_work_item(
        v_rule.organization_id, v_rule.name, v_action.status_id, null, null, null,
        case when p_subject_type = 'asset' then v_asset.id else v_item.asset_id end,
        null, c_actor);

      v_acted := true;

    elsif v_action.action_kind = 'run_tool' then
      -- **Queued here, run by the integration runtime.** A rule fires inside a write, or on the clock with
      -- nobody present; an outside call belongs in neither. Asking twice for one subject asks once.
      v_new := null;
      with ins as (
        insert into public.integration_action_queue
          (organization_id, rule_id, action_id, grant_id, subject_type, subject_id, arguments)
        values
          (v_rule.organization_id, v_rule.id, v_action.id, v_action.grant_id, p_subject_type, p_subject_id,
           v_action.tool_arguments)
        on conflict (organization_id, action_id, subject_type, subject_id) do nothing
        returning id
      )
      select id into v_new from ins;
      IF v_new IS NOT NULL then
        v_acted := true;
      end if;

    elsif p_subject_type <> 'work_item' then
      -- Every other action edits a job that already exists, and this rule is about an asset.
      -- Skipped rather than raised: a rule carrying both kinds of action is a reasonable thing
      -- for a business to write.
      continue;

    elsif v_action.action_kind = 'change_status' then
      if v_item.status_id is distinct from v_action.status_id then
        perform app.move_work_item(v_item.id, v_action.status_id, c_actor);
        select * into v_item from public.work_items where id = v_item.id;
        v_acted := true;
      end if;

    elsif v_action.action_kind = 'shift_schedule' then
      if v_item.scheduled_during is null then
        raise exception 'this job is not in the diary, so there is nothing to move';
      end if;

      -- Who is on the job is left alone, so each of them is tested against the new time.
      perform app.set_work_item_window(
        v_item.id, null,
        lower(v_item.scheduled_during) + make_interval(mins => v_action.shift_minutes),
        upper(v_item.scheduled_during) + make_interval(mins => v_action.shift_minutes),
        c_actor, jsonb_build_object('shift_minutes', v_action.shift_minutes));

      select * into v_item from public.work_items where id = v_item.id;
      v_acted := true;

    elsif v_action.action_kind = 'notify' then
      select * into v_template
        from public.message_templates where id = v_action.template_id;

      if v_template.id is null then
        raise exception 'the template this rule writes from is no longer here';
      end if;

      if v_action.channel = 'email' then
        select nullif(btrim(c.email), '') into v_recipient
          from public.contacts c where c.id = v_item.customer_id;
      else
        select nullif(btrim(c.phone), '') into v_recipient
          from public.contacts c where c.id = v_item.customer_id;
      end if;

      if v_recipient is null then
        raise exception
          'this job has nobody to write to; add a condition so the rule only runs when it does';
      end if;

      -- Changed (Phase 3A): an email names the business's own resolved sender, or the rule fails
      -- here with the reason (recorded by the caller as a failed run; the triggering write stands).
      v_sender := null;
      if v_action.channel = 'email' then
        begin
          select s.email_identity_id into v_sender from app.organization_email_sender(v_rule.organization_id) s;
        exception when sqlstate '58000' then
          -- The platform's account is unavailable right now: queue it on the business's own
          -- default sender anyway; the claim re-resolves it before anything is sent.
          select e.default_email_identity_id into v_sender from public.organization_email_sending e where e.organization_id = v_rule.organization_id;
        end;
      end if;

      begin
        insert into public.message_deliveries
          (organization_id, rule_id, rule_name, subject_type, subject_id, channel, recipient,
           subject_line, body, email_identity_id)
        values (
          v_rule.organization_id, v_rule.id, v_rule.name, 'work_item', v_item.id,
          v_action.channel, v_recipient,
          app.resolve_message_template(v_template.subject, v_item),
          app.resolve_message_template(v_template.body, v_item),
          v_sender
        );

        insert into public.events
          (organization_id, actor_id, entity_type, entity_id, action, payload)
        values (
          v_rule.organization_id,
          c_actor,
          'work_item',
          v_item.id,
          'work_item.message_queued',
          jsonb_build_object(
            'channel', v_action.channel,
            'automation_rule_id', v_rule.id,
            'automation_rule_name', v_rule.name
          )
        );

        v_acted := true;
      exception when unique_violation then
        null;
      end;
    end if;
  end loop;

  perform set_config('app.automation_rule_id', '', true);

  return v_acted;
end;
$function$;

create or replace function app.fire_event_automations()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_rule public.automation_rules;
begin
  -- An automation may not trigger an automation. The event this trigger is looking at was
  -- written by a rule, and following it would make a cycle indistinguishable from a feature.
  if app.acting_automation() is not null then
    return null;
  end if;

  -- Most events have no rule waiting on them; only one that does is worth resolving access for.
  if not exists (
    select 1 from public.automation_rules r
     where r.organization_id = new.organization_id and r.enabled
       and r.trigger_kind = 'event' and r.trigger_event_action = new.action
  ) or not app.automation_permitted(new.organization_id, 'event') then
    return null;
  end if;

  for v_rule in
    select * from public.automation_rules r
     where r.organization_id = new.organization_id
       and r.enabled
       and r.trigger_kind = 'event'
       and r.trigger_event_action = new.action
     order by r.created_at
  loop
    begin
      if app.run_automation(v_rule.id, new.entity_type, new.entity_id) then
        insert into public.automation_runs
          (organization_id, rule_id, rule_name, trigger_kind, subject_type, subject_id, outcome)
        values
          (new.organization_id, v_rule.id, v_rule.name, 'event', new.entity_type, new.entity_id,
           'done');
      end if;
    exception when others then
      -- The savepoint has already rolled back whatever the action half-did. The setting it may
      -- have left behind goes with it, so the next rule in this loop starts clean.
      insert into public.automation_runs
        (organization_id, rule_id, rule_name, trigger_kind, subject_type, subject_id, outcome,
         detail)
      values
        (new.organization_id, v_rule.id, v_rule.name, 'event', new.entity_type, new.entity_id,
         'failed', sqlerrm);
    end;
  end loop;

  return null;
end;
$function$;

create or replace function app.fire_counter_automations()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_rule public.automation_rules;
  v_mark public.automation_counter_marks;
begin
  if app.acting_automation() is not null then
    return null;
  end if;

  if not exists (
    select 1 from public.automation_rules r
     where r.organization_id = new.organization_id and r.enabled
       and r.trigger_kind = 'counter_threshold' and r.trigger_unit = new.unit
  ) then
    return null;
  end if;

  -- While the business may not run automations its machines keep counting. The marks follow, so the
  -- intervals that passed in the meantime are not all raised at once when access returns.
  if not app.automation_permitted(new.organization_id, 'counter_threshold') then
    update public.automation_counter_marks m
       set last_value = case when new.value < m.last_value then new.value
                             else m.last_value + floor((new.value - m.last_value) / r.trigger_counter_step) * r.trigger_counter_step end,
           updated_at = now()
      from public.automation_rules r
     where m.organization_id = new.organization_id and m.asset_id = new.asset_id
       and r.organization_id = m.organization_id and r.id = m.rule_id and r.enabled
       and r.trigger_kind = 'counter_threshold' and r.trigger_unit = new.unit;
    return null;
  end if;

  for v_rule in
    select * from public.automation_rules r
     where r.organization_id = new.organization_id
       and r.enabled
       and r.trigger_kind = 'counter_threshold'
       -- Compared, never converted. A rule counting hours takes no notice of a reading in
       -- kilometres, which is the same refusal the weather rules make about units.
       and r.trigger_unit = new.unit
     order by r.created_at
  loop
    select * into v_mark
      from public.automation_counter_marks
     where organization_id = new.organization_id
       and rule_id = v_rule.id
       and asset_id = new.asset_id;

    -- **The first reading sets the mark and does nothing.** Switching a rule on for a machine
    -- that has already run nine hundred hours must not raise nine services that were done years
    -- ago; what a business means is "from here".
    if v_mark.rule_id is null then
      insert into public.automation_counter_marks
        (organization_id, rule_id, asset_id, last_value)
      values (new.organization_id, v_rule.id, new.asset_id, new.value)
      on conflict do nothing;
      continue;
    end if;

    -- A counter that has gone backwards is a replaced meter or a correction, not work due. The
    -- mark follows it down so the next interval is measured from the new reading.
    if new.value < v_mark.last_value then
      update public.automation_counter_marks
         set last_value = new.value, updated_at = now()
       where organization_id = new.organization_id
         and rule_id = v_rule.id
         and asset_id = new.asset_id;
      continue;
    end if;

    if new.value - v_mark.last_value < v_rule.trigger_counter_step then
      continue;
    end if;

    begin
      if app.run_automation(v_rule.id, 'asset', new.asset_id) then
        insert into public.automation_runs
          (organization_id, rule_id, rule_name, trigger_kind, subject_type, subject_id, outcome)
        values
          (new.organization_id, v_rule.id, v_rule.name, 'counter_threshold', 'asset',
           new.asset_id, 'done');
      end if;

      -- **Advanced by whole steps rather than set to the reading**, so a counter that jumps
      -- three intervals at once leaves two still owing rather than swallowing them. A business
      -- that reads its meter monthly and services every hundred hours gets every service.
      update public.automation_counter_marks
         set last_value = v_mark.last_value + v_rule.trigger_counter_step,
             updated_at = now()
       where organization_id = new.organization_id
         and rule_id = v_rule.id
         and asset_id = new.asset_id;
    exception when others then
      insert into public.automation_runs
        (organization_id, rule_id, rule_name, trigger_kind, subject_type, subject_id, outcome,
         detail)
      values
        (new.organization_id, v_rule.id, v_rule.name, 'counter_threshold', 'asset',
         new.asset_id, 'failed', sqlerrm);

      -- The mark moves even on a failure. Leaving it would fire the same failing rule at every
      -- reading from now on, burying the one row somebody needs to see under a thousand.
      update public.automation_counter_marks
         set last_value = v_mark.last_value + v_rule.trigger_counter_step,
             updated_at = now()
       where organization_id = new.organization_id
         and rule_id = v_rule.id
         and asset_id = new.asset_id;
    end;
  end loop;

  return null;
end;
$function$;

create or replace function app.due_scheduled_automations(p_grace interval DEFAULT '02:00:00'::interval)
 RETURNS TABLE(rule_id uuid, organization_id uuid, work_item_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with permitted as materialized (
    select o.organization_id
      from (select distinct r.organization_id from public.automation_rules r
             where r.enabled and r.trigger_kind = 'schedule') o
     where app.automation_permitted(o.organization_id, 'schedule')
  )
  select r.id, r.organization_id, w.id
    from public.automation_rules r
    join permitted p on p.organization_id = r.organization_id
    join public.work_items w
      on w.organization_id = r.organization_id
     and w.scheduled_during is not null
   where r.enabled
     and r.trigger_kind = 'schedule'
     -- The instant this rule names for this job, which is the start of its window shifted by
     -- what the business typed. Absolute, so a tenant's timezone never enters into it (I9).
     and lower(w.scheduled_during) + make_interval(mins => r.trigger_offset_minutes) <= now()
     and lower(w.scheduled_during) + make_interval(mins => r.trigger_offset_minutes) > now() - p_grace
     and not exists (
       select 1 from public.automation_runs run
        where run.organization_id = r.organization_id
          and run.rule_id = r.id
          and run.subject_id = w.id
     );
$function$;

create or replace function app.due_reading_automations()
 RETURNS TABLE(rule_id uuid, organization_id uuid, work_item_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with permitted as materialized (
    select o.organization_id
      from (select distinct r.organization_id from public.automation_rules r
             where r.enabled and r.trigger_kind = 'external_reading') o
     where app.automation_permitted(o.organization_id, 'external_reading')
  )
  select r.id, r.organization_id, w.id
    from public.automation_rules r
    join permitted p on p.organization_id = r.organization_id
    join public.work_items w
      on w.organization_id = r.organization_id
     and w.scheduled_during is not null
     and w.location_id is not null
     and lower(w.scheduled_during) > now()
   cross join lateral (
     select e.value, e.unit
       from public.external_readings e
      where e.organization_id = r.organization_id
        and e.location_id = w.location_id
        and e.metric = r.trigger_metric
        -- The reading about the hour the job starts in, most recently observed.
        and e.applies_at between lower(w.scheduled_during) - interval '1 hour'
                             and lower(w.scheduled_during) + interval '1 hour'
      order by e.observed_at desc
      limit 1
   ) reading
   where r.enabled
     and r.trigger_kind = 'external_reading'
     and reading.unit = r.trigger_unit
     and case r.trigger_comparison
           when 'above' then reading.value > r.trigger_threshold
           when 'below' then reading.value < r.trigger_threshold
         end
     and not exists (
       select 1 from public.automation_runs run
        where run.organization_id = r.organization_id
          and run.rule_id = r.id
          and run.subject_id = w.id
     );
$function$;

create or replace function public.places_to_watch()
 RETURNS TABLE(location_id uuid, latitude double precision, longitude double precision, metric text, needed_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with permitted as materialized (
    select o.organization_id
      from (select distinct r.organization_id from public.automation_rules r
             where r.enabled and r.trigger_kind = 'external_reading') o
     where app.automation_permitted(o.organization_id, 'external_reading')
  )
  select distinct l.id, l.latitude, l.longitude, r.trigger_metric,
         date_trunc('hour', lower(w.scheduled_during))
    from public.automation_rules r
    join permitted p on p.organization_id = r.organization_id
    join public.work_items w
      on w.organization_id = r.organization_id
     and w.scheduled_during is not null
     and lower(w.scheduled_during) between now() and now() + interval '7 days'
    join public.locations l
      on l.organization_id = r.organization_id
     and l.id = w.location_id
     and l.latitude is not null
     and l.longitude is not null
   where r.enabled
     and r.trigger_kind = 'external_reading';
$function$;

-- ---------------------------------------------------------------------------------------------------
-- 6. What is already waiting
-- ---------------------------------------------------------------------------------------------------

alter table public.message_deliveries
  drop constraint message_deliveries_state_check,
  drop constraint message_deliveries_detail_matches_state,
  add constraint message_deliveries_state_check
    check (state in ('queued', 'sending', 'sent', 'failed', 'uncertain', 'withheld')),
  add constraint message_deliveries_detail_matches_state
    check ((state in ('failed', 'uncertain', 'withheld')) = (detail is not null));

alter table public.integration_action_queue
  drop constraint integration_action_queue_state_check,
  add constraint integration_action_queue_state_check
    check (state in ('queued', 'claimed', 'done', 'failed', 'withheld'));

create or replace function public.claim_message_deliveries(p_limit integer DEFAULT 50)
 RETURNS TABLE(id uuid, channel text, recipient text, subject_line text, body text, from_address text, from_name text, reply_to text, provider_key text, provider_account_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare d public.message_deliveries; s record; v_from text; v_name text; v_reply text;
begin
  for d in
    select * from public.message_deliveries m
     where m.state = 'queued' or (m.state = 'sending' and m.claimed_at < now() - interval '10 minutes')
     order by m.queued_at
     limit least(greatest(p_limit, 1), 200)
     for update skip locked
  loop
    if (d.state = 'sending' and d.channel <> 'email')
       or (d.attempts > 0 and d.first_attempt_at < now() - interval '23 hours') then
      update public.message_deliveries m set state = 'uncertain', claimed_at = null,
             detail = 'Delivery uncertain: an earlier sending attempt may have reached the provider, and it can no longer be retried safely. Check with the recipient before sending again.'
       where m.id = d.id;
      continue;
    end if;
    -- Decided at the moment of sending, not when it was queued. Nothing withheld is sent later: the
    -- row stays as the record of what was not sent, and access returning does not replay it.
    if not app.automation_permitted(d.organization_id)
       or app.feature_switched_off(d.organization_id, app.automation_action_feature('notify', d.channel)) then
      update public.message_deliveries m
         set state = case when d.attempts = 0 then 'withheld' else 'uncertain' end, claimed_at = null,
             detail = case when d.attempts = 0
               then 'Not sent: this business could not use Automations when the message was due.'
               else 'Delivery uncertain: an earlier sending attempt may have reached the provider, and it was not tried again because this business can no longer use Automations. Check with the recipient before sending again.' end
       where m.id = d.id;
      continue;
    end if;
    if d.channel = 'email' then
      begin
        select * into s from app.organization_email_sender(d.organization_id, d.email_identity_id);
      exception
        when sqlstate '55000' or sqlstate '42501' then
          update public.message_deliveries m set state = 'failed', claimed_at = null, detail = sqlerrm where m.id = d.id;
          continue;
        when sqlstate '58000' then
          if d.state = 'sending' then update public.message_deliveries m set state = 'queued', claimed_at = null where m.id = d.id; end if;
          continue;
      end;
      update public.message_deliveries m
         set state = 'sending', claimed_at = now(), email_identity_id = s.email_identity_id,
             from_address = coalesce(m.from_address, s.from_address),
             from_name = case when m.from_address is null then s.from_name else m.from_name end,
             reply_to = case when m.attempts = 0 then app.organization_reply_to(d.organization_id) else m.reply_to end,
             attempts = m.attempts + 1, first_attempt_at = coalesce(m.first_attempt_at, now())
       where m.id = d.id
       returning m.from_address, m.from_name, m.reply_to into v_from, v_name, v_reply;
      return query select d.id, d.channel, d.recipient, d.subject_line, d.body, v_from, v_name, v_reply, s.provider_key, s.provider_account_id;
    else
      update public.message_deliveries m
         set state = 'sending', claimed_at = now(), attempts = m.attempts + 1, first_attempt_at = coalesce(m.first_attempt_at, now())
       where m.id = d.id;
      return query select d.id, d.channel, d.recipient, d.subject_line, d.body, null::text, null::text, null::text, null::text, null::uuid;
    end if;
  end loop;
end $function$;

create or replace function public.claim_integration_actions(p_limit integer default 20)
returns table(id uuid, rule_id uuid, grant_id uuid, arguments jsonb, attempts integer)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  -- As with messages: asked when the call is due, and never made later once refused.
  with closed as materialized (
    select o.organization_id
      from (select distinct q.organization_id from public.integration_action_queue q where q.state in ('queued', 'claimed')) o
     where not app.automation_permitted(o.organization_id)
  ), waiting as (
    select q.id from public.integration_action_queue q
      join closed c on c.organization_id = q.organization_id
     where q.state = 'queued' or (q.state = 'claimed' and q.claimed_at < now() - interval '10 minutes')
     for update of q skip locked
  ), withheld as (
    update public.integration_action_queue q
       set state = 'withheld', claimed_at = null, finished_at = now(),
           detail = 'Not run: this business could not use Automations when the call was due.'
      from waiting where q.id = waiting.id
    returning q.organization_id, q.rule_id, q.subject_type, q.subject_id, q.detail
  )
  -- The queue is not readable by the business, so its own history says what did not happen.
  insert into public.automation_runs
    (organization_id, rule_id, rule_name, trigger_kind, subject_type, subject_id, outcome, detail)
  select w.organization_id, w.rule_id,
         coalesce((select r.name from public.automation_rules r where r.id = w.rule_id), 'A removed rule'),
         'tool', w.subject_type, w.subject_id, 'failed', w.detail
    from withheld w;

  return query
  update public.integration_action_queue q
     set state = 'claimed', claimed_at = now(), attempts = q.attempts + 1
   where q.id in (
           select x.id from public.integration_action_queue x
            where (x.state = 'queued' or (x.state = 'claimed' and x.claimed_at < now() - interval '10 minutes'))
              and x.attempts < 3
              and app.automation_permitted(x.organization_id)
            order by x.queued_at
            limit least(greatest(coalesce(p_limit, 20), 1), 50)
            for update skip locked)
  returning q.id, q.rule_id, q.grant_id, q.arguments, q.attempts;
end $$;

-- The last check before the call itself is made.
create or replace function app.integration_execution_blocker(p_organization_id uuid, p_principal_kind text, p_principal_id uuid, p_grant_id uuid, p_resource_value text, p_invoked_by uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  t          record;
  v_required text;
begin
  select * into t from app.integration_grant_target(p_organization_id, p_grant_id);

  -- Comparisons against a null principal column are null, not false, so the match is a definite answer.
  if not found
     or not coalesce((p_principal_kind = 'assistant' and t.assistant_id = p_principal_id)
                  or (p_principal_kind = 'automation' and t.automation_rule_id = p_principal_id), false) then
    return 'not_granted';
  end if;

  if t.blocked_reason is not null then
    return t.blocked_reason;
  end if;

  if p_principal_kind = 'assistant' and not exists (
       select 1 from public.ai_assistants a
        where a.organization_id = p_organization_id and a.id = p_principal_id and a.status = 'active') then
    return 'principal_inactive';
  end if;
  if p_principal_kind = 'automation' and not exists (
       select 1 from public.automation_rules r
        where r.organization_id = p_organization_id and r.id = p_principal_id and r.enabled
          and app.automation_permitted(r.organization_id, r.trigger_kind)) then
    return 'principal_inactive';
  end if;

  if t.resource_id is not null and p_resource_value is distinct from t.resource_external_id then
    return 'resource_not_granted';
  end if;
  -- Connected is not permitted: the assistant's own reading gate still applies to a resource.
  if t.resource_id is not null and p_principal_kind = 'assistant'
     and not coalesce((select public.assistant_may_read_resource(p_organization_id, t.resource_id)), false) then
    return 'resource_not_readable_by_assistant';
  end if;

  -- The person asking must hold the permission for the kind of data this reads. An automation has no
  -- asking member; an MCP tool has no mapping and is held by approval instead.
  if p_principal_kind = 'assistant' and t.target_kind = 'native' then
    select required_permission into v_required
      from public.integration_capability_permissions where capability_key = t.capability_key;
    if v_required is null then
      return 'permission_unmapped';
    end if;
    if p_invoked_by is null or not exists (
         select 1
           from public.memberships m
           join public.roles r on r.id = m.role_id
          where m.user_id = p_invoked_by and m.organization_id = p_organization_id and m.status = 'active'
            and v_required = any (r.capabilities)) then
      return 'actor_not_permitted';
    end if;
  end if;

  return null;
end;
$function$;

-- ---------------------------------------------------------------------------------------------------
-- 7. Public booking
-- ---------------------------------------------------------------------------------------------------

create or replace function app.publishes_bookings(p_organization_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.work_item_types t
                  where t.organization_id = p_organization_id and t.booking_status_id is not null)
     and app.feature_operational(p_organization_id, 'booking')
$$;

create function app.assert_booking_offered(p_organization_id uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.feature_operational(p_organization_id, 'booking') then
    raise exception 'this business does not offer that' using errcode = '42501';
  end if;
end $$;
revoke all on function app.assert_booking_offered(uuid) from public;

create or replace function public.create_booking(p_organization_id uuid, p_type_id uuid, p_allocations jsonb, p_starts_at timestamp with time zone, p_name text, p_email text, p_phone text, p_intake_revision_id uuid DEFAULT NULL::uuid, p_intake_answers jsonb DEFAULT NULL::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor     uuid := (select auth.uid());
  v_scope     uuid := app.current_external_tenant();
  v_type      public.work_item_types;
  v_email     text := nullif(btrim(p_email), '');
  v_customer  uuid;
  v_item      uuid;
  v_resources uuid[];
  v_intake_open boolean;
  v_refusal   text;
begin
  if v_actor is null then
    raise exception 'create_booking requires an authenticated caller'
      using errcode = '42501';
  end if;

  if v_scope is null or v_scope is distinct from p_organization_id then
    raise exception 'you are not booking with this business'
      using errcode = '42501';
  end if;

  perform app.assert_booking_offered(p_organization_id);

  if exists (
    select 1 from public.work_items w
     where w.organization_id = p_organization_id and w.created_by = v_actor
  ) then
    raise exception 'this visitor has already booked'
      using errcode = 'GD001';
  end if;

  select * into v_type
    from public.work_item_types
   where id = p_type_id
     and organization_id = p_organization_id
     and booking_status_id is not null;

  if v_type.id is null then
    raise exception 'that is not something this business takes bookings for'
      using errcode = '42501';
  end if;

  -- Policy, before anything is looked up or written: the page's slot list was advisory.
  v_refusal := app.booking_policy_refusal(p_organization_id, p_type_id, p_starts_at);
  if v_refusal is not null then
    raise exception '%', v_refusal using errcode = 'GD017';
  end if;

  v_resources := app.validate_booking_allocations(p_organization_id, p_type_id, p_allocations);

  if v_email is not null then
    select c.id into v_customer
      from public.contacts c
     where c.organization_id = p_organization_id
       and lower(c.email) = lower(v_email);
  end if;

  if v_customer is null then
    insert into public.contacts (organization_id, name, email, phone, created_by)
    values (p_organization_id, p_name, v_email, nullif(btrim(p_phone), ''), v_actor)
    returning id into v_customer;
  end if;

  insert into public.work_items (
    organization_id, type_id, status_id, customer_id, title,
    scheduled_during, created_by
  )
  values (
    p_organization_id,
    p_type_id,
    v_type.booking_status_id,
    v_customer,
    v_type.name || ' — ' || p_name,
    tstzrange(p_starts_at, p_starts_at + make_interval(mins => v_type.booking_duration_minutes), '[)'),
    v_actor
  )
  returning id into v_item;

  insert into public.work_item_resource_assignments (organization_id, work_item_id, resource_id, created_by)
  select p_organization_id, v_item, rid, v_actor
    from unnest(v_resources) as rid;

  -- The same copy every other new job gets.
  perform app.copy_work_type_checklist(p_organization_id, v_item, p_type_id, v_actor);

  if v_type.booking_price_item_id is not null then
    -- The Work this booking just created and the price its published type names: trusted state,
    -- so a business without Quoting still takes bookings at their published price.
    perform app.copy_catalog_price_to_work(p_organization_id, v_item, v_type.booking_price_item_id, 1, v_actor);
  end if;

  v_intake_open := v_type.booking_intake_form_id is not null and exists (
    select 1 from public.forms f
     where f.organization_id = p_organization_id and f.id = v_type.booking_intake_form_id
       and f.archived_at is null and f.current_published_revision_id is not null);

  if v_intake_open then
    if p_intake_revision_id is null then
      raise exception 'this booking has changed since it was opened' using errcode = 'GD002';
    end if;
    perform app.record_form_submission(
      p_organization_id, v_type.booking_intake_form_id, p_intake_revision_id,
      coalesce(p_intake_answers, '{}'::jsonb), 'booking', v_actor, v_customer, v_item);
  elsif p_intake_revision_id is not null or p_intake_answers is not null then
    raise exception 'this booking has changed since it was opened' using errcode = 'GD002';
  end if;

  insert into public.events
    (organization_id, actor_id, entity_type, entity_id, action, payload)
  values
    (p_organization_id, v_actor, 'work_item', v_item, 'work_item.booked',
     jsonb_build_object(
       'title', v_type.name,
       'customer_id', v_customer,
       'resource_ids', to_jsonb(v_resources),
       'starts_at', p_starts_at
     ));

  return v_item;
end;
$function$;

create or replace function public.customer_cancel_booking(p_work_item_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := (select auth.uid());
  v_scope uuid := app.current_external_tenant();
  v_item  public.work_items;
  v_to    uuid;
  v_refusal text;
begin
  if v_actor is null or v_scope is null then
    raise exception 'you are not booking with a business' using errcode = '42501';
  end if;
  select * into v_item from public.work_items
   where organization_id = v_scope and id = p_work_item_id and created_by = v_actor for update;
  if v_item.id is null then
    raise exception 'no such booking' using errcode = '42501';
  end if;

  -- No commercial check here, on purpose: releasing a booking already made is a customer's
  -- commitment being kept, not a feature being used. The business's own cancellation limits still apply.

  v_refusal := app.booking_change_refusal(v_scope, p_work_item_id, 'cancel');
  if v_refusal is not null then
    raise exception '%', v_refusal using errcode = 'GD017';
  end if;

  select booking_cancellation_status_id into v_to
    from public.work_item_types where organization_id = v_scope and id = v_item.type_id;
  if not exists (select 1 from public.work_item_statuses s
                  where s.organization_id = v_scope and s.id = v_to and s.releases_resource) then
    raise exception 'self_service_not_offered' using errcode = 'GD017';
  end if;

  -- The ordinary lifecycle: the update still meets `check_status_transition`, and the status's own
  -- `releases_resource` frees every resource. Nothing is deleted.
  perform set_config('app.customer_change_work_item_id', p_work_item_id::text, true);
  update public.work_items set status_id = v_to where organization_id = v_scope and id = p_work_item_id;
  perform set_config('app.customer_change_work_item_id', '', true);

  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (v_scope, v_actor, 'work_item', p_work_item_id, 'work_item.status_changed',
          jsonb_build_object('from_status_id', v_item.status_id, 'to_status_id', v_to, 'by', 'customer'));
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (v_scope, v_actor, 'work_item', p_work_item_id, 'work_item.cancelled_by_customer',
          jsonb_build_object('starts_at', lower(v_item.scheduled_during)));
end;
$function$;

create or replace function public.customer_reschedule_booking(p_work_item_id uuid, p_allocations jsonb, p_starts_at timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := (select auth.uid());
  v_scope uuid := app.current_external_tenant();
  v_item  public.work_items;
  v_resources uuid[];
  v_before uuid[];
  v_length interval;
  v_refusal text;
begin
  if v_actor is null or v_scope is null then
    raise exception 'you are not booking with a business' using errcode = '42501';
  end if;
  select * into v_item from public.work_items
   where organization_id = v_scope and id = p_work_item_id and created_by = v_actor for update;
  if v_item.id is null then
    raise exception 'no such booking' using errcode = '42501';
  end if;
  -- A move takes new time in the diary, so it needs booking to be offered now.
  perform app.assert_booking_offered(v_scope);

  -- The cutoff is judged against the booking being changed, never against where it is going.
  v_refusal := app.booking_change_refusal(v_scope, p_work_item_id, 'reschedule');
  if v_refusal is null then
    v_refusal := app.booking_policy_refusal(v_scope, v_item.type_id, p_starts_at);
  end if;
  if v_refusal is not null then
    raise exception '%', v_refusal using errcode = 'GD017';
  end if;

  v_resources := app.validate_booking_allocations(v_scope, v_item.type_id, p_allocations);
  v_length := upper(v_item.scheduled_during) - lower(v_item.scheduled_during);

  select coalesce(array_agg(a.resource_id order by a.resource_id), '{}') into v_before
    from public.work_item_resource_assignments a
   where a.organization_id = v_scope and a.work_item_id = p_work_item_id;

  -- One transaction, so a refusal anywhere restores the original window and assignments. Resources
  -- leaving the booking go first, so the ones staying are not tested against a time they will not hold
  -- alongside the ones being swapped; the window then moves and carries the stayers with it; the
  -- newcomers are inserted last. The exclusion constraint and the working-hours triggers decide.
  perform set_config('app.customer_change_work_item_id', p_work_item_id::text, true);
  delete from public.work_item_resource_assignments a
   where a.organization_id = v_scope and a.work_item_id = p_work_item_id
     and not (a.resource_id = any (v_resources));
  update public.work_items
     set scheduled_during = tstzrange(p_starts_at, p_starts_at + v_length, '[)')
   where organization_id = v_scope and id = p_work_item_id;
  perform set_config('app.customer_change_work_item_id', '', true);

  insert into public.work_item_resource_assignments (organization_id, work_item_id, resource_id, created_by)
  select v_scope, p_work_item_id, rid, v_actor
    from unnest(v_resources) as rid
   where not (rid = any (v_before));

  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (v_scope, v_actor, 'work_item', p_work_item_id, 'work_item.rescheduled_by_customer',
          jsonb_build_object(
            'from', lower(v_item.scheduled_during), 'starts_at', p_starts_at,
            'ends_at', p_starts_at + v_length,
            'resource_ids', to_jsonb(v_resources), 'previous_resource_ids', to_jsonb(v_before)));
end;
$function$;

create or replace function public.booking_change_options(p_work_item_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_scope uuid := app.current_external_tenant();
  v_actor uuid := (select auth.uid());
  v_reschedule text;
  v_cancel text;
begin
  if v_actor is null or v_scope is null or not exists (
    select 1 from public.work_items w
     where w.organization_id = v_scope and w.id = p_work_item_id and w.created_by = v_actor) then
    return null;
  end if;
  v_reschedule := app.booking_change_refusal(v_scope, p_work_item_id, 'reschedule');
  if v_reschedule is null and not app.feature_operational(v_scope, 'booking') then
    v_reschedule := 'self_service_not_offered';
  end if;
  v_cancel := app.booking_change_refusal(v_scope, p_work_item_id, 'cancel');
  return jsonb_build_object(
    'canReschedule', v_reschedule is null, 'rescheduleRefusal', v_reschedule,
    'canCancel', v_cancel is null, 'cancelRefusal', v_cancel);
end;
$function$;

-- Booking was its only caller, and it answered the wrong question.
drop function app.assert_module_enabled(uuid, text);

-- ---------------------------------------------------------------------------------------------------
-- 8. Stage changes already recorded by a rule
-- ---------------------------------------------------------------------------------------------------
-- Until now a rule wrote the new stage as `status_id`. History is not rewritten, so the two reads that
-- count finished work accept either name; the timeline does the same (lib/domain/timeline/timeline.ts).

create or replace function public.work_marked_complete(p_organization_id uuid, p_grouping text, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date, p_customer_id uuid DEFAULT NULL::uuid, p_resource_id uuid DEFAULT NULL::uuid, p_location_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(group_id uuid, group_label text, jobs bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_zone text;
  v_from timestamptz;
  v_to   timestamptz;
begin
  if p_grouping not in ('customer', 'resource', 'location') then
    raise exception 'unknown grouping: %', p_grouping using errcode = '22023';
  end if;

  if not app.has_capability(p_organization_id, 'report.read') then
    raise exception 'you may not read this business''s figures'
      using errcode = '42501';
  end if;

  select o.timezone into v_zone
    from public.organizations o
   where o.id = p_organization_id;

  v_zone := coalesce(v_zone, 'UTC');
  v_from := case when p_from is not null then p_from::timestamp at time zone v_zone end;
  v_to   := case when p_to   is not null then p_to::timestamp   at time zone v_zone end;

  return query
  with finished as (
    select distinct
           e.entity_id as work_item_id,
           w.customer_id,
           a.resource_id,
           w.location_id
      from public.events e
      join public.work_items w
        on w.organization_id = e.organization_id
       and w.id = e.entity_id
      left join public.work_item_resource_assignments a
        on (p_grouping = 'resource' or p_resource_id is not null)
       and a.organization_id = w.organization_id
       and a.work_item_id = w.id
       and (p_resource_id is null or a.resource_id = p_resource_id)
      -- Which status it moved *into*, resolved against the tenant's own answer. The join is part
      -- of what this discloses (D34): a caller who may not read this business's board vocabulary
      -- gets nothing rather than a wrong count.
      join public.work_item_statuses s
        on s.organization_id = e.organization_id
       and s.id = coalesce(e.payload ->> 'to_status_id', e.payload ->> 'status_id')::uuid
     where e.organization_id = p_organization_id
       and e.entity_type = 'work_item'
       and e.action = 'work_item.status_changed'
       and s.marks_complete
       and (v_from is null or e.occurred_at >= v_from)
       and (v_to is null or e.occurred_at < v_to)
       and (p_customer_id is null or w.customer_id = p_customer_id)
       and (p_resource_id is null or a.resource_id is not null)
       and (p_location_id is null or w.location_id = p_location_id)
  )
  -- `distinct` above rather than here, and it is load-bearing: a job moved out of a finishing
  -- status and back into it within one period was finished once, not twice. Counting the events
  -- would make a business that corrects a mistake look busier than one that does not.
  select case p_grouping
           when 'customer' then f.customer_id
           when 'resource' then f.resource_id
           when 'location' then f.location_id
         end,
         case p_grouping
           when 'customer' then cu.name
           when 'resource' then r.name
           when 'location' then lo.label
         end,
         count(*)::bigint
    from finished f
    left join public.contacts cu
      on p_grouping = 'customer'
     and cu.organization_id = p_organization_id
     and cu.id = f.customer_id
    left join public.resources r
      on p_grouping = 'resource'
     and r.organization_id = p_organization_id
     and r.id = f.resource_id
    left join public.locations lo
      on p_grouping = 'location'
     and lo.organization_id = p_organization_id
     and lo.id = f.location_id
   group by 1, 2
   order by 3 desc, 2 nulls last;
end;
$function$;

create or replace function public.work_type_results(p_organization_id uuid, p_currency text, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date)
 RETURNS TABLE(type_id uuid, finished_jobs bigint, priced_jobs bigint, priced_minor bigint, cost_minor bigint, open_jobs bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_zone text;
  v_from timestamptz;
  v_to timestamptz;
begin
  if not app.has_capability(p_organization_id, 'report.read') then
    raise exception 'you may not read this business''s figures' using errcode = '42501';
  end if;

  select o.timezone into v_zone from public.organizations o where o.id = p_organization_id;
  v_zone := coalesce(v_zone, 'UTC');
  v_from := case when p_from is not null then p_from::timestamp at time zone v_zone end;
  v_to := case when p_to is not null then p_to::timestamp at time zone v_zone end;

  return query
  with finished as (
    -- Jobs, not events: a job moved out of a finishing stage and back within the period finished once.
    select distinct w.id, w.type_id, w.source_proposal_id, w.source_proposal_position
      from public.events e
      join public.work_items w on w.organization_id = e.organization_id and w.id = e.entity_id
      join public.work_item_statuses s on s.organization_id = e.organization_id and s.id = coalesce(e.payload ->> 'to_status_id', e.payload ->> 'status_id')::uuid
     where e.organization_id = p_organization_id
       and e.entity_type = 'work_item'
       and e.action = 'work_item.status_changed'
       and s.marks_complete
       and (v_from is null or e.occurred_at >= v_from)
       and (v_to is null or e.occurred_at < v_to)
  ),
  priced as (
    -- What the job was priced at in this currency: its own priced lines, or, for work delivered from
    -- an accepted customer quote, the quote line it delivers. Null when it has neither.
    select f.id,
           coalesce(
             (select sum(l.unit_amount_minor * l.quantity)::bigint from public.work_item_priced_lines l
               where l.organization_id = p_organization_id and l.work_item_id = f.id and l.currency = p_currency
              having count(*) > 0),
             (select q.amount_minor from public.customer_commercial_proposal_lines q
               where q.organization_id = p_organization_id and q.proposal_id = f.source_proposal_id
                 and q.position = f.source_proposal_position and q.currency = p_currency)
           ) as amount_minor,
           (select coalesce(sum(c.amount_minor), 0)::bigint from public.work_item_costs c
             where c.organization_id = p_organization_id and c.work_item_id = f.id and c.currency = p_currency) as cost_minor
      from finished f
  ),
  open_work as (
    -- Still to be done now: in a stage that neither finishes the work nor lets it go.
    select w.type_id, count(*)::bigint as jobs
      from public.work_items w
      join public.work_item_statuses s on s.organization_id = w.organization_id and s.id = w.status_id
     where w.organization_id = p_organization_id and not s.marks_complete and not s.releases_resource
     group by w.type_id
  )
  select t.id,
         count(f.id)::bigint,
         count(p.amount_minor)::bigint,
         coalesce(sum(p.amount_minor), 0)::bigint,
         -- Recorded cost of the priced jobs only, so it sits against the same jobs as the price.
         coalesce(sum(p.cost_minor) filter (where p.amount_minor is not null), 0)::bigint,
         coalesce(max(o.jobs), 0)::bigint
    from public.work_item_types t
    left join finished f on f.type_id = t.id
    left join priced p on p.id = f.id
    left join open_work o on o.type_id = t.id
   where t.organization_id = p_organization_id
   group by t.id;
end;
$function$;
