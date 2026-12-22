-- Invoicing follows the Feature a business holds (owner work order "Plan-aware invoice entitlement",
-- 2026-12-22, after the Phase 2.1.2 commercial entitlement audit; ADR-013, ADR-057).
--
-- Until now the five commands that issue an invoice or record a payment disagreed about what a
-- business must hold. `issue_invoice` and `record_payment` asked nothing commercial at all, so a
-- member could invoice in a business that had never bought invoicing. `issue_direct_invoice`,
-- `issue_invoice_from_proposal` and `issue_subscription_invoice` asked the legacy wanted-and-paid
-- Billing module (`usable_modules`), which knows nothing of Plans, so a business whose Plan includes
-- invoicing was refused unless it also held an old Billing term.
--
-- 1. `app.require_feature`: the refusing form of `app.feature_available`, the database's statement of
--    the authoritative resolver's rule (`organizationResolvedFeatureStates` in apps/web): the Feature
--    is implemented; the business's current base Plan and Add-ons grant it, or, with no current base
--    Plan, the legacy paid module it maps to is usable; and the business has not switched it off.
--    It decides nothing of its own. Not permission: every caller keeps its own membership and
--    capability checks, made first, so another business's records stay indistinguishable from
--    missing ones. Not granted to any signed-in role. A Feature key the catalogue does not hold is a
--    defect in the caller and is refused as one (22023), never treated as available.
-- 2. The five commands require the `invoices` Feature, after their existing checks and before
--    anything is written. Each keeps its own permission (`invoice.issue`, or `payment.record` for a
--    payment), its prerequisites, its idempotency and its transaction. Issuing from a proposal or a
--    subscription grants no proposal or subscription rights: it still needs `invoice.issue` only.
--    Processor settlement (`record_provider_payment`, `apply_platform_invoice_event`) and every
--    read are unchanged: what a business already issued stays readable exactly as before.
--
-- Refusals are permission errors (42501) with detail `feature_unavailable`, worded for a person and
-- naming no Plan, price or module. Each function is redefined from its live definition, with only the
-- purchase check changed: 20261031000003, 20261031000004 (with the recurring-item guard that
-- 20261120000003 added to it in place), 20261031000008 and 20261122000001. `create or replace`
-- keeps their grants.

create function app.require_feature(p_organization_id uuid, p_feature_key text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $fn$
begin
  if not exists (select 1 from public.platform_catalog_features f where f.key = p_feature_key) then
    raise exception 'require_feature was asked for a Feature the catalogue does not have'
      using errcode = '22023';
  end if;
  if p_organization_id is null or not app.feature_available(p_organization_id, p_feature_key) then
    raise exception 'This business does not have that feature.'
      using errcode = '42501', detail = 'feature_unavailable';
  end if;
end
$fn$;
comment on function app.require_feature(uuid, text) is
  'Refuses (42501, detail feature_unavailable) unless app.feature_available says the catalogue Feature is available to the organization. Delegates the whole commercial rule; not permission. Unknown Feature keys raise 22023. Not granted to any signed-in role.';
revoke all on function app.require_feature(uuid, text) from public, anon, authenticated;

create or replace function public.issue_invoice(
  p_work_item_id uuid,
  p_issued_at    timestamptz,
  p_due_at       timestamptz
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_actor    uuid := (select auth.uid());
  v_item     public.work_items;
  v_customer text;
  v_currency text;
  v_issued   timestamptz := coalesce(p_issued_at, now());
  v_number   integer;
  v_invoice  uuid;
begin
  if v_actor is null then
    raise exception 'issue_invoice requires an authenticated caller'
      using errcode = '42501';
  end if;

  -- What the caller's own policies used to decide, decided here: the Work item must belong to a
  -- business this person is a member of (`work_items_select`), and they must hold
  -- `invoice.issue` there (the retired `invoices_insert` policy). Another tenant's item is absent.
  select * into v_item from public.work_items where id = p_work_item_id;

  if v_item.id is null
     or v_item.organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(v_item.organization_id, 'invoice.issue') then
    raise exception 'no such work item, or you may not invoice it'
      using errcode = '42501';
  end if;
  -- Invoicing must be available to this business: its current Plan, else its legacy paid Billing.
  perform app.require_feature(v_item.organization_id, 'invoices');

  -- The currency is the quote's, snapshotted. A job with no priced lines has not been quoted
  -- and cannot be invoiced: an invoice for nothing is a document nobody meant to send, and it
  -- is different from an invoice for zero, which is a decision somebody made.
  select l.currency into v_currency
  from public.work_item_priced_lines l
  where l.organization_id = v_item.organization_id
    and l.work_item_id = p_work_item_id
  limit 1;

  if v_currency is null then
    raise exception 'this job has nothing priced on it'
      using errcode = 'GD002';
  end if;

  select coalesce(c.name, 'Customer') into v_customer
  from public.contacts c
  where c.organization_id = v_item.organization_id
    and c.id = v_item.customer_id;

  -- **The number follows the order invoices were issued in, not the dates written on them.**
  -- A business that back-dates one out of order gets a number that does not match its date,
  -- which is the business's to notice: numbering by date would mean renumbering documents
  -- already sent, which is worse than either.
  v_number := app.allocate_invoice_number(v_item.organization_id);

  insert into public.invoices
    (organization_id, source, work_item_id, customer_id, billed_to, number, currency,
     issued_at, due_at, created_by)
  values
    (v_item.organization_id, 'work_item', p_work_item_id, v_item.customer_id,
     coalesce(v_customer, 'Customer'), v_number, v_currency, v_issued, p_due_at, v_actor)
  returning id into v_invoice;

  -- The copy. Ordered so the document reads the way the quote did.
  insert into public.invoice_lines
    (organization_id, invoice_id, description, unit, unit_amount_minor, currency, quantity, position)
  select
    v_item.organization_id, v_invoice, l.description, l.unit, l.unit_amount_minor,
    l.currency, l.quantity, row_number() over (order by l.created_at)
  from public.work_item_priced_lines l
  where l.organization_id = v_item.organization_id
    and l.work_item_id = p_work_item_id;

  insert into public.events
    (organization_id, actor_id, entity_type, entity_id, action, payload)
  values
    (v_item.organization_id, v_actor, 'work_item', p_work_item_id, 'invoice.issued',
     jsonb_build_object(
       'invoice_id', v_invoice,
       'number', v_number,
       'currency', v_currency,
       'issued_at', v_issued
     ));

  return v_invoice;
end;
$fn$;

create or replace function public.record_payment(
  p_invoice_id         uuid,
  p_amount_minor       bigint,
  p_received_at        timestamptz,
  p_note               text,
  p_provider           text,
  p_provider_reference text
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_actor   uuid := (select auth.uid());
  v_invoice public.invoices;
  v_id      uuid;
begin
  if v_actor is null then
    raise exception 'record_payment requires an authenticated caller'
      using errcode = '42501';
  end if;

  select * into v_invoice from public.invoices where id = p_invoice_id;

  -- What `invoices_select` and the retired `payments_insert` policy decided between them.
  if v_invoice.id is null
     or v_invoice.organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(v_invoice.organization_id, 'payment.record') then
    raise exception 'no such invoice, or you may not record against it'
      using errcode = '42501';
  end if;
  -- Recording a payment someone received is part of invoicing. Processor settlement does not come
  -- through here (`record_provider_payment`, `apply_platform_invoice_event`).
  perform app.require_feature(v_invoice.organization_id, 'invoices');

  -- **The currency is the invoice's and is never an argument.** A payment in another currency
  -- against this invoice would need a rate, a rate has a date, and that is the accounting
  -- system `vision.md` refuses to be.
  insert into public.payments
    (organization_id, invoice_id, amount_minor, currency, received_at, note,
     provider, provider_reference, created_by)
  values
    (v_invoice.organization_id, p_invoice_id, p_amount_minor, v_invoice.currency,
     coalesce(p_received_at, now()), nullif(btrim(p_note), ''),
     nullif(btrim(p_provider), ''), nullif(btrim(p_provider_reference), ''), v_actor)
  returning id into v_id;

  -- A Work invoice's money stays on its Work item's timeline, as before; a direct invoice has no
  -- Work, so the event is the invoice's own.
  insert into public.events
    (organization_id, actor_id, entity_type, entity_id, action, payload)
  values
    (v_invoice.organization_id, v_actor,
     case when v_invoice.work_item_id is null then 'invoice' else 'work_item' end,
     coalesce(v_invoice.work_item_id, v_invoice.id),
     'payment.recorded',
     jsonb_build_object(
       'invoice_id', p_invoice_id,
       'payment_id', v_id,
       'amount_minor', p_amount_minor,
       'currency', v_invoice.currency,
       'provider', nullif(btrim(p_provider), '')
     ));

  return v_id;
end;
$fn$;

create or replace function public.issue_direct_invoice(
  p_organization_id uuid,
  p_customer_id     uuid,
  p_lines           jsonb,
  p_issued_at       timestamptz,
  p_due_at          timestamptz,
  p_issuance_key    uuid
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_actor       uuid := (select auth.uid());
  v_currency    text;
  v_customer    public.contacts;
  v_issued      timestamptz := coalesce(p_issued_at, now());
  v_lines       jsonb;
  v_fingerprint text;
  v_existing    public.invoices;
  v_number      integer;
  v_invoice     uuid;
  v_line        jsonb;
  v_count       integer;
  v_matched     integer;
  v_valid       boolean;
begin
  if v_actor is null then
    raise exception 'issue_direct_invoice requires an authenticated caller'
      using errcode = '42501';
  end if;

  -- The same authority as issuing from Work: a member of this business holding `invoice.issue`,
  -- in a business that has invoicing (the line after; the database half of `financeMutation`'s check).
  if p_organization_id is null
     or p_organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(p_organization_id, 'invoice.issue') then
    raise exception 'you may not issue invoices for this business'
      using errcode = '42501';
  end if;
  perform app.require_feature(p_organization_id, 'invoices');

  if p_issuance_key is null then
    raise exception 'an issuance needs its own key, so a retry is the same request'
      using errcode = '22023';
  end if;
  if p_due_at is not null and p_due_at < v_issued then
    raise exception 'the due date is before the invoice date'
      using errcode = '22023';
  end if;

  -- The request's shape, refused whole rather than partly honoured. A line is exactly a catalog
  -- item and a whole quantity: any other key -- a price, an amount, a discount, a description --
  -- is a request to set something the catalog decides, and is refused rather than ignored.
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    raise exception 'lines must be a list' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(p_lines);
  if v_count < 1 or v_count > 100 then
    raise exception 'an invoice has between 1 and 100 lines' using errcode = '22023';
  end if;
  -- One test at a time: SQL does not promise to evaluate `or` left to right, and a cast reached
  -- before its shape check would fail with a different error than the refusal meant.
  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_valid := jsonb_typeof(v_line) = 'object';
    if v_valid then
      v_valid := not exists (select 1 from jsonb_object_keys(v_line) k where k not in ('price_book_item_id', 'quantity'));
    end if;
    -- `coalesce` because a missing key is null, and a null test would read as neither valid nor invalid.
    if v_valid then
      v_valid := coalesce(
        jsonb_typeof(v_line -> 'price_book_item_id') = 'string'
        and (v_line ->> 'price_book_item_id') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
        and jsonb_typeof(v_line -> 'quantity') = 'number',
        false);
    end if;
    if v_valid then
      v_valid := (v_line ->> 'quantity') ~ '^[0-9]{1,7}$';
    end if;
    if v_valid then
      v_valid := (v_line ->> 'quantity')::integer between 1 and 1000000;
    end if;
    if not v_valid then
      raise exception 'each line is a catalog item and a whole quantity from 1 to 1,000,000, and nothing else'
        using errcode = '22023';
    end if;
  end loop;

  -- Normalized, so the fingerprint is of what was asked rather than how it was spelled.
  select jsonb_agg(jsonb_build_object('price_book_item_id', lower(e.value ->> 'price_book_item_id'), 'quantity', (e.value ->> 'quantity')::integer) order by e.ordinality)
    into v_lines
    from jsonb_array_elements(p_lines) with ordinality as e(value, ordinality);
  v_fingerprint := md5(jsonb_build_object(
    'customer', p_customer_id, 'lines', v_lines, 'issued_at', p_issued_at, 'due_at', p_due_at
  )::text);

  -- Serializes this business's issuance (both sources) from here to commit, so the retry check
  -- below and the number cannot race a concurrent request.
  v_number := app.allocate_invoice_number(p_organization_id);

  select * into v_existing
    from public.invoices i
   where i.organization_id = p_organization_id
     and i.issuance_key = p_issuance_key;
  if v_existing.id is not null then
    if v_existing.issuance_fingerprint = v_fingerprint then
      return v_existing.id;
    end if;
    raise exception 'that issuance key was already used for a different invoice'
      using errcode = 'GD014';
  end if;

  select * into v_customer
    from public.contacts c
   where c.organization_id = p_organization_id
     and c.id = p_customer_id;
  if v_customer.id is null then
    raise exception 'no such customer in this business'
      using errcode = 'GD011';
  end if;

  -- Every item must be this business's own. Counted against the distinct ids asked for, so a
  -- repeated item is fine and a foreign or missing one is not.
  perform app.require_one_off_items(p_organization_id,
    array(select (e ->> 'price_book_item_id')::uuid from jsonb_array_elements(v_lines) e));

  select count(*) into v_matched
    from public.price_book_items b
   where b.organization_id = p_organization_id
     and b.id in (select (e ->> 'price_book_item_id')::uuid from jsonb_array_elements(v_lines) e);
  if v_matched <> (select count(distinct e ->> 'price_book_item_id') from jsonb_array_elements(v_lines) e) then
    raise exception 'a line names a catalog item this business does not have'
      using errcode = 'GD012';
  end if;

  -- One currency, and it is the business's own. An item priced in a currency the business no
  -- longer trades in is not invoiced at a converted amount; it is refused.
  select o.currency into v_currency from public.organizations o where o.id = p_organization_id;
  if v_currency is null
     or exists (
       select 1 from public.price_book_items b
        where b.organization_id = p_organization_id
          and b.id in (select (e ->> 'price_book_item_id')::uuid from jsonb_array_elements(v_lines) e)
          and b.currency <> v_currency
     ) then
    raise exception 'every line must be priced in this business''s trading currency'
      using errcode = 'GD013';
  end if;

  insert into public.invoices
    (organization_id, source, work_item_id, customer_id, billed_to, number, currency,
     issued_at, due_at, created_by, issuance_key, issuance_fingerprint)
  values
    (p_organization_id, 'direct', null, v_customer.id, left(coalesce(nullif(btrim(v_customer.name), ''), 'Customer'), 200),
     v_number, v_currency, v_issued, p_due_at, v_actor, p_issuance_key, v_fingerprint)
  returning id into v_invoice;

  -- The copy, in the order asked for.
  insert into public.invoice_lines
    (organization_id, invoice_id, description, unit, unit_amount_minor, currency, quantity, position)
  select
    p_organization_id, v_invoice, b.name, b.unit, b.unit_amount_minor, b.currency,
    (e.value ->> 'quantity')::integer, e.ordinality
  from jsonb_array_elements(v_lines) with ordinality as e(value, ordinality)
  join public.price_book_items b
    on b.organization_id = p_organization_id
   and b.id = (e.value ->> 'price_book_item_id')::uuid;

  insert into public.events
    (organization_id, actor_id, entity_type, entity_id, action, payload)
  values
    (p_organization_id, v_actor, 'invoice', v_invoice, 'invoice.issued',
     jsonb_build_object(
       'invoice_id', v_invoice,
       'number', v_number,
       'currency', v_currency,
       'issued_at', v_issued,
       'source', 'direct',
       'customer_id', v_customer.id
     ));

  return v_invoice;
end;
$fn$;

create or replace function public.issue_invoice_from_proposal(
  p_proposal_id  uuid,
  p_issued_at    timestamptz,
  p_due_at       timestamptz,
  p_issuance_key uuid
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_actor       uuid := (select auth.uid());
  v_proposal    public.customer_commercial_proposals;
  v_customer    text;
  v_issued      timestamptz := coalesce(p_issued_at, now());
  v_fingerprint text;
  v_existing    public.invoices;
  v_number      integer;
  v_invoice     uuid;
  v_lines       integer;
  v_sum         numeric;
  v_wrong       integer;
begin
  if v_actor is null then
    raise exception 'issue_invoice_from_proposal requires an authenticated caller'
      using errcode = '42501';
  end if;

  -- The business is the proposal's, never an argument. Another business's proposal reads the
  -- same as no proposal at all.
  select * into v_proposal from public.customer_commercial_proposals where id = p_proposal_id;
  if v_proposal.id is null
     or v_proposal.organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(v_proposal.organization_id, 'invoice.issue') then
    raise exception 'no such proposal, or you may not invoice it'
      using errcode = '42501';
  end if;
  perform app.require_feature(v_proposal.organization_id, 'invoices');

  if p_issuance_key is null then
    raise exception 'an issuance needs its own key, so a retry is the same request'
      using errcode = '22023';
  end if;
  if p_due_at is not null and p_due_at < v_issued then
    raise exception 'the due date is before the invoice date'
      using errcode = '22023';
  end if;

  v_fingerprint := md5(jsonb_build_object(
    'proposal', p_proposal_id, 'issued_at', p_issued_at, 'due_at', p_due_at
  )::text);

  -- Serializes this business's issuance, from every source, until commit: the retry and
  -- already-invoiced checks below cannot race a concurrent request, and the number is the next one.
  v_number := app.allocate_invoice_number(v_proposal.organization_id);

  select * into v_existing
    from public.invoices i
   where i.organization_id = v_proposal.organization_id
     and i.issuance_key = p_issuance_key;
  if v_existing.id is not null then
    if v_existing.issuance_fingerprint = v_fingerprint then
      return v_existing.id;
    end if;
    raise exception 'that issuance key was already used for a different invoice'
      using errcode = 'GD014';
  end if;

  if exists (
    select 1 from public.invoices i
     where i.organization_id = v_proposal.organization_id
       and i.proposal_id = p_proposal_id
  ) then
    raise exception 'this proposal has already been invoiced'
      using errcode = 'GD015';
  end if;

  -- V1: an accepted, one-off catalog proposal, invoiced whole. A Platform Plan proposal is GildOps
  -- provisioning, not a sale this business invoices; recurring terms have nothing to bill them yet.
  if v_proposal.status <> 'accepted'
     or v_proposal.basis <> 'catalog'
     or v_proposal.billing_interval <> 'one_time' then
    raise exception 'only an accepted one-off catalog proposal can be invoiced'
      using errcode = 'GD019';
  end if;

  -- The snapshot must agree with itself. A disagreement is refused, never repriced.
  select count(*), sum(l.amount_minor),
         count(*) filter (where l.currency <> v_proposal.currency
                             or l.amount_minor <> l.quantity::bigint * l.unit_amount_minor)
    into v_lines, v_sum, v_wrong
    from public.customer_commercial_proposal_lines l
   where l.organization_id = v_proposal.organization_id
     and l.proposal_id = p_proposal_id;
  if v_lines < 1 or v_wrong > 0 or v_sum is distinct from v_proposal.catalog_total_minor then
    raise exception 'this proposal''s lines do not add up to its accepted total'
      using errcode = 'GD020';
  end if;

  select coalesce(nullif(btrim(c.name), ''), 'Customer') into v_customer
    from public.contacts c
   where c.organization_id = v_proposal.organization_id
     and c.id = v_proposal.customer_id;

  insert into public.invoices
    (organization_id, source, work_item_id, proposal_id, customer_id, billed_to, number, currency,
     issued_at, due_at, created_by, issuance_key, issuance_fingerprint)
  values
    (v_proposal.organization_id, 'proposal', null, p_proposal_id, v_proposal.customer_id,
     left(coalesce(v_customer, 'Customer'), 200), v_number, v_proposal.currency,
     v_issued, p_due_at, v_actor, p_issuance_key, v_fingerprint)
  returning id into v_invoice;

  -- The copy, in the proposal's own order.
  insert into public.invoice_lines
    (organization_id, invoice_id, description, unit, unit_amount_minor, currency, quantity, position)
  select
    l.organization_id, v_invoice, l.name, l.unit, l.unit_amount_minor, l.currency, l.quantity,
    row_number() over (order by l.position)
  from public.customer_commercial_proposal_lines l
  where l.organization_id = v_proposal.organization_id
    and l.proposal_id = p_proposal_id;

  insert into public.events
    (organization_id, actor_id, entity_type, entity_id, action, payload)
  values
    (v_proposal.organization_id, v_actor, 'invoice', v_invoice, 'invoice.issued',
     jsonb_build_object(
       'invoice_id', v_invoice,
       'number', v_number,
       'currency', v_proposal.currency,
       'issued_at', v_issued,
       'source', 'proposal',
       'proposal_id', p_proposal_id,
       'customer_id', v_proposal.customer_id
     ));

  return v_invoice;
end;
$fn$;

create or replace function public.issue_subscription_invoice(p_subscription_id uuid, p_due_at timestamptz, p_issuance_key uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor    uuid := (select auth.uid());
  v_sub      public.subscriptions;
  v_customer public.contacts;
  v_start    date;
  v_end      date;
  v_number   integer;
  v_existing public.invoices;
  v_fp       text;
  v_invoice  uuid;
  v_line     record;
  v_position integer := 0;
  v_unpriced integer;
begin
  select * into v_sub from public.subscriptions where id = p_subscription_id;
  if v_actor is null or v_sub.id is null
     or v_sub.organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(v_sub.organization_id, 'invoice.issue') then
    raise exception 'You cannot issue invoices for this subscription.' using errcode = '42501';
  end if;
  perform app.require_feature(v_sub.organization_id, 'invoices');
  if p_issuance_key is null then
    raise exception 'An issuance needs its own key, so a retry is the same request.' using errcode = '22023';
  end if;
  if v_sub.collection = 'provider' then
    raise exception 'The billing provider invoices this subscription.' using errcode = 'GD046';
  end if;

  v_number := app.allocate_invoice_number(v_sub.organization_id);

  select * into v_existing from public.invoices
   where organization_id = v_sub.organization_id and issuance_key = p_issuance_key;
  if v_existing.id is not null then
    if v_existing.subscription_id = v_sub.id then return v_existing.id; end if;
    raise exception 'That issuance key was already used for a different invoice.' using errcode = 'GD014';
  end if;

  v_start := coalesce((select max(i.period_end) from public.invoices i
                        where i.organization_id = v_sub.organization_id and i.subscription_id = v_sub.id
                          and i.provider is null),
                      v_sub.starts_on);
  if v_sub.ends_on is not null and v_start >= v_sub.ends_on then
    raise exception 'Every period of this subscription is already invoiced.' using errcode = 'GD047';
  end if;
  if v_start > current_date then
    raise exception 'The next period starts on %; invoice it then.', v_start using errcode = 'GD048';
  end if;
  v_end := (v_start + case when v_sub.billing_interval = 'year' then interval '1 year' else interval '1 month' end)::date;
  if v_sub.ends_on is not null then v_end := least(v_end, v_sub.ends_on); end if;
  if p_due_at is not null and p_due_at < now() - interval '1 minute' then
    raise exception 'The due date is before the invoice date.' using errcode = '22023';
  end if;

  select count(*) into v_unpriced
    from public.subscription_lines l
   where l.organization_id = v_sub.organization_id and l.subscription_id = v_sub.id
     and l.starts_on <= v_start and (l.ends_on is null or l.ends_on > v_start)
     and not exists (select 1 from app.subscription_line_price(l.id, greatest(v_start::timestamptz, v_sub.created_at)));
  if v_unpriced > 0 then
    raise exception 'A line of this subscription has no price for this period.' using errcode = 'GD042';
  end if;

  select * into v_customer from public.contacts where organization_id = v_sub.organization_id and id = v_sub.customer_id;
  v_fp := md5(jsonb_build_object('subscription', v_sub.id, 'period_start', v_start)::text);

  insert into public.invoices
    (organization_id, source, subscription_id, period_start, period_end, customer_id, billed_to, number, currency,
     issued_at, due_at, created_by, issuance_key, issuance_fingerprint)
  values (v_sub.organization_id, 'subscription', v_sub.id, v_start, v_end, v_sub.customer_id,
          left(coalesce(nullif(btrim(v_customer.name), ''), 'Customer'), 200), v_number, v_sub.currency,
          now(), p_due_at, v_actor, p_issuance_key, v_fp)
  returning id into v_invoice;

  for v_line in
    select l.id, l.quantity, l.starts_on, b.name, b.unit, p.amount_minor, p.currency, p.billing_interval
      from public.subscription_lines l
      join public.price_book_items b on b.organization_id = l.organization_id and b.id = l.item_id
      cross join lateral app.subscription_line_price(l.id, greatest(greatest(l.starts_on, v_start)::timestamptz, v_sub.created_at)) p
     where l.organization_id = v_sub.organization_id and l.subscription_id = v_sub.id
       and ((p.billing_interval <> 'one_time' and l.starts_on <= v_start and (l.ends_on is null or l.ends_on > v_start))
            or (p.billing_interval = 'one_time' and l.starts_on >= v_start and l.starts_on < v_end
                and not exists (select 1 from public.invoices i where i.organization_id = v_sub.organization_id
                                   and i.subscription_id = v_sub.id and i.id <> v_invoice and i.provider is null
                                   and l.starts_on >= i.period_start and l.starts_on < i.period_end)))
     order by l.role desc, l.starts_on, l.id
  loop
    v_position := v_position + 1;
    insert into public.invoice_lines
      (organization_id, invoice_id, description, unit, unit_amount_minor, currency, quantity, position)
    values (v_sub.organization_id, v_invoice,
            left(v_line.name || case when v_line.billing_interval = 'one_time' then '' else
                   ' (' || to_char(v_start, 'YYYY-MM-DD') || ' to ' || to_char(v_end - 1, 'YYYY-MM-DD') || ')' end, 500),
            v_line.unit, v_line.amount_minor, v_line.currency, v_line.quantity, v_position);
  end loop;
  if v_position = 0 then
    raise exception 'Nothing on this subscription is billed for this period.' using errcode = 'GD002';
  end if;

  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (v_sub.organization_id, v_actor, 'invoice', v_invoice, 'invoice.issued',
          jsonb_build_object('invoice_id', v_invoice, 'number', v_number, 'currency', v_sub.currency, 'source', 'subscription',
                             'subscription_id', v_sub.id, 'customer_id', v_sub.customer_id,
                             'period_start', v_start, 'period_end', v_end));
  return v_invoice;
end $$;
