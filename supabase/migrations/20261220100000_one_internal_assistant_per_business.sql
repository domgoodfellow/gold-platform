-- One Internal Assistant per business.
--
-- The Agent drawer answers with the one agent whose `operator_copilot` deployment is enabled
-- (`ai_one_operator_responder`, `resolve_operator_agent`). Enabling it on a second agent used to
-- fail on that index with the database's own duplicate-key text. It is now refused first, naming
-- the agent that answers, so a person knows which one to turn off. Nothing else changes.

create or replace function public.save_ai_deployment(p_organization_id uuid,p_id uuid,p_assistant_id uuid,p_version_id uuid,
  p_surface text,p_site_id uuid,p_enabled boolean,p_display_name text,p_greeting text,p_handoff text,p_configuration jsonb)
returns uuid language plpgsql security definer set search_path='' as $fn$
declare v_id uuid; v_holder text;
begin
  perform app.require_ai_manager(p_organization_id);
  perform 1 from public.ai_assistants where organization_id=p_organization_id and id=p_assistant_id for update;
  if not found then raise exception 'Agent not found.' using errcode='42501'; end if;
  if not exists(select 1 from public.ai_assistant_versions where organization_id=p_organization_id and assistant_id=p_assistant_id and id=p_version_id) then
    raise exception 'Publish and select a version of this agent.' using errcode='22023';
  end if;
  if jsonb_typeof(p_configuration)<>'object' or pg_column_size(p_configuration)>16000 then raise exception 'Invalid channel configuration.' using errcode='22023'; end if;
  if p_enabled and (p_surface not in ('website_chat','operator_copilot') or
    not app.module_entitled(p_organization_id,'assistant') or
    not exists(select 1 from public.ai_assistants where organization_id=p_organization_id and id=p_assistant_id and status='active')) then
    raise exception 'This channel cannot be enabled: runtime or entitlement unavailable.' using errcode='42501';
  end if;
  if p_enabled and p_surface='operator_copilot' then
    select a.name into v_holder from public.ai_assistant_deployments d
      join public.ai_assistants a on a.organization_id=d.organization_id and a.id=d.assistant_id
     where d.organization_id=p_organization_id and d.surface='operator_copilot' and d.enabled
       and d.assistant_id<>p_assistant_id
     limit 1;
    if found then
      raise exception '% is this business''s Internal Assistant. Turn its Internal Assistant channel off first.', v_holder using errcode='23505';
    end if;
  end if;
  if p_surface='website_chat' and not exists(select 1 from public.public_sites where organization_id=p_organization_id and id=p_site_id and current_published_revision_id is not null) then
    raise exception 'A published website is required.' using errcode='22023';
  end if;
  if p_id is null then
    insert into public.ai_assistant_deployments(organization_id,assistant_id,version_id,surface,public_site_id,enabled,display_name,greeting,handoff_message,configuration)
      values(p_organization_id,p_assistant_id,p_version_id,p_surface,p_site_id,p_enabled,p_display_name,p_greeting,p_handoff,p_configuration) returning id into v_id;
  else
    update public.ai_assistant_deployments set version_id=p_version_id,enabled=p_enabled,display_name=p_display_name,greeting=p_greeting,
      handoff_message=p_handoff,configuration=p_configuration,updated_at=now()
      where organization_id=p_organization_id and id=p_id and assistant_id=p_assistant_id and surface=p_surface and public_site_id is not distinct from p_site_id returning id into v_id;
    if not found then raise exception 'Deployment not found or channel changed.' using errcode='42501'; end if;
  end if;
  return v_id;
end $fn$;
revoke all on function public.save_ai_deployment(uuid,uuid,uuid,uuid,text,uuid,boolean,text,text,text,jsonb) from public;
grant execute on function public.save_ai_deployment(uuid,uuid,uuid,uuid,text,uuid,boolean,text,text,text,jsonb) to authenticated;
