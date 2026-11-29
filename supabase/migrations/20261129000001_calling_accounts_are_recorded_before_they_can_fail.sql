-- A calling account is recorded before anything else can fail, claimed by one attempt at a time,
-- and active only once it is complete.
--
-- Production found the gap: the carrier created a business's subaccount, withheld its signing
-- secret from GildOps' API-key credential, and the attempt failed before the subaccount was
-- recorded anywhere. The binding stayed failed, the error from an earlier attempt stayed on it,
-- and a retry would have created a second subaccount. Four changes, all forward:
--
--   1. `claim_provider_provisioning` -- begins or resumes a binding *and* claims it for one
--      attempt, for a short lease. A second attempt while the first holds it is refused, so two
--      presses of Provision cannot each create a subaccount.
--   2. `set_provider_binding_status` -- success clears the last error, any settled status releases
--      the claim, and a calling account (`twilio`) is refused `active` unless its subaccount and
--      signing secret, its API key and secret, and its application are all recorded and active.
--   3. A subaccount belongs to one organization, and a binding has at most one live subaccount.
--   4. A subaccount or API key recorded `active` without a stored secret was never usable; it is
--      moved to `pending`, which is what provisioning now records until the secret is kept.

-- ---------------------------------------------------------------------------
-- 1. One provisioning attempt at a time
-- ---------------------------------------------------------------------------

-- Withheld from every column grant, like the reconciliation columns: it is GildOps' own
-- bookkeeping, and nobody reads it except the functions below.
alter table public.organization_provider_bindings
  add column provisioning_claimed_until timestamptz;

create function public.claim_provider_provisioning(
  p_organization_id     uuid,
  p_provider_key        text,
  p_provider_account_id uuid default null,
  p_lease_seconds       integer default 180
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_staff   text := app.require_platform_capability('platform.providers');
  v_id      uuid;
  v_account uuid := p_provider_account_id;
begin
  if p_lease_seconds is null or p_lease_seconds not between 30 and 900 then
    raise exception 'the provisioning lease must be between 30 and 900 seconds' using errcode = '22023';
  end if;

  if v_account is not null then
    perform 1 from public.platform_provider_accounts
     where id = v_account and provider_key = p_provider_key and status = 'active';
    if not found then
      raise exception 'that provider account is not an active account for this provider' using errcode = '22023';
    end if;
  end if;

  -- The row lock `on conflict` takes is what makes this a claim: a concurrent attempt waits for
  -- this one to commit, then sees the lease and is refused rather than proceeding beside it.
  insert into public.organization_provider_bindings
    (organization_id, provider_key, status, provider_account_id, provisioning_claimed_until)
  values
    (p_organization_id, p_provider_key, 'provisioning', v_account, now() + make_interval(secs => p_lease_seconds))
  on conflict (organization_id, provider_key) do update
    -- A resume, never a downgrade and never a move, exactly as `begin_provider_binding`.
    set status = case when public.organization_provider_bindings.status = 'failed'
                       then 'provisioning'
                       else public.organization_provider_bindings.status
                  end,
        provider_account_id = coalesce(public.organization_provider_bindings.provider_account_id, excluded.provider_account_id),
        provisioning_claimed_until = excluded.provisioning_claimed_until,
        updated_at = now()
    where public.organization_provider_bindings.provisioning_claimed_until is null
       or public.organization_provider_bindings.provisioning_claimed_until < now()
  returning id into v_id;

  if v_id is null then
    raise exception 'another provisioning attempt for this organization is still running; try again in a few minutes'
      using errcode = '55P03';
  end if;

  return v_id;
end;
$fn$;

comment on function public.claim_provider_provisioning(uuid, text, uuid, integer) is
  'Begins or resumes one organization''s binding to one provider and claims it for one provisioning attempt until the lease ends or a settled status is recorded. Refuses (55P03) while another attempt holds it.';

revoke all on function public.claim_provider_provisioning(uuid, text, uuid, integer) from public, anon;
grant execute on function public.claim_provider_provisioning(uuid, text, uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. A status that tells the truth
-- ---------------------------------------------------------------------------

create or replace function public.set_provider_binding_status(
  p_organization_id     uuid,
  p_provider_key        text,
  p_status              text,
  p_external_account_id text default null,
  p_error               text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_staff   text := app.require_platform_capability('platform.providers');
  v_binding public.organization_provider_bindings%rowtype;
  v_account text;
begin
  if p_status not in ('provisioning', 'active', 'failed', 'suspended') then
    raise exception 'unknown binding status: %', p_status using errcode = '22023';
  end if;

  select * into v_binding
    from public.organization_provider_bindings
   where organization_id = p_organization_id
     and provider_key    = p_provider_key
   for update;

  if not found then
    raise exception 'no binding for that organization and provider — call begin_provider_binding first'
      using errcode = '22023';
  end if;

  v_account := coalesce(p_external_account_id, v_binding.external_account_id);

  -- A calling account is usable only when every part a call needs exists and holds its secret:
  -- the subaccount the binding names and the secret its reports are signed with, a key and its
  -- secret, and an application. Anything less is refused here, whoever asks.
  if p_status = 'active' and p_provider_key = 'twilio' then
    if v_account is null
       or not exists (
         select 1 from public.organization_provider_resources r
          where r.binding_id = v_binding.id and r.organization_id = p_organization_id
            and r.resource_type = 'twilio_subaccount' and r.external_id = v_account
            and r.status = 'active' and r.secret_id is not null)
       or not exists (
         select 1 from public.organization_provider_resources r
          where r.binding_id = v_binding.id and r.organization_id = p_organization_id
            and r.resource_type = 'twilio_api_key' and r.status = 'active' and r.secret_id is not null)
       or not exists (
         select 1 from public.organization_provider_resources r
          where r.binding_id = v_binding.id and r.organization_id = p_organization_id
            and r.resource_type = 'twilio_twiml_app' and r.status = 'active')
    then
      raise exception 'a calling account is active only once its subaccount and signing secret, API key and application are all recorded'
        using errcode = '22023';
    end if;
  end if;

  update public.organization_provider_bindings
     set status                     = p_status,
         external_account_id        = v_account,
         last_verified_at           = case when p_status = 'active' then now() else last_verified_at end,
         -- Success is the end of the last failure; it is not kept beside a working account.
         last_error                 = case when p_status = 'failed' then left(p_error, 1000)
                                           when p_status = 'active' then null
                                           else last_error end,
         provisioning_claimed_until = case when p_status = 'provisioning' then provisioning_claimed_until else null end,
         updated_at                 = now()
   where id = v_binding.id;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 3. A subaccount has one owner
-- ---------------------------------------------------------------------------

do $$
begin
  if exists (
    select 1 from public.organization_provider_resources
     where resource_type = 'twilio_subaccount'
     group by external_id having count(*) > 1
  ) then
    raise exception 'a Twilio subaccount is recorded for more than one organization; resolve it before this migration';
  end if;
  if exists (
    select 1 from public.organization_provider_resources
     where resource_type = 'twilio_subaccount' and status <> 'disabled'
     group by binding_id having count(*) > 1
  ) then
    raise exception 'a binding records more than one live Twilio subaccount; resolve it before this migration';
  end if;
end
$$;

create unique index organization_provider_resources_twilio_subaccount_owner
  on public.organization_provider_resources (external_id)
  where resource_type = 'twilio_subaccount';

create unique index organization_provider_resources_one_live_twilio_subaccount
  on public.organization_provider_resources (binding_id)
  where resource_type = 'twilio_subaccount' and status <> 'disabled';

-- ---------------------------------------------------------------------------
-- 4. Nothing secretless is called active
-- ---------------------------------------------------------------------------

update public.organization_provider_resources
   set status = 'pending', updated_at = now()
 where resource_type in ('twilio_subaccount', 'twilio_api_key')
   and status = 'active'
   and secret_id is null;

-- And no calling account is left claiming readiness it does not have. The rule is the one
-- `set_provider_binding_status` now enforces; provisioning again finishes what is missing.
update public.organization_provider_bindings b
   set status = 'failed',
       last_error = 'This calling account is incomplete. Provision it again to finish it.',
       updated_at = now()
 where b.provider_key = 'twilio'
   and b.status = 'active'
   and (
     b.external_account_id is null
     or not exists (
       select 1 from public.organization_provider_resources r
        where r.binding_id = b.id and r.resource_type = 'twilio_subaccount'
          and r.external_id = b.external_account_id and r.status = 'active' and r.secret_id is not null)
     or not exists (
       select 1 from public.organization_provider_resources r
        where r.binding_id = b.id and r.resource_type = 'twilio_api_key'
          and r.status = 'active' and r.secret_id is not null)
     or not exists (
       select 1 from public.organization_provider_resources r
        where r.binding_id = b.id and r.resource_type = 'twilio_twiml_app' and r.status = 'active')
   );
