-- Phase 2.1.5.1: a priced line on Work comes only from its trusted source (owner work order 2.1.5.1, item 1).
--
-- Every path that adds a line, as found in a fully migrated database (every migration through
-- 20261222170000 applied):
--
-- | Path                                  | Trusted source                               | Needs                                  |
-- | ------------------------------------- | -------------------------------------------- | -------------------------------------- |
-- | Pricing Work by hand                  | the catalog row, read here                   | membership, `work_item.price`, Quoting |
-- | Create Work from a catalog item       | the same, through `create_work_from_service` | membership, `work_item.price`, Quoting |
-- | A booking (`create_booking`)          | the Work it just created and the price item  | the booking's own rules; no Quoting    |
-- |                                       | its published Work type names                |                                        |
-- | Delivering an accepted proposal       | none: the proposal stays the financial source | unchanged; a line is refused           |
-- |                                       | (`create_work_from_proposal`, trigger         |                                        |
-- |                                       | `proposal_delivery_no_second_quote`)          |                                        |
--
-- Until now a member could also insert a line directly, with any description and amount, under the
-- row rule. That contradicted the rule the table was built on (20260828000006: a line copies the
-- catalog, "the only place a price is derived") and let a typed amount stand for a catalog price.
-- Direct inserts are withdrawn; the copy is made in one internal function that only this
-- database's own functions call, and each caller states its own checks before it does.
--
-- `add_work_item_priced_line` was an invoker function whose checks were the row rule. It now
-- runs as definer and states the same checks itself: the caller's own business (membership), the
-- `work_item.price` permission and Quoting (`quote_creation`), refusing before anything is
-- written. Its signature, grants and errors are unchanged. `create_booking` is replaced from its
-- effective definition with one line changed: it copies its published price through the internal
-- function, so a booking keeps working for a business without Quoting, as it does today.
-- Removing a line, accepting a proposal, settlement and refunds are unchanged.

create function app.copy_catalog_price_to_work(
  p_organization_id uuid, p_work_item_id uuid, p_price_book_item_id uuid, p_quantity integer, p_actor uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_item record;
  v_id   uuid;
begin
  if p_actor is null then
    raise exception 'a priced line needs the person adding it' using errcode = '42501';
  end if;
  if not exists (select 1 from public.work_items w where w.organization_id = p_organization_id and w.id = p_work_item_id) then
    raise exception 'no such work item, or you may not price it' using errcode = '42501';
  end if;

  select p.name, p.unit, p.unit_amount_minor, p.currency into v_item
    from public.price_book_items p
   where p.id = p_price_book_item_id
     and p.organization_id = p_organization_id;

  perform app.require_one_off_items(p_organization_id, array[p_price_book_item_id]);

  if v_item is null then
    raise exception 'no such priced item in this business' using errcode = '23503';
  end if;

  -- The copy. Every value below comes from the catalogue row read a moment ago and is written
  -- down here; nothing links back, so nothing can be rewritten by a later edit (I8).
  insert into public.work_item_priced_lines
    (organization_id, work_item_id, description, unit, unit_amount_minor, currency, quantity, created_by)
  values
    (p_organization_id, p_work_item_id, v_item.name, v_item.unit, v_item.unit_amount_minor,
     v_item.currency, p_quantity, p_actor)
  returning id into v_id;

  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, p_actor, 'work_item', p_work_item_id, 'work_item.line_added',
          jsonb_build_object('line_id', v_id, 'description', v_item.name, 'unit_amount_minor', v_item.unit_amount_minor,
                             'currency', v_item.currency, 'quantity', p_quantity));
  return v_id;
end
$function$;

comment on function app.copy_catalog_price_to_work(uuid, uuid, uuid, integer, uuid) is
  'Copies a catalog price onto Work. Internal: callers check who may add it (add_work_item_priced_line, create_booking).';

revoke all on function app.copy_catalog_price_to_work(uuid, uuid, uuid, integer, uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.add_work_item_priced_line(p_work_item_id uuid, p_price_book_item_id uuid, p_quantity integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := (select auth.uid());
  v_org   uuid;
begin
  if v_actor is null then
    raise exception 'add_work_item_priced_line requires an authenticated caller'
      using errcode = '42501';
  end if;

  -- The job decides which business this is, and only a member of that business reaches it:
  -- there is no organization argument to be tampered with.
  select w.organization_id into v_org
    from public.work_items w
   where w.id = p_work_item_id
     and w.organization_id in (select app.current_tenant_ids());

  if v_org is null or not app.has_capability(v_org, 'work_item.price') then
    raise exception 'no such work item, or you may not price it'
      using errcode = '42501';
  end if;
  -- Pricing Work is Quoting's (ADR-072). A booking copies its price through create_booking instead.
  perform app.require_feature(v_org, 'quote_creation');

  return app.copy_catalog_price_to_work(v_org, p_work_item_id, p_price_book_item_id, p_quantity, v_actor);
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_booking(p_organization_id uuid, p_type_id uuid, p_allocations jsonb, p_starts_at timestamp with time zone, p_name text, p_email text, p_phone text, p_intake_revision_id uuid DEFAULT NULL::uuid, p_intake_answers jsonb DEFAULT NULL::jsonb)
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

  perform app.assert_module_enabled(p_organization_id, 'booking');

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
$function$

;

-- A line is added only through the functions above; a typed amount is never a catalog price.
revoke insert on public.work_item_priced_lines from authenticated;
