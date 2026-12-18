-- The Agent reviews Work types and drafts one Work item for a person to approve.
--
-- Three things, each the narrowest shape that serves its caller:
--
--   * `work_type_review` is an Agent read tool. It runs as the asking person (security invoker), so
--     the rows it counts are the rows their own session can see. It reports evidence, never a verdict:
--     a name that looks like a test and two similar names are clues for a person to check.
--   * `approve_agent_work_item` turns one pending `propose_work_item` suggestion into one Work item,
--     through `create_work_item` and `add_checklist_item` under the approver's own permissions. One
--     transaction, serialised per suggestion, so a double press or a retry returns the item already
--     made rather than a second one, and a refusal leaves the suggestion pending with nothing written.
--   * `ai_operator_readiness` tells a business whether GildOps has assigned a model to answer its
--     Agent, as a yes or no. Which provider, account and model stays Platform state.

-- ---------------------------------------------------------------------------
-- Reading Work types
-- ---------------------------------------------------------------------------

create function public.work_type_review(p_organization_id uuid)
returns table (
  work_type_id uuid,
  name text,
  archived boolean,
  schedulable boolean,
  publicly_bookable boolean,
  stages integer,
  work_items integer,
  open_work_items integer,
  last_work_item_created_at timestamptz,
  catalog_items integer,
  workflow_actions integer,
  workflow_rules_naming_it integer,
  resource_requirements integer,
  checklist_template_steps integer,
  name_suggests_test boolean,
  similar_types jsonb
)
language sql
stable
set search_path = ''
as $fn$
  with types as (
    select t.id, t.name, t.archived_at, t.schedulable, t.booking_status_id,
           lower(regexp_replace(t.name, '[^[:alnum:]]+', '', 'g')) as compact,
           regexp_replace(
             lower(regexp_replace(t.name, '\m(test|testing|tst|copy|demo|sample|temp|tmp|dummy|new|old|v[0-9]+|[0-9]+)\M', '', 'gi')),
             '[^[:alnum:]]+', '', 'g') as base,
           array(
             select distinct word
               from regexp_split_to_table(lower(t.name), '[^[:alnum:]]+') word
              where length(word) >= 4
                and word not in ('work', 'works', 'type', 'types', 'test', 'testing', 'copy', 'jobs')
           ) as words
      from public.work_item_types t
     where t.organization_id = p_organization_id
  )
  select
    t.id,
    t.name,
    t.archived_at is not null,
    t.schedulable,
    t.booking_status_id is not null,
    (select count(*) from public.work_item_statuses s
      where s.organization_id = p_organization_id and s.type_id = t.id)::integer,
    (select count(*) from public.work_items w
      where w.organization_id = p_organization_id and w.type_id = t.id)::integer,
    (select count(*) from public.work_items w
       join public.work_item_statuses s on s.organization_id = w.organization_id and s.id = w.status_id
      where w.organization_id = p_organization_id and w.type_id = t.id and not s.marks_complete)::integer,
    (select max(w.created_at) from public.work_items w
      where w.organization_id = p_organization_id and w.type_id = t.id),
    (select count(*) from public.price_book_items p
      where p.organization_id = p_organization_id and p.delivery_type_id = t.id)::integer,
    (select count(*) from public.automation_actions a
      where a.organization_id = p_organization_id and a.work_item_type_id = t.id)::integer,
    -- A workflow condition can name a type without a foreign key; `work_type_deletable` reads it the same way.
    (select count(*) from public.automation_rules r
      where r.organization_id = p_organization_id and to_jsonb(r)::text like '%' || t.id::text || '%')::integer,
    (select count(*) from public.work_item_type_resource_requirements q
      where q.organization_id = p_organization_id and q.type_id = t.id)::integer,
    (select count(*) from public.work_item_type_checklist_items c
      where c.organization_id = p_organization_id and c.type_id = t.id)::integer,
    t.name ~* '\m(test|testing|tst|demo|sample|dummy|temp|tmp|asdf|xxx|copy)\M',
    coalesce((
      select jsonb_agg(jsonb_build_object(
               'work_type_id', u.id,
               'name', u.name,
               'signal', case
                 when u.compact = t.compact then 'same name ignoring case, spaces and punctuation'
                 when u.base <> '' and u.base = t.base then 'same name once words like test, copy or new are removed'
                 when least(length(u.compact), length(t.compact)) >= 4
                      and (strpos(u.compact, t.compact) > 0 or strpos(t.compact, u.compact) > 0)
                   then 'one name contains the other'
                 else 'names share the word ' || (select min(word) from unnest(u.words) word where word = any (t.words))
               end) order by u.name)
        from types u
       where u.id <> t.id
         and (u.compact = t.compact
              or (u.base <> '' and u.base = t.base)
              or (least(length(u.compact), length(t.compact)) >= 4
                  and (strpos(u.compact, t.compact) > 0 or strpos(t.compact, u.compact) > 0))
              or u.words && t.words)
    ), '[]'::jsonb)
  from types t
  order by t.name;
$fn$;

comment on function public.work_type_review(uuid) is
  'Agent read tool. Each Work type with the records that use it, as the caller can see them. Similar names and test-like names are clues for a person, not findings.';

revoke all on function public.work_type_review(uuid) from public;
grant execute on function public.work_type_review(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Approving a drafted Work item
-- ---------------------------------------------------------------------------

-- Which record carrying out a suggestion made. Written only by `app.record_agent_action_result`,
-- so nobody can point a run at a record it did not make; no column grant to any role.
alter table public.agent_runs
  add column action_record_id uuid,
  add constraint agent_runs_action_record_only_when_done
    check (action_record_id is null or action_outcome = 'done');

comment on column public.agent_runs.action_record_id is
  'The record a person''s approval created, when the suggestion was a draft of one (a Work item for propose_work_item).';

-- Marks the caller's own pending suggestion done with the Work item the same transaction made.
-- Definer only so the column above stays ungranted; it checks the run is the caller's and pending,
-- and that the Work item exists in the run's organization and was made by the caller.
create function app.record_agent_action_result(p_run_id uuid, p_work_item_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  update public.agent_runs r
     set action_outcome = 'done', action_detail = null, action_taken_at = now(), action_record_id = p_work_item_id
   where r.id = p_run_id
     and r.created_by = (select auth.uid())
     and r.action_outcome = 'pending'
     and exists (select 1 from public.work_items w
                  where w.organization_id = r.organization_id and w.id = p_work_item_id
                    and w.created_by = (select auth.uid()));
  if not found then
    raise exception 'That suggestion is no longer waiting for a decision.' using errcode = '55000';
  end if;
end;
$fn$;

revoke all on function app.record_agent_action_result(uuid, uuid) from public;
grant execute on function app.record_agent_action_result(uuid, uuid) to authenticated;

create function public.approve_agent_work_item(
  p_run_id uuid,
  p_title text,
  p_status_id uuid,
  p_steps text[],
  p_custom jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
volatile
set search_path = ''
as $fn$
declare
  v_actor uuid := (select auth.uid());
  v_run record;
  v_id uuid;
  v_title text := btrim(coalesce(p_title, ''));
  v_step text;
  v_position integer;
begin
  if v_actor is null then
    raise exception 'approve_agent_work_item requires an authenticated caller' using errcode = '42501';
  end if;

  -- One decision per suggestion at a time. A second press waits here, then finds it decided.
  perform pg_advisory_xact_lock(hashtextextended('agent_action:' || p_run_id::text, 0));

  -- The caller's own run, by policy; anyone else's reads as absent.
  select r.organization_id, r.proposed_action, r.action_outcome, r.action_record_id
    into v_run
    from public.agent_runs r
   where r.id = p_run_id;

  if not found then
    raise exception 'No such suggestion.' using errcode = 'P0002';
  end if;
  if v_run.proposed_action ->> 'name' is distinct from 'propose_work_item' then
    raise exception 'That suggestion is not a Work item draft.' using errcode = '22023';
  end if;
  if v_run.action_outcome = 'done' and v_run.action_record_id is not null then
    -- Already approved: the retry gets the item the first press made.
    return v_run.action_record_id;
  end if;
  if v_run.action_outcome is distinct from 'pending' then
    raise exception 'That has already been decided.' using errcode = '55000';
  end if;

  if length(v_title) = 0 or length(v_title) > 300 then
    raise exception 'A Work item needs a title of at most 300 characters.' using errcode = '22023';
  end if;
  if coalesce(cardinality(p_steps), 0) > 12 then
    raise exception 'A draft can carry at most 12 steps.' using errcode = '22023';
  end if;

  -- The ordinary path: the caller's own `work_item.create`, decided by the policies on work_items.
  v_id := public.create_work_item(v_run.organization_id, v_title, p_status_id, null, null, null, null, coalesce(p_custom, '{}'::jsonb));

  select coalesce(max(c.position) + 1, 0) into v_position
    from public.work_item_checklist_items c
   where c.organization_id = v_run.organization_id and c.work_item_id = v_id;

  foreach v_step in array coalesce(p_steps, '{}'::text[]) loop
    v_step := btrim(v_step);
    continue when v_step = '';
    if length(v_step) > 200 then
      raise exception 'A step can be at most 200 characters.' using errcode = '22023';
    end if;
    perform public.add_checklist_item(v_id, v_step, v_position);
    v_position := v_position + 1;
  end loop;

  perform app.record_agent_action_result(p_run_id, v_id);
  return v_id;
end;
$fn$;

comment on function public.approve_agent_work_item(uuid, text, uuid, text[], jsonb) is
  'Carries out one pending propose_work_item suggestion as the caller: creates the Work item and its steps through the ordinary functions, records the result on the run, and returns the same item on a retry.';

revoke all on function public.approve_agent_work_item(uuid, text, uuid, text[], jsonb) from public;
grant execute on function public.approve_agent_work_item(uuid, text, uuid, text[], jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Whether a model answers this business's Agent
-- ---------------------------------------------------------------------------

create function public.ai_operator_readiness(p_organization_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
begin
  if not (app.has_capability(p_organization_id, 'organization.manage')
          or app.has_capability(p_organization_id, 'assistant.ask')) then
    raise exception 'Agent access denied.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'modelAssigned', exists (
      select 1
        from public.platform_ai_runtime_assignments a
        join public.platform_provider_accounts acc on acc.id = a.provider_account_id
       where a.capability = 'operator_assistant'
         and acc.status = 'active'
         and acc.secret_id is not null));
end;
$fn$;

comment on function public.ai_operator_readiness(uuid) is
  'Whether GildOps has assigned a usable model to the operator assistant capability. A yes or no only; provider, account and model stay Platform state.';

revoke all on function public.ai_operator_readiness(uuid) from public;
grant execute on function public.ai_operator_readiness(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Saving an agent: the new read tool, and which suggestions it may make
-- ---------------------------------------------------------------------------

-- As `20261203203645`, plus `work_type_review` among the tools and an optional `actions` list. An
-- agent saved without the list keeps every suggestion its policy allows (`app.ai.configuration`).
create or replace function public.save_ai_assistant(p_organization_id uuid, p_id uuid, p_name text, p_instructions text, p_configuration jsonb, p_expected_draft integer default null::integer)
 returns uuid
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_id uuid; v_draft integer;
begin
  perform app.require_ai_manager(p_organization_id);
  if jsonb_typeof(p_configuration)<>'object' or pg_column_size(p_configuration)>24000
    or coalesce(p_configuration->>'policy','read_only') not in ('read_only','suggest','human_approval')
    or jsonb_typeof(coalesce(p_configuration->'tools','[]'))<>'array'
    or jsonb_typeof(coalesce(p_configuration->'actions','[]'))<>'array' then
    raise exception 'Invalid agent policy.' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_array_elements_text(coalesce(p_configuration->'tools','[]')) t
      where t not in ('work_at_risk','customers_not_contacted','schedule_ahead','invoiced_and_incurred','work_marked_complete','time_committed','work_type_review','inspect_provider_accounts','verify_provider_connection','reconcile_provider_account','inspect_provider_resources','review_provider_operations')) then
    raise exception 'Unsupported tool.' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_array_elements_text(coalesce(p_configuration->'actions','[]')) a
      where a not in ('propose_reschedule','propose_calendar_event','propose_work_item')) then
    raise exception 'Unsupported suggestion.' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_array_elements_text(coalesce(p_configuration->'tools','[]')) t
      where t in ('inspect_provider_accounts','verify_provider_connection','reconcile_provider_account','inspect_provider_resources','review_provider_operations')) then
    perform public.provider_check_actor(p_organization_id);
  end if;
  if p_id is null then
    insert into public.ai_assistants(organization_id,name,instructions,configuration,created_by,updated_by)
    values(p_organization_id,btrim(p_name),p_instructions,p_configuration,auth.uid(),auth.uid()) returning id into v_id;
  else
    select draft_number into v_draft from public.ai_assistants where organization_id=p_organization_id and id=p_id for update;
    if not found then raise exception 'Agent not found.' using errcode='42501'; end if;
    if p_expected_draft is distinct from v_draft then raise exception 'Agent changed. Reload before saving.' using errcode='P0001'; end if;
    update public.ai_assistants set name=btrim(p_name),instructions=p_instructions,configuration=p_configuration,
      draft_number=draft_number+1,updated_by=auth.uid(),updated_at=now() where id=p_id returning id into v_id;
  end if;
  return v_id;
end $function$;
