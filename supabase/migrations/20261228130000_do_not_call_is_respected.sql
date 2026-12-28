-- Do not call was kept on a contact and read by nothing: a contact carrying it could be put on the call
-- list and dialled. The answer now has one owner, `app.contact_do_not_call`, asked by every way in.
--
-- It reads the business's Do not call field, and a source lead status of DO_NOT_CALL for a row imported
-- without that field. Anything unrecognised is not a restriction.
create function app.contact_do_not_call(p_custom jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select lower(btrim(coalesce(p_custom ->> 'do_not_call', ''))) in ('true', 't', 'yes', 'y', '1')
      or regexp_replace(upper(coalesce(p_custom ->> 'lead_status', '')), '[^A-Z]', '', 'g') in ('DNC', 'DONOTCALL', 'NOCALL', 'OPTOUT')
$$;
comment on function app.contact_do_not_call(jsonb) is 'Whether a contact''s own fields say not to call it. A callback for a call it made is still allowed.';
revoke all on function app.contact_do_not_call(jsonb) from public, anon, service_role;
-- `add_call_list_entries` runs as its caller, so members need it.
grant execute on function app.contact_do_not_call(jsonb) to authenticated;

CREATE OR REPLACE FUNCTION public.add_call_list_entries(p_organization_id uuid, p_customer_ids uuid[], p_title text, p_due_at timestamp with time zone, p_owner_membership_id uuid DEFAULT NULL::uuid, p_notes text DEFAULT NULL::text)
 RETURNS SETOF uuid
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  insert into public.crm_tasks(organization_id, customer_id, kind, title, notes, due_at, owner_membership_id, created_by)
    select p_organization_id, c.id, 'call', btrim(p_title), nullif(btrim(coalesce(p_notes, '')), ''), p_due_at,
      p_owner_membership_id, (select auth.uid())
      from public.contacts c
     where c.organization_id = p_organization_id and c.id = any (p_customer_ids) and c.archived_at is null
       and not app.contact_do_not_call(c.custom)
       and not exists (select 1 from public.crm_tasks t
                        where t.organization_id = p_organization_id and t.customer_id = c.id
                          and t.status = 'open' and t.kind = 'call')
  on conflict (organization_id, customer_id) where status = 'open' and kind = 'call' and callback_of_call_id is null do nothing
  returning customer_id
$function$;

-- A Call task made any other way (a task form, or a task changed into a call) meets the same rule. A
-- callback answers a call the contact made, so it is left alone, as are tasks already open.
create function app.call_task_respects_do_not_call() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'call' and new.status = 'open' and new.callback_of_call_id is null and new.customer_id is not null
     and (tg_op = 'INSERT' or old.kind is distinct from new.kind or old.customer_id is distinct from new.customer_id)
     and exists (select 1 from public.contacts c
                  where c.organization_id = new.organization_id and c.id = new.customer_id and app.contact_do_not_call(c.custom)) then
    raise exception 'This contact is marked Do not call.' using errcode = '23514', detail = 'do_not_call';
  end if;
  return new;
end
$$;
revoke all on function app.call_task_respects_do_not_call() from public, anon, authenticated, service_role;
create trigger call_task_do_not_call before insert or update of kind, customer_id on public.crm_tasks
  for each row execute function app.call_task_respects_do_not_call();

CREATE OR REPLACE FUNCTION public.open_call(p_organization_id uuid, p_customer_id uuid, p_conference_name text, p_from_number text, p_to_number text, p_call_task_id uuid DEFAULT NULL::uuid, p_requested_phone_number_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  -- Somebody marked Do not call is not called, by number or by contact. Returning their own call is not a
  -- solicitation, so a callback stays possible.
  if v_use.outbound_use <> 'callback' and exists (
    select 1 from public.contacts k
     where k.organization_id = p_organization_id and app.contact_do_not_call(k.custom)
       and (k.id = p_customer_id or k.id in (select app.contact_matches(p_organization_id, 'phone', p_to_number)))) then
    raise exception 'This contact is marked Do not call.' using errcode = '42501', detail = 'do_not_call';
  end if;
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
$function$;
