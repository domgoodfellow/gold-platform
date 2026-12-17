-- A callback attempt is recorded with the call it is, a contact created from a call is linked to it
-- in the same transaction, and a calling session's next call is never a callback that is not yet
-- due. Follows ADR-066 (20261216120000); nothing there is changed but what is recreated here.
--
-- 1. `open_call` takes the Call task the call is placed for. The attempt is recorded inside the
--    transaction that opens the call, so a task that is closed, belongs to another business or is
--    not for the number being rung refuses the call before anyone is rung, instead of the call
--    going ahead with the link silently lost. The check stays `record_call_attempt`'s, unchanged
--    but for a refusal a member can read. It is still refused as a permission (42501), so a task id
--    from another business says nothing about whether that task exists.
-- 2. `create_contact_for_call`: Create and link. The canonical creation command and the canonical
--    link, composed in one transaction under the call's row lock, so a second member doing the
--    same at the same moment is refused before a second contact exists, and a link that fails
--    takes the new contact with it. Each keeps its own permission check.
-- 3. `call_list_page`: with `p_callable_only` (a calling session's next call) a callback is offered
--    only once it is due. One scheduled for later is still listed and can still be chosen by hand.

-- 1. The attempt, inside the call.
create or replace function public.record_call_attempt(p_organization_id uuid, p_call_id uuid, p_task_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null
     or p_organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(p_organization_id, 'call.place') then
    raise exception 'insufficient privilege' using errcode = '42501';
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

drop function public.open_call(uuid, uuid, text, text, text);
create function public.open_call(
  p_organization_id uuid,
  p_customer_id     uuid,
  p_conference_name text,
  p_from_number     text,
  p_to_number       text,
  p_call_task_id    uuid default null
)
returns uuid
language plpgsql
set search_path = ''
as $fn$
declare
  v_id     uuid;
  v_number uuid;
  v_customer uuid;
  d        record;
begin
  -- Only a member who may place calls is told anything about the number; everyone else is refused
  -- by the policy on `calls` below, as before.
  if app.has_capability(p_organization_id, 'call.place')
     and not app.outbound_destination_allowed(p_organization_id, p_to_number) then
    raise exception 'manual dialing is not permitted for this member' using errcode = '42501';
  end if;

  select * into d from app.spend_decision(p_organization_id, 'voice_minutes', 1);

  if not d.allowed then
    if d.reason = 'allowance_hard_limit' then
      raise exception 'this account has used all the calling its plan allows: %', coalesce(d.detail, 'the included minutes are used up')
        using errcode = '23514';
    else
      raise exception 'there is no calling credit left on this account'
        using errcode = '23514';
    end if;
  end if;

  select n.id into v_number from public.phone_numbers n
   where n.organization_id = p_organization_id and n.e164 = p_from_number;

  insert into public.calls
    (organization_id, customer_id, direction, status, from_number, to_number,
     conference_name, phone_number_id, created_by)
  values
    (p_organization_id, p_customer_id, 'outbound', 'ringing', p_from_number, p_to_number,
     p_conference_name, v_number, (select auth.uid()))
  returning id into v_id;

  select customer_id into v_customer from public.calls where id = v_id;
  if v_customer is not null then
    insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
    values (p_organization_id, (select auth.uid()), 'customer', v_customer, 'call.placed',
            jsonb_build_object('call_id', v_id, 'direction', 'outbound', 'to_number', p_to_number));
  end if;

  -- Placed for a call list entry: an attempt at it, or no call at all.
  if p_call_task_id is not null then
    perform public.record_call_attempt(p_organization_id, v_id, p_call_task_id);
  end if;

  return v_id;
end;
$fn$;
revoke all on function public.open_call(uuid, uuid, text, text, text, uuid) from public, anon;
grant execute on function public.open_call(uuid, uuid, text, text, text, uuid) to authenticated;
comment on function public.open_call(uuid, uuid, text, text, text, uuid) is
  'A room, the destination rule and credit check that guard it, and the event. security invoker: the calls policies decide whether the caller may place calls; a number that is not a contact''s or a caller''s needs call.dial_manual. With p_call_task_id the call is recorded as an attempt at that open Call task in the same transaction, or refused. The legs are written by a trigger; the customer, when not given, is the one the number names.';

-- 2. Create and link.
create function public.create_contact_for_call(
  p_organization_id uuid, p_call_id uuid, p_name text, p_email text, p_phone text, p_custom jsonb, p_contact_type text,
  p_lifecycle text default null, p_lead_temperature text default 'unrated', p_company_id uuid default null, p_title text default null)
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare
  v_contact uuid;
begin
  -- Each half checks its own permission again; these are checked first so nothing is created for
  -- a member who could not then link it.
  if (select auth.uid()) is null
     or p_organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(p_organization_id, 'customer.create')
     or not app.has_capability(p_organization_id, 'call.place')
     or not app.has_capability(p_organization_id, 'customer.read') then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  perform 1 from public.calls c where c.organization_id = p_organization_id and c.id = p_call_id for update;
  if not found then
    raise exception 'no such call here' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.calls c where c.organization_id = p_organization_id and c.id = p_call_id and c.customer_id is not null) then
    raise exception 'This call is already linked to a contact.' using errcode = '55000';
  end if;
  v_contact := public.create_crm_contact(p_organization_id, p_name, p_email, p_phone, p_custom, p_contact_type,
                                         p_lifecycle, p_lead_temperature, p_company_id, p_title);
  perform public.link_call_customer(p_organization_id, p_call_id, v_contact);
  return v_contact;
end $$;
revoke all on function public.create_contact_for_call(uuid, uuid, text, text, text, jsonb, text, text, text, uuid, text) from public, anon;
grant execute on function public.create_contact_for_call(uuid, uuid, text, text, text, jsonb, text, text, text, uuid, text) to authenticated;
comment on function public.create_contact_for_call(uuid, uuid, text, text, text, jsonb, text, text, text, uuid, text) is
  'Create and link: create_crm_contact then link_call_customer in one transaction under the call''s row lock. Needs customer.create, call.place and customer.read. Refuses a call that already has a contact.';

-- 3. A calling session's next call.
create or replace function public.call_list_page(
  p_organization_id uuid, p_view text default 'all', p_search text default null, p_exclude uuid[] default '{}',
  p_limit integer default 25, p_offset integer default 0, p_task_ids uuid[] default null, p_callable_only boolean default false)
returns table (
  id uuid, customer_id uuid, opportunity_id uuid, opportunity_title text, title text, notes text,
  due_at timestamptz, owner_membership_id uuid, created_at timestamptz, callback_of_call_id uuid,
  is_mine boolean, is_due boolean, is_overdue boolean,
  contact_name text, contact_email text, contact_phone text, contact_archived boolean, contact_type text,
  company_id uuid, company_name text, contact_title text,
  return_number text, origin_started_at timestamptz, origin_direction text, origin_status text)
language plpgsql
stable
security definer
set search_path = ''
as $fn$
begin
  if p_organization_id not in (select app.current_tenant_ids())
     or not (app.has_capability(p_organization_id, 'call.place') or app.has_capability(p_organization_id, 'customer.read')) then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  if not app.call_list_view_known(p_view) then
    raise exception 'unknown call list view' using errcode = '22023';
  end if;
  return query
    select r.* from app.call_list_rows(p_organization_id, p_search, p_exclude) r
     where (case p_view
              when 'mine' then r.is_mine
              when 'due' then r.is_due
              when 'overdue' then r.is_overdue
              when 'upcoming' then not r.is_due
              when 'callbacks' then r.callback_of_call_id is not null
              else true end)
       and (p_task_ids is null or r.id = any (p_task_ids))
       -- A session's next call: a contact with a number, and a callback only once it is due.
       and (not coalesce(p_callable_only, false)
            or (nullif(btrim(coalesce(r.contact_phone, '')), '') is not null
                and (r.callback_of_call_id is null or r.is_due)))
     order by r.due_at, r.id
     limit least(greatest(coalesce(p_limit, 25), 1), 100)
    offset greatest(coalesce(p_offset, 0), 0);
end;
$fn$;
