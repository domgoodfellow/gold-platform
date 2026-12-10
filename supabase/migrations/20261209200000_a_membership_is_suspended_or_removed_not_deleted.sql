-- A membership can be suspended, restored and removed. Until now it could only be created, so the
-- one way to take someone's access away was to delete their account, and a person who had left
-- kept every permission their role gave them.
--
-- The lifecycle, in one table:
--   * active    -- the membership authorizes. The only state any access check accepts.
--   * suspended -- authorizes nothing, keeps its role, and can be restored to exactly that role.
--   * removed   -- authorizes nothing and holds no role. The row stays, with its id, so every
--                  record that names it (calls, cases, tasks, opportunities) keeps its history and
--                  its label. Re-admitting the same person reactivates this row; a person never
--                  has two memberships of one organization.
--
-- Every check that asks "is the caller a member here, and with what role" now asks it of an
-- active membership. Those checks run on every request, so a suspended or removed person loses
-- access on their next request, whatever their sign-in token says. Reads that only put a name on
-- history (display names, case owners, call legs) still see every membership.
--
-- Suspending or removing a member is a role manager's act (`role.manage`), bound by the same
-- rule as assigning a role: you act only on people whose permissions you hold yourself. An
-- organization always keeps an active member who can manage roles, and that invariant is now
-- serialized per organization so two managers demoting each other at once cannot both succeed.

-- ---------------------------------------------------------------------------
-- 1. The lifecycle columns
-- ---------------------------------------------------------------------------

alter table public.memberships
  add column status text not null default 'active',
  add column status_changed_at timestamptz,
  add column status_changed_by uuid references auth.users (id) on delete set null;

alter table public.memberships
  add constraint memberships_status_known check (status in ('active', 'suspended', 'removed'));

-- A removed membership holds no role, so it never blocks a role's deletion and can never be
-- given a role's permissions back by a stray role write. Its last role is in its removal event.
alter table public.memberships alter column role_id drop not null;
alter table public.memberships
  add constraint memberships_role_unless_removed check ((status = 'removed') = (role_id is null));

-- Every access check looks the caller up by (user, organization) among active memberships.
create index memberships_active_user_idx
  on public.memberships (user_id, organization_id)
  where status = 'active';

comment on column public.memberships.status is
  'active authorizes; suspended authorizes nothing and keeps its role; removed authorizes nothing '
  'and holds no role. Changed only by suspend_membership, restore_membership, remove_membership '
  'and re-admission (add_member_by_email, accept_invitation).';
comment on column public.memberships.status_changed_by is
  'Who last changed status. The full history is in events (membership.suspended/restored/removed/readmitted).';

-- ---------------------------------------------------------------------------
-- 2. Access checks ask about active memberships only
-- ---------------------------------------------------------------------------

create or replace function app.current_tenant_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $fn$
  select m.organization_id
  from public.memberships m
  where m.user_id = (select auth.uid())
    and m.status = 'active';
$fn$;

create or replace function app.current_membership(p_organization_id uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select m.id from public.memberships m
   where m.organization_id = p_organization_id and m.user_id = (select auth.uid()) and m.status = 'active'
$$;

create or replace function app.current_role_id(p_organization_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $fn$
  select m.role_id
  from public.memberships m
  where m.user_id = (select auth.uid())
    and m.organization_id = p_organization_id
    and m.status = 'active';
$fn$;

create or replace function app.has_capability(p_organization_id uuid, p_capability text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $fn$
  select exists (
    select 1
      from public.memberships m
      join public.roles r on r.id = m.role_id
     where m.user_id = (select auth.uid())
       and m.organization_id = p_organization_id
       and m.status = 'active'
       and p_capability = any (r.capabilities)
  );
$fn$;

create or replace function app.is_organization_member()
returns boolean
language sql
stable
security definer
set search_path = ''
as $fn$
  select exists (
    select 1 from public.memberships m where m.user_id = (select auth.uid()) and m.status = 'active'
  );
$fn$;

create or replace function app.member_has_capability(p_user_id uuid, p_organization_id uuid, p_capability text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $fn$
  select exists (
    select 1
      from public.memberships m
      join public.roles r on r.id = m.role_id
     where m.user_id = p_user_id
       and m.organization_id = p_organization_id
       and m.status = 'active'
       and p_capability = any (r.capabilities)
  );
$fn$;

create or replace function app.tenant_ids_with(p_capability text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select m.organization_id
    from public.memberships m
    join public.roles r on r.id = m.role_id
   where m.user_id = (select auth.uid())
     and m.status = 'active'
     and p_capability = any (r.capabilities);
$$;

create or replace function app.membership_can_handle_conversations(p_organization_id uuid, p_membership_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships m join public.roles r on r.id = m.role_id and r.organization_id = m.organization_id
     where m.organization_id = p_organization_id and m.id = p_membership_id and m.status = 'active'
       and 'message.send' = any (r.capabilities))
$$;

-- What the caller holds is what their active membership holds.
create or replace function app.assert_may_grant(p_organization_id uuid, p_capabilities text[])
returns void
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid := (select auth.uid());
  v_held  text[];
begin
  if v_actor is null then
    return;
  end if;

  select r.capabilities
    into v_held
    from public.memberships m
    join public.roles r on r.id = m.role_id
   where m.user_id = v_actor
     and m.organization_id = p_organization_id
     and m.status = 'active';

  -- Not an active member, or a member who cannot manage roles at all: this rule has nothing to
  -- add. The table policies and each function's own check refuse the second, with their own message.
  if not found or not ('role.manage' = any (v_held)) then
    return;
  end if;

  if not (coalesce(p_capabilities, '{}') <@ v_held) then
    raise exception 'you can only give permissions you hold yourself'
      using errcode = '42501', detail = 'grant_beyond_own';
  end if;
end;
$fn$;

-- ---------------------------------------------------------------------------
-- 3. Someone can always manage roles, checked one change at a time
-- ---------------------------------------------------------------------------

-- The check used to read the other members without waiting for anyone: two managers each
-- demoting (now also suspending or removing) the other at the same moment both saw the other
-- still in place, and both committed. The lock makes every change that can take role management
-- away in one organization wait for the previous one to commit, and the check that follows reads
-- what that change left.
create function app.assert_keeps_role_manager(p_organization_id uuid, p_role_id uuid default null, p_role_capabilities text[] default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
begin
  perform pg_advisory_xact_lock(hashtextextended('gildops.role_managers:' || p_organization_id::text, 0));

  if not exists (
    select 1
      from public.memberships m
      join public.roles r on r.id = m.role_id and r.organization_id = m.organization_id
     where m.organization_id = p_organization_id
       and m.status = 'active'
       and 'role.manage' = any (case when r.id = p_role_id then p_role_capabilities else r.capabilities end)
  ) then
    raise exception 'that would leave the organization with nobody who can manage roles'
      using errcode = '23514', detail = 'last_manager';
  end if;
end;
$fn$;

revoke all on function app.assert_keeps_role_manager(uuid, uuid, text[]) from public, anon, authenticated;

comment on function app.assert_keeps_role_manager(uuid, uuid, text[]) is
  'Refuses (23514, detail last_manager) when no active member of the organization would hold role.manage. '
  'Takes a per-organization transaction lock first, so concurrent changes are checked one after another. '
  'p_role_id/p_role_capabilities let a role edit be checked before it lands.';

-- A role's own permissions being edited.
create or replace function app.check_role_capabilities_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  perform app.assert_keeps_role_manager(new.organization_id, new.id, new.capabilities);
  return new;
end;
$fn$;

-- A member's role or status changing, by any path.
create function app.check_membership_keeps_role_manager()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if new.status is distinct from old.status or new.role_id is distinct from old.role_id then
    perform app.assert_keeps_role_manager(new.organization_id);
  end if;
  return null;
end;
$fn$;

create trigger memberships_keep_role_manager
  after update of status, role_id on public.memberships
  for each row execute function app.check_membership_keeps_role_manager();

revoke all on function app.check_membership_keeps_role_manager() from public, anon, authenticated;

-- assign_role keeps its contract; the invariant is now the trigger's, and a removed member has
-- no role to change (they are re-admitted by adding or inviting them again).
create or replace function public.assign_role(p_membership_id uuid, p_role_id uuid)
returns void
language plpgsql
volatile
set search_path = ''
as $fn$
declare
  v_actor  uuid := (select auth.uid());
  v_org    uuid;
  v_status text;
begin
  select m.organization_id, m.status into v_org, v_status
    from public.memberships m
   where m.id = p_membership_id;

  if v_status = 'removed' then
    raise exception 'a removed member has no role; add them again to give them one'
      using errcode = '55000', detail = 'membership_removed';
  end if;

  update public.memberships
     set role_id = p_role_id
   where id = p_membership_id
  returning organization_id into v_org;

  -- Null means the row was invisible or the update was refused. Both are the same answer to
  -- the caller, deliberately: distinguishing them would say whether the membership exists.
  if v_org is null then
    raise exception 'no such membership, or you may not change it'
      using errcode = '42501';
  end if;

  insert into public.events
    (organization_id, actor_id, entity_type, entity_id, action, payload)
  values
    (v_org, v_actor, 'membership', p_membership_id, 'membership.role_assigned',
     jsonb_build_object('role_id', p_role_id));
end;
$fn$;

-- ---------------------------------------------------------------------------
-- 4. Releasing a number assignment has one implementation
-- ---------------------------------------------------------------------------

-- The same release a manager makes on a number's page, also made when its member stops being
-- active. The assignment row stays as history (released_at); the number itself, and anything
-- bought from the carrier, is untouched.
create function app.release_phone_number_assignment_core(
  p_organization_id uuid,
  p_assignment_id uuid,
  p_actor uuid,
  p_reason text default null
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_number uuid;
begin
  update public.phone_number_assignments
     set released_at = now(), is_default = false
   where organization_id = p_organization_id and id = p_assignment_id and released_at is null
  returning phone_number_id into v_number;
  if v_number is null then
    return false;
  end if;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, p_actor, 'phone_number', v_number, 'phone_number.released',
          jsonb_strip_nulls(jsonb_build_object('assignment_id', p_assignment_id, 'reason', p_reason)));
  return true;
end;
$fn$;

revoke all on function app.release_phone_number_assignment_core(uuid, uuid, uuid, text) from public, anon, authenticated;

create or replace function public.release_phone_number_assignment(p_organization_id uuid, p_assignment_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
begin
  if p_organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(p_organization_id, 'organization.manage') then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  if not app.release_phone_number_assignment_core(p_organization_id, p_assignment_id, (select auth.uid())) then
    raise exception 'no active assignment here' using errcode = '42501';
  end if;
end;
$fn$;

-- ---------------------------------------------------------------------------
-- 5. Suspend, restore, remove
-- ---------------------------------------------------------------------------

create function app.change_membership_status(p_membership_id uuid, p_target text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_actor    uuid := (select auth.uid());
  v_m        public.memberships;
  v_role     public.roles;
  v_released integer := 0;
  v_assignment uuid;
begin
  if v_actor is null then
    raise exception 'changing a membership requires a signed-in person' using errcode = '42501';
  end if;
  if p_target not in ('active', 'suspended', 'removed') then
    raise exception 'unknown membership status' using errcode = '22023';
  end if;

  select * into v_m from public.memberships where id = p_membership_id for update;

  -- Not distinguished: a membership that does not exist, one in another organization and one the
  -- caller may not manage all answer the same way, as assign_role does.
  if v_m.id is null
     or v_m.organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(v_m.organization_id, 'role.manage') then
    raise exception 'no such member, or you may not change them' using errcode = '42501';
  end if;

  if v_m.user_id = v_actor then
    raise exception 'you cannot suspend, restore or remove yourself' using errcode = '42501', detail = 'self';
  end if;

  -- Asking twice is not an error: the second request finds the work done.
  if v_m.status = p_target then
    return v_m.status;
  end if;

  if p_target = 'active' and v_m.status <> 'suspended' then
    raise exception 'a removed member is added again, not restored' using errcode = '55000', detail = 'membership_removed';
  end if;

  select * into v_role from public.roles where id = v_m.role_id and organization_id = v_m.organization_id;

  -- The rule assign_role applies: you act only on someone whose permissions you hold. Restoring
  -- gives the role back; suspending or removing someone more powerful would be a way around it.
  perform app.assert_may_grant(v_m.organization_id, v_role.capabilities);

  update public.memberships
     set status = p_target,
         role_id = case when p_target = 'removed' then null else role_id end,
         status_changed_at = now(),
         status_changed_by = v_actor
   where id = v_m.id;

  -- A member who is no longer active cannot call from a number assigned to them.
  if p_target <> 'active' then
    for v_assignment in
      select a.id from public.phone_number_assignments a
       where a.organization_id = v_m.organization_id and a.member_id = v_m.id and a.released_at is null
       order by a.id
    loop
      if app.release_phone_number_assignment_core(v_m.organization_id, v_assignment, v_actor, 'membership_' || p_target) then
        v_released := v_released + 1;
      end if;
    end loop;
  end if;

  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (v_m.organization_id, v_actor, 'membership', v_m.id,
          case p_target when 'active' then 'membership.restored' when 'suspended' then 'membership.suspended' else 'membership.removed' end,
          jsonb_build_object('display_name', v_m.display_name, 'previous_status', v_m.status,
                             'role_id', v_role.id, 'role_name', v_role.name,
                             'released_phone_assignments', v_released));

  return p_target;
end;
$fn$;

revoke all on function app.change_membership_status(uuid, text) from public, anon, authenticated;

create function public.suspend_membership(p_membership_id uuid) returns text
language sql volatile security definer set search_path = '' as $$
  select app.change_membership_status(p_membership_id, 'suspended')
$$;

create function public.restore_membership(p_membership_id uuid) returns text
language sql volatile security definer set search_path = '' as $$
  select app.change_membership_status(p_membership_id, 'active')
$$;

create function public.remove_membership(p_membership_id uuid) returns text
language sql volatile security definer set search_path = '' as $$
  select app.change_membership_status(p_membership_id, 'removed')
$$;

revoke all on function public.suspend_membership(uuid), public.restore_membership(uuid), public.remove_membership(uuid) from public, anon;
grant execute on function public.suspend_membership(uuid), public.restore_membership(uuid), public.remove_membership(uuid) to authenticated;

comment on function public.suspend_membership(uuid) is
  'Takes a member''s access away and keeps their role for restore_membership. Requires role.manage and every permission the member''s role holds; refuses the caller''s own membership and the last active role manager. Releases their number assignments.';
comment on function public.restore_membership(uuid) is
  'Gives a suspended member their access back, on the role they had. Requires role.manage and every permission that role holds.';
comment on function public.remove_membership(uuid) is
  'Ends a membership. The row and its id stay for history; it holds no role and authorizes nothing. Re-admission (add_member_by_email, accept_invitation) reactivates the same row.';

-- What still names a member, so the person removing them can hand it on first. Counts only.
create function public.membership_dependencies(p_membership_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_org uuid;
begin
  select m.organization_id into v_org from public.memberships m where m.id = p_membership_id;
  if v_org is null
     or v_org not in (select app.current_tenant_ids())
     or not app.has_capability(v_org, 'role.manage') then
    raise exception 'no such member, or you may not change them' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'phone_numbers', (select count(*) from public.phone_number_assignments a
                       where a.organization_id = v_org and a.member_id = p_membership_id and a.released_at is null),
    'call_routes', (select count(distinct t.route_id) from public.communication_route_targets t
                     where t.organization_id = v_org and t.member_id = p_membership_id),
    'conversations', (select count(*) from public.conversations c
                       where c.organization_id = v_org and c.assignee_membership_id = p_membership_id and c.status <> 'closed'),
    'support_cases', (select count(*) from public.support_cases c
                       where c.organization_id = v_org and c.assigned_membership_id = p_membership_id
                         and c.status in ('new', 'open', 'waiting')),
    'tasks', (select count(*) from public.crm_tasks f
               where f.organization_id = v_org and f.owner_membership_id = p_membership_id and f.status = 'open'),
    'opportunities', (select count(*) from public.opportunities o
                       left join public.opportunity_stages s on s.organization_id = o.organization_id and s.id = o.stage_id
                       where o.organization_id = v_org and o.owner_membership_id = p_membership_id
                         and coalesce(s.kind, 'open') = 'open'),
    'campaigns', (select count(*) from public.marketing_campaigns c
                   where c.organization_id = v_org and c.owner_membership_id = p_membership_id
                     and c.status in ('draft', 'active', 'paused')),
    'resources', (select count(*) from public.resources r
                   where r.organization_id = v_org and r.membership_id = p_membership_id)
  );
end;
$fn$;

revoke all on function public.membership_dependencies(uuid) from public, anon;
grant execute on function public.membership_dependencies(uuid) to authenticated;

comment on function public.membership_dependencies(uuid) is
  'Counts of open work and configuration that still name this member (numbers, call routes, conversations, '
  'cases, tasks, opportunities, campaigns, resources). Requires role.manage. Nothing is moved by it.';

-- ---------------------------------------------------------------------------
-- 6. Re-admission reactivates the same membership
-- ---------------------------------------------------------------------------

create or replace function public.add_member_by_email(
  p_organization_id uuid,
  p_email           text,
  p_display_name    text,
  p_role_id         uuid
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_actor    uuid := (select auth.uid());
  v_user     uuid;
  v_id       uuid;
  v_existing public.memberships;
begin
  if v_actor is null then
    raise exception 'add_member_by_email requires an authenticated caller'
      using errcode = '42501';
  end if;

  if not app.has_capability(p_organization_id, 'role.manage') then
    raise exception 'add_member_by_email requires role.manage'
      using errcode = '42501';
  end if;

  -- Normalised the same way identity normalises a sign-in address, so "Sam@X.com" finds the
  -- account registered as "sam@x.com" rather than reporting it absent.
  select u.id into v_user
    from auth.users u
   where lower(u.email) = lower(btrim(p_email))
   limit 1;

  if v_user is null then
    raise exception 'no account for that address'
      using errcode = 'P0002';
  end if;

  select * into v_existing
    from public.memberships m
   where m.organization_id = p_organization_id and m.user_id = v_user
     for update;

  if v_existing.id is not null then
    if v_existing.status = 'suspended' then
      raise exception 'that person is suspended here; restore them instead'
        using errcode = '23505', detail = 'suspended';
    elsif v_existing.status = 'active' then
      raise exception 'that person is already a member here'
        using errcode = '23505', detail = 'member';
    end if;

    -- Removed: the same membership comes back, so everything that named them names them again.
    update public.memberships
       set status = 'active', role_id = p_role_id, display_name = p_display_name,
           status_changed_at = now(), status_changed_by = v_actor
     where id = v_existing.id;

    insert into public.events
      (organization_id, actor_id, entity_type, entity_id, action, payload)
    values
      (p_organization_id, v_actor, 'membership', v_existing.id, 'membership.readmitted',
       jsonb_build_object('display_name', p_display_name, 'role_id', p_role_id));

    return v_existing.id;
  end if;

  -- The composite foreign key memberships_role_same_org is what refuses a role belonging to
  -- another organization. Nothing here checks it, because nothing here needs to (I18).
  insert into public.memberships
    (organization_id, user_id, role_id, display_name, created_by)
  values (p_organization_id, v_user, p_role_id, p_display_name, v_actor)
  returning id into v_id;

  insert into public.events
    (organization_id, actor_id, entity_type, entity_id, action, payload)
  values
    (p_organization_id, v_actor, 'membership', v_id, 'membership.created',
     jsonb_build_object('display_name', p_display_name, 'role_id', p_role_id));

  return v_id;
end;
$fn$;

create or replace function public.accept_invitation(
  p_token        text,
  p_display_name text
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_actor       uuid := (select auth.uid());
  v_actor_email text;
  v_hash        text := encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  v_invite      public.organization_invitations;
  v_display     text := btrim(coalesce(p_display_name, ''));
  v_existing    public.memberships;
begin
  if v_actor is null then
    raise exception 'accept_invitation requires an authenticated caller'
      using errcode = '42501';
  end if;

  -- An anonymous session is a real, RLS-visible `auth.uid()`, and it is still not a person who
  -- may hold an organizational role.
  if coalesce((select u.is_anonymous from auth.users u where u.id = v_actor), true) then
    raise exception 'an anonymous session may not accept an invitation'
      using errcode = '42501';
  end if;

  if not exists (select 1 from auth.users where id = v_actor and email_confirmed_at is not null) then
    raise exception 'verify your email before accepting an invitation' using errcode = '42501';
  end if;

  select * into v_invite
    from public.organization_invitations
   where token_hash = v_hash
     for update;

  -- One message for unknown, revoked, expired and already-accepted. Telling them apart would
  -- let somebody holding a dead link learn that it was once real.
  if v_invite.id is null
     or v_invite.revoked_at is not null
     or v_invite.accepted_at is not null
     or v_invite.expires_at <= now()
  then
    raise exception 'that invitation is not valid'
      using errcode = '42501';
  end if;

  select lower(u.email) into v_actor_email from auth.users u where u.id = v_actor;

  -- This grants a role, so a forwarded link must not let a different person than the one
  -- invited claim it.
  if v_actor_email is distinct from v_invite.email then
    raise exception 'that invitation was sent to a different address'
      using errcode = '42501';
  end if;

  select * into v_existing
    from public.memberships m
   where m.organization_id = v_invite.organization_id and m.user_id = v_actor
     for update;

  if v_existing.id is not null and v_existing.status = 'removed' then
    -- Someone who was removed and has been invited back: the same membership returns.
    update public.memberships
       set status = 'active', role_id = v_invite.role_id, display_name = v_display,
           status_changed_at = now(), status_changed_by = v_actor
     where id = v_existing.id;

    insert into public.events
      (organization_id, actor_id, entity_type, entity_id, action, payload)
    values
      (v_invite.organization_id, v_actor, 'membership', v_existing.id, 'membership.readmitted',
       jsonb_build_object('display_name', v_display, 'role_id', v_invite.role_id, 'invitation_id', v_invite.id));
  elsif v_existing.id is not null then
    -- Active or suspended. A suspended member is restored by a manager, never by a link.
    raise exception 'you are already a member of this organization'
      using errcode = 'GD004', detail = v_existing.status;
  else
    -- Attempted before `accepted_at` is written, so a race that loses leaves the invitation
    -- exactly as it was rather than silently swallowed.
    begin
      insert into public.memberships (organization_id, user_id, role_id, display_name, created_by)
      values (v_invite.organization_id, v_actor, v_invite.role_id, v_display, v_actor);
    exception when unique_violation then
      raise exception 'you are already a member of this organization'
        using errcode = 'GD004';
    end;
  end if;

  update public.organization_invitations
     set accepted_at = now()
   where id = v_invite.id;

  insert into public.events
    (organization_id, actor_id, entity_type, entity_id, action, payload)
  values
    (v_invite.organization_id, v_actor, 'organization', v_invite.organization_id,
     'organization.member_invitation_accepted', jsonb_build_object('email', v_invite.email));

  return v_invite.organization_id;
end;
$fn$;

-- ---------------------------------------------------------------------------
-- 7. The operating-organization bootstrap admits; it does not reactivate or downgrade
-- ---------------------------------------------------------------------------

-- Two changes to who the bootstrap makes a member, and as what:
--   * a suspended or removed membership is refused, never quietly reactivated: bringing someone
--     back is a role manager's decision in Access, with its own record;
--   * an active member whose role already holds every requested permission keeps that role and
--     name. Before, they were moved onto a role with exactly the requested permissions, which
--     took away anything deliberately added beyond them and, where the name was taken, created
--     another "GildOps Admin" role.
-- A role name conflict now says so (detail role_conflict) instead of sharing the error the
-- application reads as "another organization is already GildOps".
-- Designation is now the last write, after the caller is admitted: designating starts the plan
-- catalogue sync, which credits catalogue items to an active role manager of the operating
-- organization and had nobody to credit while the caller was not yet a member.
create or replace function public.bootstrap_gold_internal_workspace(p_organization_id uuid, p_role text, p_capabilities text[])
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor uuid := (select auth.uid());
  v_plan uuid;
  v_operating uuid;
  v_designated boolean := false;
  v_plan_assigned boolean := false;
  v_current_plan uuid;
  v_role uuid;
  v_membership uuid;
  v_display_name text;
  v_role_name text := coalesce(nullif(btrim(p_role), ''), 'Admin');
  v_capabilities text[];
  v_existing_named_role uuid;
  v_existing_internal_role uuid;
  v_existing public.memberships;
  v_existing_capabilities text[];
  v_membership_changed boolean := false;
begin
  perform app.require_platform_capability('platform.organizations');

  if v_actor is null then
    raise exception 'bootstrap_gold_internal_workspace requires an authenticated caller'
      using errcode = '42501';
  end if;

  select coalesce(array_agg(distinct capability order by capability), '{}'::text[])
    into v_capabilities
    from unnest(coalesce(p_capabilities, '{}'::text[])) as capability;

  if cardinality(v_capabilities) = 0 then
    raise exception 'bootstrap_gold_internal_workspace requires canonical capabilities'
      using errcode = '23514';
  end if;

  if not exists (select 1 from public.organizations where id = p_organization_id) then
    raise exception 'no such organization: %', p_organization_id
      using errcode = '23503';
  end if;

  select id into v_plan
    from public.platform_plans
   where key = 'gold_internal'
     and kind = 'plan';

  if v_plan is null then
    raise exception 'gold_internal plan is not installed'
      using errcode = '23503';
  end if;

  -- Locked so two concurrent first bootstraps cannot both see an unset identity.
  select ps.operating_organization_id into v_operating
    from public.platform_settings ps
   where ps.singleton
     for update;

  if not found then
    raise exception 'platform_settings has no singleton row' using errcode = '55000';
  end if;

  if v_operating is not null and v_operating <> p_organization_id then
    raise exception 'another organization is already the GildOps operating organization'
      using errcode = '23505';
  end if;

  select * into v_existing
    from public.memberships m
   where m.organization_id = p_organization_id and m.user_id = v_actor
     for update;

  if v_existing.id is not null and v_existing.status <> 'active' then
    raise exception 'your membership of this organization is %; a role manager restores or re-admits it in Access', v_existing.status
      using errcode = '42501', detail = 'membership_inactive';
  end if;

  select opa.plan_id into v_current_plan
    from public.organization_plan_assignments opa
   where opa.organization_id = p_organization_id
     and opa.plan_kind = 'plan'
     and opa.period_start <= current_date
     and opa.period_end > current_date
   order by opa.period_start desc
   limit 1;

  if v_operating is null then
    -- A business already on another base Plan is a customer, not an empty organization made for
    -- GildOps. Refuse rather than make it GildOps permanently by mistake.
    if v_current_plan is not null and v_current_plan <> v_plan then
      raise exception 'target organization already has a conflicting current base Plan'
        using errcode = '23P01';
    end if;

    v_designated := true;
  end if;

  -- Once designated, the operating organization's Plan is a subscription its own Finance
  -- records (ADR-057). A Plan already in place is left alone.
  if v_current_plan is null then
    insert into public.organization_plan_assignments
      (organization_id, plan_id, plan_kind, period_start, period_end, assigned_by, note)
    values
      (p_organization_id, v_plan, 'plan', current_date, '9999-12-31'::date, v_actor,
       'GildOps operating organization bootstrap');
    v_plan_assigned := true;
  end if;

  if v_existing.id is not null then
    select r.capabilities into v_existing_capabilities
      from public.roles r
     where r.id = v_existing.role_id and r.organization_id = p_organization_id;
  end if;

  if v_existing.id is not null and v_existing_capabilities @> v_capabilities then
    -- Already admitted with at least these permissions: nothing to repair.
    v_role := v_existing.role_id;
    v_membership := v_existing.id;
  else
    select id into v_role
      from public.roles
     where organization_id = p_organization_id
       and capabilities @> v_capabilities
       and v_capabilities @> capabilities
     order by created_at
     limit 1;

    if v_role is null then
      select id into v_existing_named_role
        from public.roles
       where organization_id = p_organization_id
         and lower(name) = lower(v_role_name)
       limit 1;

      if v_existing_named_role is null then
        insert into public.roles (organization_id, name, capabilities, created_by)
        values (p_organization_id, v_role_name, v_capabilities, v_actor)
        returning id into v_role;
      else
        select id into v_existing_internal_role
          from public.roles
         where organization_id = p_organization_id
           and lower(name) = lower('GildOps Admin')
         limit 1;

        if v_existing_internal_role is not null then
          raise exception 'A GildOps Admin role already exists with different permissions.'
            using errcode = '23505', detail = 'role_conflict';
        end if;

        insert into public.roles (organization_id, name, capabilities, created_by)
        values (p_organization_id, 'GildOps Admin', v_capabilities, v_actor)
        returning id into v_role;
      end if;
    end if;

    if v_existing.id is not null then
      update public.memberships set role_id = v_role where id = v_existing.id;
      v_membership := v_existing.id;
    else
      select coalesce(nullif(btrim(u.email), ''), 'GildOps staff') into v_display_name
        from auth.users u
       where u.id = v_actor;

      insert into public.memberships
        (organization_id, user_id, role_id, display_name, created_by)
      values
        (p_organization_id, v_actor, v_role, left(v_display_name, 120), v_actor)
      returning id into v_membership;
    end if;
    v_membership_changed := true;
  end if;

  if v_designated then
    update public.platform_settings
       set operating_organization_id = p_organization_id
     where singleton;
  end if;

  insert into public.events
    (organization_id, actor_id, entity_type, entity_id, action, payload)
  values
    (p_organization_id, v_actor, 'organization', p_organization_id, 'gold_internal.bootstrap',
     jsonb_build_object(
       'membership_id', v_membership,
       'role_id', v_role,
       'membership_changed', v_membership_changed,
       'operating_organization_designated', v_designated,
       'plan_id', case when v_plan_assigned then v_plan end
     ));

  return v_membership;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 8. A membership is named in operational work only while it is active
-- ---------------------------------------------------------------------------

-- One rule for every column that points at a membership: a new or changed reference must name
-- an active member of the same organization (and, where given, one whose role holds a
-- permission). Unchanged references are left alone, so a case closed after its owner left, or a
-- task completed after its owner was suspended, still saves; the history keeps its name.
create function app.require_active_member_reference()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_column     text := tg_argv[0];
  v_capability text := nullif(tg_argv[1], '');
  v_new        uuid := (to_jsonb(new) ->> v_column)::uuid;
begin
  if v_new is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and (to_jsonb(old) ->> v_column)::uuid is not distinct from v_new then
    return new;
  end if;
  -- A membership of another organization, or none at all, is the foreign key's to refuse, with
  -- the answer callers already give for it.
  if not exists (select 1 from public.memberships m where m.organization_id = new.organization_id and m.id = v_new) then
    return new;
  end if;
  if not exists (
    select 1
      from public.memberships m
      join public.roles r on r.id = m.role_id and r.organization_id = m.organization_id
     where m.organization_id = new.organization_id
       and m.id = v_new
       and m.status = 'active'
       and (v_capability is null or v_capability = any (r.capabilities))
  ) then
    raise exception '%', case when v_capability is null
                              then 'That person is not an active member here.'
                              else 'That person is not an active member here whose role allows this.' end
      using errcode = '23514', detail = 'membership_not_eligible', hint = coalesce(v_capability, '');
  end if;
  return new;
end;
$fn$;

revoke all on function app.require_active_member_reference() from public, anon, authenticated;

-- A number is assigned to someone who may place calls (the same fact routing reads).
create trigger phone_number_assignments_member_eligible
  before insert or update of member_id on public.phone_number_assignments
  for each row execute function app.require_active_member_reference('member_id', 'call.place');
create trigger user_phone_number_preferences_member_eligible
  before insert or update of member_id on public.user_phone_number_preferences
  for each row execute function app.require_active_member_reference('member_id');
create trigger communication_route_targets_member_eligible
  before insert or update of member_id on public.communication_route_targets
  for each row execute function app.require_active_member_reference('member_id');
create trigger conversations_assignee_eligible
  before insert or update of assignee_membership_id on public.conversations
  for each row execute function app.require_active_member_reference('assignee_membership_id');
create trigger support_cases_assignee_eligible
  before insert or update of assigned_membership_id on public.support_cases
  for each row execute function app.require_active_member_reference('assigned_membership_id');
create trigger crm_tasks_owner_eligible
  before insert or update of owner_membership_id on public.crm_tasks
  for each row execute function app.require_active_member_reference('owner_membership_id');
create trigger opportunities_owner_eligible
  before insert or update of owner_membership_id on public.opportunities
  for each row execute function app.require_active_member_reference('owner_membership_id');
create trigger marketing_campaigns_owner_eligible
  before insert or update of owner_membership_id on public.marketing_campaigns
  for each row execute function app.require_active_member_reference('owner_membership_id');
create trigger resources_membership_eligible
  before insert or update of membership_id on public.resources
  for each row execute function app.require_active_member_reference('membership_id');

-- ---------------------------------------------------------------------------
-- 9. The remaining membership checks, changed in place
-- ---------------------------------------------------------------------------

-- Each of these functions asks about a membership in one place among many unrelated lines.
-- Rather than restate whole bodies, each is changed exactly where it asks, against its live
-- definition; the migration stops if the expected text is not there exactly once.
-- Line endings are not part of the match: a function body keeps whatever line endings the file
-- that created it had, which differs between checkouts.
create function pg_temp.amend_function(p_function regprocedure, p_old text, p_new text)
returns void
language plpgsql
as $fn$
declare
  v_definition text := pg_get_functiondef(p_function);
  -- The old text, matched literally, with each line break matching \n or \r\n.
  v_pattern text := replace(
    regexp_replace(replace(p_old, E'\r\n', E'\n'), '([.^$*+?()\[\]{}|\\])', '\\\1', 'g'),
    E'\n', E'\r?\n');
  v_count integer;
begin
  select count(*) into v_count from regexp_matches(v_definition, v_pattern, 'g');
  if v_count <> 1 then
    raise exception 'expected the text to amend once in %, found it % times', p_function, v_count;
  end if;
  execute regexp_replace(v_definition, v_pattern, replace(replace(p_new, E'\r\n', E'\n'), '\', '\\'));
end;
$fn$;

-- Access to Administration: the caller's operating-organization membership must be active.
select pg_temp.amend_function('public.caller_operating_organization_id()',
  'and m.user_id = (select auth.uid())',
  'and m.user_id = (select auth.uid())
          and m.status = ''active''');

-- A scheduled provider check stops when its delegator is no longer an active member of GildOps.
select pg_temp.amend_function('app.platform_delegation_refusal(uuid, text)',
  'where m.organization_id = d.organization_id and m.user_id = d.granted_by)',
  'where m.organization_id = d.organization_id and m.user_id = d.granted_by and m.status = ''active'')');

select pg_temp.amend_function('public.record_provider_check(uuid, uuid, uuid, text, jsonb)',
  'or not exists(select 1 from public.memberships where organization_id=v_operating and user_id=p_actor_id)',
  'or not exists(select 1 from public.memberships where organization_id=v_operating and user_id=p_actor_id and status=''active'')');

-- An integration job, or an assistant acting for someone, needs that person still active.
select pg_temp.amend_function('public.claim_integration_library_job(uuid)',
  'where m.organization_id=j.organization_id and m.user_id=e.invoked_by',
  'where m.organization_id=j.organization_id and m.user_id=e.invoked_by and m.status=''active''');

select pg_temp.amend_function('app.integration_execution_blocker(uuid, text, uuid, uuid, text, uuid)',
  'where m.user_id = p_invoked_by and m.organization_id = p_organization_id',
  'where m.user_id = p_invoked_by and m.organization_id = p_organization_id and m.status = ''active''');

select pg_temp.amend_function('public.finalize_platform_billing_customer(uuid, text, text, text, text, uuid)',
  'where m.user_id = p_requested_by
       and m.organization_id = p_organization_id',
  'where m.user_id = p_requested_by
       and m.organization_id = p_organization_id
       and m.status = ''active''');

-- Choosing which number to call from is the caller's own, active membership.
select pg_temp.amend_function('public.set_user_phone_number_preference(uuid, uuid)',
  'select id into v_member from public.memberships where organization_id = p_organization_id and user_id = auth.uid();',
  'select id into v_member from public.memberships where organization_id = p_organization_id and user_id = auth.uid() and status = ''active'';');

-- An inbound call rings, and a voice agent transfers to, active members only. The call's routing
-- snapshot carries each membership's status too, because the resolver asks for it by name (the
-- same question it asks of the live table when previewing a route).
select pg_temp.amend_function('public.begin_inbound_routing(text, text, text, text)',
  'join public.roles r on r.id=m.role_id and r.organization_id=m.organization_id where m.organization_id=v_org)',
  'join public.roles r on r.id=m.role_id and r.organization_id=m.organization_id where m.organization_id=v_org and m.status=''active'')');
select pg_temp.amend_function('public.begin_inbound_routing(text, text, text, text)',
  '''organization_id'',m.organization_id,''role''',
  '''organization_id'',m.organization_id,''status'',m.status,''role''');

select pg_temp.amend_function('public.refresh_inbound_routing(text, text, text, text)',
  'join public.roles r on r.id=m.role_id and r.organization_id=m.organization_id where m.organization_id=v_call.organization_id;',
  'join public.roles r on r.id=m.role_id and r.organization_id=m.organization_id where m.organization_id=v_call.organization_id and m.status=''active'';');
select pg_temp.amend_function('public.refresh_inbound_routing(text, text, text, text)',
  '''organization_id'',m.organization_id,''role''',
  '''organization_id'',m.organization_id,''status'',m.status,''role''');

select pg_temp.amend_function('public.claim_voice_agent_transfer(uuid)',
  'join public.memberships m on m.id=t.member_id and m.organization_id=t.organization_id',
  'join public.memberships m on m.id=t.member_id and m.organization_id=t.organization_id and m.status=''active''');

-- The people offered as an owner or assignee are the active ones. Owner names on existing
-- records are read separately and still resolve.
select pg_temp.amend_function('public.marketing_read(uuid, text, jsonb)',
  '''members'',(select coalesce(jsonb_agg(jsonb_build_object(''id'',id,''name'',coalesce(display_name,''Member''))),''[]'') from public.memberships where organization_id=p_organization_id)',
  '''members'',(select coalesce(jsonb_agg(jsonb_build_object(''id'',id,''name'',coalesce(display_name,''Member''))),''[]'') from public.memberships where organization_id=p_organization_id and status=''active'')');

select pg_temp.amend_function('public.support_read(uuid, text, jsonb)',
  'order by display_name,id),''[]'') from public.memberships where organization_id=p_organization_id)',
  'order by display_name,id),''[]'') from public.memberships where organization_id=p_organization_id and status=''active'')');

-- An invitation is refused for a current member; someone removed may be invited back.
select pg_temp.amend_function('public.invite_member(uuid, text, uuid)',
  'and user_id = v_existing_user
  ) then',
  'and user_id = v_existing_user
       and status <> ''removed''
  ) then');

-- A removed member no longer occupies a seat. A suspended one does, so restoring them can never
-- take a business over its allowance.
select pg_temp.amend_function('app.allowance_consumption(uuid, text, text, text, timestamptz, timestamptz)',
  'from public.memberships m where m.organization_id = p_organization_id;',
  'from public.memberships m where m.organization_id = p_organization_id and m.status <> ''removed'';');

-- Records attributed to "the earliest member who manages roles" name an active one.
select pg_temp.amend_function('app.link_platform_customers()',
  'where m.organization_id = v_seller and ''role.manage'' = any (r.capabilities)',
  'where m.organization_id = v_seller and m.status = ''active'' and ''role.manage'' = any (r.capabilities)');

select pg_temp.amend_function('app.sync_plan_catalog_items()',
  'where m.organization_id = v_seller and ''role.manage'' = any (r.capabilities)',
  'where m.organization_id = v_seller and m.status = ''active'' and ''role.manage'' = any (r.capabilities)');

drop function pg_temp.amend_function(regprocedure, text, text);
