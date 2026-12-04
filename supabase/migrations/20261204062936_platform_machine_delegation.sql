-- Platform machine delegation (ADR-061).
--
-- A scheduled provider check runs with no person present, so it cannot borrow a person's session,
-- and the provider runtime's own credential is not authority either (ADR-060). A delegation is the
-- explicit authority it runs under: one operating organization, one provider account, the
-- observational operations it may run, how often, who delegated it, and whether it is paused or
-- revoked. It holds no platform permission of its own. Whenever it runs, the operator who
-- delegated it must still hold `platform.providers` and Membership in the operating organization,
-- so a delegation can never outlast or exceed a current person's authority.
--
-- Executed by the existing automation clock through the provider runtime (`provider_operator`),
-- the one runtime that reaches a carrier. Recorded in the existing events ledger as
-- `provider.account_checked`, beside human and Agent checks, with the automation actor as its
-- actor and the delegation named in the payload, exactly as an automation rule is named beside
-- that actor. Observational only: no repair, purchase, closure or credential disclosure can be
-- named here.

-- ---------------------------------------------------------------------------
-- The delegation
-- ---------------------------------------------------------------------------

create table public.platform_machine_delegations (
  id                  uuid        primary key default gen_random_uuid(),
  organization_id     uuid        not null references public.organizations (id) on delete cascade,
  name                text        not null check (length(btrim(name)) between 1 and 120),
  provider_account_id uuid        not null references public.platform_provider_accounts (id) on delete cascade,
  operations          text[]      not null
    check (cardinality(operations) between 1 and 2 and operations <@ array['verify', 'reconcile']::text[]),
  interval_minutes    integer     not null check (interval_minutes between 15 and 10080),
  enabled             boolean     not null default true,
  status              text        not null default 'active' check (status in ('active', 'revoked')),
  -- The scheduler's bookkeeping. A run claims a delegation by moving this past itself, so two
  -- overlapping clock ticks never run one check twice.
  next_run_at         timestamptz not null default now(),
  granted_by          uuid        not null references auth.users (id),
  granted_at          timestamptz not null default now(),
  changed_by          uuid        references auth.users (id),
  changed_at          timestamptz,
  revoked_by          uuid        references auth.users (id),
  revoked_at          timestamptz,
  constraint platform_machine_delegations_revocation_is_complete
    check ((status = 'revoked') = (revoked_at is not null and revoked_by is not null)),
  constraint platform_machine_delegations_revoked_is_off
    check (status = 'active' or not enabled)
);

comment on table public.platform_machine_delegations is
  'Explicit, revocable authority for one unattended observational provider check (ADR-061). Holds no platform permission; its delegator''s current authority is required whenever it runs.';

-- One scheduled check per account in the operating organization: a second would only repeat the first.
create unique index platform_machine_delegations_one_active_per_account
  on public.platform_machine_delegations (organization_id, provider_account_id) where status = 'active';
create index platform_machine_delegations_due
  on public.platform_machine_delegations (next_run_at) where status = 'active' and enabled;

alter table public.platform_machine_delegations enable row level security;
alter table public.platform_machine_delegations force row level security;
-- No policy and no table privilege. Every read and write is a command below that proves authority.
revoke all on table public.platform_machine_delegations from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The one policy decision, made again at every use
-- ---------------------------------------------------------------------------

-- Null when the delegation may run `p_operation` (or, with no operation, run at all) right now;
-- otherwise why not. Read by the scheduler's claim, the execution context and the evidence
-- recorder, so a delegation revoked or a delegator demoted mid-run is refused at each step.
create function app.platform_delegation_refusal(p_delegation_id uuid, p_operation text default null)
returns text
language sql
stable
security definer
set search_path = ''
as $fn$
  select case
    when d.id is null then 'not_delegated'
    when d.status <> 'active' then 'revoked'
    when not d.enabled then 'paused'
    when p_operation is not null and not (p_operation = any (d.operations)) then 'operation_not_delegated'
    when ps.operating_organization_id is distinct from d.organization_id then 'outside_operating_organization'
    when not exists (select 1 from public.platform_staff s
                      where s.user_id = d.granted_by and 'platform.providers' = any (s.capabilities))
      or not exists (select 1 from auth.users u where u.id = d.granted_by and not coalesce(u.is_anonymous, true))
      then 'delegator_lacks_authority'
    when not exists (select 1 from public.memberships m
                      where m.organization_id = d.organization_id and m.user_id = d.granted_by)
      then 'delegator_not_member'
    when not exists (select 1 from public.platform_provider_accounts a where a.id = d.provider_account_id)
      then 'account_unavailable'
    else null
  end
  from (select 1) as one
  left join public.platform_machine_delegations d on d.id = p_delegation_id
  left join public.platform_settings ps on ps.singleton;
$fn$;

revoke all on function app.platform_delegation_refusal(uuid, text) from public, anon, authenticated;

-- What a refusal means, in words an operator can act on. Never names a person or an account.
create function app.platform_delegation_refusal_text(p_reason text)
returns text
language sql
immutable
set search_path = ''
as $fn$
  select case p_reason
    when 'revoked' then 'The scheduled check was revoked.'
    when 'paused' then 'The scheduled check is paused.'
    when 'operation_not_delegated' then 'That check was not delegated.'
    when 'outside_operating_organization' then 'The scheduled check belongs to a different organization.'
    when 'delegator_lacks_authority' then 'The person who set up this check no longer has the permission it needs.'
    when 'delegator_not_member' then 'The person who set up this check is no longer a member.'
    when 'account_unavailable' then 'The account is unavailable.'
    else 'The scheduled check is not delegated.'
  end;
$fn$;

revoke all on function app.platform_delegation_refusal_text(text) from public, anon, authenticated;

-- The account's organizations and bindings for one provider, as the existing overview reads them.
-- Shared by the human overview (which proves platform authority first) and the delegated context.
create function app.provider_organization_standings(p_provider_key text, p_organization_id uuid default null)
returns table (
  organization_id uuid, organization_name text, binding_id uuid, binding_status text, external_account_id text,
  provider_account_id uuid, last_verified_at timestamptz, last_error text, reconciliation_state text,
  reconciliation_detail text, last_reconciled_at timestamptz, resource_count bigint, bound_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $fn$
  select o.id, o.name, b.id, b.status, b.external_account_id, b.provider_account_id,
         b.last_verified_at, b.last_error, b.reconciliation_state, b.reconciliation_detail,
         b.last_reconciled_at,
         (select count(*) from public.organization_provider_resources r where r.binding_id = b.id),
         b.created_at
    from public.organizations o
    left join public.organization_provider_bindings b
      on b.organization_id = o.id and b.provider_key = p_provider_key
   where p_organization_id is null or o.id = p_organization_id
   order by o.name;
$fn$;

revoke all on function app.provider_organization_standings(text, uuid) from public, anon, authenticated;

create or replace function public.platform_provider_organization_overview(p_provider_key text, p_organization_id uuid default null)
returns table (
  organization_id uuid, organization_name text, binding_id uuid, binding_status text, external_account_id text,
  provider_account_id uuid, last_verified_at timestamptz, last_error text, reconciliation_state text,
  reconciliation_detail text, last_reconciled_at timestamptz, resource_count bigint, bound_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_staff text := app.require_platform_capability('platform.providers');
begin
  return query select * from app.provider_organization_standings(p_provider_key, p_organization_id);
end;
$fn$;

-- One history entry per delegation change, on the account it concerns. Never a secret.
create function app.record_delegation_event(
  p_delegation public.platform_machine_delegations, p_actor uuid, p_action text
) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
begin
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_delegation.organization_id, p_actor, 'provider_account', p_delegation.provider_account_id, p_action,
    jsonb_build_object('delegation_id', p_delegation.id, 'principal', p_delegation.name,
      'operations', to_jsonb(p_delegation.operations), 'interval_minutes', p_delegation.interval_minutes,
      'enabled', p_delegation.enabled));
end;
$fn$;

revoke all on function app.record_delegation_event(public.platform_machine_delegations, uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Operator commands: delegate, change, pause/resume, revoke, read
-- ---------------------------------------------------------------------------

create function public.delegate_provider_check(
  p_organization_id uuid, p_account_id uuid, p_name text, p_operations text[], p_interval_minutes integer
) returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid := public.provider_check_actor(p_organization_id, p_account_id);
  v_ops   text[];
  v_row   public.platform_machine_delegations;
begin
  select coalesce(array_agg(op order by case op when 'verify' then 1 else 2 end), '{}'::text[]) into v_ops
    from (select distinct unnest(coalesce(p_operations, '{}'::text[])) as op) as chosen;
  if cardinality(v_ops) = 0 or not (v_ops <@ array['verify', 'reconcile']::text[]) then
    raise exception 'Choose verification, reconciliation or both.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.platform_provider_accounts where id = p_account_id and status = 'active') then
    raise exception 'Enable this account before scheduling its check.' using errcode = '22023';
  end if;
  -- Reconciliation compares carrier subaccounts with bindings; Twilio is the provider that has them.
  if 'reconcile' = any (v_ops)
     and not exists (select 1 from public.platform_provider_accounts where id = p_account_id and provider_key = 'twilio') then
    raise exception 'Reconciliation is not supported for this account.' using errcode = '22023';
  end if;
  if p_interval_minutes is null or p_interval_minutes not between 15 and 10080 then
    raise exception 'Choose an interval between 15 minutes and 7 days.' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_name, ''))) not between 1 and 120 then
    raise exception 'Name the scheduled check.' using errcode = '22023';
  end if;

  begin
    insert into public.platform_machine_delegations (organization_id, name, provider_account_id, operations, interval_minutes, granted_by)
    values (p_organization_id, btrim(p_name), p_account_id, v_ops, p_interval_minutes, v_actor)
    returning * into v_row;
  exception when unique_violation then
    raise exception 'This account already has a scheduled check.' using errcode = '23505';
  end;

  perform app.record_delegation_event(v_row, v_actor, 'provider.delegation.granted');
  return v_row.id;
end;
$fn$;

revoke all on function public.delegate_provider_check(uuid, uuid, text, text[], integer) from public, anon;
grant execute on function public.delegate_provider_check(uuid, uuid, text, text[], integer) to authenticated;

-- Name, interval and pause/resume. The scope (account and operations) is fixed: widening it is a new
-- delegation by the operator who widens it, so a delegation's authority always has one author.
create function public.change_provider_check_delegation(
  p_organization_id uuid, p_delegation_id uuid, p_name text default null, p_interval_minutes integer default null,
  p_enabled boolean default null
) returns void
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_actor  uuid := public.provider_check_actor(p_organization_id);
  v_before public.platform_machine_delegations;
  v_row    public.platform_machine_delegations;
begin
  select * into v_before from public.platform_machine_delegations
   where id = p_delegation_id and organization_id = p_organization_id and status = 'active' for update;
  if not found then
    raise exception 'That scheduled check is unavailable.' using errcode = '22023';
  end if;
  if p_interval_minutes is not null and p_interval_minutes not between 15 and 10080 then
    raise exception 'Choose an interval between 15 minutes and 7 days.' using errcode = '22023';
  end if;
  if p_name is not null and length(btrim(p_name)) not between 1 and 120 then
    raise exception 'Name the scheduled check.' using errcode = '22023';
  end if;

  update public.platform_machine_delegations
     set name = coalesce(btrim(p_name), name),
         interval_minutes = coalesce(p_interval_minutes, interval_minutes),
         enabled = coalesce(p_enabled, enabled),
         -- Resuming runs at the next tick; a shorter interval never waits out the longer one.
         next_run_at = case
           when p_enabled is true and not v_before.enabled then now()
           when p_interval_minutes is not null then least(next_run_at, now() + make_interval(mins => p_interval_minutes))
           else next_run_at end,
         changed_by = v_actor,
         changed_at = now()
   where id = p_delegation_id
  returning * into v_row;

  perform app.record_delegation_event(v_row, v_actor, case
    when v_row.enabled and not v_before.enabled then 'provider.delegation.resumed'
    when v_before.enabled and not v_row.enabled then 'provider.delegation.paused'
    else 'provider.delegation.changed' end);
end;
$fn$;

revoke all on function public.change_provider_check_delegation(uuid, uuid, text, integer, boolean) from public, anon;
grant execute on function public.change_provider_check_delegation(uuid, uuid, text, integer, boolean) to authenticated;

create function public.revoke_provider_check_delegation(p_organization_id uuid, p_delegation_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_actor uuid := public.provider_check_actor(p_organization_id);
  v_row   public.platform_machine_delegations;
begin
  update public.platform_machine_delegations
     set status = 'revoked', enabled = false, revoked_by = v_actor, revoked_at = now()
   where id = p_delegation_id and organization_id = p_organization_id and status = 'active'
  returning * into v_row;
  if not found then
    raise exception 'That scheduled check is unavailable.' using errcode = '22023';
  end if;
  perform app.record_delegation_event(v_row, v_actor, 'provider.delegation.revoked');
end;
$fn$;

revoke all on function public.revoke_provider_check_delegation(uuid, uuid) from public, anon;
grant execute on function public.revoke_provider_check_delegation(uuid, uuid) to authenticated;

-- Active delegations with who delegated them, whether they would be refused now, and the last run.
create function public.provider_check_delegations(p_organization_id uuid, p_account_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_result jsonb;
begin
  perform public.provider_check_actor(p_organization_id, p_account_id);
  select coalesce(jsonb_agg(row_to_json(q)::jsonb order by q."grantedAt"), '[]'::jsonb) into v_result from (
    select d.id, d.name, d.provider_account_id as "accountId", d.operations, d.interval_minutes as "intervalMinutes",
      d.enabled, d.next_run_at as "nextRunAt", d.granted_by as "grantedBy", d.granted_at as "grantedAt",
      -- Due half an hour ago and still unclaimed: the automation clock is not running here.
      (d.enabled and d.next_run_at < now() - interval '30 minutes') as overdue,
      (select m.display_name from public.memberships m where m.organization_id = d.organization_id and m.user_id = d.granted_by) as "grantedByName",
      d.changed_at as "changedAt",
      -- Only authority problems; a paused check is shown by `enabled`.
      nullif(app.platform_delegation_refusal(d.id, null), 'paused') as refusal,
      (select jsonb_build_object('occurredAt', e.occurred_at, 'operation', e.payload->'result'->>'operation',
          'outcome', e.payload->'result'->>'outcome', 'conclusion', e.payload->'result'->>'conclusion')
         from public.events e
        where e.organization_id = d.organization_id and e.entity_type = 'provider_account'
          and e.entity_id = d.provider_account_id and e.action = 'provider.account_checked'
          and e.payload->>'delegation_id' = d.id::text
        order by e.occurred_at desc, e.id desc limit 1) as "lastRun"
      from public.platform_machine_delegations d
     where d.organization_id = p_organization_id and d.status = 'active'
       and (p_account_id is null or d.provider_account_id = p_account_id)
  ) q;
  return v_result;
end;
$fn$;

revoke all on function public.provider_check_delegations(uuid, uuid) from public, anon;
grant execute on function public.provider_check_delegations(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- The provider runtime: claim what is due, read what a check needs, record what it found
-- ---------------------------------------------------------------------------

-- Each due delegation is locked once and moved past this run before anything else happens. One that
-- may not run is refused here, and its refusal recorded in the same transaction, so a refusal never
-- depends on the runtime reporting it. It is returned flagged (`refusal`), for counting only.
create function public.claim_due_provider_checks(p_limit integer default 5)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  d         public.platform_machine_delegations;
  v_reason  text;
  v_claims  jsonb := '[]'::jsonb;
  v_request uuid;
begin
  for d in
    select * from public.platform_machine_delegations
     where status = 'active' and enabled and next_run_at <= now()
     order by next_run_at, id
     limit greatest(1, least(coalesce(p_limit, 5), 20))
     for update skip locked
  loop
    update public.platform_machine_delegations
       set next_run_at = now() + make_interval(mins => d.interval_minutes)
     where id = d.id;
    v_reason := app.platform_delegation_refusal(d.id, null);
    if v_reason is null then
      v_claims := v_claims || jsonb_build_array(jsonb_build_object(
        'delegationId', d.id, 'runId', gen_random_uuid(), 'organizationId', d.organization_id,
        'accountId', d.provider_account_id, 'operations', to_jsonb(d.operations)));
    else
      v_request := gen_random_uuid();
      insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
      values (d.organization_id, '00000000-0000-4000-8000-0000000000a2', 'provider_account', d.provider_account_id,
        'provider.account_checked', jsonb_build_object('request_id', v_request, 'trigger', 'schedule',
          'delegation_id', d.id, 'principal', d.name, 'delegated_by', d.granted_by,
          'result', jsonb_build_object('operation', d.operations[1], 'outcome', 'failed', 'conclusion', 'refused',
            'refusal', v_reason, 'error', app.platform_delegation_refusal_text(v_reason), 'requestId', v_request,
            'trigger', 'schedule', 'checkedAt', now(), 'scope', jsonb_build_object('organizationId', d.organization_id),
            'account', jsonb_build_object('id', d.provider_account_id), 'findings', '[]'::jsonb, 'counts', '{}'::jsonb,
            'findingsTotal', 0, 'unmanagedTotal', 0, 'ok', false)));
      v_claims := v_claims || jsonb_build_array(jsonb_build_object(
        'delegationId', d.id, 'runId', v_request, 'organizationId', d.organization_id,
        'accountId', d.provider_account_id, 'operations', to_jsonb(d.operations), 'refusal', v_reason));
    end if;
  end loop;
  return v_claims;
end;
$fn$;

revoke all on function public.claim_due_provider_checks(integer) from public, anon, authenticated;
grant execute on function public.claim_due_provider_checks(integer) to provider_operator;

-- What one delegated operation may read, after the policy is decided again. Account metadata only;
-- the credential is read separately by the provider runtime and never leaves it.
create function public.delegated_provider_check_context(p_delegation_id uuid, p_operation text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  -- Pausing stops future runs; it does not withdraw authority from the run already claimed.
  v_reason text := nullif(app.platform_delegation_refusal(p_delegation_id, p_operation), 'paused');
  d        public.platform_machine_delegations;
  a        public.platform_provider_accounts;
begin
  if v_reason is not null then
    raise exception '%', app.platform_delegation_refusal_text(v_reason) using errcode = '42501';
  end if;
  select * into d from public.platform_machine_delegations where id = p_delegation_id;
  select * into a from public.platform_provider_accounts where id = d.provider_account_id;
  return jsonb_build_object(
    'delegation', jsonb_build_object('id', d.id, 'name', d.name, 'organizationId', d.organization_id,
      'grantedBy', d.granted_by, 'operations', to_jsonb(d.operations)),
    'account', jsonb_build_object('id', a.id, 'provider_key', a.provider_key, 'label', a.label, 'status', a.status,
      'verification_state', a.verification_state, 'credential_set_at', a.credential_set_at, 'last_verified_at', a.last_verified_at),
    'standings', case when p_operation = 'reconcile' then (
      select coalesce(jsonb_agg(row_to_json(s)::jsonb), '[]'::jsonb)
        from app.provider_organization_standings(a.provider_key, null) s) else '[]'::jsonb end);
end;
$fn$;

revoke all on function public.delegated_provider_check_context(uuid, text) from public, anon, authenticated;
grant execute on function public.delegated_provider_check_context(uuid, text) to provider_operator;

-- The evidence of one delegated operation, and the reconciliation states it observed. The policy is
-- decided once more: authority withdrawn while the check ran turns the result into a recorded
-- refusal and applies nothing. Observations are applied only to bindings under the delegated account.
create function public.record_delegated_provider_check(
  p_delegation_id uuid, p_request_id uuid, p_result jsonb, p_observations jsonb default '[]'::jsonb
) returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  d          public.platform_machine_delegations;
  v_reason   text;
  v_result   jsonb := p_result;
  v_existing public.events;
  v_provider text;
begin
  select * into d from public.platform_machine_delegations where id = p_delegation_id;
  if not found then
    raise exception 'scheduled check unavailable' using errcode = '42501';
  end if;
  if p_request_id is null or jsonb_typeof(p_result) is distinct from 'object'
    or coalesce(p_result->>'operation' not in ('verify', 'reconcile'), true)
    or coalesce(p_result->>'outcome' not in ('succeeded', 'failed'), true)
    or coalesce(p_result->>'conclusion' not in ('no_problems', 'problems_found', 'not_completed'), true)
    or p_result->'scope'->>'organizationId' is distinct from d.organization_id::text
    or p_result->'account'->>'id' is distinct from d.provider_account_id::text
    or jsonb_typeof(coalesce(p_observations, '[]'::jsonb)) <> 'array'
    or pg_column_size(p_result) > 64000 then
    raise exception 'invalid provider check evidence' using errcode = '22023';
  end if;

  v_reason := nullif(app.platform_delegation_refusal(p_delegation_id, p_result->>'operation'), 'paused');
  if v_reason is not null then
    v_result := jsonb_build_object('operation', p_result->>'operation', 'outcome', 'failed', 'conclusion', 'refused',
      'refusal', v_reason, 'error', app.platform_delegation_refusal_text(v_reason), 'requestId', p_request_id,
      'trigger', 'schedule', 'checkedAt', now(), 'scope', p_result->'scope', 'account', p_result->'account',
      'findings', '[]'::jsonb, 'counts', '{}'::jsonb, 'findingsTotal', 0, 'unmanagedTotal', 0, 'ok', false);
  elsif p_result->>'operation' = 'reconcile' and p_result->>'conclusion' in ('no_problems', 'problems_found') then
    select provider_key into v_provider from public.platform_provider_accounts where id = d.provider_account_id;
    update public.organization_provider_bindings b
       set reconciliation_state = o.state,
           reconciliation_detail = left(o.detail, 500),
           last_reconciled_at = now()
      from jsonb_to_recordset(coalesce(p_observations, '[]'::jsonb)) as o("organizationId" uuid, state text, detail text)
     where b.organization_id = o."organizationId" and b.provider_key = v_provider
       and b.provider_account_id = d.provider_account_id
       and o.state in ('in_sync', 'remote_missing', 'remote_changed');
  end if;

  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (d.organization_id, '00000000-0000-4000-8000-0000000000a2', 'provider_account', d.provider_account_id,
    'provider.account_checked', jsonb_build_object('request_id', p_request_id, 'trigger', 'schedule',
      'delegation_id', d.id, 'principal', d.name, 'delegated_by', d.granted_by, 'result', v_result))
  on conflict ((payload->>'request_id')) where entity_type = 'provider_account' and action = 'provider.account_checked'
  do nothing;

  select * into v_existing from public.events
   where entity_type = 'provider_account' and action = 'provider.account_checked' and payload->>'request_id' = p_request_id::text;
  if v_existing.payload->>'delegation_id' is distinct from d.id::text
     or v_existing.payload->'result'->>'operation' is distinct from p_result->>'operation' then
    raise exception 'check identity already used' using errcode = '22023';
  end if;
  return v_existing.payload->'result';
end;
$fn$;

revoke all on function public.record_delegated_provider_check(uuid, uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.record_delegated_provider_check(uuid, uuid, jsonb, jsonb) to provider_operator;

-- ---------------------------------------------------------------------------
-- Human and Agent evidence: a completed check states what it concluded
-- ---------------------------------------------------------------------------

create or replace function public.record_provider_check(
  p_actor_id uuid,p_account_id uuid,p_request_id uuid,p_trigger text,p_result jsonb
) returns jsonb language plpgsql volatile security definer set search_path='' as $fn$
declare v_operating uuid; v_existing public.events;
begin
  select operating_organization_id into v_operating from public.platform_settings where singleton;
  if v_operating is null or not exists(select 1 from public.platform_staff where user_id=p_actor_id and 'platform.providers'=any(capabilities))
    or not exists(select 1 from public.memberships where organization_id=v_operating and user_id=p_actor_id)
    or not exists(select 1 from auth.users where id=p_actor_id and not coalesce(is_anonymous,true)) then
    raise exception 'current provider authority required' using errcode='42501';
  end if;
  if not exists(select 1 from public.platform_provider_accounts where id=p_account_id) then
    raise exception 'account unavailable' using errcode='42501';
  end if;
  if p_request_id is null or coalesce(p_trigger not in ('human','agent'),true) or jsonb_typeof(p_result) is distinct from 'object'
    or coalesce(p_result->>'operation' not in ('verify','reconcile'),true) or coalesce(p_result->>'outcome' not in ('succeeded','failed'),true)
    or coalesce(p_result->>'conclusion' not in ('no_problems','problems_found','not_completed'),false)
    or p_result->'scope'->>'organizationId' is distinct from v_operating::text
    or p_result->'account'->>'id' is distinct from p_account_id::text or pg_column_size(p_result)>64000 then
    raise exception 'invalid provider check evidence' using errcode='22023';
  end if;
  insert into public.events(organization_id,actor_id,entity_type,entity_id,action,payload)
  values(v_operating,p_actor_id,'provider_account',p_account_id,'provider.account_checked',
    jsonb_build_object('request_id',p_request_id,'trigger',p_trigger,'result',p_result))
  on conflict ((payload->>'request_id')) where entity_type='provider_account' and action='provider.account_checked'
  do nothing;
  select * into v_existing from public.events where entity_type='provider_account' and action='provider.account_checked'
    and payload->>'request_id'=p_request_id::text;
  if v_existing.actor_id is distinct from p_actor_id or v_existing.entity_id is distinct from p_account_id
    or v_existing.payload->'result'->>'operation' is distinct from p_result->>'operation' then
    raise exception 'check identity already used' using errcode='22023';
  end if;
  return v_existing.payload->'result';
end $fn$;

-- ---------------------------------------------------------------------------
-- History names its actors: a person by their name here, a delegation by its name and delegator
-- ---------------------------------------------------------------------------

create or replace function public.provider_operation_history(
  p_organization_id uuid,p_account_id uuid default null,p_limit integer default 20,p_request_id uuid default null
) returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare v_result jsonb;
begin
  perform public.provider_check_actor(p_organization_id,p_account_id);
  select coalesce(jsonb_agg(row_to_json(q)::jsonb order by q."occurredAt" desc),'[]'::jsonb) into v_result from (
    select e.id,e.entity_id as "accountId",e.actor_id as "actorId",e.occurred_at as "occurredAt",e.action,
      case when e.action='provider.account_checked' then coalesce(e.payload->>'trigger','human') else 'human' end as trigger,
      e.payload->>'request_id' as "requestId",
      case when e.action='provider.account_checked' then e.payload->'result' else null end as result,
      e.organization_id as "operatingOrganizationId",e.payload->>'subject' as subject,e.payload->>'organization_id' as "organizationId",
      (select m.display_name from public.memberships m where m.organization_id=e.organization_id and m.user_id=e.actor_id) as "actorName",
      e.payload->>'delegation_id' as "delegationId",
      e.payload->>'principal' as "principalName",
      (select m.display_name from public.memberships m where m.organization_id=e.organization_id
        and m.user_id::text=e.payload->>'delegated_by') as "delegatedByName",
      jsonb_build_object('id',a.id,'providerKey',a.provider_key,'label',a.label) as account
    from public.events e join public.platform_provider_accounts a on a.id=e.entity_id
    where e.organization_id=p_organization_id and e.entity_type='provider_account'
      and (e.action='provider.account_checked' or e.action like 'provider.subaccount.%' or e.action like 'provider.number.%'
        or e.action like 'provider.delegation.%')
      and (p_account_id is null or e.entity_id=p_account_id)
      and (p_request_id is null or e.payload->>'request_id'=p_request_id::text)
    order by e.occurred_at desc,e.id desc limit greatest(1,least(coalesce(p_limit,20),50))
  ) q;
  return v_result;
end $fn$;

-- ---------------------------------------------------------------------------
-- Reliability: a scheduled check that could not complete, or was refused, is a failure of scheduled
-- work. A completed check that found a problem is a finding, not a failure, and stays out of it. It is
-- platform infrastructure, not a business's, so it names no organization (the page reads Platform-wide);
-- the event's own organization still decides who may read it.
-- ---------------------------------------------------------------------------

create or replace view public.platform_failures
with (security_invoker = true) as
 select 'automation'::text as kind, r.organization_id, r.occurred_at, r.rule_name as subject, r.detail
   from public.automation_runs r
  where r.outcome = 'failed'::text
union all
 select 'message'::text as kind, d.organization_id, d.queued_at as occurred_at, d.rule_name as subject, d.detail
   from public.message_deliveries d
  where d.state = 'failed'::text
union all
 select 'provider_check'::text as kind, null::uuid as organization_id, e.occurred_at,
        coalesce(e.payload->>'principal', 'Scheduled provider check') as subject,
        coalesce(e.payload->'result'->>'error', 'The scheduled check could not complete.') as detail
   from public.events e
  where e.entity_type = 'provider_account' and e.action = 'provider.account_checked'
    and e.payload->>'trigger' = 'schedule'
    and e.payload->'result'->>'conclusion' in ('not_completed', 'refused');
