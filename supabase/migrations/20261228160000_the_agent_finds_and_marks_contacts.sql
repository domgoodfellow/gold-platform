-- The Agent can find contacts, and suggest marking them. "Set these contacts to leads" had no tool behind
-- it: the Agent could read only contacts gone quiet, and suggest nothing about any contact.
--
-- `find_contacts` is a read tool. It runs as the asking person, takes the filters Contacts and Leads offer
-- and means the same by each (`applyDirectoryFilter`), and returns a sample with the exact number that
-- match. It returns no phone number or email: choosing who to mark needs neither.
-- Marking is a suggestion. The application carries it out with `classify_contacts`, once a person approves.
create function public.find_contacts(
  p_organization_id uuid, p_search text default null, p_contact_type text default null, p_lifecycle text default null,
  p_temperature text default null, p_industry text default null, p_province text default null, p_website text default null,
  p_needs_review boolean default null)
returns table (matching bigint, contact_id uuid, name text, contact_type text, lifecycle text, temperature text, industry text, province text, website text, company text)
language plpgsql stable security invoker set search_path = '' as $$
#variable_conflict use_column
declare
  v_search text := nullif(btrim(regexp_replace(coalesce(p_search, ''), '[%_,()]', ' ', 'g')), '');
  v_industry text := nullif(btrim(regexp_replace(coalesce(p_industry, ''), '[%_\\]', ' ', 'g')), '');
  v_province text := nullif(btrim(regexp_replace(coalesce(p_province, ''), '[%_\\]', ' ', 'g')), '');
begin
  -- A word no filter knows is refused, never ignored: ignoring it would answer about more contacts than were asked for.
  if p_contact_type not in ('person', 'company', 'unspecified') or p_lifecycle not in ('lead', 'prospect', 'customer', 'unclassified')
     or p_temperature not in ('unrated', 'cold', 'warm', 'hot') or p_website not in ('with', 'without') then
    raise exception 'Use only the listed values for contact_type, lifecycle, temperature and website.' using errcode = '22023';
  end if;
  return query
    select count(*) over (), c.id, c.name, c.contact_type, coalesce(c.lifecycle, 'unclassified'), c.lead_temperature,
           c.custom ->> 'industry', c.custom ->> 'province', c.custom ->> 'website', c.directory_company_name
      from public.contact_directory c
     where c.organization_id = p_organization_id and c.archived_at is null
       and (v_search is null or c.name ilike '%' || v_search || '%' or c.email::text ilike '%' || v_search || '%' or c.phone ilike '%' || v_search || '%')
       and (p_contact_type is null or c.contact_type = p_contact_type)
       and (p_lifecycle is null or coalesce(c.lifecycle, 'unclassified') = p_lifecycle)
       and (p_temperature is null or c.lead_temperature = p_temperature)
       and (v_industry is null or c.custom ->> 'industry' ilike '%' || v_industry || '%')
       and (v_province is null or c.custom ->> 'province' ilike '%' || v_province || '%')
       and (p_website is null or (coalesce(c.custom ->> 'website', '') <> '') = (p_website = 'with'))
       and (p_needs_review is not true or c.contact_type = 'unspecified' or c.lifecycle is null)
     order by c.name, c.id
     limit 25;
end
$$;
comment on function public.find_contacts(uuid, text, text, text, text, text, text, text, boolean) is
  'Agent read tool. Up to 25 active contacts matching the directory''s own filters, each with the exact number that match.';
revoke all on function public.find_contacts(uuid, text, text, text, text, text, text, text, boolean) from public, anon, service_role;
grant execute on function public.find_contacts(uuid, text, text, text, text, text, text, text, boolean) to authenticated;

-- Saving an agent: the new tool and the new suggestion may be chosen. Otherwise unchanged.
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
      where t not in ('work_at_risk','customers_not_contacted','schedule_ahead','invoiced_and_incurred','work_marked_complete','time_committed','work_type_review','find_contacts','inspect_provider_accounts','verify_provider_connection','reconcile_provider_account','inspect_provider_resources','review_provider_operations')) then
    raise exception 'Unsupported tool.' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_array_elements_text(coalesce(p_configuration->'actions','[]')) a
      where a not in ('propose_reschedule','propose_calendar_event','propose_work_item','propose_contact_classification')) then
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
