-- A run says what started it, which version of the workflow ran and what each step did; the clock leaves
-- a record that it turned (ADR-080).
--
-- Evidence is added to the records the engine already keeps. It holds ids, outcomes and the engine's own
-- sentences: never a recipient, a message or a provider's answer, which stay with the delivery or call
-- that owns them. Runs recorded before this migration keep what they said and gain nothing invented.

-- ---------------------------------------------------------------------------------------------------
-- 1. Which version of a workflow
-- ---------------------------------------------------------------------------------------------------

alter table public.automation_rules add column revision integer not null default 1 check (revision > 0);
comment on column public.automation_rules.revision is
  'Rises whenever the name, a condition or a step changes. A run records the revision it ran.';

create function app.raise_automation_revision()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'automation_rules' then
    if new.name is distinct from old.name then new.revision := old.revision + 1; end if;
    return new;
  end if;
  update public.automation_rules set revision = revision + 1
   where id = case when tg_op = 'DELETE' then old.rule_id else new.rule_id end
     -- The parts a workflow is first saved with are its first version, not changes to it.
     and created_at < now();
  return null;
end $$;
revoke all on function app.raise_automation_revision() from public;
create trigger automation_rules_raise_revision before update of name on public.automation_rules
  for each row execute function app.raise_automation_revision();
create trigger automation_conditions_raise_revision after insert or update or delete on public.automation_conditions
  for each row execute function app.raise_automation_revision();
create trigger automation_actions_raise_revision after insert or update or delete on public.automation_actions
  for each row execute function app.raise_automation_revision();

-- ---------------------------------------------------------------------------------------------------
-- 2. What a run records
-- ---------------------------------------------------------------------------------------------------

alter table public.automation_runs
  add column rule_revision integer,
  add column cause_kind text,
  add column cause_id uuid,
  add column attempt integer not null default 1 check (attempt between 1 and 3),
  add column retry_of uuid,
  add column retry_at timestamptz,
  add column parent_run_id uuid,
  add constraint automation_runs_org_id_unique unique (organization_id, id),
  add constraint automation_runs_cause_check check (
    (cause_kind is null) = (cause_id is null) and cause_kind in ('event', 'asset_reading', 'external_reading')),
  add constraint automation_runs_retry_check check (retry_at is null or outcome = 'failed'),
  drop constraint automation_runs_outcome_check,
  drop constraint automation_runs_detail_matches_outcome,
  add constraint automation_runs_outcome_check check (outcome in ('done', 'failed', 'skipped', 'withheld')),
  add constraint automation_runs_detail_matches_outcome check ((outcome = 'done') = (detail is null));
create index automation_runs_retry_due_idx on public.automation_runs (retry_at) where retry_at is not null;
create index automation_runs_parent_idx on public.automation_runs (organization_id, parent_run_id) where parent_run_id is not null;
comment on column public.automation_runs.cause_id is 'The activity event or reading that started the run. Empty for a run the clock started, and for runs before 20261228110000.';
comment on column public.automation_runs.retry_at is 'When the clock will try a run again that failed for a passing reason. Cleared when it does.';
comment on column public.automation_runs.parent_run_id is 'For a connected tool call, the run that asked for it.';

create table public.automation_run_steps (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  run_id          uuid not null,
  position        integer not null,
  action_id       uuid not null,
  action_kind     text not null,
  outcome         text not null check (outcome in ('done', 'queued', 'skipped', 'failed', 'undone')),
  detail          text,
  record_type     text check (record_type in ('work_item', 'message_delivery', 'tool_call')),
  record_id       uuid,
  unique (organization_id, run_id, position),
  check ((record_type is null) = (record_id is null)),
  foreign key (organization_id, run_id) references public.automation_runs (organization_id, id) on delete cascade
);
create index automation_run_steps_org_run_idx on public.automation_run_steps (organization_id, run_id);
comment on table public.automation_run_steps is
  'What each step of a run did. `undone` is a step that succeeded and was rolled back because a later one failed. Written only by the engine.';
alter table public.automation_run_steps enable row level security;
alter table public.automation_run_steps force row level security;
revoke all on public.automation_run_steps from anon, authenticated, service_role;
grant select on public.automation_run_steps to authenticated;
create policy automation_run_steps_select on public.automation_run_steps for select to authenticated
  using (organization_id in (select app.current_tenant_ids()));

-- What a run put in a queue names the run. No key: the run is written once its steps are known.
alter table public.message_deliveries add column run_id uuid;
alter table public.integration_action_queue add column run_id uuid;
create index message_deliveries_run_idx on public.message_deliveries (organization_id, run_id) where run_id is not null;

create function app.acting_automation_run()
returns uuid language sql stable set search_path = '' as $$
  select nullif(current_setting('app.automation_run_id', true), '')::uuid
$$;
revoke all on function app.acting_automation_run() from public;

create or replace function app.record_work_item_event(
  p_organization_id uuid, p_work_item_id uuid, p_actor uuid, p_action text, p_payload jsonb)
returns void language plpgsql security definer set search_path = '' as $$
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
      'automation_rule_name', (select r.name from public.automation_rules r where r.id = v_rule),
      'automation_run_id', app.acting_automation_run()) end);
end $$;

-- ---------------------------------------------------------------------------------------------------
-- 3. The engine
-- ---------------------------------------------------------------------------------------------------

drop function app.run_automation(uuid, text, uuid);

-- A workflow's steps, in order, as one unit: null when it does not apply to this job or machine, otherwise
-- what each step did. A step that fails undoes the ones before it, and says so in the error it raises.
create function app.perform_automation(v_rule public.automation_rules, p_subject_type text, p_subject_id uuid, p_run_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c_actor constant uuid := '00000000-0000-4000-8000-0000000000a2';
  v_action    public.automation_actions;
  v_item      public.work_items;
  v_template  public.message_templates;
  v_recipient text;
  v_sender    uuid;
  v_asset     public.assets;
  v_new       uuid;
  v_steps     jsonb := '[]';
  v_position  integer := 0;
  v_outcome   text;
  v_detail    text;
  v_type      text;
  v_state     text;
  v_message   text;
begin
  if p_subject_type = 'work_item' then
    select * into v_item
      from public.work_items
     where id = p_subject_id and organization_id = v_rule.organization_id;
    if v_item.id is null then
      return null;
    end if;
    if not app.automation_conditions_hold(v_rule.id, v_item) then
      return null;
    end if;
  elsif p_subject_type = 'asset' then
    select * into v_asset
      from public.assets
     where id = p_subject_id and organization_id = v_rule.organization_id;
    if v_asset.id is null then
      return null;
    end if;
  else
    return null;
  end if;

  for v_action in
    select * from public.automation_actions
     where rule_id = v_rule.id
     order by position, created_at
  loop
    v_position := v_position + 1;
    v_outcome := 'done'; v_detail := null; v_type := null; v_new := null;
   begin
    if app.feature_switched_off(v_rule.organization_id, app.automation_action_feature(v_action.action_kind, v_action.channel)) then
      raise exception 'this business has switched off the feature this step uses';
    end if;

    if v_action.action_kind = 'create_work_item' then
      -- **The job is titled with the rule's name**, which is the business's own sentence about
      -- why this work exists -- "Service the compressor every five hundred hours". There is
      -- deliberately no separate title field: a second place to write the same thing is a second
      -- place for it to go stale, and the platform has no title of its own to offer.
      v_new := app.write_work_item(
        v_rule.organization_id, v_rule.name, v_action.status_id, null, null, null,
        case when p_subject_type = 'asset' then v_asset.id else v_item.asset_id end,
        null, c_actor);
      v_type := 'work_item';

    elsif v_action.action_kind = 'run_tool' then
      -- **Queued here, run by the integration runtime.** A rule fires inside a write, or on the clock with
      -- nobody present; an outside call belongs in neither. Asking twice for one subject asks once.
      with ins as (
        insert into public.integration_action_queue
          (organization_id, rule_id, action_id, grant_id, subject_type, subject_id, arguments, run_id)
        values
          (v_rule.organization_id, v_rule.id, v_action.id, v_action.grant_id, p_subject_type, p_subject_id,
           v_action.tool_arguments, p_run_id)
        on conflict (organization_id, action_id, subject_type, subject_id) do nothing
        returning id
      )
      select id into v_new from ins;
      if v_new is null then
        v_outcome := 'skipped'; v_detail := 'This tool was already asked for this record.';
      else
        v_outcome := 'queued'; v_type := 'tool_call';
      end if;

    elsif p_subject_type <> 'work_item' then
      -- Every other action edits a job that already exists, and this rule is about an asset.
      -- Skipped rather than raised: a rule carrying both kinds of action is a reasonable thing
      -- for a business to write.
      v_outcome := 'skipped'; v_detail := 'This step needs a job, and this workflow is about a machine.';

    elsif v_action.action_kind = 'change_status' then
      if v_item.status_id is distinct from v_action.status_id then
        perform app.move_work_item(v_item.id, v_action.status_id, c_actor);
        select * into v_item from public.work_items where id = v_item.id;
        v_type := 'work_item'; v_new := v_item.id;
      else
        v_outcome := 'skipped'; v_detail := 'The job was already at this stage.';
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
      v_type := 'work_item'; v_new := v_item.id;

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
           subject_line, body, email_identity_id, run_id)
        values (
          v_rule.organization_id, v_rule.id, v_rule.name, 'work_item', v_item.id,
          v_action.channel, v_recipient,
          app.resolve_message_template(v_template.subject, v_item),
          app.resolve_message_template(v_template.body, v_item),
          v_sender, p_run_id
        ) returning id into v_new;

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
            'automation_rule_name', v_rule.name,
            'automation_run_id', p_run_id
          )
        );

        v_outcome := 'queued'; v_type := 'message_delivery';
      exception when unique_violation then
        v_new := null;
        v_outcome := 'skipped'; v_detail := 'This customer already has this workflow''s message for this job.';
      end;
    end if;
   exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_message = message_text;
    select coalesce(jsonb_agg(case when s->>'outcome' in ('done', 'queued')
             then s - 'record_type' - 'record_id' || jsonb_build_object('outcome', 'undone', 'detail', 'Undone because a later step failed.')
             else s end order by (s->>'position')::int), '[]')
      into v_steps from jsonb_array_elements(v_steps) s;
    raise exception using errcode = v_state, message = v_message, detail = 'automation-steps:' || (v_steps || jsonb_build_array(
      jsonb_build_object('position', v_position, 'action_id', v_action.id, 'action_kind', v_action.action_kind, 'outcome', 'failed', 'detail', v_message)))::text;
   end;
    v_steps := v_steps || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'position', v_position, 'action_id', v_action.id, 'action_kind', v_action.action_kind,
      'outcome', v_outcome, 'detail', v_detail, 'record_type', v_type, 'record_id', case when v_type is not null then v_new end)));
  end loop;

  return v_steps;
end;
$function$;
revoke all on function app.perform_automation(public.automation_rules, text, uuid, uuid) from public;

-- The one way a workflow runs, whichever trigger called: decides whether it may, does it, and writes the
-- run and its steps. Returns the outcome, or null when there was nothing to run.
create function app.run_automation(
  p_rule_id uuid, p_subject_type text, p_subject_id uuid,
  p_cause_kind text default null, p_cause_id uuid default null, p_attempt integer default 1, p_retry_of uuid default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_rule    public.automation_rules;
  v_run     uuid := gen_random_uuid();
  v_steps   jsonb;
  v_outcome text;
  v_detail  text;
  v_state   text;
  v_context text;
  v_retry   timestamptz;
begin
  select * into v_rule from public.automation_rules where id = p_rule_id;
  if v_rule.id is null or not v_rule.enabled
     or not app.automation_permitted(v_rule.organization_id, v_rule.trigger_kind) then
    return null;
  end if;

  begin
    perform set_config('app.automation_rule_id', v_rule.id::text, true);
    perform set_config('app.automation_run_id', v_run::text, true);
    v_steps := app.perform_automation(v_rule, p_subject_type, p_subject_id, v_run);
    perform set_config('app.automation_rule_id', '', true);
    perform set_config('app.automation_run_id', '', true);
    if v_steps is null or v_steps = '[]' then return null; end if;
    if exists (select 1 from jsonb_array_elements(v_steps) s where s->>'outcome' in ('done', 'queued')) then
      v_outcome := 'done';
    else
      v_outcome := 'skipped';
      v_detail := v_steps->0->>'detail';
    end if;
  exception when others then
    -- Everything the workflow did is already undone, the two settings with it.
    get stacked diagnostics v_state = returned_sqlstate, v_detail = message_text, v_context = pg_exception_detail;
    v_outcome := 'failed';
    v_detail := coalesce(nullif(btrim(v_detail), ''), 'The workflow could not run.');
    v_steps := case when v_context like 'automation-steps:%' then substr(v_context, 18)::jsonb else '[]' end;
    -- A deadlock, a lock not granted, a lost connection or a full disk passes; a refusal does not. Nothing
    -- outside the database happens inside a run, so trying the whole of it again repeats nothing.
    if p_attempt < 3 and (left(v_state, 2) in ('40', '53', '08') or v_state = '55P03') then
      v_retry := now() + p_attempt * interval '10 minutes';
    end if;
  end;

  -- The clock asks again every quarter of an hour while a job is in its window; once is enough to say.
  if v_outcome = 'skipped' and v_rule.trigger_kind in ('schedule', 'external_reading') and exists (
       select 1 from public.automation_runs r where r.organization_id = v_rule.organization_id
          and r.rule_id = v_rule.id and r.subject_id = p_subject_id and r.outcome = 'skipped') then
    return v_outcome;
  end if;

  insert into public.automation_runs
    (id, organization_id, rule_id, rule_name, rule_revision, trigger_kind, subject_type, subject_id, outcome, detail,
     cause_kind, cause_id, attempt, retry_of, retry_at)
  values (v_run, v_rule.organization_id, v_rule.id, v_rule.name, v_rule.revision, v_rule.trigger_kind, p_subject_type, p_subject_id,
     v_outcome, v_detail, case when p_cause_id is not null then p_cause_kind end, case when p_cause_kind is not null then p_cause_id end,
     p_attempt, p_retry_of, v_retry);
  insert into public.automation_run_steps (organization_id, run_id, position, action_id, action_kind, outcome, detail, record_type, record_id)
  select v_rule.organization_id, v_run, s.position, s.action_id, s.action_kind, s.outcome, s.detail, s.record_type, s.record_id
    from jsonb_to_recordset(v_steps) as s (position integer, action_id uuid, action_kind text, outcome text, detail text, record_type text, record_id uuid);
  return v_outcome;
end $$;
revoke all on function app.run_automation(uuid, text, uuid, text, uuid, integer, uuid) from public;

create or replace function app.fire_event_automations()
returns trigger language plpgsql security definer set search_path = '' as $$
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
  ) then
    return null;
  end if;

  -- Suspended, and said so at most once a day for each workflow. Nothing is kept to run later.
  if not app.automation_permitted(new.organization_id, 'event') then
    insert into public.automation_runs
      (organization_id, rule_id, rule_name, rule_revision, trigger_kind, subject_type, subject_id, outcome, detail, cause_kind, cause_id)
    select r.organization_id, r.id, r.name, r.revision, 'event', new.entity_type, new.entity_id, 'withheld',
           'Not run: this business could not use Automations when this happened.', 'event', new.id
      from public.automation_rules r
     where r.organization_id = new.organization_id and r.enabled
       and r.trigger_kind = 'event' and r.trigger_event_action = new.action
       and not exists (select 1 from public.automation_runs w
                        where w.organization_id = r.organization_id and w.rule_id = r.id
                          and w.outcome = 'withheld' and w.occurred_at > now() - interval '1 day');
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
    -- A failure is recorded by the run itself; the change that started it always stands.
    perform app.run_automation(v_rule.id, new.entity_type, new.entity_id, 'event', new.id);
  end loop;

  return null;
end $$;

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

    perform app.run_automation(v_rule.id, 'asset', new.asset_id, 'asset_reading', new.id);

    -- **Advanced by whole steps rather than set to the reading**, so a counter that jumps three
    -- intervals at once leaves two still owing rather than swallowing them. It moves after a failure
    -- too: leaving it would fire the same failing rule at every reading from now on.
    update public.automation_counter_marks
       set last_value = v_mark.last_value + v_rule.trigger_counter_step,
           updated_at = now()
     where organization_id = new.organization_id
       and rule_id = v_rule.id
       and asset_id = new.asset_id;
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
          and run.outcome in ('done', 'failed')
     );
$function$;

drop function app.due_reading_automations();
create function app.due_reading_automations()
 RETURNS TABLE(rule_id uuid, organization_id uuid, work_item_id uuid, reading_id uuid)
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
  select r.id, r.organization_id, w.id, reading.id
    from public.automation_rules r
    join permitted p on p.organization_id = r.organization_id
    join public.work_items w
      on w.organization_id = r.organization_id
     and w.scheduled_during is not null
     and w.location_id is not null
     and lower(w.scheduled_during) > now()
   cross join lateral (
     select e.id, e.value, e.unit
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
          and run.outcome in ('done', 'failed')
     );
$function$;
revoke all on function app.due_reading_automations() from public;

-- What is due, then what is worth trying again. A retry is for a passing failure of the same version of a
-- workflow that is still on, within two hours: later than that it would be a replay.
create or replace function public.run_due_automations()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_due     record;
  v_count   integer := 0;
begin
  for v_due in
    select rule_id, work_item_id, null::text as cause_kind, null::uuid as cause_id from app.due_scheduled_automations()
    union all
    select rule_id, work_item_id, 'external_reading', reading_id from app.due_reading_automations()
  loop
    if app.run_automation(v_due.rule_id, 'work_item', v_due.work_item_id, v_due.cause_kind, v_due.cause_id) in ('done', 'failed') then
      v_count := v_count + 1;
    end if;
  end loop;

  for v_due in
    with due as (
      select r.id from public.automation_runs r where r.retry_at <= now() order by r.retry_at limit 100 for update skip locked
    )
    update public.automation_runs r set retry_at = null from due where r.id = due.id
    returning r.*
  loop
    continue when v_due.occurred_at < now() - interval '2 hours'
      or not exists (select 1 from public.automation_rules a where a.id = v_due.rule_id and a.enabled and a.revision = v_due.rule_revision);
    if app.run_automation(v_due.rule_id, v_due.subject_type, v_due.subject_id, v_due.cause_kind, v_due.cause_id,
                          v_due.attempt + 1, coalesce(v_due.retry_of, v_due.id)) in ('done', 'failed') then
      v_count := v_count + 1;
    end if;
  end loop;

  return v_count;
end $$;

-- ---------------------------------------------------------------------------------------------------
-- 4. Connected tool calls name the run that asked
-- ---------------------------------------------------------------------------------------------------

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
    returning q.organization_id, q.rule_id, q.run_id, q.subject_type, q.subject_id, q.detail
  )
  -- The queue is not readable by the business, so its own history says what did not happen.
  insert into public.automation_runs
    (organization_id, rule_id, rule_name, trigger_kind, subject_type, subject_id, outcome, detail, parent_run_id)
  select w.organization_id, w.rule_id,
         coalesce((select r.name from public.automation_rules r where r.id = w.rule_id), 'A removed rule'),
         'tool', w.subject_type, w.subject_id, 'withheld', w.detail, w.run_id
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

create or replace function public.finish_integration_action(p_id uuid, p_outcome text, p_detail text default null, p_retry boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare
  q      record;
  v_name text;
begin
  if p_outcome not in ('done', 'failed') then
    raise exception 'Unknown outcome.' using errcode = '22023';
  end if;
  select * into q from public.integration_action_queue where id = p_id and state = 'claimed' for update;
  if not found then
    raise exception 'No such claimed action.' using errcode = '22023';
  end if;
  if p_outcome = 'failed' and p_retry and q.attempts < 3 then
    update public.integration_action_queue set state = 'queued', claimed_at = null, detail = left(p_detail, 300) where id = p_id;
    return;
  end if;
  update public.integration_action_queue set state = p_outcome, finished_at = now(), detail = left(p_detail, 300) where id = p_id;
  select name into v_name from public.automation_rules where id = q.rule_id and organization_id = q.organization_id;
  insert into public.automation_runs
    (organization_id, rule_id, rule_name, trigger_kind, subject_type, subject_id, outcome, detail, parent_run_id)
  values (
    q.organization_id, q.rule_id, coalesce(v_name, 'A removed rule'), 'tool', q.subject_type, q.subject_id, p_outcome,
    case when p_outcome = 'failed' then coalesce(nullif(left(p_detail, 300), ''), 'The connected tool failed.') end, q.run_id);
end $$;

-- ---------------------------------------------------------------------------------------------------
-- 5. Counting
-- ---------------------------------------------------------------------------------------------------

-- A run is one that did something or failed. Skipped and withheld are counted apart, never as either.
create or replace function public.automation_operating_summary(p_organization_id uuid, p_since timestamptz, p_until timestamptz)
returns jsonb language sql stable set search_path = '' as $$
  with period as (
    select r.*, r.outcome in ('done', 'failed') as ran from public.automation_runs r
     where r.organization_id = p_organization_id and r.occurred_at >= p_since and r.occurred_at < p_until
  )
  select jsonb_build_object(
    'runs', (select count(*) from period where ran),
    'failed', (select count(*) from period where outcome = 'failed'),
    'skipped', (select count(*) from period where outcome = 'skipped'),
    'withheld', (select count(*) from period where outcome = 'withheld'),
    'deliveries', (select coalesce(jsonb_object_agg(state, n), '{}'::jsonb) from (select state, count(*) n from public.message_deliveries where organization_id = p_organization_id and queued_at >= p_since and queued_at < p_until group by state) d),
    'days', (select coalesce(jsonb_agg(d order by "day"), '[]'::jsonb) from (
      select (r.occurred_at at time zone o.timezone)::date as "day", count(*) total, count(*) filter (where outcome = 'failed') failed
        from period r join public.organizations o on o.id = r.organization_id where r.ran group by 1
    ) d),
    'rules', (select coalesce(jsonb_agg(d), '[]'::jsonb) from (
      select rule_id, count(*) filter (where occurred_at >= p_since and occurred_at < p_until and outcome in ('done', 'failed')) total,
        count(*) filter (where occurred_at >= p_since and occurred_at < p_until and outcome = 'failed') failed,
        (array_agg(id order by occurred_at desc, id desc))[1] last_id,
        max(occurred_at) last_at, (array_agg(outcome order by occurred_at desc, id desc))[1] last_outcome
      from public.automation_runs where organization_id = p_organization_id group by rule_id
    ) d));
$$;

-- A message that may or may not have gone needs a person as much as one that failed.
create or replace view public.platform_failures with (security_invoker = true) as
 select 'automation'::text as kind, r.organization_id, r.occurred_at, r.rule_name as subject, r.detail
   from public.automation_runs r where r.outcome = 'failed'
 union all
 select 'message'::text, d.organization_id, d.queued_at, d.rule_name, d.detail
   from public.message_deliveries d where d.state in ('failed', 'uncertain')
 union all
 select 'provider_check'::text, null::uuid, e.occurred_at,
        coalesce(e.payload->>'principal', 'Scheduled provider check'),
        coalesce(e.payload->'result'->>'error', 'The scheduled check could not complete.')
   from public.events e
  where e.entity_type = 'provider_account' and e.action = 'provider.account_checked' and e.payload->>'trigger' = 'schedule'
    and e.payload->'result'->>'conclusion' in ('not_completed', 'refused');

-- ---------------------------------------------------------------------------------------------------
-- 6. The clock says it turned
-- ---------------------------------------------------------------------------------------------------

-- One row for each scheduled task, rewritten each time: a task that stops leaves an old time behind, which
-- is what tells a stopped clock from a quiet day. Counts only; no business is named.
create table public.scheduled_task_health (
  task                 text primary key check (task in ('automation-tick', 'customer-notifications', 'integration-sync')),
  last_started_at      timestamptz,
  last_finished_at     timestamptz,
  last_succeeded_at    timestamptz,
  last_outcome         text check (last_outcome in ('succeeded', 'failed')),
  last_counts          jsonb not null default '{}',
  consecutive_failures integer not null default 0
);
alter table public.scheduled_task_health enable row level security;
alter table public.scheduled_task_health force row level security;
revoke all on public.scheduled_task_health from anon, authenticated, service_role;
grant select on public.scheduled_task_health to authenticated;
create policy scheduled_task_health_select on public.scheduled_task_health for select to authenticated
  using ((select app.has_platform_capability('platform.health')));
insert into public.scheduled_task_health (task) values ('automation-tick'), ('customer-notifications'), ('integration-sync');

create function public.record_scheduled_task(p_task text, p_outcome text, p_counts jsonb default '{}')
returns void language plpgsql security definer set search_path = '' as $$
begin
  -- Each worker speaks for its own task and no other.
  if (select auth.role()) is distinct from (case p_task
       when 'automation-tick' then 'automation_runner'
       when 'customer-notifications' then 'customer_notification_worker'
       when 'integration-sync' then 'integration_operator' end) then
    raise exception 'That task belongs to another worker.' using errcode = '42501';
  end if;
  if p_outcome not in ('started', 'succeeded', 'failed') then
    raise exception 'Unknown outcome.' using errcode = '22023';
  end if;
  update public.scheduled_task_health t set
    last_started_at = case when p_outcome = 'started' then now() else t.last_started_at end,
    last_finished_at = case when p_outcome = 'started' then t.last_finished_at else now() end,
    last_succeeded_at = case when p_outcome = 'succeeded' then now() else t.last_succeeded_at end,
    last_outcome = case when p_outcome = 'started' then t.last_outcome else p_outcome end,
    last_counts = case when p_outcome = 'started' then t.last_counts else coalesce((
      select jsonb_object_agg(left(c.key, 40), c.value) from jsonb_each(case when jsonb_typeof(p_counts) = 'object' then p_counts else '{}' end) c
       where jsonb_typeof(c.value) = 'number'), '{}') end,
    consecutive_failures = case p_outcome when 'failed' then t.consecutive_failures + 1 when 'succeeded' then 0 else t.consecutive_failures end
  where t.task = p_task;
end $$;
revoke all on function public.record_scheduled_task(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.record_scheduled_task(text, text, jsonb) to automation_runner, customer_notification_worker, integration_operator;
