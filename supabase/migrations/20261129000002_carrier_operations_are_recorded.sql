-- What platform staff did to GildOps' carrier infrastructure, recorded.
--
-- Renaming, suspending, reactivating and closing a Twilio subaccount, and buying, configuring and
-- releasing a number, are acts on GildOps' own parent account. Each is recorded after the carrier
-- confirms it, in the shared `events` history of GildOps' operating organization: the one
-- organization Platform Administration is presented in. A business the subaccount or number
-- belongs to is named in the payload, never given the event, so platform operations never appear
-- in that business's own Activity.
--
-- Identifiers only. A payload key that could carry a credential is refused outright.

create function public.record_provider_operation(
  p_provider_account_id uuid,
  p_action              text,
  p_subject             text,
  p_organization_id     uuid default null,
  p_payload             jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_staff     text := app.require_platform_capability('platform.providers');
  v_operating uuid;
  v_id        uuid;
begin
  if p_action not in (
    'subaccount.renamed', 'subaccount.suspended', 'subaccount.reactivated', 'subaccount.closed',
    'subaccount.record_released', 'subaccount.retained',
    'number.purchased', 'number.registered', 'number.configured', 'number.released'
  ) then
    raise exception 'unknown provider operation: %', p_action using errcode = '22023';
  end if;

  if p_subject is null or p_subject !~ '^[A-Z]{2}[0-9a-fA-F]{32}$' then
    raise exception 'a provider operation names the carrier identifier it acted on' using errcode = '22023';
  end if;

  if jsonb_typeof(coalesce(p_payload, '{}'::jsonb)) is distinct from 'object' then
    raise exception 'payload must be a JSON object' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_object_keys(coalesce(p_payload, '{}'::jsonb)) as k
     where k ~* '(secret|token|password|credential|auth)'
  ) then
    raise exception 'a provider operation records identifiers, never credentials' using errcode = '22023';
  end if;

  perform 1 from public.platform_provider_accounts where id = p_provider_account_id;
  if not found then
    raise exception 'no such provider account' using errcode = '22023';
  end if;

  select ps.operating_organization_id into v_operating from public.platform_settings ps where ps.singleton;
  if v_operating is null then
    raise exception 'GildOps has no operating organization to record this in' using errcode = '55000';
  end if;

  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (
    v_operating,
    (select auth.uid()),
    'provider_account',
    p_provider_account_id,
    'provider.' || p_action,
    coalesce(p_payload, '{}'::jsonb)
      || jsonb_build_object('subject', p_subject)
      || case when p_organization_id is null then '{}'::jsonb
              else jsonb_build_object('organization_id', p_organization_id) end
  )
  returning id into v_id;

  return v_id;
end;
$fn$;

comment on function public.record_provider_operation(uuid, text, text, uuid, jsonb) is
  'Records one confirmed carrier operation by platform staff holding platform.providers, in GildOps'' operating organization''s events. Identifiers only; credential-like payload keys are refused.';

revoke all on function public.record_provider_operation(uuid, text, text, uuid, jsonb) from public, anon;
grant execute on function public.record_provider_operation(uuid, text, text, uuid, jsonb) to authenticated;
