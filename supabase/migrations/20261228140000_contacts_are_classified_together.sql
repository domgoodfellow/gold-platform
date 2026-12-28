-- Many contacts can be given a lifecycle or temperature at once. Before, each was opened and edited, so an
-- imported list stayed Unclassified and never reached CRM -> Leads. Each contact that changes gets the same
-- history entry as one edited by hand; one that already has the value is left alone and not counted.
create function public.classify_contacts(p_organization_id uuid, p_customer_ids uuid[], p_lifecycle text default null, p_lead_temperature text default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := app.require_capability(p_organization_id, 'customer.update'); v_changed integer;
begin
  if p_lifecycle is null and p_lead_temperature is null then
    raise exception 'Choose a lifecycle or a temperature.' using errcode = '22023';
  end if;
  if cardinality(p_customer_ids) > 1000 then raise exception 'Classify at most 1000 contacts at a time.' using errcode = '22023'; end if;
  with before as (
    select c.id, c.lifecycle, c.lead_temperature from public.contacts c
     where c.organization_id = p_organization_id and c.id = any (p_customer_ids) and c.archived_at is null
       and (c.lifecycle is distinct from coalesce(p_lifecycle, c.lifecycle)
         or c.lead_temperature is distinct from coalesce(p_lead_temperature, c.lead_temperature))
     order by c.id for update
  ), changed as (
    update public.contacts c
       set lifecycle = coalesce(p_lifecycle, c.lifecycle), lead_temperature = coalesce(p_lead_temperature, c.lead_temperature)
      from before b where c.organization_id = p_organization_id and c.id = b.id
    returning c.id, b.lifecycle as from_lifecycle, c.lifecycle as to_lifecycle, b.lead_temperature as from_temperature, c.lead_temperature as to_temperature
  ), noted as (
    insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
      select p_organization_id, v_actor, 'customer', c.id, 'customer.classification_changed',
        jsonb_build_object('from_lifecycle', c.from_lifecycle, 'to_lifecycle', c.to_lifecycle,
          'from_temperature', c.from_temperature, 'to_temperature', c.to_temperature)
        from changed c
    returning 1
  )
  select count(*) into v_changed from noted;
  return v_changed;
end
$$;
comment on function public.classify_contacts(uuid, uuid[], text, text) is 'Gives up to 1000 active contacts one lifecycle or temperature, with history. Returns how many changed.';
revoke all on function public.classify_contacts(uuid, uuid[], text, text) from public, anon, service_role;
grant execute on function public.classify_contacts(uuid, uuid[], text, text) to authenticated;

-- A source's own lead status can suggest a temperature for a contact the import creates. As with the
-- lifecycle for new contacts, it never changes one that is already here.
CREATE OR REPLACE FUNCTION public.apply_contact_import_run(p_organization_id uuid, p_run_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor       uuid := app.require_capability(p_organization_id, 'integration.manage');
  v_status      text;
  v_row         record;
  v_customer_id uuid;
  v_created     integer := 0;
  v_updated     integer := 0;
  v_failed      integer := 0;
  v_skipped     integer := 0;
  v_run public.import_runs;
  v_linked uuid;
  v_location uuid;
  v_address text;
  v_previous jsonb;
  v_current jsonb;
  v_email text;
  v_phone text;
  v_company uuid;
  v_company_type text;
  v_person_type text;
begin
  select status into v_status
  from public.import_runs
  where id = p_run_id and organization_id = p_organization_id
  for update;

  if not found then
    raise exception 'no such run for that organization' using errcode = '22023';
  end if;
  if v_status in ('completed','completed_with_errors') then return; end if;
  if v_status not in ('pending','running') then
    raise exception 'this run cannot be applied' using errcode='22023';
  end if;
  select * into v_run from public.import_runs where id=p_run_id and organization_id=p_organization_id;
  -- A column mapping stages one row per source row, so an incomplete staging shows as a count
  -- short of the file's rows. A translated import stages one row per business and per person, a
  -- count the file's row count does not predict, so its staging completeness is the resume's own.
  if (v_run.mapping_snapshot->'mapping'->0->'target'->>'kind') is distinct from 'translation'
     and exists(select 1 from public.integration_resources r where r.id=v_run.resource_id
      and r.organization_id=p_organization_id and r.resource_type='file_upload'
      and (r.metadata->>'totalRows')::integer<>v_run.rows_seen) then
    raise exception 'staging is incomplete; resume staging before applying' using errcode='22023';
  end if;
  if exists(select 1 from public.import_staging_rows where organization_id=p_organization_id and run_id=p_run_id and status='review') then
    raise exception 'Decide every row marked Needs review before importing.' using errcode='22023';
  end if;
  -- Imports into one business's contacts run one at a time, whatever their source, so two runs
  -- cannot both create the same new person.
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text||':contact-import',0));
  v_created:=v_run.rows_created; v_updated:=v_run.rows_updated; v_failed:=v_run.rows_failed;

  update public.import_runs set status = 'running' where id = p_run_id;

  for v_row in
    select * from public.import_staging_rows
    where run_id = p_run_id and organization_id = p_organization_id and status = 'ready'
    order by created_at, id limit 100
  loop
    begin
      v_customer_id := null;
      v_linked := null;
      select c.id into v_linked from public.external_record_links l
        join public.contacts c on c.organization_id=l.organization_id and c.id=l.gold_entity_id
        where l.organization_id=p_organization_id and l.connector_key=v_run.connector_key
          and l.external_record_id=v_row.source_record_key and l.gold_entity_type='customer';
      if v_linked is not null then
        v_row.proposed_action:='update'; v_row.matched_customer_id:=v_linked;
      end if;

      if v_row.proposed_action = 'create' then
        if not app.has_capability(p_organization_id, 'customer.create') then
          raise exception 'you cannot add customers here' using errcode = '42501';
        end if;
        -- A contact with this email (or, without emails to tell them apart, this phone number) that
        -- appeared after review is not created twice. A person's explicit Create stands.
        if v_row.decided_by is null then
          v_email:=app.normalize_email(v_row.normalized->>'email');
          v_phone:=app.normalize_phone(v_row.normalized->>'phone');
          if v_email is not null and exists(select 1 from app.contact_matches(p_organization_id,'email',v_email)) then
            raise exception 'A contact with this email was added after this import was reviewed. Nothing was created; review a new import.' using errcode='23505';
          end if;
          if v_phone is not null and exists(select 1 from app.contact_matches(p_organization_id,'phone',v_phone) match
              join public.contacts c on c.organization_id=p_organization_id and c.id=match
              where v_email is null or app.normalize_email(c.email) is null) then
            raise exception 'A contact with this phone number was added after this import was reviewed. Nothing was created; review a new import.' using errcode='23505';
          end if;
        end if;

        insert into public.contacts (organization_id, name, email, phone, custom, created_by, lifecycle, lead_temperature, contact_type)
        values (
          p_organization_id,
          v_row.normalized ->> 'name',
          v_row.normalized ->> 'email',
          v_row.normalized ->> 'phone',
          coalesce(v_row.normalized -> 'custom', '{}'::jsonb),
          v_actor,
          coalesce(v_row.normalized ->> 'lifecycle', v_row.normalized ->> 'default_lifecycle'),
          coalesce(v_row.normalized ->> 'lead_temperature', v_row.normalized ->> 'default_lead_temperature', 'unrated'),
          coalesce(v_row.normalized ->> 'contact_type','unspecified')
        )
        returning id into v_customer_id;

        insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
        values (
          p_organization_id, v_actor, 'customer', v_customer_id, 'customer.imported',
          jsonb_build_object('run_id', p_run_id, 'source_record_key', v_row.source_record_key,
            'decided_by', v_row.decided_by)
        );

        v_created := v_created + 1;

      elsif v_row.proposed_action = 'update' then
        if not app.has_capability(p_organization_id, 'customer.update') then
          raise exception 'you cannot change customers here' using errcode = '42501';
        end if;
        if v_row.matched_customer_id is null then
          raise exception 'no matched customer to update' using errcode = '22023';
        end if;

        -- Compare mapped fields with the last successfully applied source values. Local edits win:
        -- refuse the row and retain its provenance instead of overwriting it silently. Keys that
        -- describe the import rather than the contact (the translation, the business a person
        -- belongs to, the lifecycle and temperature for new contacts) are not contact values and never conflict.
        v_previous := null;
        select s.normalized into v_previous from public.external_record_links l
          join public.import_staging_rows s on s.organization_id=l.organization_id and s.run_id=l.run_id
            and s.source_record_key=l.external_record_id and s.status='applied'
          where l.organization_id=p_organization_id and l.connector_key=v_run.connector_key
            and l.external_record_id=v_row.source_record_key and l.gold_entity_id=v_row.matched_customer_id
            and l.gold_entity_type='customer' limit 1;
        select jsonb_build_object('name',name,'email',email,'phone',phone,'lifecycle',lifecycle,
          'lead_temperature',lead_temperature,'contact_type',contact_type,'custom',custom) into v_current from public.contacts
          where organization_id=p_organization_id and id=v_row.matched_customer_id for update;
        if v_previous is not null and (
          exists(select 1 from jsonb_each(v_row.normalized - 'custom' - 'location' - 'company_contact_id' - 'affiliation_title'
                                          - 'translation' - 'company_source_key' - 'default_lifecycle' - 'default_lead_temperature') f
            where v_previous ? f.key and v_current->f.key is distinct from v_previous->f.key
              and v_current->f.key is distinct from f.value and f.value <> 'null'::jsonb)
          or exists(select 1 from jsonb_each(coalesce(v_row.normalized->'custom','{}')) f
            where v_previous->'custom' ? f.key and v_current->'custom'->f.key is distinct from v_previous->'custom'->f.key
              and v_current->'custom'->f.key is distinct from f.value)) then
          raise exception 'Local edit conflict. Contact preserved. Reconcile the source with the contact, then review a new import.' using errcode='40001';
        end if;

        update public.contacts
           set name   = coalesce(v_row.normalized ->> 'name', name),
               phone  = coalesce(v_row.normalized ->> 'phone', phone),
               email = coalesce(v_row.normalized ->> 'email', email),
               contact_type = coalesce(nullif(v_row.normalized ->> 'contact_type','unspecified'),contact_type),
               lifecycle = coalesce(v_row.normalized ->> 'lifecycle', lifecycle),
               lead_temperature = coalesce(v_row.normalized ->> 'lead_temperature', lead_temperature),
               custom = custom || coalesce(v_row.normalized -> 'custom', '{}'::jsonb)
         where id = v_row.matched_customer_id
           and organization_id = p_organization_id;

        v_customer_id := v_row.matched_customer_id;

        insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
        values (
          p_organization_id, v_actor, 'customer', v_customer_id, 'customer.import_matched',
          jsonb_build_object('run_id', p_run_id, 'source_record_key', v_row.source_record_key,
            'match', v_row.match_reason, 'decided_by', v_row.decided_by, 'first_from_source', v_previous is null)
        );

        v_updated := v_updated + 1;
      end if;

      if nullif(v_row.normalized->>'company_contact_id','') is not null then
        -- Exact canonical IDs only; never match or create affiliations by a similar company name.
        perform public.save_contact_affiliation(p_organization_id,v_customer_id,
          (v_row.normalized->>'company_contact_id')::uuid,v_row.normalized->>'affiliation_title',false,true);
      end if;

      -- A translated person names the staging row of their business. The link is recorded only
      -- when that row was applied in this run (a skipped business links nobody) and both contacts
      -- are of the kinds an affiliation joins; otherwise the person is kept and the reason recorded.
      if nullif(v_row.normalized->>'company_source_key','') is not null then
        v_company := null;
        select s.matched_customer_id into v_company from public.import_staging_rows s
          where s.organization_id=p_organization_id and s.run_id=p_run_id
            and s.source_record_key=v_row.normalized->>'company_source_key' and s.status='applied';
        if v_company is not null then
          select contact_type into v_company_type from public.contacts where organization_id=p_organization_id and id=v_company;
          select contact_type into v_person_type from public.contacts where organization_id=p_organization_id and id=v_customer_id;
          if v_company_type='company' and v_person_type='person' then
            perform public.save_contact_affiliation(p_organization_id,v_customer_id,v_company,v_row.normalized->>'affiliation_title',false,true);
          else
            insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
            values (p_organization_id, v_actor, 'customer', v_customer_id, 'contact.import_affiliation_skipped',
              jsonb_build_object('run_id', p_run_id, 'company_id', v_company, 'company_type', v_company_type, 'person_type', v_person_type));
          end if;
        else
          insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
          values (p_organization_id, v_actor, 'customer', v_customer_id, 'contact.import_affiliation_skipped',
            jsonb_build_object('run_id', p_run_id, 'company_source_key', v_row.normalized->>'company_source_key'));
        end if;
      end if;

      v_address:=nullif(concat_ws(', ',nullif(v_row.normalized->'location'->>'address',''),
        nullif(v_row.normalized->'location'->>'city',''),nullif(v_row.normalized->'location'->>'province','')),'');
      -- A province alone does not invent a site. Available partial geography stays in the source row.
      if v_address is not null and (nullif(v_row.normalized->'location'->>'address','') is not null
          or nullif(v_row.normalized->'location'->>'city','') is not null) then
        perform app.require_capability(p_organization_id,'location.create');
        select l.id into v_location from public.locations l join public.customer_locations cl
          on cl.organization_id=l.organization_id and cl.location_id=l.id
          where cl.organization_id=p_organization_id and cl.customer_id=v_customer_id and l.address=v_address limit 1;
        if not found then
          v_location:=public.create_location(p_organization_id,v_row.normalized->>'name',v_address,null,'{}'::jsonb);
          perform public.link_customer_location(p_organization_id,v_customer_id,v_location);
        end if;
      end if;

      insert into public.external_record_links
        (organization_id, connector_key, external_record_id, gold_entity_type, gold_entity_id, run_id, resource_id, last_synced_at)
      select r.organization_id, r.connector_key, v_row.source_record_key, 'customer', v_customer_id, p_run_id, r.resource_id, now()
      from public.import_runs r
      where r.id = p_run_id
      on conflict (organization_id, connector_key, external_record_id, gold_entity_type)
      do update set gold_entity_id = excluded.gold_entity_id, run_id = excluded.run_id, last_synced_at = now(), contact_deleted_at = null;

      update public.import_staging_rows set status = 'applied', proposed_action=v_row.proposed_action, matched_customer_id=v_customer_id where id = v_row.id;
    exception when others then
      select count(*) filter(where status='applied' and proposed_action='create'),
             count(*) filter(where status='applied' and proposed_action='update')
        into v_created,v_updated from public.import_staging_rows
        where organization_id=p_organization_id and run_id=p_run_id;
      v_failed := v_failed + 1;
      update public.import_staging_rows
         set status = 'failed',
             validation_errors = validation_errors || jsonb_build_array(sqlerrm)
       where id = v_row.id;
    end;
  end loop;

  select count(*) into v_skipped
  from public.import_staging_rows
  where run_id = p_run_id and organization_id = p_organization_id
    and status in ('duplicate', 'invalid', 'ignored');

  update public.import_runs
     set status       = case when exists(select 1 from public.import_staging_rows where organization_id=p_organization_id and run_id=p_run_id and status='ready') then 'running' when v_failed > 0 then 'completed_with_errors' else 'completed' end,
         finished_at  = case when exists(select 1 from public.import_staging_rows where organization_id=p_organization_id and run_id=p_run_id and status='ready') then null else now() end,
         rows_created = v_created,
         rows_updated = v_updated,
         rows_skipped = v_skipped,
         rows_failed  = v_failed
   where id = p_run_id;
end;
$function$;
