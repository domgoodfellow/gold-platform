-- A callback follows a call, whether or not anyone knows who called.
--
-- Until now a callback was the contact's one open Call task, moved to a new time and marked as
-- following a call (20261116000001). A caller nobody had linked to a contact could not be called
-- back at all, and scheduling a callback for a contact silently moved whatever open Call task they
-- already had, so a second inquiry replaced the first one's reason, owner and time.
--
-- 1. A Call task may now name the call it follows instead of a contact. A task with no contact is
--    always a callback (`crm_tasks_contact_or_callback`); its number is read from that call, never
--    stored on the task, so editing a callback cannot change who is rung.
-- 2. Two rules replace "one open Call task per contact": one open ordinary entry per contact (the
--    Dialer list's duplicate protection, unchanged for everything added to the list), and one open
--    callback per originating call. Scheduling the same call twice finds the callback already there;
--    a different call from the same contact is its own commitment.
-- 3. `schedule_callback` never moves an existing entry unless it is named (`p_move_task_id`), it
--    serializes on the originating call so two people scheduling at once end with one callback, and
--    it does not reopen a call's closed callback unless asked to in so many words.
-- 4. Cancelling a callback records why (`cancel_reason`); an outbound call placed for a Call task
--    records which (`calls.call_task_id`); a missed call can be marked as needing no further action
--    without inventing an outcome (`calls.follow_up_dismissed_at`). The call's own status is never
--    changed by any of these.
-- 5. Linking an unknown caller to a contact carries the call's open callbacks with it.

-- 1. A Call task that follows a call needs no contact.
alter table public.crm_tasks alter column customer_id drop not null;
alter table public.crm_tasks add constraint crm_tasks_contact_or_callback
  check (customer_id is not null or (kind = 'call' and callback_of_call_id is not null));
comment on column public.crm_tasks.customer_id is
  'The contact the task is for. Null only for a callback to a caller nobody has linked to a contact; its number is the originating call''s.';
-- A call a callback follows can no longer be removed from under it. (Calls are only ever removed
-- with their organization, which removes the tasks in the same statement.)
alter table public.crm_tasks drop constraint crm_tasks_callback_call;
alter table public.crm_tasks add constraint crm_tasks_callback_call
  foreign key (organization_id, callback_of_call_id) references public.calls(organization_id, id);
comment on column public.crm_tasks.callback_of_call_id is
  'The call this Call task is a callback for. Set only by schedule_callback; never changed by a client.';
alter table public.crm_tasks add constraint crm_tasks_organization_id_id_key unique (organization_id, id);

-- 2. Two uniqueness rules in place of one. The ordinary entry keeps the old index's name, so every
--    message that names it still reads the same.
drop index public.crm_tasks_one_open_call_per_contact;
create unique index crm_tasks_one_open_call_per_contact on public.crm_tasks(organization_id, customer_id)
  where status = 'open' and kind = 'call' and callback_of_call_id is null;
create unique index crm_tasks_one_open_callback_per_call on public.crm_tasks(organization_id, callback_of_call_id)
  where status = 'open' and kind = 'call' and callback_of_call_id is not null;

-- 3. Why a callback was cancelled, when it was.
alter table public.crm_tasks add column cancel_reason text;
alter table public.crm_tasks add constraint crm_tasks_cancel_reason
  check (cancel_reason is null or (status = 'cancelled' and length(btrim(cancel_reason)) between 1 and 200));

-- 4. The Call task an outbound call was placed for, and a missed call nobody needs to return.
alter table public.calls add column call_task_id uuid;
alter table public.calls add constraint calls_call_task
  foreign key (organization_id, call_task_id) references public.crm_tasks(organization_id, id);
create index calls_call_task on public.calls(organization_id, call_task_id) where call_task_id is not null;
comment on column public.calls.call_task_id is
  'The open Call task this outbound call was placed for (an attempt). Set only by record_call_attempt.';
alter table public.calls add column follow_up_dismissed_at timestamptz;
alter table public.calls add column follow_up_dismissed_by uuid references auth.users(id);
alter table public.calls add constraint calls_follow_up_dismissed
  check ((follow_up_dismissed_at is null) = (follow_up_dismissed_by is null));
comment on column public.calls.follow_up_dismissed_at is
  'When a member said this call needs no further action. Operational follow-up only: the call''s status is unchanged.';
-- Members read calls column by column (20261022000039); these are read like the call's outcome.
-- Only the functions below write them.
grant select (call_task_id, follow_up_dismissed_at, follow_up_dismissed_by) on public.calls to authenticated;
create index crm_tasks_callback_of_call on public.crm_tasks(organization_id, callback_of_call_id) where callback_of_call_id is not null;

-- The number a call can be returned on: the other party's, when it is a real E.164 number. A
-- withheld, missing or malformed number, and the carrier's stand-ins for "anonymous", "restricted",
-- "unknown", "blocked" and "unavailable", give none, so they can never become a destination.
create function app.call_return_number(p_direction text, p_from_number text, p_to_number text)
returns text language sql immutable set search_path = '' as $$
  select case when n is not null and n not in ('+266696687', '+86282452253', '+7378742833', '+2562533', '+8656696') then n end
    from (select app.normalize_phone(case when p_direction = 'inbound' then p_from_number else p_to_number end) as n) x
$$;
revoke all on function app.call_return_number(text, text, text) from public, anon, authenticated;

-- The outbound destination policy, unchanged but for one narrowing: a received caller's number is a
-- destination only when it is a real return number. The carrier's stand-ins for a withheld caller
-- are recorded on inbound calls like any number, and one of them is a dialable international
-- number, so "someone called from it" no longer makes it one anybody with `call.place` may ring.
create or replace function app.outbound_destination_allowed(p_organization_id uuid, p_to_number text)
returns boolean language sql stable security definer set search_path = '' as $function$
  select app.has_capability(p_organization_id, 'call.place')
     and (
          app.has_capability(p_organization_id, 'call.dial_manual')
       or exists (
            select 1 from app.contact_matches(p_organization_id, 'phone', p_to_number) m
             where app.has_capability(p_organization_id, 'customer.read')
                or exists (select 1 from public.crm_tasks t
                            where t.organization_id = p_organization_id and t.customer_id = m
                              and t.status = 'open' and t.kind = 'call'))
       or exists (
            select 1 from public.calls c
             where c.organization_id = p_organization_id and c.direction = 'inbound'
               and app.call_return_number(c.direction, c.from_number, c.to_number) = app.normalize_phone(p_to_number))
     )
$function$;

-- Every change to a task is recorded as before; the payload now also says which call a callback
-- follows, why it was cancelled, and which of its fields changed (rescheduled, reassigned, linked).
create or replace function app.observe_follow_up() returns trigger language plpgsql set search_path = '' as $$
declare v_action text;
begin
  if tg_op = 'UPDATE' and old.status <> 'open' and new is distinct from old then
    raise exception 'A completed or cancelled task cannot be changed. Add a new task instead.' using errcode = '23514';
  end if;
  if new.status = 'completed' then
    new.completed_at := coalesce(old.completed_at, now());
    new.completed_by := coalesce(old.completed_by, auth.uid());
  end if;
  if tg_op = 'INSERT' then v_action := 'follow_up.created';
  elsif new is not distinct from old then return new;
  elsif new.status = 'completed' then v_action := 'follow_up.completed';
  elsif new.status = 'cancelled' then v_action := 'follow_up.cancelled';
  else v_action := 'follow_up.updated'; end if;
  insert into public.events(organization_id, actor_id, entity_type, entity_id, action, payload)
    values(new.organization_id, auth.uid(), 'follow_up', new.id, v_action,
      jsonb_build_object('customer_id',new.customer_id,'opportunity_id',new.opportunity_id,'title',new.title,'kind',new.kind,
        'due_at',new.due_at,'status',new.status,'owner_membership_id',new.owner_membership_id,
        'callback_of_call_id',new.callback_of_call_id,'cancel_reason',new.cancel_reason,
        'changed',case when tg_op = 'UPDATE' then to_jsonb(array_remove(array[
            case when new.due_at is distinct from old.due_at then 'due_at' end,
            case when new.owner_membership_id is distinct from old.owner_membership_id then 'owner_membership_id' end,
            case when new.customer_id is distinct from old.customer_id then 'customer_id' end,
            case when new.callback_of_call_id is distinct from old.callback_of_call_id then 'callback_of_call_id' end,
            case when new.status is distinct from old.status then 'status' end,
            case when new.title is distinct from old.title then 'title' end,
            case when new.notes is distinct from old.notes then 'notes' end], null)) end,
        'before',case when tg_op = 'UPDATE' then to_jsonb(old) else null end));
  return new;
end $$;
revoke all on function app.observe_follow_up() from public;

-- Adding to the list: a contact who already has any open Call task, ordinary or callback, is
-- already on the list and is skipped, exactly as before callbacks could be several.
create or replace function public.add_call_list_entries(
  p_organization_id uuid, p_customer_ids uuid[], p_title text, p_due_at timestamptz,
  p_owner_membership_id uuid default null, p_notes text default null
) returns setof uuid language sql volatile security invoker set search_path = '' as $$
  insert into public.crm_tasks(organization_id, customer_id, kind, title, notes, due_at, owner_membership_id, created_by)
    select p_organization_id, c.id, 'call', btrim(p_title), nullif(btrim(coalesce(p_notes, '')), ''), p_due_at,
      p_owner_membership_id, (select auth.uid())
      from public.contacts c
     where c.organization_id = p_organization_id and c.id = any (p_customer_ids) and c.archived_at is null
       and not exists (select 1 from public.crm_tasks t
                        where t.organization_id = p_organization_id and t.customer_id = c.id
                          and t.status = 'open' and t.kind = 'call')
  on conflict (organization_id, customer_id) where status = 'open' and kind = 'call' and callback_of_call_id is null do nothing
  returning customer_id
$$;
revoke all on function public.add_call_list_entries(uuid, uuid[], text, timestamptz, uuid, text) from public, anon;
grant execute on function public.add_call_list_entries(uuid, uuid[], text, timestamptz, uuid, text) to authenticated;

-- Scheduling a callback. Needs task permission and the Dialer's view (placing calls or viewing
-- contacts), as before; a contact is no longer needed.
--
--   * The call already has an open callback: that one is returned unchanged (`existing`). Changing
--     its time or owner is Reschedule or Reassign, never a second scheduling.
--   * The call's callback was completed or cancelled: refused, unless `p_after_closed` says the
--     person means to schedule another. A late enrichment can never reopen one by itself.
--   * `p_move_task_id` names the contact's ordinary entry the person was shown: it becomes this
--     callback, keeping its reason (`moved`). Anything else named is refused, never guessed.
--   * Otherwise a new callback is opened with the reason given (`scheduled`), whatever else the
--     contact has open.
--
-- The originating call is locked first, so two people scheduling it at once end with one callback.
drop function public.schedule_callback(uuid, uuid, timestamptz, text);
create function public.schedule_callback(
  p_organization_id uuid, p_call_id uuid, p_due_at timestamptz, p_reason text default null,
  p_owner_membership_id uuid default null, p_notes text default null, p_move_task_id uuid default null,
  p_after_closed boolean default false)
returns table (task_id uuid, result text)
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_call public.calls;
  v_task uuid;
  v_archived boolean;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
begin
  if (select auth.uid()) is null
     or p_organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(p_organization_id, 'follow_up.manage')
     or not (app.has_capability(p_organization_id, 'call.place') or app.has_capability(p_organization_id, 'customer.read')) then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  if p_due_at is null or not isfinite(p_due_at) then
    raise exception 'Enter when to call back.' using errcode = '22023';
  end if;
  select * into v_call from public.calls c
   where c.organization_id = p_organization_id and c.id = p_call_id
     for update;
  if not found then
    raise exception 'no such call here' using errcode = 'P0002';
  end if;

  select t.id into v_task from public.crm_tasks t
   where t.organization_id = p_organization_id and t.callback_of_call_id = p_call_id and t.status = 'open' and t.kind = 'call';
  if v_task is not null then
    return query select v_task, 'existing'::text;
    return;
  end if;
  if not coalesce(p_after_closed, false) and exists (
       select 1 from public.crm_tasks t
        where t.organization_id = p_organization_id and t.callback_of_call_id = p_call_id and t.status <> 'open') then
    raise exception 'This call’s callback is already closed.' using errcode = '55000';
  end if;

  if p_move_task_id is not null then
    update public.crm_tasks t
       set due_at = p_due_at, callback_of_call_id = p_call_id,
           owner_membership_id = coalesce(p_owner_membership_id, t.owner_membership_id),
           notes = coalesce(v_notes, t.notes)
     where t.organization_id = p_organization_id and t.id = p_move_task_id
       and v_call.customer_id is not null and t.customer_id = v_call.customer_id
       and t.status = 'open' and t.kind = 'call' and t.callback_of_call_id is null
    returning t.id into v_task;
    if v_task is null then
      raise exception 'That call task has changed. Review it again.' using errcode = '40001';
    end if;
    return query select v_task, 'moved'::text;
    return;
  end if;

  if v_reason is null or length(v_reason) > 200 then
    raise exception 'Enter the reason for calling.' using errcode = '22023';
  end if;
  if length(v_notes) > 10000 then
    raise exception 'Notes can be up to 10,000 characters.' using errcode = '22023';
  end if;
  if v_call.customer_id is not null then
    select k.archived_at is not null into v_archived from public.contacts k
     where k.organization_id = p_organization_id and k.id = v_call.customer_id;
    if v_archived then
      raise exception 'This contact is archived.' using errcode = '23514';
    end if;
  end if;
  insert into public.crm_tasks(organization_id, customer_id, kind, title, notes, due_at, owner_membership_id, callback_of_call_id, created_by)
  values (p_organization_id, v_call.customer_id, 'call', v_reason, v_notes, p_due_at, p_owner_membership_id, p_call_id, (select auth.uid()))
  returning id into v_task;
  return query select v_task, 'scheduled'::text;
end;
$fn$;
revoke all on function public.schedule_callback(uuid, uuid, timestamptz, text, uuid, text, uuid, boolean) from public, anon;
grant execute on function public.schedule_callback(uuid, uuid, timestamptz, text, uuid, text, uuid, boolean) to authenticated;

-- Taking an entry off the list, as before, with the reason recorded. A callback needs one: it is
-- a commitment someone made to a caller, and cancelling it says why it will not be kept.
drop function public.remove_from_call_list(uuid, uuid);
create function public.remove_from_call_list(p_organization_id uuid, p_task_id uuid, p_reason text default null)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_callback boolean;
begin
  perform app.require_capability(p_organization_id, 'call_list.remove');
  select t.callback_of_call_id is not null into v_callback from public.crm_tasks t
   where t.organization_id = p_organization_id and t.id = p_task_id and t.status = 'open' and t.kind = 'call';
  if not found then
    raise exception 'This contact is no longer on the call list.' using errcode = 'P0002';
  end if;
  if (v_callback and v_reason is null) or length(v_reason) > 200 then
    raise exception 'Enter why the callback is cancelled.' using errcode = '22023';
  end if;
  update public.crm_tasks set status = 'cancelled', cancel_reason = v_reason
    where organization_id = p_organization_id and id = p_task_id and status = 'open' and kind = 'call';
  if not found then
    raise exception 'This contact is no longer on the call list.' using errcode = 'P0002';
  end if;
end $$;
revoke all on function public.remove_from_call_list(uuid, uuid, text) from public, anon;
grant execute on function public.remove_from_call_list(uuid, uuid, text) to authenticated;

-- An outbound call placed for a Call task: the attempt is recorded on the call, never by changing
-- the task, so an unanswered attempt leaves the commitment exactly as it was. Only the member who
-- placed the call may say so, only for an open Call task, and only when the call went to that
-- task's own number (its originating call's, or its contact's).
create function public.record_call_attempt(p_organization_id uuid, p_call_id uuid, p_task_id uuid)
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
    raise exception 'That call cannot be recorded against this call task.' using errcode = '42501';
  end if;
end $$;
revoke all on function public.record_call_attempt(uuid, uuid, uuid) from public, anon;
grant execute on function public.record_call_attempt(uuid, uuid, uuid) to authenticated;

-- A missed inbound call nobody needs to return. Its status and any outcome are left alone; it
-- simply stops waiting for review. Not for a call that already has an open callback.
create function public.dismiss_call_follow_up(p_organization_id uuid, p_call_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null
     or p_organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(p_organization_id, 'call.place') then
    raise exception 'insufficient privilege' using errcode = '42501';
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
revoke all on function public.dismiss_call_follow_up(uuid, uuid) from public, anon;
grant execute on function public.dismiss_call_follow_up(uuid, uuid) to authenticated;

-- Linking an unknown caller: the call, and its open callbacks with it. Choosing who a call was with
-- is browsing the directory, so it now needs `customer.read` as well as `call.place` (the screens
-- already asked for both). A callback that was already closed stays as it was recorded.
create or replace function public.link_call_customer(p_organization_id uuid, p_call_id uuid, p_customer_id uuid)
returns void language plpgsql security definer set search_path = '' as $function$
declare
  v_actor uuid := (select auth.uid());
begin
  if v_actor is null
     or p_organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(p_organization_id, 'call.place')
     or not app.has_capability(p_organization_id, 'customer.read') then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  if not exists (select 1 from public.contacts where organization_id = p_organization_id and id = p_customer_id) then
    raise exception 'no such customer here' using errcode = '42501';
  end if;
  update public.calls set customer_id = p_customer_id
   where organization_id = p_organization_id and id = p_call_id and customer_id is null;
  if not found then
    raise exception 'that call already has a customer, or is not here' using errcode = '42501';
  end if;
  update public.crm_tasks set customer_id = p_customer_id
   where organization_id = p_organization_id and callback_of_call_id = p_call_id
     and customer_id is null and status = 'open';
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'customer', p_customer_id, 'call.linked',
          jsonb_build_object('call_id', p_call_id));
end;
$function$;

-- The call list's rows, now with callbacks nobody is linked to. The contact is joined, not
-- required; a callback's originating call gives its number and when it came in. Search also
-- matches that number. `contact_phone` is still the contact's own, so a calling session's next
-- call (`p_callable_only`) is never a caller nobody has identified: those are chosen by hand.
drop function public.call_list_page(uuid, text, text, uuid[], integer, integer, uuid[], boolean);
drop function app.call_list_rows(uuid, text, uuid[]);
create function app.call_list_rows(p_organization_id uuid, p_search text, p_exclude uuid[])
returns table (
  id uuid, customer_id uuid, opportunity_id uuid, opportunity_title text, title text, notes text,
  due_at timestamptz, owner_membership_id uuid, created_at timestamptz, callback_of_call_id uuid,
  is_mine boolean, is_due boolean, is_overdue boolean,
  contact_name text, contact_email text, contact_phone text, contact_archived boolean, contact_type text,
  company_id uuid, company_name text, contact_title text,
  return_number text, origin_started_at timestamptz, origin_direction text, origin_status text)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (
    select m.id from public.memberships m
     where m.organization_id = p_organization_id and m.user_id = (select auth.uid())
  ),
  today as (
    select date_trunc('day', now() at time zone o.timezone) at time zone o.timezone as starts
      from public.organizations o where o.id = p_organization_id
  ),
  needle as (
    select s.words,
           '%' || replace(replace(replace(s.words, '\', '\\'), '%', '\%'), '_', '\_') || '%' as pattern,
           case when s.words ~ '^[0-9\s()+.\-]+$' and length(regexp_replace(s.words, '\D', '', 'g')) >= 3
                then '%' || regexp_replace(s.words, '\D', '', 'g') || '%' end as digits
      from (select nullif(btrim(coalesce(p_search, '')), '') as words) s
  ),
  open_calls as (
    select t.* from public.crm_tasks t
     where t.organization_id = p_organization_id and t.status = 'open' and t.kind = 'call'
       and not (t.id = any (coalesce(p_exclude, '{}'::uuid[])))
  ),
  listed as (
    select t.id, t.customer_id, t.opportunity_id, o.title as opportunity_title, t.title, t.notes,
           t.due_at, t.owner_membership_id, t.created_at, t.callback_of_call_id,
           coalesce(t.owner_membership_id = (select id from me), false) as is_mine,
           t.due_at <= now() as is_due,
           t.due_at < (select starts from today) as is_overdue,
           k.name, k.email, k.phone, k.archived, k.contact_type, k.company_id, k.company_name, k.title as contact_title,
           app.call_return_number(c.direction, c.from_number, c.to_number) as return_number,
           c.started_at, c.direction, c.status
      from open_calls t
      left join app.dialer_contact_cards(p_organization_id, array(select x.customer_id from open_calls x where x.customer_id is not null)) k on k.id = t.customer_id
      left join public.calls c on c.organization_id = t.organization_id and c.id = t.callback_of_call_id
      left join public.opportunities o on o.organization_id = t.organization_id and o.id = t.opportunity_id
  )
  select r.* from listed r cross join needle n
   where n.words is null
      or r.name ilike n.pattern
      or r.company_name ilike n.pattern
      or r.contact_title ilike n.pattern
      or r.title ilike n.pattern
      or (n.digits is not null and regexp_replace(coalesce(r.phone, ''), '\D', '', 'g') like n.digits)
      or (n.digits is not null and regexp_replace(coalesce(r.return_number, ''), '\D', '', 'g') like n.digits)
$$;
revoke all on function app.call_list_rows(uuid, text, uuid[]) from public, anon, authenticated;

create function public.call_list_page(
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
       and (not coalesce(p_callable_only, false) or nullif(btrim(coalesce(r.contact_phone, '')), '') is not null)
     order by r.due_at, r.id
     limit least(greatest(coalesce(p_limit, 25), 1), 100)
    offset greatest(coalesce(p_offset, 0), 0);
end;
$fn$;
revoke all on function public.call_list_page(uuid, text, text, uuid[], integer, integer, uuid[], boolean) from public, anon;
grant execute on function public.call_list_page(uuid, text, text, uuid[], integer, integer, uuid[], boolean) to authenticated;

-- What scheduling a callback for this call would meet: the caller as the call records them, its
-- own callback (open or the latest closed one), and, for a linked contact, their ordinary entry,
-- so the person sees what exists before anything is moved. Same disclosure as the call list.
create function public.callback_context(p_organization_id uuid, p_call_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare
  v_call public.calls;
  v_result jsonb;
begin
  if p_organization_id not in (select app.current_tenant_ids())
     or not (app.has_capability(p_organization_id, 'call.place') or app.has_capability(p_organization_id, 'customer.read')) then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  select * into v_call from public.calls c where c.organization_id = p_organization_id and c.id = p_call_id;
  if not found then
    raise exception 'no such call here' using errcode = 'P0002';
  end if;
  select jsonb_build_object(
    'call_id', v_call.id,
    'direction', v_call.direction,
    'status', v_call.status,
    'started_at', v_call.started_at,
    'external_number', case when v_call.direction = 'inbound' then v_call.from_number else v_call.to_number end,
    'return_number', app.call_return_number(v_call.direction, v_call.from_number, v_call.to_number),
    'contact', (select jsonb_build_object('id', k.id, 'name', k.name, 'archived', k.archived)
                  from app.dialer_contact_cards(p_organization_id, array[v_call.customer_id]) k where v_call.customer_id is not null),
    'callback', (select jsonb_build_object('id', t.id, 'title', t.title, 'notes', t.notes, 'due_at', t.due_at, 'status', t.status,
                          'owner_membership_id', t.owner_membership_id, 'cancel_reason', t.cancel_reason, 'completed_at', t.completed_at)
                   from public.crm_tasks t
                  where t.organization_id = p_organization_id and t.callback_of_call_id = p_call_id and t.kind = 'call'
                  order by (t.status = 'open') desc, t.created_at desc, t.id limit 1),
    'entry', (select jsonb_build_object('id', t.id, 'title', t.title, 'due_at', t.due_at, 'owner_membership_id', t.owner_membership_id)
                from public.crm_tasks t
               where v_call.customer_id is not null and t.organization_id = p_organization_id and t.customer_id = v_call.customer_id
                 and t.status = 'open' and t.kind = 'call' and t.callback_of_call_id is null),
    'attempts', (select count(*) from public.calls a
                  join public.crm_tasks t on t.organization_id = a.organization_id and t.id = a.call_task_id
                 where a.organization_id = p_organization_id and t.callback_of_call_id = p_call_id),
    'dismissed_at', v_call.follow_up_dismissed_at
  ) into v_result;
  return v_result;
end $fn$;
revoke all on function public.callback_context(uuid, uuid) from public, anon;
grant execute on function public.callback_context(uuid, uuid) to authenticated;

-- CRM's dashboard counts relationship work; a callback to a caller nobody has identified is the
-- Dialer's until someone links it to a contact.
create or replace function public.crm_dashboard_summary(p_organization_id uuid, p_month date)
 returns jsonb
 language sql
 stable
 set search_path to ''
as $function$
  with settings as (select timezone from public.organizations where id = p_organization_id),
  open_deals as (select o.* from public.opportunities o join public.opportunity_stages s on s.organization_id=o.organization_id and s.id=o.stage_id
    where o.organization_id=p_organization_id and s.kind='open'),
  closes as (
    select distinct on(e.entity_id) e.entity_id,e.payload->>'stage_kind' as kind
    from public.events e, settings z where e.organization_id=p_organization_id and e.entity_type='opportunity'
      and e.action in ('opportunity.created','opportunity.stage_changed') and e.payload->>'stage_kind' in ('won','lost')
      and e.occurred_at >= (date_trunc('month',p_month::timestamp) at time zone z.timezone)
      and e.occurred_at < ((date_trunc('month',p_month::timestamp) + interval '1 month') at time zone z.timezone)
    order by e.entity_id,e.occurred_at desc,e.id desc
  )
  select jsonb_build_object(
    'customers',(select count(*) from public.contacts where organization_id=p_organization_id and archived_at is null),
    'open',(select count(*) from open_deals),
    'today',(select count(*) from public.crm_tasks f,settings z where f.organization_id=p_organization_id and f.customer_id is not null and f.status='open' and (f.due_at at time zone z.timezone)::date=(now() at time zone z.timezone)::date),
    'overdue',(select count(*) from public.crm_tasks where organization_id=p_organization_id and customer_id is not null and status='open' and due_at < now()),
    'noNext',(select count(*) from public.opportunity_worklist o join open_deals d on d.id=o.id where not o.has_future_follow_up),
    'unassigned',(select count(*) from open_deals where owner_membership_id is null),
    'forecast',coalesce((select jsonb_agg(t) from (select currency,sum(amount_minor)::text as amount_minor from open_deals
      where expected_close_on >= date_trunc('month',p_month::timestamp)::date and expected_close_on < (date_trunc('month',p_month::timestamp)+interval '1 month')::date and currency is not null group by currency) t),'[]'::jsonb),
    'pipeline',coalesce((select jsonb_agg(t) from (select currency,sum(amount_minor)::text as amount_minor from open_deals where currency is not null group by currency) t),'[]'::jsonb),
    'won',(select count(*) from closes where kind='won'), 'lost',(select count(*) from closes where kind='lost')
  )
$function$;

notify pgrst, 'reload schema';
