-- Calendar: its own permissions, an assignee, who acted, and Google Calendar write-back (ADR-065).
--
-- Until now any member could read and create native calendar events, and only the creator or a
-- member who changes business settings could edit or cancel one. Google calendars could only be
-- read into Library Sources. This migration:
--
--   1. makes viewing, creating, editing anyone's, assigning and configuring calendar sync five
--      permissions, granted so that no existing role loses anything it could do;
--   2. records, on each native event, an assignee, whether a person, a person through the
--      assistant, an automation or a synchronization acted, and whether it came from outside;
--   3. moves every write to an event behind functions that check those permissions, keep the
--      attribution honest and leave one entry in the business's event log;
--   4. adds a per-calendar mode (Import only, Publish only, Two-way) and conflict policy, the link
--      between a native event and its Google copy, and the machine-only functions that reconcile
--      what Google reports and send what GildOps changed.
--
-- Nothing already recorded is rewritten: existing events keep their creator, workspace and times.

-- ---------------------------------------------------------------------------
-- 1. Permissions
-- ---------------------------------------------------------------------------
create function pg_temp.add_calendar_capabilities() returns void
language plpgsql as $$
declare
  v_constraint text; v_before text[]; v_after text[];
  v_add constant text[] := array['calendar.read', 'calendar.event.create', 'calendar.event.manage',
                                 'calendar.event.assign', 'calendar.configure'];
begin
  select pg_get_constraintdef(oid) into v_constraint from pg_constraint
    where conrelid = 'public.roles'::regclass and conname = 'roles_capabilities_known';
  select array_agg(distinct m[1]) into v_before from regexp_matches(v_constraint, '''([^'']+)''::text', 'g') m;
  v_after := v_before || array(select c from unnest(v_add) c where not c = any(v_before));
  alter table public.roles drop constraint roles_capabilities_known;
  execute format('alter table public.roles add constraint roles_capabilities_known check (capabilities <@ array[%s]::text[])',
    (select string_agg(quote_literal(c), ',' order by c) from unnest(v_after) c));
  -- Only additions, so no business can be left without someone who manages roles; the guard
  -- that refuses changes in such a business is set aside for these statements alone.
  alter table public.roles disable trigger roles_capabilities_update_guard;
  -- Membership alone allowed reading and creating events: every role keeps both.
  update public.roles set capabilities = capabilities
      || array(select c from unnest(array['calendar.read', 'calendar.event.create']) c where not c = any(capabilities))
    where not capabilities @> array['calendar.read', 'calendar.event.create'];
  -- Editing and cancelling anyone's event was `organization.manage`. Assignment is new; it goes to
  -- the same roles, and to unrestricted administrators (every permission that existed before).
  update public.roles set capabilities = capabilities
      || array(select c from unnest(array['calendar.event.manage', 'calendar.event.assign']) c where not c = any(capabilities))
    where ('organization.manage' = any(capabilities) or capabilities @> v_before)
      and not capabilities @> array['calendar.event.manage', 'calendar.event.assign'];
  -- Configuring a calendar's synchronization took `integration.manage` and `work_item.schedule`.
  update public.roles set capabilities = capabilities || array['calendar.configure']
    where (capabilities @> array['integration.manage', 'work_item.schedule'] or capabilities @> v_before)
      and not 'calendar.configure' = any(capabilities);
  alter table public.roles enable trigger roles_capabilities_update_guard;
  if (select tgenabled from pg_trigger where tgrelid = 'public.roles'::regclass and tgname = 'roles_capabilities_update_guard') <> 'O' then
    raise exception 'roles_capabilities_update_guard was not restored';
  end if;
end $$;
select pg_temp.add_calendar_capabilities();
drop function pg_temp.add_calendar_capabilities();

-- Template and draft-setup roles gain the same, by the same rules.
create function pg_temp.calendar_role(p_role jsonb) returns jsonb
language sql immutable as $$
  select jsonb_set(p_role, '{capabilities}', to_jsonb(array(select distinct c from unnest(
    array(select jsonb_array_elements_text(coalesce(p_role->'capabilities', '[]'::jsonb)))
    || array['calendar.read', 'calendar.event.create']
    || case when coalesce(p_role->'capabilities' ? 'organization.manage', false)
            then array['calendar.event.manage', 'calendar.event.assign'] else array[]::text[] end
    || case when coalesce(p_role->'capabilities' ?& array['integration.manage', 'work_item.schedule'], false)
            then array['calendar.configure'] else array[]::text[] end) c order by c)));
$$;
-- A template's roles are copies of the role presets (`lib/domain/tenancy/role-presets.ts`), so a
-- role named after a preset takes that preset's calendar permissions exactly; any other role takes
-- the rule above.
create function pg_temp.calendar_template_role(p_role jsonb) returns jsonb
language sql immutable as $$
  select coalesce(
    (select jsonb_set(p_role, '{capabilities}', to_jsonb(array(select distinct c from unnest(
       array(select jsonb_array_elements_text(coalesce(p_role->'capabilities', '[]'::jsonb))) || preset.calendar) c order by c)))
       from (values
         ('Administrator', array['calendar.read', 'calendar.event.create', 'calendar.event.manage', 'calendar.event.assign', 'calendar.configure']),
         ('Manager', array['calendar.read', 'calendar.event.create', 'calendar.event.manage', 'calendar.event.assign']),
         ('Sales', array['calendar.read', 'calendar.event.create']),
         ('Support', array['calendar.read', 'calendar.event.create']),
         ('Dispatcher', array['calendar.read', 'calendar.event.create', 'calendar.event.assign']),
         ('Technician', array['calendar.read', 'calendar.event.create']),
         ('Viewer', array['calendar.read'])) as preset(name, calendar)
      where preset.name = p_role->>'name'),
    pg_temp.calendar_role(p_role));
$$;
update public.industry_templates t
   set shape = jsonb_set(t.shape, '{roles}', (
     select jsonb_agg(pg_temp.calendar_template_role(r) order by position)
       from jsonb_array_elements(t.shape->'roles') with ordinality as e(r, position)))
 where jsonb_typeof(t.shape->'roles') = 'array'
   and exists (select 1 from jsonb_array_elements(t.shape->'roles') r where not coalesce(r->'capabilities' ? 'calendar.read', false));
with updated as (
  update public.configuration_proposals p
     set shape = jsonb_set(p.shape, '{roles}', (
       select jsonb_agg(pg_temp.calendar_role(r) order by position)
         from jsonb_array_elements(p.shape->'roles') with ordinality as e(r, position)))
   where p.outcome in ('draft', 'failed')
     and jsonb_typeof(p.shape->'roles') = 'array'
     and exists (select 1 from jsonb_array_elements(p.shape->'roles') r where not coalesce(r->'capabilities' ? 'calendar.read', false))
  returning p.id, p.organization_id, p.outcome
)
insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  select organization_id, '00000000-0000-4000-8000-0000000000a3', 'configuration_proposal', id, 'configuration_proposal.roles_updated',
         jsonb_build_object('added', 'calendar permissions', 'outcome', outcome, 'recorded_by', 'migration',
           'migration', '20261213120000_calendar_permissions_assignment_and_google_two_way')
    from updated;
drop function pg_temp.calendar_template_role(jsonb);
drop function pg_temp.calendar_role(jsonb);

-- An agent reading a connected calendar needs what a person needs to see events.
update public.integration_capability_permissions set required_permission = 'calendar.read'
 where capability_key = 'calendar.events.list';

-- ---------------------------------------------------------------------------
-- 2. What an event records
-- ---------------------------------------------------------------------------
alter table public.calendar_events
  alter column created_by drop not null,
  add column all_day boolean not null default false,
  add column assignee_membership_id uuid,
  add column origin text not null default 'gildops' check (origin in ('gildops', 'external')),
  add column acting_principal text not null default 'person'
    check (acting_principal in ('person', 'assistant', 'automation', 'synchronization')),
  add column updated_at timestamptz not null default now(),
  add column updated_by uuid references auth.users(id),
  add constraint calendar_events_org_id_unique unique (organization_id, id),
  add constraint calendar_events_assignee foreign key (organization_id, assignee_membership_id)
    references public.memberships(organization_id, id) on delete set null (assignee_membership_id),
  -- A person (directly or through the assistant or an automation they own) is accountable for
  -- every event GildOps originates; only an event that arrived from outside has no creator.
  add constraint calendar_events_attribution check (
    (origin = 'external' and acting_principal = 'synchronization' and created_by is null)
    or (origin = 'gildops' and acting_principal <> 'synchronization' and created_by is not null));
update public.calendar_events set updated_at = created_at;
create index calendar_events_assignee on public.calendar_events(organization_id, assignee_membership_id, starts_at)
  where assignee_membership_id is not null;

comment on column public.calendar_events.created_by is
  'The accountable person. Null only for an event that arrived from an external calendar (origin = external).';
comment on column public.calendar_events.acting_principal is
  'Who acted when the event was created: the person, the person through the assistant, an automation, or a synchronization.';

-- Every write goes through the functions below; direct writes are withdrawn.
drop policy calendar_events_read on public.calendar_events;
drop policy calendar_events_create on public.calendar_events;
drop policy calendar_events_update on public.calendar_events;
revoke insert, update, delete on public.calendar_events from authenticated;
create policy calendar_events_read on public.calendar_events for select to authenticated
  using (organization_id in (select app.tenant_ids_with('calendar.read')));

create function app.calendar_fields_hash(p_title text, p_starts timestamptz, p_ends timestamptz, p_all_day boolean, p_notes text)
returns text language sql immutable set search_path = '' as $$
  select md5(concat_ws(chr(31), p_title, extract(epoch from p_starts)::bigint::text, extract(epoch from p_ends)::bigint::text,
    p_all_day::text, coalesce(btrim(p_notes), '')));
$$;

-- The caller's active membership in a business, or null.
create function app.calendar_member(p_organization_id uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select m.id from public.memberships m
   where m.organization_id = p_organization_id and m.user_id = (select auth.uid()) and m.status = 'active';
$$;
revoke all on function app.calendar_member(uuid) from public, anon, authenticated;

-- Anyone's event with `calendar.event.manage`; one's own or one assigned to oneself with create.
-- Strictly true or false: an event with no creator or no assignee must never compare to unknown,
-- because `if not <unknown>` does not refuse.
create function app.calendar_may_edit(p_event public.calendar_events) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.has_capability(p_event.organization_id, 'calendar.event.manage')
      or (app.has_capability(p_event.organization_id, 'calendar.event.create')
          and (p_event.created_by is not distinct from (select auth.uid()) and p_event.created_by is not null
               or (p_event.assignee_membership_id is not null
                   and p_event.assignee_membership_id is not distinct from app.calendar_member(p_event.organization_id)))), false);
$$;
revoke all on function app.calendar_may_edit(public.calendar_events) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Calendar synchronization settings and links
-- ---------------------------------------------------------------------------
create table public.calendar_sync_settings (
  organization_id uuid not null,
  resource_id uuid primary key,
  mode text not null default 'import' check (mode in ('import', 'publish', 'two_way')),
  conflict_policy text not null default 'flag' check (conflict_policy in ('flag', 'origin', 'latest')),
  workspace text check (workspace in ('crm','communications','marketing','support','field','finance','automations','ai','studio')),
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  foreign key (organization_id, resource_id) references public.integration_resources(organization_id, id) on delete cascade,
  constraint calendar_sync_settings_workspace check (mode = 'import' or workspace is not null)
);
comment on table public.calendar_sync_settings is
  'Per selected external calendar: whether GildOps only reads it, only publishes to it, or both, and who wins when both changed (ADR-065).';

create table public.calendar_event_links (
  organization_id uuid not null,
  event_id uuid primary key,
  resource_id uuid not null,
  external_id text not null check (length(external_id) between 5 and 1024),
  state text not null check (state in ('pending_push', 'in_sync', 'conflict', 'error', 'external_deleted', 'detached')),
  remote_etag text,
  synced_hash text,
  remote_updated_at timestamptz,
  conflict jsonb check (conflict is null or pg_column_size(conflict) <= 32000),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text check (last_error is null or length(last_error) <= 300),
  lease_id uuid,
  lease_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, resource_id, external_id),
  foreign key (organization_id, event_id) references public.calendar_events(organization_id, id) on delete cascade,
  foreign key (organization_id, resource_id) references public.integration_resources(organization_id, id) on delete cascade
);
create index calendar_event_links_due on public.calendar_event_links(next_attempt_at) where state = 'pending_push';
comment on table public.calendar_event_links is
  'One native event and its copy in one external calendar. Written only by the calendar functions; the etag, hash and lease never reach a tenant session.';

alter table public.calendar_sync_settings enable row level security;
alter table public.calendar_sync_settings force row level security;
alter table public.calendar_event_links enable row level security;
alter table public.calendar_event_links force row level security;
revoke all on public.calendar_sync_settings, public.calendar_event_links from public, anon, authenticated;
create policy calendar_sync_settings_read on public.calendar_sync_settings for select to authenticated
  using (organization_id in (select app.tenant_ids_with('calendar.read')));
create policy calendar_event_links_read on public.calendar_event_links for select to authenticated
  using (organization_id in (select app.tenant_ids_with('calendar.read')));
grant select on public.calendar_sync_settings to authenticated;
grant select (organization_id, event_id, resource_id, external_id, state, conflict, attempts, next_attempt_at, last_error, updated_at)
  on public.calendar_event_links to authenticated;

-- Synchronized calendar records are read with the calendar permission, not Work's.
drop policy integration_resource_records_read on public.integration_resource_records;
create policy integration_resource_records_read on public.integration_resource_records for select to authenticated
  using(organization_id in(select app.current_tenant_ids()) and exists(select 1 from public.integration_resources r
    where r.id=resource_id and app.has_capability(r.organization_id,
      case when r.resource_type in ('google_calendar','microsoft_calendar') then 'calendar.read' else 'document.create' end)));

create or replace function public.configure_integration_resource_sync(p_resource_id uuid,p_enabled boolean,p_parameters jsonb)
returns void language plpgsql security definer set search_path='' as $fn$
declare r public.integration_resources; s public.integration_resource_syncs;
begin
  select * into r from public.integration_resources where id=p_resource_id;
  if r.id is null or r.status<>'active' or r.organization_id not in(select app.current_tenant_ids())
     or not app.has_capability(r.organization_id,'integration.manage')
     or not app.has_capability(r.organization_id,case when r.resource_type in('google_calendar','microsoft_calendar') then 'calendar.configure' else 'document.create' end)
     or r.resource_type not in('google_calendar','google_drive_folder','google_drive','google_sheet','microsoft_calendar','microsoft_drive_folder','microsoft_drive','microsoft_workbook') then
    raise exception 'resource not permitted' using errcode='42501';
  end if;
  if jsonb_typeof(p_parameters)<>'object' or pg_column_size(p_parameters)>4000
     or exists(select 1 from jsonb_object_keys(p_parameters) k where k not in('range','worksheet','key_column','start','end')) then
    raise exception 'invalid synchronization parameters' using errcode='22023';
  end if;
  select * into s from public.integration_resource_syncs where resource_id=p_resource_id for update;
  if s.lease_until>now() and p_enabled and s.parameters<>p_parameters then
    raise exception 'synchronization is running; try again after it finishes' using errcode='55000';
  end if;
  if p_parameters ? 'key_column' and (jsonb_typeof(p_parameters->'key_column')<>'number' or (p_parameters->>'key_column')::numeric not between 0 and 100 or mod((p_parameters->>'key_column')::numeric,1)<>0) then
    raise exception 'invalid key column' using errcode='22023';
  end if;
  insert into public.integration_resource_syncs(organization_id,resource_id,enabled,parameters)
  values(r.organization_id,r.id,p_enabled,p_parameters)
  on conflict(resource_id) do update set enabled=excluded.enabled, parameters=excluded.parameters,
    cursor=case when public.integration_resource_syncs.parameters<>excluded.parameters then '{}'::jsonb else public.integration_resource_syncs.cursor end,
    state=case when public.integration_resource_syncs.parameters<>excluded.parameters then 'idle' else public.integration_resource_syncs.state end,
    last_success_at=case when public.integration_resource_syncs.parameters<>excluded.parameters then null else public.integration_resource_syncs.last_success_at end,
    next_run_at=now();
end;$fn$;

-- ---------------------------------------------------------------------------
-- 4. Writing events
-- ---------------------------------------------------------------------------
create function app.calendar_log(p_organization_id uuid, p_actor uuid, p_event_id uuid, p_action text, p_payload jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, coalesce(p_actor, '00000000-0000-4000-8000-0000000000a5'), 'calendar_event', p_event_id, p_action, p_payload);
$$;
revoke all on function app.calendar_log(uuid, uuid, uuid, text, jsonb) from public, anon, authenticated;

-- A native event GildOps will also keep in one external calendar.
create function app.publish_calendar_event(p_event public.calendar_events, p_resource_id uuid) returns void
language plpgsql security definer set search_path = '' as $fn$
begin
  if not exists (select 1 from public.integration_resources r
                   join public.calendar_sync_settings s on s.resource_id = r.id
                  where r.id = p_resource_id and r.organization_id = p_event.organization_id and r.status = 'active'
                    and r.resource_type = 'google_calendar' and s.mode in ('publish', 'two_way')) then
    raise exception 'Choose a Google calendar that GildOps publishes to.' using errcode = '22023';
  end if;
  -- The event's own id, without hyphens, is a valid Google event id: sending it twice can never
  -- create two copies.
  insert into public.calendar_event_links (organization_id, event_id, resource_id, external_id, state)
  values (p_event.organization_id, p_event.id, p_resource_id, replace(p_event.id::text, '-', ''), 'pending_push');
end;
$fn$;
revoke all on function app.publish_calendar_event(public.calendar_events, uuid) from public, anon, authenticated;

create function public.save_calendar_event(
  p_organization_id uuid, p_id uuid, p_workspace text, p_title text, p_starts_at timestamptz, p_ends_at timestamptz,
  p_all_day boolean default false, p_notes text default null, p_assignee_membership_id uuid default null,
  p_google_resource_id uuid default null, p_acting_principal text default 'person')
returns uuid language plpgsql security definer set search_path = '' as $fn$
declare
  v_actor uuid := (select auth.uid());
  v_member uuid := app.calendar_member(p_organization_id);
  v_tz text;
  v_title text := btrim(coalesce(p_title, ''));
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  v_starts timestamptz := p_starts_at;
  v_ends timestamptz := p_ends_at;
  v_principal text := coalesce(p_acting_principal, 'person');
  v_event public.calendar_events;
  v_link public.calendar_event_links;
  v_before text;
  v_previous_assignee uuid;
begin
  if v_actor is null or v_member is null then
    raise exception 'calendar event not permitted' using errcode = '42501';
  end if;
  -- A person acts directly or through the assistant; automations and synchronization have their own doors.
  if v_principal not in ('person', 'assistant') then
    raise exception 'invalid acting principal' using errcode = '22023';
  end if;
  if length(v_title) not between 1 and 200 then raise exception 'Enter a title up to 200 characters.' using errcode = '22023'; end if;
  if length(coalesce(v_notes, '')) > 10000 then raise exception 'Notes must be 10,000 characters or fewer.' using errcode = '22023'; end if;
  if p_starts_at is null or p_ends_at is null then raise exception 'Enter a start and an end.' using errcode = '22023'; end if;
  select timezone into v_tz from public.organizations where id = p_organization_id;
  if coalesce(p_all_day, false) then
    v_starts := ((p_starts_at at time zone v_tz)::date)::timestamp at time zone v_tz;
    v_ends := (greatest(((p_ends_at at time zone v_tz) - interval '1 microsecond')::date + 1,
                        (p_starts_at at time zone v_tz)::date + 1))::timestamp at time zone v_tz;
  end if;
  if v_ends <= v_starts then raise exception 'End must be after start.' using errcode = '22023'; end if;
  if p_assignee_membership_id is not null and not exists (
       select 1 from public.memberships m where m.id = p_assignee_membership_id
          and m.organization_id = p_organization_id and m.status = 'active') then
    raise exception 'Choose an active member.' using errcode = '22023';
  end if;

  if p_id is null then
    if not app.has_capability(p_organization_id, 'calendar.event.create') then
      raise exception 'calendar event not permitted' using errcode = '42501';
    end if;
    if p_assignee_membership_id is not null and p_assignee_membership_id <> v_member
       and not app.has_capability(p_organization_id, 'calendar.event.assign') then
      raise exception 'assigning calendar events is not permitted' using errcode = '42501';
    end if;
    insert into public.calendar_events (organization_id, workspace, title, starts_at, ends_at, all_day, notes, created_by,
      assignee_membership_id, origin, acting_principal, updated_by)
    values (p_organization_id, p_workspace, v_title, v_starts, v_ends, coalesce(p_all_day, false), v_notes, v_actor,
      p_assignee_membership_id, 'gildops', v_principal, v_actor)
    returning * into v_event;
    perform app.calendar_log(p_organization_id, v_actor, v_event.id, 'calendar_event.created',
      jsonb_build_object('acting_principal', v_principal, 'workspace', p_workspace, 'assignee_membership_id', p_assignee_membership_id));
    if p_google_resource_id is not null then perform app.publish_calendar_event(v_event, p_google_resource_id); end if;
    return v_event.id;
  end if;

  select * into v_event from public.calendar_events where id = p_id and organization_id = p_organization_id for update;
  if v_event.id is null or not app.calendar_may_edit(v_event) then
    raise exception 'calendar event not permitted' using errcode = '42501';
  end if;
  if v_event.status <> 'scheduled' then raise exception 'This event is cancelled.' using errcode = '55000'; end if;
  if p_assignee_membership_id is distinct from v_event.assignee_membership_id
     and not app.has_capability(p_organization_id, 'calendar.event.assign') then
    raise exception 'assigning calendar events is not permitted' using errcode = '42501';
  end if;
  select * into v_link from public.calendar_event_links where event_id = p_id for update;
  if v_event.origin = 'external' and not exists (select 1 from public.calendar_sync_settings s
       where s.resource_id = v_link.resource_id and s.mode = 'two_way') then
    raise exception 'This event is changed in its own calendar.' using errcode = '55000';
  end if;
  if v_link.state = 'conflict' then
    raise exception 'Choose which version to keep first.' using errcode = '55000';
  end if;
  v_before := app.calendar_fields_hash(v_event.title, v_event.starts_at, v_event.ends_at, v_event.all_day, v_event.notes);
  v_previous_assignee := v_event.assignee_membership_id;
  update public.calendar_events
     set title = v_title, starts_at = v_starts, ends_at = v_ends, all_day = coalesce(p_all_day, false), notes = v_notes,
         assignee_membership_id = p_assignee_membership_id, updated_at = now(), updated_by = v_actor
   where id = p_id
  returning * into v_event;
  if v_link.event_id is not null and v_link.state not in ('detached', 'external_deleted')
     and app.calendar_fields_hash(v_event.title, v_event.starts_at, v_event.ends_at, v_event.all_day, v_event.notes) <> v_before then
    update public.calendar_event_links set state = 'pending_push', attempts = 0, next_attempt_at = now(), last_error = null, updated_at = now()
     where event_id = p_id;
  end if;
  if v_link.event_id is null and p_google_resource_id is not null then perform app.publish_calendar_event(v_event, p_google_resource_id); end if;
  perform app.calendar_log(p_organization_id, v_actor, p_id, 'calendar_event.updated',
    jsonb_build_object('acting_principal', v_principal, 'fields_changed',
      app.calendar_fields_hash(v_event.title, v_event.starts_at, v_event.ends_at, v_event.all_day, v_event.notes) <> v_before));
  if p_assignee_membership_id is distinct from v_previous_assignee then
    perform app.calendar_log(p_organization_id, v_actor, p_id, 'calendar_event.assigned',
      jsonb_build_object('from', v_previous_assignee, 'to', p_assignee_membership_id, 'acting_principal', v_principal));
  end if;
  return p_id;
end;
$fn$;
revoke all on function public.save_calendar_event(uuid, uuid, text, text, timestamptz, timestamptz, boolean, text, uuid, uuid, text) from public, anon;
grant execute on function public.save_calendar_event(uuid, uuid, text, text, timestamptz, timestamptz, boolean, text, uuid, uuid, text) to authenticated;

-- Assignment is its own decision and its own log entry, so it is its own door.
create function public.assign_calendar_event(p_organization_id uuid, p_id uuid, p_assignee_membership_id uuid)
returns void language plpgsql security definer set search_path = '' as $fn$
declare v_event public.calendar_events;
begin
  if not app.has_capability(p_organization_id, 'calendar.event.assign') then
    raise exception 'assigning calendar events is not permitted' using errcode = '42501';
  end if;
  select * into v_event from public.calendar_events where id = p_id and organization_id = p_organization_id for update;
  if v_event.id is null then raise exception 'calendar event not permitted' using errcode = '42501'; end if;
  if v_event.status <> 'scheduled' then raise exception 'This event is cancelled.' using errcode = '55000'; end if;
  if p_assignee_membership_id is not null and not exists (
       select 1 from public.memberships m where m.id = p_assignee_membership_id
          and m.organization_id = p_organization_id and m.status = 'active') then
    raise exception 'Choose an active member.' using errcode = '22023';
  end if;
  if p_assignee_membership_id is not distinct from v_event.assignee_membership_id then return; end if;
  update public.calendar_events set assignee_membership_id = p_assignee_membership_id, updated_at = now(), updated_by = (select auth.uid())
   where id = p_id;
  perform app.calendar_log(p_organization_id, (select auth.uid()), p_id, 'calendar_event.assigned',
    jsonb_build_object('from', v_event.assignee_membership_id, 'to', p_assignee_membership_id));
end;
$fn$;
revoke all on function public.assign_calendar_event(uuid, uuid, uuid) from public, anon;
grant execute on function public.assign_calendar_event(uuid, uuid, uuid) to authenticated;

create function public.cancel_calendar_event(p_organization_id uuid, p_id uuid)
returns void language plpgsql security definer set search_path = '' as $fn$
declare v_event public.calendar_events; v_link public.calendar_event_links;
begin
  select * into v_event from public.calendar_events where id = p_id and organization_id = p_organization_id for update;
  if v_event.id is null or not app.calendar_may_edit(v_event) then
    raise exception 'calendar event not permitted' using errcode = '42501';
  end if;
  if v_event.status <> 'scheduled' then return; end if;
  select * into v_link from public.calendar_event_links where event_id = p_id for update;
  if v_event.origin = 'external' and not exists (select 1 from public.calendar_sync_settings s
       where s.resource_id = v_link.resource_id and s.mode = 'two_way') then
    raise exception 'This event is changed in its own calendar.' using errcode = '55000';
  end if;
  if v_link.state = 'conflict' then raise exception 'Choose which version to keep first.' using errcode = '55000'; end if;
  update public.calendar_events set status = 'cancelled', updated_at = now(), updated_by = (select auth.uid()) where id = p_id;
  if v_link.event_id is not null and v_link.state not in ('detached', 'external_deleted') then
    update public.calendar_event_links
       set state = case when remote_etag is null then 'in_sync' else 'pending_push' end,
           attempts = 0, next_attempt_at = now(), last_error = null, updated_at = now()
     where event_id = p_id;
  end if;
  perform app.calendar_log(p_organization_id, (select auth.uid()), p_id, 'calendar_event.cancelled', '{}'::jsonb);
end;
$fn$;
revoke all on function public.cancel_calendar_event(uuid, uuid) from public, anon;
grant execute on function public.cancel_calendar_event(uuid, uuid) to authenticated;

-- What a Google event says, in GildOps' terms. All-day dates are midnights in the business's zone.
create function app.calendar_remote_values(p_remote jsonb, p_tz text,
  out title text, out starts_at timestamptz, out ends_at timestamptz, out all_day boolean, out notes text)
language plpgsql stable set search_path = '' as $fn$
begin
  title := left(coalesce(nullif(btrim(p_remote->>'title'), ''), 'Untitled'), 200);
  all_day := coalesce((p_remote->>'all_day')::boolean, false);
  if all_day then
    starts_at := ((p_remote->>'start_date')::date)::timestamp at time zone p_tz;
    ends_at := ((p_remote->>'end_date')::date)::timestamp at time zone p_tz;
  else
    starts_at := (p_remote->>'starts_at')::timestamptz;
    ends_at := (p_remote->>'ends_at')::timestamptz;
  end if;
  -- A native event has a duration; a zero-length Google event is held as one minute.
  if ends_at is null or ends_at <= starts_at then ends_at := starts_at + interval '1 minute'; end if;
  notes := left(nullif(btrim(p_remote->>'notes'), ''), 10000);
end;
$fn$;

create function app.calendar_apply_remote(p_event_id uuid, p_remote jsonb, p_tz text) returns text
language plpgsql security definer set search_path = '' as $fn$
declare v record;
begin
  select * into v from app.calendar_remote_values(p_remote, p_tz);
  update public.calendar_events
     set title = v.title, starts_at = v.starts_at, ends_at = v.ends_at, all_day = v.all_day, notes = v.notes,
         status = 'scheduled', updated_at = now(), updated_by = '00000000-0000-4000-8000-0000000000a5'
   where id = p_event_id;
  return app.calendar_fields_hash(v.title, v.starts_at, v.ends_at, v.all_day, v.notes);
end;
$fn$;
revoke all on function app.calendar_apply_remote(uuid, jsonb, text) from public, anon, authenticated;

-- A person decides a flagged conflict.
create function public.resolve_calendar_conflict(p_organization_id uuid, p_event_id uuid, p_keep text)
returns void language plpgsql security definer set search_path = '' as $fn$
declare v_event public.calendar_events; v_link public.calendar_event_links; v_tz text; v_hash text;
begin
  select * into v_event from public.calendar_events where id = p_event_id and organization_id = p_organization_id for update;
  if v_event.id is null or not app.calendar_may_edit(v_event) then
    raise exception 'calendar event not permitted' using errcode = '42501';
  end if;
  select * into v_link from public.calendar_event_links where event_id = p_event_id for update;
  if v_link.state is distinct from 'conflict' then raise exception 'There is nothing to resolve.' using errcode = '55000'; end if;
  if p_keep not in ('gildops', 'google') then raise exception 'invalid choice' using errcode = '22023'; end if;
  select timezone into v_tz from public.organizations where id = p_organization_id;
  if coalesce((v_link.conflict->>'deleted')::boolean, false) then
    if p_keep = 'google' then
      update public.calendar_events set status = 'cancelled', updated_at = now(), updated_by = (select auth.uid()) where id = p_event_id;
    end if;
    update public.calendar_event_links set state = 'external_deleted', conflict = null, updated_at = now() where event_id = p_event_id;
  elsif p_keep = 'google' then
    v_hash := app.calendar_apply_remote(p_event_id, v_link.conflict, v_tz);
    update public.calendar_event_links
       set state = 'in_sync', synced_hash = v_hash, remote_etag = v_link.conflict->>'etag', conflict = null, last_error = null, updated_at = now()
     where event_id = p_event_id;
  else
    update public.calendar_event_links
       set state = 'pending_push', remote_etag = v_link.conflict->>'etag', conflict = null, attempts = 0,
           next_attempt_at = now(), last_error = null, updated_at = now()
     where event_id = p_event_id;
  end if;
  perform app.calendar_log(p_organization_id, (select auth.uid()), p_event_id, 'calendar_event.conflict_resolved',
    jsonb_build_object('kept', p_keep));
end;
$fn$;
revoke all on function public.resolve_calendar_conflict(uuid, uuid, text) from public, anon;
grant execute on function public.resolve_calendar_conflict(uuid, uuid, text) to authenticated;

-- Try sending again after a failure the person has dealt with (for example by reconnecting).
create function public.retry_calendar_event_push(p_organization_id uuid, p_event_id uuid)
returns void language plpgsql security definer set search_path = '' as $fn$
declare v_event public.calendar_events;
begin
  select * into v_event from public.calendar_events where id = p_event_id and organization_id = p_organization_id;
  if v_event.id is null or not app.calendar_may_edit(v_event) then
    raise exception 'calendar event not permitted' using errcode = '42501';
  end if;
  update public.calendar_event_links set state = 'pending_push', attempts = 0, next_attempt_at = now(), last_error = null, updated_at = now()
   where event_id = p_event_id and state = 'error';
end;
$fn$;
revoke all on function public.retry_calendar_event_push(uuid, uuid) from public, anon;
grant execute on function public.retry_calendar_event_push(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Configuring a calendar
-- ---------------------------------------------------------------------------
create function public.configure_calendar_sync(p_resource_id uuid, p_mode text, p_conflict_policy text, p_workspace text)
returns void language plpgsql security definer set search_path = '' as $fn$
declare r public.integration_resources; c public.integration_connections; v_previous text;
begin
  select * into r from public.integration_resources where id = p_resource_id;
  if r.id is null or r.organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(r.organization_id, 'integration.manage')
     or not app.has_capability(r.organization_id, 'calendar.configure')
     or r.resource_type <> 'google_calendar' then
    raise exception 'resource not permitted' using errcode = '42501';
  end if;
  if p_mode not in ('import', 'publish', 'two_way') or p_conflict_policy not in ('flag', 'origin', 'latest') then
    raise exception 'invalid calendar synchronization setting' using errcode = '22023';
  end if;
  if p_mode <> 'import' and (p_workspace is null or p_workspace not in ('crm','communications','marketing','support','field','finance','automations','ai','studio')) then
    raise exception 'Choose a workspace.' using errcode = '22023';
  end if;
  select * into c from public.integration_connections where id = r.connection_id;
  if p_mode <> 'import' then
    if r.status <> 'active' or c.status <> 'active' then
      raise exception 'Reconnect this account first.' using errcode = '55000';
    end if;
    if not (c.scopes && array['https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/calendar']) then
      raise exception 'Reconnect this Google account to allow GildOps to change events.' using errcode = '55000';
    end if;
    if coalesce(r.metadata->>'access_role', '') not in ('owner', 'writer') then
      raise exception 'This account cannot change events in this calendar.' using errcode = '55000';
    end if;
  end if;
  select mode into v_previous from public.calendar_sync_settings where resource_id = p_resource_id for update;
  insert into public.calendar_sync_settings (organization_id, resource_id, mode, conflict_policy, workspace, updated_by, updated_at)
  values (r.organization_id, r.id, p_mode, p_conflict_policy, p_workspace, (select auth.uid()), now())
  on conflict (resource_id) do update set mode = excluded.mode, conflict_policy = excluded.conflict_policy,
    workspace = excluded.workspace, updated_by = excluded.updated_by, updated_at = now();
  -- Leaving two-way: events that came from this calendar go back to being read from it.
  if v_previous = 'two_way' and p_mode <> 'two_way' then
    update public.calendar_events e set status = 'cancelled', updated_at = now(), updated_by = (select auth.uid())
      from public.calendar_event_links l
     where l.event_id = e.id and l.resource_id = p_resource_id and e.origin = 'external' and e.status = 'scheduled';
    update public.calendar_event_links l set state = 'detached', updated_at = now()
      from public.calendar_events e
     where l.event_id = e.id and l.resource_id = p_resource_id and e.origin = 'external';
  end if;
  -- Leaving publishing: GildOps stops sending; the copies already in Google stay as they are.
  if coalesce(v_previous, 'import') <> 'import' and p_mode = 'import' then
    update public.calendar_event_links set state = 'detached', updated_at = now()
     where resource_id = p_resource_id and state <> 'detached';
  end if;
  -- Entering two-way: read the whole calendar again so every event is brought in once.
  if p_mode = 'two_way' and v_previous is distinct from 'two_way' then
    update public.integration_resource_syncs set cursor = '{}'::jsonb, state = 'idle', next_run_at = now()
     where resource_id = p_resource_id and (lease_until is null or lease_until < now());
  end if;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (r.organization_id, (select auth.uid()), 'integration_resource', r.id, 'calendar.sync_configured',
    jsonb_build_object('mode', p_mode, 'previous_mode', v_previous, 'conflict_policy', p_conflict_policy, 'workspace', p_workspace));
end;
$fn$;
revoke all on function public.configure_calendar_sync(uuid, text, text, text) from public, anon;
grant execute on function public.configure_calendar_sync(uuid, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. The integration runtime: what Google reported, and what GildOps changed
-- ---------------------------------------------------------------------------
-- Called with the resource's synchronization lease, before the page is committed. Safe to repeat:
-- every decision compares hashes, so a page applied twice changes nothing the second time.
create function public.reconcile_calendar_inbound(p_resource_id uuid, p_lease_id uuid, p_events jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  s public.integration_resource_syncs; cs public.calendar_sync_settings; v_tz text;
  e jsonb; l public.calendar_event_links; n public.calendar_events; v record;
  v_remote_hash text; v_local_changed boolean; v_google_wins boolean; v_deleted boolean;
  v_imported int := 0; v_updated int := 0; v_conflicts int := 0; v_overwritten int := 0;
begin
  select * into s from public.integration_resource_syncs where resource_id = p_resource_id;
  if s.resource_id is null or s.lease_id is distinct from p_lease_id or s.lease_until < now() then
    raise exception 'synchronization lease expired' using errcode = '42501';
  end if;
  select * into cs from public.calendar_sync_settings where resource_id = p_resource_id;
  if cs.resource_id is null or cs.mode = 'import' then return jsonb_build_object('mode', coalesce(cs.mode, 'import')); end if;
  if jsonb_typeof(p_events) <> 'array' then raise exception 'events must be an array' using errcode = '22023'; end if;
  select timezone into v_tz from public.organizations where id = s.organization_id;

  for e in select * from jsonb_array_elements(p_events) loop
    v_deleted := coalesce((e->>'deleted')::boolean, false);
    select * into l from public.calendar_event_links where organization_id = s.organization_id and resource_id = p_resource_id and external_id = e->>'external_id' for update;

    if l.event_id is null then
      -- Only a two-way calendar brings its own events in. Recurring series stay in the calendar.
      continue when cs.mode <> 'two_way' or v_deleted or coalesce((e->>'recurring')::boolean, false);
      select * into v from app.calendar_remote_values(e, v_tz);
      insert into public.calendar_events (organization_id, workspace, title, starts_at, ends_at, all_day, notes, created_by, origin, acting_principal, updated_by)
      values (s.organization_id, cs.workspace, v.title, v.starts_at, v.ends_at, v.all_day, v.notes, null, 'external', 'synchronization',
              '00000000-0000-4000-8000-0000000000a5')
      returning * into n;
      insert into public.calendar_event_links (organization_id, event_id, resource_id, external_id, state, remote_etag, synced_hash, remote_updated_at)
      values (s.organization_id, n.id, p_resource_id, e->>'external_id', 'in_sync', e->>'etag',
              app.calendar_fields_hash(v.title, v.starts_at, v.ends_at, v.all_day, v.notes), (e->>'updated')::timestamptz);
      perform app.calendar_log(s.organization_id, null, n.id, 'calendar_event.imported',
        jsonb_build_object('resource_id', p_resource_id, 'external_id', e->>'external_id'));
      v_imported := v_imported + 1;
      continue;
    end if;
    continue when l.state = 'detached';

    select * into n from public.calendar_events where id = l.event_id for update;
    v_local_changed := l.state = 'pending_push';

    if v_deleted then
      if n.status = 'cancelled' then
        update public.calendar_event_links set state = 'in_sync', remote_etag = coalesce(e->>'etag', remote_etag), conflict = null, updated_at = now()
         where event_id = l.event_id;
        continue;
      end if;
      if v_local_changed and cs.mode = 'two_way' and cs.conflict_policy = 'flag' then
        update public.calendar_event_links set state = 'conflict', conflict = e || jsonb_build_object('deleted', true), updated_at = now()
         where event_id = l.event_id;
        perform app.calendar_log(s.organization_id, null, l.event_id, 'calendar_event.conflict_detected', jsonb_build_object('deleted_in_google', true));
        v_conflicts := v_conflicts + 1;
        continue;
      end if;
      -- A two-way event deleted in Google is cancelled here; a published one is kept and marked.
      if cs.mode = 'two_way' and not (v_local_changed and (
            (cs.conflict_policy = 'origin' and n.origin = 'gildops')
            or (cs.conflict_policy = 'latest' and n.updated_at > coalesce((e->>'updated')::timestamptz, '-infinity')))) then
        update public.calendar_events set status = 'cancelled', updated_at = now(), updated_by = '00000000-0000-4000-8000-0000000000a5'
         where id = l.event_id;
        perform app.calendar_log(s.organization_id, null, l.event_id, 'calendar_event.cancelled_in_google', '{}'::jsonb);
      end if;
      update public.calendar_event_links set state = 'external_deleted', conflict = null, updated_at = now() where event_id = l.event_id;
      continue;
    end if;

    select * into v from app.calendar_remote_values(e, v_tz);
    v_remote_hash := app.calendar_fields_hash(v.title, v.starts_at, v.ends_at, v.all_day, v.notes);
    if v_remote_hash = l.synced_hash then
      -- GildOps' own change coming back, or a change to something GildOps does not hold.
      update public.calendar_event_links set remote_etag = coalesce(e->>'etag', remote_etag),
             remote_updated_at = coalesce((e->>'updated')::timestamptz, remote_updated_at), updated_at = now()
       where event_id = l.event_id;
      continue;
    end if;

    if cs.mode = 'publish' then
      -- GildOps holds a published event: its version is sent again.
      update public.calendar_event_links set remote_etag = e->>'etag', state = 'pending_push', attempts = 0, next_attempt_at = now(), updated_at = now()
       where event_id = l.event_id;
      perform app.calendar_log(s.organization_id, null, l.event_id, 'calendar_event.google_change_overwritten', jsonb_build_object('mode', 'publish'));
      v_overwritten := v_overwritten + 1;
      continue;
    end if;

    if not v_local_changed then
      v_google_wins := true;
    elsif cs.conflict_policy = 'flag' then
      update public.calendar_event_links set state = 'conflict', conflict = e, updated_at = now() where event_id = l.event_id;
      perform app.calendar_log(s.organization_id, null, l.event_id, 'calendar_event.conflict_detected', '{}'::jsonb);
      v_conflicts := v_conflicts + 1;
      continue;
    elsif cs.conflict_policy = 'origin' then
      v_google_wins := n.origin = 'external';
    else
      v_google_wins := coalesce((e->>'updated')::timestamptz, '-infinity') >= n.updated_at;
    end if;

    if v_google_wins then
      perform app.calendar_apply_remote(l.event_id, e, v_tz);
      update public.calendar_event_links
         set state = 'in_sync', synced_hash = v_remote_hash, remote_etag = e->>'etag', conflict = null, last_error = null,
             remote_updated_at = (e->>'updated')::timestamptz, updated_at = now()
       where event_id = l.event_id;
      perform app.calendar_log(s.organization_id, null, l.event_id, 'calendar_event.updated_from_google',
        jsonb_build_object('policy', case when v_local_changed then cs.conflict_policy end));
      v_updated := v_updated + 1;
    else
      update public.calendar_event_links set remote_etag = e->>'etag', state = 'pending_push', attempts = 0, next_attempt_at = now(), updated_at = now()
       where event_id = l.event_id;
      perform app.calendar_log(s.organization_id, null, l.event_id, 'calendar_event.google_change_overwritten',
        jsonb_build_object('policy', cs.conflict_policy));
      v_overwritten := v_overwritten + 1;
    end if;
  end loop;
  return jsonb_build_object('mode', cs.mode, 'imported', v_imported, 'updated', v_updated, 'conflicts', v_conflicts, 'overwritten', v_overwritten);
end;
$fn$;
revoke all on function public.reconcile_calendar_inbound(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.reconcile_calendar_inbound(uuid, uuid, jsonb) to integration_operator;

-- Leases the changes due to be sent, with everything the adapter needs and no credential.
create function public.claim_calendar_pushes(p_event_id uuid default null, p_limit integer default 20)
returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare it record; v_lease uuid; v_items jsonb := '[]'::jsonb; v_tz text; v_operation text;
begin
  for it in
    select l.*, n.title, n.notes, n.all_day, n.starts_at, n.ends_at, n.status, n.organization_id as org,
           r.external_id as calendar_id, c.id as connection_id, c.connector_key
      from public.calendar_event_links l
      join public.calendar_events n on n.id = l.event_id
      join public.integration_resources r on r.id = l.resource_id
      join public.integration_connections c on c.id = r.connection_id
      join public.calendar_sync_settings cs on cs.resource_id = l.resource_id
     where l.state = 'pending_push' and l.next_attempt_at <= now() and (l.lease_until is null or l.lease_until < now())
       and r.status = 'active' and c.status = 'active' and cs.mode in ('publish', 'two_way')
       and (p_event_id is null or l.event_id = p_event_id)
     order by l.next_attempt_at
     limit greatest(1, least(coalesce(p_limit, 20), 50))
     for update of l skip locked
  loop
    if it.status = 'cancelled' and it.remote_etag is null then
      -- Never reached Google: nothing to remove.
      update public.calendar_event_links set state = 'in_sync', updated_at = now() where event_id = it.event_id;
      continue;
    end if;
    v_operation := case when it.status = 'cancelled' then 'delete' when it.remote_etag is null then 'insert' else 'patch' end;
    v_lease := gen_random_uuid();
    update public.calendar_event_links set lease_id = v_lease, lease_until = now() + interval '60 seconds' where event_id = it.event_id;
    select timezone into v_tz from public.organizations where id = it.org;
    v_items := v_items || jsonb_build_object(
      'event_id', it.event_id, 'lease_id', v_lease, 'organization_id', it.org, 'connector_key', it.connector_key,
      'connection_id', it.connection_id, 'calendar_id', it.calendar_id, 'external_id', it.external_id,
      'etag', it.remote_etag, 'operation', v_operation, 'title', it.title, 'notes', it.notes, 'all_day', it.all_day,
      'starts_at', it.starts_at, 'ends_at', it.ends_at, 'timezone', v_tz,
      'start_date', (it.starts_at at time zone v_tz)::date, 'end_date', (it.ends_at at time zone v_tz)::date,
      'hash', app.calendar_fields_hash(it.title, it.starts_at, it.ends_at, it.all_day, it.notes));
  end loop;
  return v_items;
end;
$fn$;
revoke all on function public.claim_calendar_pushes(uuid, integer) from public, anon, authenticated;
grant execute on function public.claim_calendar_pushes(uuid, integer) to integration_operator;

-- outcome: sent | changed_in_google | missing_in_google | retry | failed
create function public.complete_calendar_push(p_event_id uuid, p_lease_id uuid, p_outcome text, p_pushed_hash text,
  p_etag text default null, p_remote_updated timestamptz default null, p_error text default null)
returns void language plpgsql security definer set search_path = '' as $fn$
declare l public.calendar_event_links; n public.calendar_events; v_now_hash text;
begin
  select * into l from public.calendar_event_links where event_id = p_event_id for update;
  if l.event_id is null or l.lease_id is distinct from p_lease_id then
    raise exception 'calendar push lease expired' using errcode = '42501';
  end if;
  select * into n from public.calendar_events where id = p_event_id;
  v_now_hash := app.calendar_fields_hash(n.title, n.starts_at, n.ends_at, n.all_day, n.notes);
  if p_outcome = 'sent' then
    update public.calendar_event_links
       set remote_etag = coalesce(p_etag, remote_etag), remote_updated_at = coalesce(p_remote_updated, remote_updated_at),
           synced_hash = p_pushed_hash,
           -- Changed again while it was being sent: send again.
           state = case when n.status = 'cancelled' or v_now_hash = p_pushed_hash then 'in_sync' else 'pending_push' end,
           attempts = 0, next_attempt_at = now(), last_error = null, lease_id = null, lease_until = null, updated_at = now()
     where event_id = p_event_id;
    perform app.calendar_log(n.organization_id, null, p_event_id, 'calendar_event.sent_to_google',
      jsonb_build_object('cancelled', n.status = 'cancelled'));
  elsif p_outcome = 'changed_in_google' then
    -- Google's copy changed since GildOps last saw it: read it before deciding anything.
    update public.calendar_event_links set next_attempt_at = now() + interval '2 minutes', lease_id = null, lease_until = null,
           last_error = 'Changed in Google since the last synchronization.', updated_at = now()
     where event_id = p_event_id;
    update public.integration_resource_syncs set next_run_at = now() where resource_id = l.resource_id;
  elsif p_outcome = 'missing_in_google' then
    update public.calendar_event_links
       set state = case when n.status = 'cancelled' then 'in_sync' else 'external_deleted' end,
           lease_id = null, lease_until = null, last_error = null, updated_at = now()
     where event_id = p_event_id;
  elsif p_outcome = 'retry' then
    update public.calendar_event_links
       set attempts = attempts + 1,
           state = case when attempts + 1 >= 8 then 'error' else 'pending_push' end,
           next_attempt_at = now() + least(interval '1 minute' * power(2, attempts), interval '6 hours'),
           last_error = left(p_error, 300), lease_id = null, lease_until = null, updated_at = now()
     where event_id = p_event_id;
  elsif p_outcome = 'failed' then
    update public.calendar_event_links set state = 'error', last_error = left(p_error, 300), lease_id = null, lease_until = null, updated_at = now()
     where event_id = p_event_id;
    perform app.calendar_log(n.organization_id, null, p_event_id, 'calendar_event.send_failed', jsonb_build_object('error', left(p_error, 300)));
  else
    raise exception 'invalid outcome' using errcode = '22023';
  end if;
end;
$fn$;
revoke all on function public.complete_calendar_push(uuid, uuid, text, text, text, timestamptz, text) from public, anon, authenticated;
grant execute on function public.complete_calendar_push(uuid, uuid, text, text, text, timestamptz, text) to integration_operator;

-- ---------------------------------------------------------------------------
-- 7. Reading an import-only calendar into the shared Calendar
-- ---------------------------------------------------------------------------
-- The synchronized record, read in place: no native event is created for an import-only calendar.
-- Security invoker, so the record's own row policy (`calendar.read`) decides.
create function public.list_calendar_external_events(p_organization_id uuid, p_from timestamptz, p_before timestamptz)
returns table (resource_id uuid, calendar_name text, external_id text, title text, starts_at timestamptz, ends_at timestamptz,
               all_day boolean, recurring boolean)
language sql stable security invoker set search_path = '' as $$
  with records as (
    select r.id as resource_id, r.display_name as calendar_name, rec.external_id, rec.metadata as m, o.timezone as tz
      from public.integration_resource_records rec
      join public.integration_resources r on r.id = rec.resource_id and r.organization_id = rec.organization_id
      join public.integration_resource_syncs s on s.resource_id = r.id and s.enabled
      join public.organizations o on o.id = r.organization_id
      left join public.calendar_sync_settings cs on cs.resource_id = r.id
     where rec.organization_id = p_organization_id and r.resource_type = 'google_calendar' and r.status = 'active'
       and not rec.deleted and coalesce(cs.mode, 'import') = 'import'
  ), events as (
    select resource_id, calendar_name, external_id,
           left(coalesce(nullif(btrim(m->>'summary'), ''), 'Untitled'), 200) as title,
           case when m->'start' ? 'date' then ((m->'start'->>'date')::date)::timestamp at time zone tz
                else (m->'start'->>'dateTime')::timestamptz end as starts_at,
           case when m->'end' ? 'date' then ((m->'end'->>'date')::date)::timestamp at time zone tz
                else (m->'end'->>'dateTime')::timestamptz end as ends_at,
           m->'start' ? 'date' as all_day,
           (m ? 'recurrence' or m ? 'recurringEventId') as recurring
      from records
     where m ? 'start'
  )
  select * from events
   where recurring or (starts_at < p_before and coalesce(ends_at, starts_at) > p_from)
   order by starts_at, external_id
   limit 1000;
$$;
revoke all on function public.list_calendar_external_events(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.list_calendar_external_events(uuid, timestamptz, timestamptz) to authenticated;
