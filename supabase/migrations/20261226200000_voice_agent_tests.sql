-- A person can talk to an agent's saved draft before anything is published or connected to a telephone.
--
-- The agent itself stays `ai_assistants`: voice settings live in its draft configuration and are
-- versioned with it. What is new is the evidence around a test: which provider representation stands
-- for which agent (`voice_agent_bindings`), and each admitted test (`voice_agent_tests`).
-- Telephone calls keep their own provider, runtime assignment, sessions, meter and budget
-- (`voice_receptionist`, `voice_agent_sessions`); nothing here can answer or place one.

create or replace function app.ai_capabilities() returns text[] language sql immutable set search_path='' as $$
 select array['operator_assistant','public_assistant','configuration_drafting','voice_receptionist','voice_agent_test']::text[];
$$;

insert into public.platform_provider_services(provider_key,key,label,description,family,kind,implementation_state,vendor_status,auth_mode,docs_url,display_order)
 values('elevenlabs','conversational_agents','Conversational agents','Live voice conversations with an agent''s saved draft.','Voice','runtime','available','generally_available','api_key','https://elevenlabs.io/docs/eleven-agents/overview',10)
 on conflict do nothing;

insert into public.platform_meters(id,label,unit,description,writer)
 values('ai_voice_test_seconds','AI voice test duration','seconds','Provider-reported duration of voice agent tests, apart from telephone calls','public.settle_voice_agent_test')
 on conflict do nothing;

CREATE OR REPLACE FUNCTION public.record_ai_runtime_assignment(p_capability text, p_provider_service_id uuid, p_provider_account_id uuid, p_model text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_staff        text := app.require_platform_capability('platform.providers');
  v_service_key  text;
  v_service_provider  text;
  v_implemented  text;
  v_account_provider  text;
  v_account_status    text;
  v_account_secret    uuid;
begin
  if not (p_capability = any (app.ai_capabilities())) then
    raise exception 'unknown AI capability: %', p_capability using errcode = '22023';
  end if;

  if btrim(coalesce(p_model, '')) = '' or length(p_model) > 200 then
    raise exception 'a model is required' using errcode = '22023';
  end if;

  select key, provider_key, implementation_state
    into v_service_key, v_service_provider, v_implemented
    from public.platform_provider_services
   where id = p_provider_service_id;

  if v_service_key is null then
    raise exception 'no such provider service' using errcode = '22023';
  end if;
  if v_implemented <> 'available' then
    raise exception 'that provider service has no runtime implementation yet' using errcode = '22023';
  end if;

  if (p_capability='voice_receptionist') is distinct from (v_service_provider='voice_agent' and v_service_key='voice_session')
    or (p_capability='voice_agent_test') is distinct from (v_service_provider='elevenlabs' and v_service_key='conversational_agents') then
    raise exception 'Service does not implement this capability' using errcode='22023';
  end if;

  select provider_key, status, secret_id
    into v_account_provider, v_account_status, v_account_secret
    from public.platform_provider_accounts
   where id = p_provider_account_id;

  if v_account_provider is null then
    raise exception 'no such provider account' using errcode = '22023';
  end if;
  if v_account_provider <> v_service_provider then
    raise exception 'that provider account belongs to a different provider than the service' using errcode = '22023';
  end if;
  if v_account_status <> 'active' then
    raise exception 'that provider account is not active' using errcode = '22023';
  end if;
  if v_account_secret is null then
    raise exception 'that provider account has no credential stored' using errcode = '22023';
  end if;

  insert into public.platform_ai_runtime_assignments
    (capability, provider_service_id, provider_account_id, model, updated_at, updated_by)
  values
    (p_capability, p_provider_service_id, p_provider_account_id, btrim(p_model), now(), auth.uid())
  on conflict (capability) do update
    set provider_service_id = excluded.provider_service_id,
        provider_account_id = excluded.provider_account_id,
        model                = excluded.model,
        updated_at           = now(),
        updated_by           = auth.uid();
end;
$function$;

-- Voice settings inside an agent's configuration. Absent is valid: most agents have no voice.
create function app.valid_agent_voice(p_voice jsonb) returns boolean language sql immutable set search_path='' as $$
 select p_voice is null or case when jsonb_typeof(p_voice)<>'object' then false else
  not exists(select 1 from jsonb_object_keys(p_voice) k where k not in
   ('voiceId','voiceName','language','additionalLanguages','greeting','greetings','stability','similarity','speed','maxTestSeconds'))
  and coalesce(p_voice->>'voiceId','')~'^[A-Za-z0-9_-]{0,100}$'
  and length(coalesce(p_voice->>'voiceName',''))<=200
  and coalesce(p_voice->>'language','en')~'^[a-z]{2}(-[A-Z]{2})?$'
  and length(coalesce(p_voice->>'greeting',''))<=1000
  and jsonb_typeof(coalesce(p_voice->'additionalLanguages','[]'))='array'
  and jsonb_array_length(case when jsonb_typeof(p_voice->'additionalLanguages')='array' then p_voice->'additionalLanguages' else '[]'::jsonb end)<=10
  and jsonb_typeof(coalesce(p_voice->'greetings','{}'))='object'
  and length(coalesce(p_voice->'greetings','{}')::text)<=12000
  and case when p_voice->'maxTestSeconds' is null then true when jsonb_typeof(p_voice->'maxTestSeconds')<>'number' then false
    else (p_voice->>'maxTestSeconds')::numeric between 30 and 600 and (p_voice->>'maxTestSeconds')::numeric%1=0 end
  and case when p_voice->'stability' is null then true when jsonb_typeof(p_voice->'stability')<>'number' then false else (p_voice->>'stability')::numeric between 0 and 1 end
  and case when p_voice->'similarity' is null then true when jsonb_typeof(p_voice->'similarity')<>'number' then false else (p_voice->>'similarity')::numeric between 0 and 1 end
  and case when p_voice->'speed' is null then true when jsonb_typeof(p_voice->'speed')<>'number' then false else (p_voice->>'speed')::numeric between 0.7 and 1.2 end
 end;
$$;
revoke all on function app.valid_agent_voice(jsonb) from public;

CREATE OR REPLACE FUNCTION public.save_ai_assistant(p_organization_id uuid, p_id uuid, p_name text, p_instructions text, p_configuration jsonb, p_expected_draft integer DEFAULT NULL::integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid; v_draft integer;
begin
  perform app.require_ai_manager(p_organization_id);
  if jsonb_typeof(p_configuration)<>'object' or pg_column_size(p_configuration)>24000
    or coalesce(p_configuration->>'policy','read_only') not in ('read_only','suggest','human_approval')
    or jsonb_typeof(coalesce(p_configuration->'tools','[]'))<>'array'
    or jsonb_typeof(coalesce(p_configuration->'actions','[]'))<>'array' then
    raise exception 'Invalid agent policy.' using errcode='22023';
  end if;
  if not app.valid_agent_voice(p_configuration->'voice') then
    raise exception 'Invalid voice settings.' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_array_elements_text(coalesce(p_configuration->'tools','[]')) t
      where t not in ('work_at_risk','customers_not_contacted','schedule_ahead','invoiced_and_incurred','work_marked_complete','time_committed','work_type_review','inspect_provider_accounts','verify_provider_connection','reconcile_provider_account','inspect_provider_resources','review_provider_operations')) then
    raise exception 'Unsupported tool.' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_array_elements_text(coalesce(p_configuration->'actions','[]')) a
      where a not in ('propose_reschedule','propose_calendar_event','propose_work_item')) then
    raise exception 'Unsupported suggestion.' using errcode='22023';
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
end $function$;

-- Identity and objectives are written once and read by every channel. An agent without them composes
-- exactly as before.
create or replace function app.ai_instructions(p_instructions text,p_configuration jsonb) returns text language sql immutable set search_path='' as $fn$
 select coalesce('Identity: '||nullif(btrim(p_configuration->>'identity'),'')||E'\n','')
 || coalesce('Objectives: '||nullif(btrim(p_configuration->>'objectives'),'')||E'\n','')
 || p_instructions || E'\nTone: ' || coalesce(p_configuration->>'tone','') || E'\nBoundaries: ' || coalesce(p_configuration->>'boundaries','') ||
 E'\nEscalation: ' || coalesce(p_configuration->>'escalation','');
$fn$;

-- One private provider agent per agent and provider account, used for tests only.
create table public.voice_agent_bindings (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 assistant_id uuid,
 provider_account_id uuid not null references public.platform_provider_accounts(id),
 external_agent_id text check(length(external_agent_id) between 1 and 200),
 external_version_id text,
 configuration_hash text,
 draft_number integer,
 synchronized_at timestamptz,
 -- Set just before asking the provider to create an agent and cleared by its answer. Still set means
 -- the answer never arrived, so the next attempt looks for the agent before creating another.
 creation_attempted_at timestamptz,
 lease_test_id uuid,
 lease_expires_at timestamptz,
 created_at timestamptz not null default now(),
 unique(organization_id,assistant_id,provider_account_id),
 foreign key(organization_id,assistant_id) references public.ai_assistants(organization_id,id) on delete set null (assistant_id)
);
comment on table public.voice_agent_bindings is 'The provider''s representation of one agent, for voice tests only. Never a published deployment, and never the agent''s identity.';
alter table public.voice_agent_bindings enable row level security;
alter table public.voice_agent_bindings force row level security;
revoke all on public.voice_agent_bindings from public,anon,authenticated;

create table public.voice_agent_tests (
 id uuid primary key,
 organization_id uuid not null references public.organizations(id) on delete cascade,
 assistant_id uuid,
 started_by uuid not null references auth.users(id),
 provider_account_id uuid not null references public.platform_provider_accounts(id),
 model text not null,
 draft_number integer not null,
 name text not null,
 instructions text not null,
 configuration jsonb not null,
 max_seconds integer not null check(max_seconds between 30 and 600),
 state text not null default 'preparing' check(state in ('preparing','issued','ended','failed','unused')),
 external_conversation_id text unique,
 provider_status text,
 client_ended_at timestamptz,
 reported_seconds integer check(reported_seconds>=0),
 provider_evidence jsonb,
 created_at timestamptz not null default now(),
 settled_at timestamptz,
 foreign key(organization_id,assistant_id) references public.ai_assistants(organization_id,id) on delete set null (assistant_id)
);
comment on table public.voice_agent_tests is 'Each admitted voice test, with the exact draft it ran. Not a telephone call.';
create index voice_agent_tests_organization_created on public.voice_agent_tests(organization_id,created_at desc);
alter table public.voice_agent_tests enable row level security;
alter table public.voice_agent_tests force row level security;
revoke all on public.voice_agent_tests from public,anon,authenticated;

-- What GildOps allows each business to spend on tests in a calendar month.
create function app.voice_test_monthly_seconds() returns integer language sql immutable set search_path='' as $$ select 3600; $$;
revoke all on function app.voice_test_monthly_seconds() from public;

-- Reported seconds once known; the whole reservation while a conversation could still be running.
create function app.voice_test_used_seconds(p_organization_id uuid) returns bigint language sql stable security definer set search_path='' as $$
 select coalesce(sum(case
   when t.reported_seconds is not null then t.reported_seconds
   when t.state='issued' or (t.state='preparing' and t.created_at>now()-interval '5 minutes') then t.max_seconds
   else 0 end),0)
 from public.voice_agent_tests t where t.organization_id=p_organization_id and t.created_at>=date_trunc('month',now());
$$;
revoke all on function app.voice_test_used_seconds(uuid) from public;

create function app.require_voice_tester(p_org uuid) returns void language plpgsql stable security definer set search_path='' as $$
begin
 perform app.require_ai_manager(p_org);
 if not app.has_capability(p_org,'assistant.ask') then raise exception 'Testing an agent needs Agent access.' using errcode='42501'; end if;
end $$;
revoke all on function app.require_voice_tester(uuid) from public;

-- What a manager may know: whether voice works for this business, never whose account or which model.
create function public.voice_agent_readiness(p_organization_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_account public.platform_provider_accounts;
begin
 perform app.require_ai_manager(p_organization_id);
 select p.* into v_account from public.platform_ai_runtime_assignments a join public.platform_provider_accounts p on p.id=a.provider_account_id where a.capability='voice_agent_test';
 return jsonb_build_object(
  'entitled',app.module_entitled(p_organization_id,'assistant'),
  'may_test',app.has_capability(p_organization_id,'assistant.ask'),
  'assigned',v_account.id is not null,
  'credential',case when v_account.id is null or v_account.secret_id is null or v_account.status<>'active' then 'missing' else v_account.verification_state end,
  'operating',exists(select 1 from public.platform_settings s where s.singleton and s.operating_organization_id=p_organization_id),
  'monthly_seconds',app.voice_test_monthly_seconds(),
  'used_seconds',app.voice_test_used_seconds(p_organization_id));
end $$;

-- The saved draft as every channel composes it, for review and for the voice runtime alike.
create function public.voice_agent_configuration(p_organization_id uuid,p_assistant_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb;
begin
 perform app.require_ai_manager(p_organization_id);
 select jsonb_build_object('name',a.name,'draft_number',a.draft_number,'instructions',app.ai_instructions(a.instructions,a.configuration),'configuration',a.configuration)
  into v_result from public.ai_assistants a where a.organization_id=p_organization_id and a.id=p_assistant_id;
 if v_result is null then raise exception 'Agent not found.' using errcode='42501'; end if;
 return v_result;
end $$;

create function public.admit_voice_agent_test(p_organization_id uuid,p_assistant_id uuid,p_test_id uuid,p_expected_draft integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_agent public.ai_assistants; v_assignment public.platform_ai_runtime_assignments; v_existing public.voice_agent_tests; v_max integer;
begin
 perform app.require_voice_tester(p_organization_id);
 if p_test_id is null then raise exception 'A test reference is required.' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text,2704));
 select * into v_existing from public.voice_agent_tests where id=p_test_id;
 if found then
  if v_existing.organization_id<>p_organization_id or v_existing.started_by<>auth.uid() or v_existing.assistant_id is distinct from p_assistant_id then
   raise exception 'Test unavailable.' using errcode='42501'; end if;
  if v_existing.state<>'preparing' then raise exception 'This test has already started. Start a new one.' using errcode='22023'; end if;
  return v_existing.id;
 end if;
 select * into v_agent from public.ai_assistants where organization_id=p_organization_id and id=p_assistant_id;
 if not found then raise exception 'Agent not found.' using errcode='42501'; end if;
 if not app.module_entitled(p_organization_id,'assistant') then raise exception 'This business does not have the Agent.' using errcode='42501'; end if;
 if p_expected_draft is distinct from v_agent.draft_number then raise exception 'Agent changed. Reload before testing.' using errcode='P0001'; end if;
 if v_agent.configuration->>'channel' is distinct from 'voice' then raise exception 'Set the agent''s channel to Voice before testing.' using errcode='22023'; end if;
 if length(btrim(v_agent.instructions))=0 then raise exception 'Write instructions before testing.' using errcode='22023'; end if;
 if coalesce(v_agent.configuration->'voice'->>'voiceId','')='' then raise exception 'Choose a voice before testing.' using errcode='22023'; end if;
 select a.* into v_assignment from public.platform_ai_runtime_assignments a join public.platform_provider_accounts p on p.id=a.provider_account_id
  where a.capability='voice_agent_test' and p.status='active' and p.secret_id is not null;
 if not found then raise exception 'Voice testing is not set up yet.' using errcode='22023'; end if;
 if exists(select 1 from public.voice_agent_tests t where t.organization_id=p_organization_id and t.started_by=auth.uid() and t.state='issued'
   and t.provider_status='in-progress' and t.client_ended_at is null and t.created_at>now()-make_interval(secs=>t.max_seconds+60)) then
  raise exception 'A voice test you started is still running. End it, or wait for it to finish.' using errcode='22023'; end if;
 v_max:=coalesce((v_agent.configuration->'voice'->>'maxTestSeconds')::integer,180);
 if app.voice_test_used_seconds(p_organization_id)+v_max>app.voice_test_monthly_seconds() then
  raise exception 'This month''s voice testing time is used up.' using errcode='22023'; end if;
 insert into public.voice_agent_tests(id,organization_id,assistant_id,started_by,provider_account_id,model,draft_number,name,instructions,configuration,max_seconds)
  values(p_test_id,p_organization_id,p_assistant_id,auth.uid(),v_assignment.provider_account_id,v_assignment.model,v_agent.draft_number,v_agent.name,
   app.ai_instructions(v_agent.instructions,v_agent.configuration),v_agent.configuration,v_max);
 return p_test_id;
end $$;

-- The person who started a test may ask for it to be settled; anyone else learns nothing.
create function public.end_voice_agent_test(p_organization_id uuid,p_test_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 perform app.require_ai_manager(p_organization_id);
 update public.voice_agent_tests set client_ended_at=coalesce(client_ended_at,now())
  where id=p_test_id and organization_id=p_organization_id and started_by=auth.uid();
 return found;
end $$;

-- Everything below is the API's own machine role: it holds the credential and speaks to the provider.
create function public.voice_agent_test_context(p_test_id uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select to_jsonb(t)||jsonb_build_object('operating',exists(select 1 from public.platform_settings s where s.singleton and s.operating_organization_id=t.organization_id))
 from public.voice_agent_tests t where t.id=p_test_id;
$$;

create function public.open_voice_agent_tests(p_organization_id uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'provider_account_id',o.provider_account_id,'external_conversation_id',o.external_conversation_id,'created_at',o.created_at)),'[]'::jsonb)
 from (select * from public.voice_agent_tests where organization_id=p_organization_id and state='issued' order by created_at desc limit 5) o;
$$;

-- One caller at a time may create or change an agent at the provider. Null: somebody else is.
create function public.claim_voice_agent_binding(p_test_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_test public.voice_agent_tests; v_binding public.voice_agent_bindings;
begin
 select * into strict v_test from public.voice_agent_tests where id=p_test_id and state='preparing' and assistant_id is not null;
 insert into public.voice_agent_bindings(organization_id,assistant_id,provider_account_id)
  values(v_test.organization_id,v_test.assistant_id,v_test.provider_account_id) on conflict do nothing;
 select * into strict v_binding from public.voice_agent_bindings
  where organization_id=v_test.organization_id and assistant_id=v_test.assistant_id and provider_account_id=v_test.provider_account_id for update;
 if v_binding.lease_expires_at>now() then return null; end if;
 update public.voice_agent_bindings set lease_test_id=p_test_id,lease_expires_at=now()+interval '2 minutes' where id=v_binding.id returning * into v_binding;
 return to_jsonb(v_binding);
end $$;

create function public.record_voice_agent_binding(p_test_id uuid,p_event text,p_external_agent_id text default null,p_configuration_hash text default null,p_external_version_id text default null) returns void
language plpgsql security definer set search_path='' as $$
declare v_binding public.voice_agent_bindings;
begin
 select * into v_binding from public.voice_agent_bindings where lease_test_id=p_test_id for update;
 if not found then raise exception 'This test no longer holds the provider agent.' using errcode='40001'; end if;
 if p_event='creating' then
  if v_binding.external_agent_id is not null then raise exception 'A provider agent already exists.' using errcode='23505'; end if;
  update public.voice_agent_bindings set creation_attempted_at=now() where id=v_binding.id;
 elsif p_event='created' then
  if p_external_agent_id is null then raise exception 'A provider agent is required.' using errcode='22023'; end if;
  if v_binding.external_agent_id is distinct from p_external_agent_id and v_binding.external_agent_id is not null then raise exception 'Provider agent conflict.' using errcode='23505'; end if;
  update public.voice_agent_bindings set external_agent_id=p_external_agent_id,creation_attempted_at=null where id=v_binding.id;
 elsif p_event='refused' then
  update public.voice_agent_bindings set creation_attempted_at=null where id=v_binding.id;
 elsif p_event='missing' then
  update public.voice_agent_bindings set external_agent_id=null,external_version_id=null,configuration_hash=null,draft_number=null,synchronized_at=null,creation_attempted_at=null where id=v_binding.id;
 elsif p_event='synchronized' then
  if v_binding.external_agent_id is null then raise exception 'No provider agent.' using errcode='22023'; end if;
  update public.voice_agent_bindings set configuration_hash=p_configuration_hash,external_version_id=p_external_version_id,synchronized_at=now(),
   draft_number=(select draft_number from public.voice_agent_tests where id=p_test_id) where id=v_binding.id;
 elsif p_event='released' then
  update public.voice_agent_bindings set lease_test_id=null,lease_expires_at=null where id=v_binding.id;
 else raise exception 'Unknown binding event.' using errcode='22023'; end if;
end $$;

create function public.issue_voice_agent_test(p_test_id uuid,p_external_conversation_id text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if p_external_conversation_id is null or length(p_external_conversation_id) not between 1 and 200 then raise exception 'Invalid conversation.' using errcode='22023'; end if;
 update public.voice_agent_tests set state='issued',external_conversation_id=p_external_conversation_id where id=p_test_id and state='preparing';
 if not found then raise exception 'Test is not waiting to start.' using errcode='40001'; end if;
end $$;

-- What the provider reported about one test. Its duration is metered once, apart from telephone calls.
create function public.settle_voice_agent_test(p_test_id uuid,p_state text,p_provider_status text default null,p_seconds integer default null,p_evidence jsonb default null) returns text
language plpgsql security definer set search_path='' as $$
declare v_test public.voice_agent_tests;
begin
 select * into strict v_test from public.voice_agent_tests where id=p_test_id for update;
 if v_test.state in ('ended','failed','unused') then return v_test.state; end if;
 if p_state is null or p_state not in ('issued','ended','failed','unused') or p_seconds<0 or p_seconds>86400 then raise exception 'Invalid settlement.' using errcode='22023'; end if;
 if p_state='issued' and v_test.state<>'issued' then raise exception 'Test was not started.' using errcode='22023'; end if;
 update public.voice_agent_tests set state=p_state,provider_status=coalesce(left(p_provider_status,40),provider_status),
  reported_seconds=case when p_state in ('ended','failed') then p_seconds end,provider_evidence=coalesce(p_evidence,provider_evidence),
  settled_at=case when p_state<>'issued' then now() end where id=p_test_id;
 if p_state in ('ended','failed') and p_seconds>0 then
  perform app.record_usage(v_test.organization_id,'ai_voice_test_seconds',p_seconds,
   (select provider_key from public.platform_provider_accounts where id=v_test.provider_account_id),
   v_test.created_at,null,null,null,'voice-test:'||p_test_id::text,'voice_agent_test','platform_account');
 end if;
 return p_state;
end $$;

revoke all on function public.voice_agent_readiness(uuid),public.voice_agent_configuration(uuid,uuid),public.admit_voice_agent_test(uuid,uuid,uuid,integer),
 public.end_voice_agent_test(uuid,uuid),public.voice_agent_test_context(uuid),public.open_voice_agent_tests(uuid),public.claim_voice_agent_binding(uuid),
 public.record_voice_agent_binding(uuid,text,text,text,text),public.issue_voice_agent_test(uuid,text),public.settle_voice_agent_test(uuid,text,text,integer,jsonb)
 from public,anon,authenticated;
grant execute on function public.voice_agent_readiness(uuid),public.voice_agent_configuration(uuid,uuid),public.admit_voice_agent_test(uuid,uuid,uuid,integer),
 public.end_voice_agent_test(uuid,uuid) to authenticated;
grant execute on function public.voice_agent_test_context(uuid),public.open_voice_agent_tests(uuid),public.claim_voice_agent_binding(uuid),
 public.record_voice_agent_binding(uuid,text,text,text,text),public.issue_voice_agent_test(uuid,text),public.settle_voice_agent_test(uuid,text,text,integer,jsonb)
 to provider_operator;
