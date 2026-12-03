-- Administrative checks share provider-account evidence in the existing events ledger (ADR-060).
create function public.provider_check_actor(p_organization_id uuid, p_account_id uuid default null)
returns uuid language plpgsql stable security definer set search_path='' as $fn$
declare v_operating uuid;
begin
  if coalesce(((select auth.jwt())->>'is_anonymous')::boolean,true) then
    raise exception 'account identity required' using errcode='42501';
  end if;
  perform app.require_platform_capability('platform.providers');
  v_operating:=public.caller_operating_organization_id();
  if v_operating is null or p_organization_id is distinct from v_operating then
    raise exception 'operating organization membership required' using errcode='42501';
  end if;
  if p_account_id is not null and not exists(select 1 from public.platform_provider_accounts where id=p_account_id) then
    raise exception 'account unavailable' using errcode='42501';
  end if;
  return (select auth.uid());
end $fn$;
revoke all on function public.provider_check_actor(uuid,uuid) from public,anon;
grant execute on function public.provider_check_actor(uuid,uuid) to authenticated;

-- A replay identifies one check, not a second history entry. Remote checks are observational.
create unique index provider_check_request_identity on public.events ((payload->>'request_id'))
where entity_type='provider_account' and action='provider.account_checked';

create function public.record_provider_check(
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
revoke all on function public.record_provider_check(uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.record_provider_check(uuid,uuid,uuid,text,jsonb) to provider_operator;

create function public.provider_operation_history(
  p_organization_id uuid,p_account_id uuid default null,p_limit integer default 20,p_request_id uuid default null
) returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare v_result jsonb;
begin
  perform public.provider_check_actor(p_organization_id,p_account_id);
  select coalesce(jsonb_agg(row_to_json(q)::jsonb order by q."occurredAt" desc),'[]'::jsonb) into v_result from (
    select e.id,e.entity_id as "accountId",e.actor_id as "actorId",e.occurred_at as "occurredAt",e.action,
      case when e.action='provider.account_checked' then e.payload->>'trigger' else 'human' end as trigger,
      e.payload->>'request_id' as "requestId",
      case when e.action='provider.account_checked' then e.payload->'result' else null end as result,
      e.organization_id as "operatingOrganizationId",e.payload->>'subject' as subject,e.payload->>'organization_id' as "organizationId",
      jsonb_build_object('id',a.id,'providerKey',a.provider_key,'label',a.label) as account
    from public.events e join public.platform_provider_accounts a on a.id=e.entity_id
    where e.organization_id=p_organization_id and e.entity_type='provider_account'
      and (e.action='provider.account_checked' or e.action like 'provider.subaccount.%' or e.action like 'provider.number.%')
      and (p_account_id is null or e.entity_id=p_account_id)
      and (p_request_id is null or e.payload->>'request_id'=p_request_id::text)
    order by e.occurred_at desc,e.id desc limit greatest(1,least(coalesce(p_limit,20),50))
  ) q;
  return v_result;
end $fn$;
revoke all on function public.provider_operation_history(uuid,uuid,integer,uuid) from public,anon;
grant execute on function public.provider_operation_history(uuid,uuid,integer,uuid) to authenticated;

-- Counts are database aggregates, independent of bounded row previews or PostgREST row caps.
create function public.provider_operational_overview(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare v_findings jsonb;
begin
  perform public.provider_check_actor(p_organization_id);
  select coalesce(jsonb_agg(q.value),'[]'::jsonb) into v_findings from (
    select jsonb_build_object('id',id,'providerKey',provider_key,'label',label,'status',status,
      'verificationState',verification_state,'verificationError',verification_error,'credentialSetAt',credential_set_at) as value
    from public.platform_provider_accounts where status='active' and verification_state<>'verified'
    order by updated_at desc,id limit 8
  ) q;
  return jsonb_build_object(
    'accounts',v_findings,
    'findingsTotal',(select count(*) from public.platform_provider_accounts where status='active' and verification_state<>'verified'),
    'verifiedAccounts',(select count(*) from public.platform_provider_accounts where status='active' and verification_state='verified'),
    'failedBindings',(select count(*) from public.organization_provider_bindings where status='failed')
  );
end $fn$;
revoke all on function public.provider_operational_overview(uuid) from public,anon;
grant execute on function public.provider_operational_overview(uuid) to authenticated;

-- Published grants remain explicit; only current platform operators may configure checks.
create or replace function public.save_ai_assistant(p_organization_id uuid,p_id uuid,p_name text,p_instructions text,
  p_configuration jsonb,p_expected_draft integer default null)
returns uuid language plpgsql security definer set search_path='' as $fn$
declare v_id uuid; v_draft integer;
begin
  perform app.require_ai_manager(p_organization_id);
  if jsonb_typeof(p_configuration)<>'object' or pg_column_size(p_configuration)>24000
    or coalesce(p_configuration->>'policy','read_only') not in ('read_only','suggest','human_approval')
    or jsonb_typeof(coalesce(p_configuration->'tools','[]'))<>'array' then
    raise exception 'Invalid agent policy.' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_array_elements_text(coalesce(p_configuration->'tools','[]')) t
      where t not in ('work_at_risk','customers_not_contacted','schedule_ahead','invoiced_and_incurred','work_marked_complete','time_committed','inspect_provider_accounts','verify_provider_connection','reconcile_provider_account','inspect_provider_resources','review_provider_operations')) then
    raise exception 'Unsupported tool.' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_array_elements_text(coalesce(p_configuration->'tools','[]')) t
      where t in ('inspect_provider_accounts','verify_provider_connection','reconcile_provider_account','inspect_provider_resources','review_provider_operations')) then
    perform public.provider_check_actor(p_organization_id);
  end if;
  if p_id is null then
    insert into public.ai_assistants(organization_id,name,instructions,configuration,created_by,updated_by)
    values(p_organization_id,btrim(p_name),p_instructions,p_configuration,auth.uid(),auth.uid()) returning id into v_id;
  else
    select draft_number into v_draft from public.ai_assistants where organization_id=p_organization_id and id=p_id for update;
    if not found then raise exception 'Agent not found.' using errcode='42501'; end if;
    if p_expected_draft is distinct from v_draft then raise exception 'Agent changed. Reload before saving.' using errcode='P0001'; end if;
    update public.ai_assistants set name=btrim(p_name),instructions=p_instructions,configuration=p_configuration,
      draft_number=draft_number+1,updated_by=auth.uid(),updated_at=now() where id=p_id returning id into v_id;
  end if;
  return v_id;
end $fn$;
revoke all on function public.save_ai_assistant(uuid,uuid,text,text,jsonb,integer) from public;
grant execute on function public.save_ai_assistant(uuid,uuid,text,text,jsonb,integer) to authenticated;
