-- A website conversation claimed by someone who is then suspended or removed goes back to the
-- people who can pick it up.
--
-- A claim names a person (communication_threads.claimed_by), and only the claimant may reply to or
-- resolve the conversation; anyone else is told it is already claimed. When the claimant's
-- membership stopped being active, their claim stayed, and the visitor waited on someone who could
-- no longer answer while nobody else was allowed to.
--
-- Suspending or removing a member now hands their open claims back: the conversation returns to
-- 'handoff_requested', the state a visitor's request for a person already produces, so the
-- visitor sees no change and the conversation is in the queue of those waiting for a person. The
-- membership event records how many were handed back. Restoring a member does not return them.
-- The conversation's entries, including the departed member's replies, are untouched.

create or replace function app.change_membership_status(p_membership_id uuid, p_target text)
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
  v_handed_back integer := 0;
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

  if p_target <> 'active' then
    -- A member who is no longer active cannot call from a number assigned to them.
    for v_assignment in
      select a.id from public.phone_number_assignments a
       where a.organization_id = v_m.organization_id and a.member_id = v_m.id and a.released_at is null
       order by a.id
    loop
      if app.release_phone_number_assignment_core(v_m.organization_id, v_assignment, v_actor, 'membership_' || p_target) then
        v_released := v_released + 1;
      end if;
    end loop;

    -- Nor answer a website conversation they claimed; it goes back to whoever can.
    update public.communication_threads t
       set state = 'handoff_requested', claimed_by = null, updated_at = now()
     where t.organization_id = v_m.organization_id
       and t.claimed_by = v_m.user_id
       and t.state = 'claimed';
    get diagnostics v_handed_back = row_count;
  end if;

  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (v_m.organization_id, v_actor, 'membership', v_m.id,
          case p_target when 'active' then 'membership.restored' when 'suspended' then 'membership.suspended' else 'membership.removed' end,
          jsonb_build_object('display_name', v_m.display_name, 'previous_status', v_m.status,
                             'role_id', v_role.id, 'role_name', v_role.name,
                             'released_phone_assignments', v_released,
                             'handed_back_website_conversations', v_handed_back));

  return p_target;
end;
$fn$;

revoke all on function app.change_membership_status(uuid, text) from public, anon, authenticated;

create or replace function public.membership_dependencies(p_membership_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_org  uuid;
  v_user uuid;
begin
  select m.organization_id, m.user_id into v_org, v_user from public.memberships m where m.id = p_membership_id;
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
    'website_conversations', (select count(*) from public.communication_threads t
                               where t.organization_id = v_org and t.claimed_by = v_user and t.state = 'claimed'),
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
  'claimed website conversations, cases, tasks, opportunities, campaigns, resources). Requires role.manage. '
  'Nothing is moved by it.';
