-- Telephone number usage policies: which calls each number may be used to place, decided by the
-- server from canonical records and enforced where a call is opened and where a leg is rung.
-- Follows the outbound identity resolver (20261115000001) and ADR-066; see ADR-067.
--
-- 1. A number's permitted outbound uses. `purpose` stays what the business calls the number
--    (general, main, reception, sales, support). `outbound_uses` is a separate fact: which kinds
--    of call it may place. `callback` is returning a call or working a callback, `service` is
--    calling an existing customer, `sales` is everything else (leads, prospects and numbers that
--    belong to nobody). Recommended defaults follow the purpose: a sales number may do all three;
--    main, reception and support numbers may not be used for sales; a general number starts
--    without sales and is flagged for the business to decide. `outbound_uses_reviewed` records
--    whether the business has set the uses itself. Inbound calls are not touched by any of this.
-- 2. An outbound restriction with a reason: no new outbound call from the number, inbound calls
--    and calls already in progress unaffected.
-- 3. `app.outbound_call_use`: what kind of call this is, derived from the call list entry and the
--    destination, never from anything the browser says it is. Unclear means sales.
-- 4. The one resolver gains the use: `app.outbound_number_candidates` reports every number the
--    member may dial from with whether it is eligible for this call and why not. A callback or a
--    return call prefers the business number of the call it returns. `resolve_outbound_number`
--    returns only an eligible number and never substitutes one for a number that was named;
--    `outbound_number_options` returns every candidate, eligible first.
-- 5. `open_call` checks the number it is told to call from against that resolver, and records the
--    use and the number that was asked for. It becomes security definer with the same checks the
--    `calls` policies made, so members can no longer write a carrier room into `calls` directly.
-- 6. `call_leg_permitted`: the calling service asks it before ringing anyone into a room, so a leg
--    is only ever rung from the number the call already has, to the call's own customer or to a
--    participant the database recorded first.
-- 7. `configure_phone_number` takes the uses; `set_phone_number_outbound_restriction` sets or lifts
--    the restriction. Both need organization.manage.

-- 1. Uses.
create function app.default_outbound_uses(p_purpose text)
returns text[] language sql immutable set search_path = '' as $$
  select case when p_purpose = 'sales' then array['callback', 'service', 'sales'] else array['callback', 'service'] end
$$;
revoke all on function app.default_outbound_uses(text) from public, anon, authenticated;

alter table public.phone_numbers
  add column outbound_uses text[],
  add column outbound_uses_reviewed boolean not null default false,
  add column outbound_restriction_reason text,
  add column outbound_restricted_at timestamptz,
  add column outbound_restricted_by uuid references auth.users(id);

-- Every existing number takes its purpose's recommended uses, unreviewed. Nothing is switched off:
-- only a general number loses sales calls, and the business is shown it has a decision to make.
update public.phone_numbers set outbound_uses = app.default_outbound_uses(purpose);

alter table public.phone_numbers
  alter column outbound_uses set not null,
  add constraint phone_numbers_outbound_uses_known
    check (outbound_uses <@ array['callback', 'service', 'sales']::text[]),
  add constraint phone_numbers_outbound_restriction_reason
    check (outbound_restriction_reason is null or length(btrim(outbound_restriction_reason)) between 1 and 200),
  add constraint phone_numbers_outbound_restriction_whole
    check ((outbound_restriction_reason is null) = (outbound_restricted_at is null));

comment on column public.phone_numbers.outbound_uses is
  'The kinds of outbound call this number may place: callback (returning a call, working a callback), service (calling an existing customer), sales (anything else). Separate from purpose, channel switches, readiness and restriction.';
comment on column public.phone_numbers.outbound_uses_reviewed is
  'Whether the business set outbound_uses itself. False means the recommended default for the purpose is in force.';
comment on column public.phone_numbers.outbound_restriction_reason is
  'Set while the business has stopped outbound calls from this number, with why. Inbound calls and calls in progress are unaffected.';

-- A number created without uses takes its purpose's recommended ones.
create function app.phone_number_default_uses()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.outbound_uses is null then
    new.outbound_uses := app.default_outbound_uses(new.purpose);
  end if;
  return new;
end $$;
create trigger phone_numbers_default_uses before insert on public.phone_numbers
  for each row execute function app.phone_number_default_uses();

grant select (outbound_uses, outbound_uses_reviewed, outbound_restriction_reason, outbound_restricted_at)
  on public.phone_numbers to authenticated;

-- The call itself records what it was for and what was asked for.
alter table public.calls
  add column outbound_use text check (outbound_use in ('callback', 'service', 'sales')),
  add column requested_phone_number_id uuid,
  add constraint calls_requested_phone_number_same_org
    foreign key (organization_id, requested_phone_number_id) references public.phone_numbers(organization_id, id);
comment on column public.calls.outbound_use is
  'What the server decided this outbound call was for when it was opened: callback, service or sales.';
comment on column public.calls.requested_phone_number_id is
  'The number the caller chose to call from. Null means Automatic.';
grant select (outbound_use, requested_phone_number_id) on public.calls to authenticated;

-- A carrier room is opened by `open_call` and by the carrier's own reports, never written directly.
revoke insert (conference_name) on public.calls from authenticated;

-- 3. What kind of call this is.
create function app.outbound_call_use(p_organization_id uuid, p_to_number text, p_call_task_id uuid default null)
returns table (outbound_use text, original_number_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  with destination as (select app.normalize_phone(p_to_number) as n),
  -- The call list entry counts only while it is open and is for this number, as for an attempt.
  entry as (
    select t.callback_of_call_id, t.customer_id, origin.phone_number_id as origin_number
      from public.crm_tasks t
      left join public.calls origin on origin.organization_id = t.organization_id and origin.id = t.callback_of_call_id
      left join public.contacts k on k.organization_id = t.organization_id and k.id = t.customer_id
     where p_call_task_id is not null
       and t.organization_id = p_organization_id and t.id = p_call_task_id
       and t.status = 'open' and t.kind = 'call'
       and (select n from destination) in (
             app.call_return_number(origin.direction, origin.from_number, origin.to_number),
             app.normalize_phone(k.phone))
  ),
  -- The latest call this number made to the business: calling it is returning that call.
  received as (
    select c.phone_number_id from public.calls c
     where c.organization_id = p_organization_id and c.direction = 'inbound'
       and app.call_return_number(c.direction, c.from_number, c.to_number) = (select n from destination)
     order by c.created_at desc
     limit 1
  ),
  customer as (
    select 1 from app.contact_matches(p_organization_id, 'phone', p_to_number) m
      join public.contacts k on k.organization_id = p_organization_id and k.id = m
     where k.lifecycle = 'customer' and k.archived_at is null
    union all
    select 1 from entry e
      join public.contacts k on k.organization_id = p_organization_id and k.id = e.customer_id
     where k.lifecycle = 'customer' and k.archived_at is null
  )
  select case
           when exists (select 1 from entry where callback_of_call_id is not null) then 'callback'
           when exists (select 1 from received) then 'callback'
           when exists (select 1 from customer) then 'service'
           else 'sales'
         end,
         coalesce((select origin_number from entry where callback_of_call_id is not null),
                  (select phone_number_id from received))
$$;
revoke all on function app.outbound_call_use(uuid, text, uuid) from public, anon, authenticated;
comment on function app.outbound_call_use(uuid, text, uuid) is
  'What an outbound call is for, from canonical records only: a callback entry or a number that called the business is a callback, a customer''s number is service, anything else is sales. original_number_id is the business number of the call being returned.';

-- 4. The resolver.
drop function public.resolve_outbound_number(uuid, uuid);
drop function public.outbound_number_options(uuid);
drop function app.outbound_number_candidates(uuid);

-- Every number the asking member may dial from, once each, under the best reason they hold it,
-- with whether it may be used for this kind of call. With no use, only the restriction counts.
create function app.outbound_number_candidates(p_organization_id uuid, p_use text default null, p_original uuid default null)
returns table (phone_number_id uuid, e164 text, label text, purpose text, source text, rank integer,
               eligible boolean, refusal text, restriction_reason text)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (
    select m.id from public.memberships m
     where m.organization_id = p_organization_id and m.user_id = (select auth.uid())
       and p_organization_id in (select app.current_tenant_ids())
  ),
  usable as (
    select n.id, n.e164, n.label, n.purpose, n.outbound_shared, n.outbound_uses, n.outbound_restriction_reason
      from public.phone_numbers n
      join public.phone_number_readiness r on r.organization_id = n.organization_id and r.phone_number_id = n.id
     where n.organization_id = p_organization_id and n.lifecycle = 'active' and n.voice_outbound_enabled
       and n.origin in ('provisioned', 'external') and r.readiness = 'ready'
  ),
  held as (
    select u.id, 'member_default'::text as source, 1 as rank
      from public.phone_number_assignments a
      join me on me.id = a.member_id
      join usable u on u.id = a.phone_number_id
     where a.organization_id = p_organization_id and a.released_at is null and a.outbound_allowed and a.is_default
    union all
    select u.id, 'member', 2
      from public.phone_number_assignments a
      join me on me.id = a.member_id
      join usable u on u.id = a.phone_number_id
     where a.organization_id = p_organization_id and a.released_at is null and a.outbound_allowed and not a.is_default
    union all
    select u.id, 'organization_default', 3
      from public.telephony_settings t
      join usable u on u.e164 = t.calling_number
     where t.organization_id = p_organization_id
       and exists (select 1 from me)
    union all
    select u.id, 'shared', 4
      from usable u
     where u.outbound_shared
       and exists (select 1 from me)
       and app.has_capability(p_organization_id, 'call.place')
  ),
  candidates as (
    select h.id, h.source, h.rank from held h
    union all
    -- A preference chooses among numbers the member may still use; it grants none.
    select h.id, 'preference', 0
      from public.user_phone_number_preferences p
      join me on me.id = p.member_id
      join (select distinct id from held) h on h.id = p.phone_number_id
     where p.organization_id = p_organization_id
    union all
    -- The number the call being returned used, ahead of everything, when the member may use it.
    select h.id, 'original', -1
      from (select distinct id from held) h
     where h.id = p_original
  )
  select distinct on (c.id) c.id, u.e164, u.label, u.purpose, c.source, c.rank,
         u.outbound_restriction_reason is null and (p_use is null or p_use = any (u.outbound_uses)),
         case when u.outbound_restriction_reason is not null then 'restricted'
              when p_use is not null and not (p_use = any (u.outbound_uses)) then 'use_not_permitted' end,
         u.outbound_restriction_reason
    from candidates c
    join usable u on u.id = c.id
   order by c.id, c.rank
$$;
revoke all on function app.outbound_number_candidates(uuid, text, uuid) from public, anon, authenticated;

-- With nothing named: the first eligible candidate. With a number named: that number, only if it
-- is eligible. Never another number in its place.
create function public.resolve_outbound_number(
  p_organization_id uuid,
  p_phone_number_id uuid default null,
  p_to_number text default null,
  p_call_task_id uuid default null
)
returns table (phone_number_id uuid, e164 text, source text, outbound_use text)
language sql
stable
security definer
set search_path = ''
as $$
  with context as (
    select u.outbound_use, u.original_number_id
      from app.outbound_call_use(p_organization_id, p_to_number, p_call_task_id) u
     where p_to_number is not null
  )
  select c.phone_number_id, c.e164, c.source, (select outbound_use from context)
    from app.outbound_number_candidates(
           p_organization_id,
           (select outbound_use from context),
           (select original_number_id from context)) c
   where c.eligible and (p_phone_number_id is null or c.phone_number_id = p_phone_number_id)
   order by c.rank, c.e164
   limit 1
$$;
revoke all on function public.resolve_outbound_number(uuid, uuid, text, uuid) from public, anon;
grant execute on function public.resolve_outbound_number(uuid, uuid, text, uuid) to authenticated;

-- What the asking member may dial from for this call, eligible first in the resolver's own order;
-- `automatic` marks the one a call uses when nothing is named. Ineligible numbers say why.
create function public.outbound_number_options(
  p_organization_id uuid,
  p_to_number text default null,
  p_call_task_id uuid default null
)
returns table (phone_number_id uuid, e164 text, label text, purpose text, source text, automatic boolean,
               eligible boolean, refusal text, restriction_reason text, outbound_use text)
language sql
stable
security definer
set search_path = ''
as $$
  with context as (
    select u.outbound_use, u.original_number_id
      from app.outbound_call_use(p_organization_id, p_to_number, p_call_task_id) u
     where p_to_number is not null
  ),
  ranked as (
    select c.*, row_number() over (order by not c.eligible, c.rank, c.e164) as position
      from app.outbound_number_candidates(
             p_organization_id,
             (select outbound_use from context),
             (select original_number_id from context)) c
  )
  select r.phone_number_id, r.e164, r.label, r.purpose, r.source, r.position = 1 and r.eligible,
         r.eligible, r.refusal, r.restriction_reason, (select outbound_use from context)
    from ranked r
   order by r.position
$$;
revoke all on function public.outbound_number_options(uuid, text, uuid) from public, anon;
grant execute on function public.outbound_number_options(uuid, text, uuid) to authenticated;

-- 5. Opening a call checks the number it is placed from.
drop function public.open_call(uuid, uuid, text, text, text, uuid);
create function public.open_call(
  p_organization_id uuid,
  p_customer_id     uuid,
  p_conference_name text,
  p_from_number     text,
  p_to_number       text,
  p_call_task_id    uuid default null,
  p_requested_phone_number_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_id       uuid;
  v_customer uuid;
  v_use      record;
  v_from     record;
  d          record;
begin
  -- What the `calls` insert policy checked while this ran as the caller.
  if (select auth.uid()) is null
     or p_organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(p_organization_id, 'call.place') then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;

  -- The destination, then the source: two checks, neither standing in for the other.
  if not app.outbound_destination_allowed(p_organization_id, p_to_number) then
    raise exception 'manual dialing is not permitted for this member' using errcode = '42501';
  end if;

  select * into v_use from app.outbound_call_use(p_organization_id, p_to_number, p_call_task_id);
  select * into v_from
    from app.outbound_number_candidates(p_organization_id, v_use.outbound_use, v_use.original_number_id) c
   where c.e164 = p_from_number;
  if not found or (p_requested_phone_number_id is not null and v_from.phone_number_id <> p_requested_phone_number_id) then
    raise exception 'You cannot call from that number.' using errcode = '42501';
  end if;
  if v_from.refusal = 'restricted' then
    raise exception 'Outbound calls from that number are paused.' using errcode = '42501';
  elsif v_from.refusal = 'use_not_permitted' then
    raise exception '%', case v_use.outbound_use
        when 'sales' then 'That number is not used for sales calls.'
        when 'service' then 'That number is not used for calls to customers.'
        else 'That number is not used for return calls.' end
      using errcode = '42501';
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

  insert into public.calls
    (organization_id, customer_id, direction, status, from_number, to_number,
     conference_name, phone_number_id, created_by, outbound_use, requested_phone_number_id)
  values
    (p_organization_id, p_customer_id, 'outbound', 'ringing', p_from_number, p_to_number,
     p_conference_name, v_from.phone_number_id, (select auth.uid()), v_use.outbound_use, p_requested_phone_number_id)
  returning id, customer_id into v_id, v_customer;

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
revoke all on function public.open_call(uuid, uuid, text, text, text, uuid, uuid) from public, anon;
grant execute on function public.open_call(uuid, uuid, text, text, text, uuid, uuid) to authenticated;
comment on function public.open_call(uuid, uuid, text, text, text, uuid, uuid) is
  'A room, guarded by the destination rule, the number usage policy and the credit check, and its event. The caller must be a member who may place calls; a number that is not a contact''s or a caller''s needs call.dial_manual; the number called from must be one the member may use for this kind of call (app.outbound_call_use), and is recorded with the use and the number asked for. With p_call_task_id the call is an attempt at that open Call task, or refused.';

-- 6. Ringing a leg into a room.
create function public.call_leg_permitted(p_organization_id uuid, p_room text, p_from_number text, p_to_number text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $fn$
begin
  if (select auth.uid()) is null
     or p_organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(p_organization_id, 'call.place') then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  return exists (
    select 1 from public.calls c
     where c.organization_id = p_organization_id and c.conference_name = p_room
       and app.call_status_rank(c.status) < 2
       -- A leg is rung from the number the call already has: the one it was placed from, or the
       -- one the customer rang.
       and p_from_number = case when c.direction = 'outbound' then c.from_number else c.to_number end
       and (
         -- The call's own customer, while their leg has not been placed.
         (app.normalize_phone(p_to_number) = app.normalize_phone(case when c.direction = 'outbound' then c.to_number else c.from_number end)
          and exists (select 1 from public.call_participants p
                       where p.organization_id = c.organization_id and p.call_id = c.id
                         and p.party = 'customer' and p.external_id is null and p.left_at is null))
         -- A participant the database recorded before the carrier was asked.
         or exists (select 1 from public.call_participants p
                     where p.organization_id = c.organization_id and p.call_id = c.id
                       and p.party <> 'customer' and p.membership_id is null
                       and p.external_id is null and p.left_at is null)
       ));
end $fn$;
revoke all on function public.call_leg_permitted(uuid, text, text, text) from public, anon;
grant execute on function public.call_leg_permitted(uuid, text, text, text) to authenticated;
comment on function public.call_leg_permitted(uuid, text, text, text) is
  'Asked by the calling service before it rings anyone into a room: the room is a live call of this business, the number is the call''s own, and the person rung is its customer or a participant already recorded. No new number and no new identity enter a call this way.';

-- 7. Configuration.
drop function public.configure_phone_number(uuid, uuid, text, text, boolean, boolean, boolean, boolean);
create function public.configure_phone_number(
  p_organization_id uuid,
  p_phone_number_id uuid,
  p_label text,
  p_purpose text,
  p_voice_inbound boolean,
  p_voice_outbound boolean,
  p_sms_inbound boolean,
  p_sms_outbound boolean,
  p_outbound_uses text[] default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := (select auth.uid());
  v_number record;
  v_uses text[];
  v_reviewed boolean;
begin
  if p_organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(p_organization_id, 'organization.manage') then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  select origin, purpose, outbound_uses, outbound_uses_reviewed into v_number from public.phone_numbers
   where organization_id = p_organization_id and id = p_phone_number_id
   for update;
  if not found then
    raise exception 'no such number here' using errcode = '42501';
  end if;
  if v_number.origin <> 'provisioned' and (p_voice_inbound or p_sms_inbound) then
    raise exception 'this number does not take inbound traffic through GildOps' using errcode = '23514';
  end if;
  if p_outbound_uses is not null then
    if not (p_outbound_uses <@ array['callback', 'service', 'sales']::text[]) then
      raise exception 'unknown outbound use' using errcode = '22023';
    end if;
    -- Stored in one order, so two saves of the same choice are the same value.
    v_uses := array(select u from unnest(array['callback', 'service', 'sales']) u where u = any (p_outbound_uses));
    v_reviewed := true;
  elsif p_purpose is distinct from v_number.purpose then
    -- A new purpose without a decision about uses takes the new purpose's recommended ones.
    v_uses := app.default_outbound_uses(p_purpose);
    v_reviewed := false;
  else
    v_uses := v_number.outbound_uses;
    v_reviewed := v_number.outbound_uses_reviewed;
  end if;
  update public.phone_numbers
     set label = nullif(btrim(p_label), ''),
         purpose = p_purpose,
         voice_inbound_enabled = p_voice_inbound,
         voice_outbound_enabled = p_voice_outbound,
         sms_inbound_enabled = p_sms_inbound,
         sms_outbound_enabled = p_sms_outbound,
         outbound_uses = v_uses,
         outbound_uses_reviewed = v_reviewed,
         updated_at = now()
   where organization_id = p_organization_id and id = p_phone_number_id;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'phone_number', p_phone_number_id, 'phone_number.configured',
          jsonb_build_object('purpose', p_purpose, 'outbound_uses', to_jsonb(v_uses),
                             'previous_outbound_uses', to_jsonb(v_number.outbound_uses)));
end;
$function$;
revoke all on function public.configure_phone_number(uuid, uuid, text, text, boolean, boolean, boolean, boolean, text[]) from public, anon;
grant execute on function public.configure_phone_number(uuid, uuid, text, text, boolean, boolean, boolean, boolean, text[]) to authenticated;

-- Stop outbound calls from a number, with why, or lift that. A blank reason lifts it.
create function public.set_phone_number_outbound_restriction(p_organization_id uuid, p_phone_number_id uuid, p_reason text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid := (select auth.uid());
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if p_organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(p_organization_id, 'organization.manage') then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  if v_reason is not null and length(v_reason) > 200 then
    raise exception 'Keep the reason under 200 characters.' using errcode = '22023';
  end if;
  update public.phone_numbers
     set outbound_restriction_reason = v_reason,
         outbound_restricted_at = case when v_reason is null then null else coalesce(outbound_restricted_at, now()) end,
         outbound_restricted_by = case when v_reason is null then null else v_actor end,
         updated_at = now()
   where organization_id = p_organization_id and id = p_phone_number_id;
  if not found then
    raise exception 'no such number here' using errcode = '42501';
  end if;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'phone_number', p_phone_number_id,
          case when v_reason is null then 'phone_number.outbound_restriction_lifted' else 'phone_number.outbound_restricted' end,
          jsonb_build_object('reason', v_reason));
end;
$fn$;
revoke all on function public.set_phone_number_outbound_restriction(uuid, uuid, text) from public, anon;
grant execute on function public.set_phone_number_outbound_restriction(uuid, uuid, text) to authenticated;

notify pgrst, 'reload schema';
