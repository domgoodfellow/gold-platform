-- A lead is followed to the sale (roadmap 2.5, slice 1; ADR-076).
--
-- Every enquiry form's response becomes a lead, with or without a campaign, and an opportunity, a
-- job and a subscription can each say which record they came from. Links only: nothing is copied,
-- nothing existing is rewritten, and every link may be empty (a walk-in, a manual entry).
--
--   campaign -> form response -> lead -> contact -> opportunity -> job or subscription -> invoice
--
-- `marketing_inquiries` stays the one lead record. It already allowed a lead without a campaign;
-- only a campaign's own responses created one.

-- 1. Which forms ask for business -------------------------------------------------------------

alter table public.form_templates add column creates_leads boolean not null default true;
update public.form_templates set creates_leads = false where key = 'customer_feedback';

alter table public.forms add column creates_leads boolean not null default true;
comment on column public.forms.creates_leads is
  'Whether a public response to this form becomes a lead in CRM. Portal and booking responses never do: those customers and jobs are already known.';
update public.forms f set creates_leads = t.creates_leads
  from public.form_templates t where t.key = f.created_from_template_key and not t.creates_leads;

create function app.form_follows_its_template() returns trigger
language plpgsql security definer set search_path to '' as $function$
begin
  new.creates_leads := coalesce((select t.creates_leads from public.form_templates t where t.key = new.created_from_template_key), new.creates_leads);
  return new;
end $function$;
create trigger form_follows_its_template before insert on public.forms
  for each row when (new.created_from_template_key is not null) execute function app.form_follows_its_template();

create function public.set_form_creates_leads(p_organization_id uuid, p_form_id uuid, p_creates_leads boolean)
returns void language plpgsql security definer set search_path to '' as $function$
declare v_actor uuid := app.require_public_site_manager(p_organization_id);
begin
  update public.forms set creates_leads = coalesce(p_creates_leads, true), updated_at = now()
   where organization_id = p_organization_id and id = p_form_id;
  if not found then raise exception 'that form does not exist in this organization' using errcode = 'GD001'; end if;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'form', p_form_id, 'form.lead_setting_changed', jsonb_build_object('creates_leads', coalesce(p_creates_leads, true)));
end $function$;
revoke all on function public.set_form_creates_leads(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_form_creates_leads(uuid, uuid, boolean) to authenticated;

-- 2. A response becomes a lead ----------------------------------------------------------------

create function app.capture_lead(p_organization_id uuid, p_form_id uuid, p_submission_id uuid, p_source text, p_context jsonb, p_campaign_id uuid, p_campaign_name text)
returns void language plpgsql security definer set search_path to '' as $function$
declare v_form public.forms; v_lead uuid;
begin
  select * into v_form from public.forms where organization_id = p_organization_id and id = p_form_id;
  if p_campaign_id is null and not v_form.creates_leads then return; end if;
  insert into public.marketing_inquiries
    (organization_id, campaign_id, submission_id, form_id, source, source_context, campaign_name_at_capture, form_name_at_capture, occurred_at)
  values (p_organization_id, p_campaign_id, p_submission_id, p_form_id, p_source, coalesce(p_context, '{}'::jsonb), p_campaign_name, v_form.name, now())
  on conflict (organization_id, submission_id) do nothing
  returning id into v_lead;
  if v_lead is null then return; end if;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, (select auth.uid()), 'marketing_inquiry', v_lead, 'inquiry.captured',
          jsonb_strip_nulls(jsonb_build_object('campaign_id', p_campaign_id, 'submission_id', p_submission_id)));
end $function$;
revoke all on function app.capture_lead(uuid, uuid, uuid, text, jsonb, uuid, text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.submit_public_form_by_key(p_public_key text, p_revision_id uuid, p_answers jsonb, p_source text DEFAULT 'hosted'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := (select auth.uid());
  v_org uuid;
  v_form uuid;
  v_submission uuid;
begin
  if v_actor is null then
    raise exception 'submit_public_form_by_key requires an authenticated caller' using errcode = '42501';
  end if;
  if p_source not in ('hosted', 'website', 'embed') then
    raise exception 'that is not a public source' using errcode = '22023';
  end if;
  select organization_id, id into v_org, v_form from public.forms where public_key = lower(btrim(p_public_key));
  if v_form is null then
    raise exception 'this form is not accepting responses' using errcode = 'GD001';
  end if;
  v_submission := app.record_form_submission(v_org, v_form, p_revision_id, p_answers, p_source, v_actor, null);
  perform app.capture_lead(v_org, v_form, v_submission, p_source, '{}'::jsonb, null, null);
  return v_submission;
end;
$function$;

CREATE OR REPLACE FUNCTION public.submit_marketing_form(p_public_key text, p_revision_id uuid, p_answers jsonb, p_source text, p_token uuid, p_utm jsonb, p_request_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare f public.forms; c public.marketing_campaigns; association public.marketing_campaign_forms; submission uuid; prior public.marketing_submission_requests; meta jsonb; fingerprint text;
begin
  if auth.uid() is null then raise exception 'Public session required' using errcode='42501'; end if;
  if p_source not in ('hosted','website','embed') or p_source is null or p_request_id is null then raise exception 'Invalid source or request' using errcode='22023'; end if;
  select * into f from public.forms where public_key=lower(btrim(p_public_key));
  if not found then raise exception 'Form unavailable' using errcode='GD001'; end if;
  if p_utm is null or jsonb_typeof(p_utm)<>'object' or octet_length(p_utm::text)>1600 then raise exception 'Invalid attribution metadata' using errcode='22023'; end if;
  if exists(select 1 from jsonb_each(p_utm) e where e.key not in ('utm_source','utm_medium','utm_campaign','utm_content','utm_term') or jsonb_typeof(e.value)<>'string' or length(e.value#>>'{}')>200) then raise exception 'Invalid UTM field' using errcode='22023'; end if;
  if p_token is not null then
    select * into association from public.marketing_campaign_forms where token=p_token and organization_id=f.organization_id and form_id=f.id;
    if not found then raise exception 'Invalid Campaign attribution' using errcode='22023'; end if;
    select * into c from public.marketing_campaigns where organization_id=f.organization_id and id=association.campaign_id;
    if c.status<>'active' then raise exception 'Campaign is not accepting acquisition' using errcode='22023'; end if;
  end if;
  fingerprint:=md5(jsonb_build_array(p_revision_id,p_answers,p_source,p_token,p_utm)::text);
  perform pg_advisory_xact_lock(hashtextextended(f.organization_id::text || p_request_id::text,0));
  select * into prior from public.marketing_submission_requests where organization_id=f.organization_id and request_id=p_request_id;
  if found then
    if prior.form_id<>f.id or prior.fingerprint<>fingerprint then raise exception 'Request identity reused with different data' using errcode='22023'; end if;
    return prior.submission_id;
  end if;
  submission:=app.record_form_submission(f.organization_id,f.id,p_revision_id,p_answers,p_source,auth.uid(),null,null);
  meta:=p_utm || jsonb_strip_nulls(jsonb_build_object('campaign_token',p_token));
  update public.form_submissions set context=context || meta where organization_id=f.organization_id and id=submission;
  insert into public.marketing_submission_requests values(f.organization_id,p_request_id,f.id,submission,fingerprint);
  -- A campaign's own response is always a lead; any other follows the form's setting.
  perform app.capture_lead(f.organization_id,f.id,submission,p_source,meta,c.id,c.name);
  return submission;
end $function$;

CREATE OR REPLACE FUNCTION public.form_editor_state(p_organization_id uuid, p_form_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_result jsonb;
begin
  perform app.require_public_site_manager(p_organization_id);
  select jsonb_build_object(
    'form', jsonb_build_object('id', f.id, 'name', f.name, 'slug', f.slug, 'publicKey', f.public_key,
                               'archived', f.archived_at is not null, 'createsLeads', f.creates_leads,
                               'createdFromTemplateKey', f.created_from_template_key),
    'placements', app.form_placements(f.organization_id, f.id),
    'published', case when pub.id is null then null else jsonb_build_object(
      'id', pub.id, 'number', pub.revision_number, 'status', pub.status,
      'definition', pub.definition, 'publishedAt', pub.published_at) end,
    'working', case when w.id is null then null else jsonb_build_object(
      'id', w.id, 'number', w.revision_number, 'status', w.status,
      'definition', w.definition, 'publishedAt', null) end,
    'history', coalesce((select jsonb_agg(jsonb_build_object(
      'id', h.id, 'number', h.revision_number, 'status', h.status,
      'publishedAt', h.published_at, 'archivedAt', h.archived_at,
      'submissionCount', (select count(*) from public.form_submissions s
                           where s.organization_id = h.organization_id and s.form_revision_id = h.id)
    ) order by h.revision_number desc) from public.form_revisions h
      where h.organization_id = f.organization_id and h.form_id = f.id), '[]'::jsonb)
  ) into v_result
  from public.forms f
  left join public.form_revisions pub on pub.organization_id = f.organization_id
    and pub.form_id = f.id and pub.id = f.current_published_revision_id
  left join public.form_revisions w on w.organization_id = f.organization_id
    and w.form_id = f.id and w.status = 'draft'
  where f.organization_id = p_organization_id and f.id = p_form_id;
  return v_result;
end;
$function$;

-- 3. Who may see and work leads ---------------------------------------------------------------
-- A lead is a person asking to be contacted, so whoever may see contacts may see leads, and whoever
-- may change contacts may work them. Marketing's own permissions keep what they had.

create function app.may_access_leads(p_organization_id uuid, p_write boolean default false)
returns boolean language sql stable security definer set search_path to '' as $function$
  select app.has_capability(p_organization_id, 'marketing.manage')
      or app.has_capability(p_organization_id, 'customer.update')
      or (not p_write and (app.has_capability(p_organization_id, 'marketing.read') or app.has_capability(p_organization_id, 'customer.read')))
$function$;
create function app.require_lead_access(p_organization_id uuid, p_write boolean default false)
returns uuid language plpgsql stable security definer set search_path to '' as $function$
begin
  if (select auth.uid()) is null or not app.may_access_leads(p_organization_id, p_write) then
    raise exception 'Your role cannot %.', case when p_write then 'change leads' else 'see leads' end using errcode = '42501';
  end if;
  return (select auth.uid());
end $function$;
revoke all on function app.require_lead_access(uuid, boolean) from public, anon, authenticated;
revoke all on function app.may_access_leads(uuid, boolean) from public, anon;
grant execute on function app.may_access_leads(uuid, boolean) to authenticated;

drop policy marketing_read on public.marketing_inquiries;
create policy leads_read on public.marketing_inquiries for select to authenticated
  using (app.may_access_leads(organization_id));

CREATE OR REPLACE FUNCTION public.marketing_command(p_organization_id uuid, p_command text, p_input jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid; result uuid; c public.marketing_campaigns; i public.marketing_inquiries; target text; customer uuid;
begin
  -- A lead is worked from CRM as well as Marketing; campaigns and audiences stay Marketing's own.
  actor := case when p_command like 'inquiry.%' then app.require_lead_access(p_organization_id,true) else app.require_marketing(p_organization_id,true) end;
  if p_command in ('campaign.create','campaign.edit','campaign.status','campaign.form','campaign.audience','campaign.page') then
    result := coalesce((p_input->>'id')::uuid,gen_random_uuid());
    if p_command <> 'campaign.create' then
      select * into c from public.marketing_campaigns where organization_id=p_organization_id and id=result for update;
      if not found then raise exception 'Campaign not found' using errcode='P0002'; end if;
      if c.status='archived' then raise exception 'Archived campaigns are immutable'; end if;
    end if;
    if p_command='campaign.create' then
      insert into public.marketing_campaigns(organization_id,id,name,objective,description,planned_start_on,planned_end_on,owner_membership_id,channels,created_by)
      values(p_organization_id,result,btrim(p_input->>'name'),p_input->>'objective',coalesce(p_input->>'description',''),nullif(p_input->>'start','')::date,
        nullif(p_input->>'end','')::date,nullif(p_input->>'owner','')::uuid,array(select jsonb_array_elements_text(coalesce(p_input->'channels','[]'))),actor);
    elsif p_command='campaign.edit' then
      update public.marketing_campaigns set name=btrim(p_input->>'name'),objective=p_input->>'objective',description=coalesce(p_input->>'description',''),
        planned_start_on=nullif(p_input->>'start','')::date,planned_end_on=nullif(p_input->>'end','')::date,owner_membership_id=nullif(p_input->>'owner','')::uuid,
        channels=array(select jsonb_array_elements_text(coalesce(p_input->'channels','[]'))),updated_at=now() where organization_id=p_organization_id and id=result;
    elsif p_command='campaign.status' then
      target:=p_input->>'status';
      if target=c.status then return result; end if;
      if not ((c.status='draft' and target in ('active','archived')) or (c.status='active' and target in ('paused','completed','archived')) or
        (c.status='paused' and target in ('active','completed','archived')) or (c.status='completed' and target='archived')) then raise exception 'This campaign can’t be changed that way from where it is now.'; end if;
      update public.marketing_campaigns set status=target,updated_at=now(),archived_at=case when target='archived' then now() end where organization_id=p_organization_id and id=result;
    elsif p_command='campaign.form' then
      if coalesce((p_input->>'remove')::boolean,false) then
        -- Keep associations once attribution exists so previously shared tokens remain auditable.
        if exists(select 1 from public.marketing_inquiries where organization_id=p_organization_id and campaign_id=result and form_id=(p_input->>'form')::uuid) then raise exception 'An acquisition source with results must be retained'; end if;
        delete from public.marketing_campaign_forms where organization_id=p_organization_id and campaign_id=result and form_id=(p_input->>'form')::uuid;
      else
        insert into public.marketing_campaign_forms(organization_id,campaign_id,form_id) values(p_organization_id,result,(p_input->>'form')::uuid) on conflict do nothing;
      end if;
    elsif p_command='campaign.page' then
      if not exists(select 1 from public.public_sites s join public.public_site_revisions r on (r.organization_id,r.site_id,r.id)=(s.organization_id,s.id,s.current_published_revision_id), lateral jsonb_array_elements(r.pages) page
        where s.organization_id=p_organization_id and s.id=(p_input->>'site')::uuid and r.id=(p_input->>'revision')::uuid and page->>'id'=p_input->>'page') then raise exception 'Select a currently published Studio page'; end if;
      update public.marketing_campaigns set landing_site_id=(p_input->>'site')::uuid,landing_revision_id=(p_input->>'revision')::uuid,landing_page_id=(p_input->>'page')::uuid,updated_at=now() where organization_id=p_organization_id and id=result;
    else
      if coalesce((p_input->>'remove')::boolean,false) then delete from public.marketing_campaign_audiences where organization_id=p_organization_id and campaign_id=result and audience_id=(p_input->>'audience')::uuid;
      else insert into public.marketing_campaign_audiences values(p_organization_id,result,(p_input->>'audience')::uuid) on conflict do nothing; end if;
    end if;
  elsif p_command='audience.save' then
    result:=coalesce((p_input->>'id')::uuid,gen_random_uuid());
    insert into public.marketing_audiences(organization_id,id,name,description,stage_id,created_from,created_before,created_by)
      values(p_organization_id,result,btrim(p_input->>'name'),coalesce(p_input->>'description',''),nullif(p_input->>'stage','')::uuid,nullif(p_input->>'from','')::date,nullif(p_input->>'before','')::date,actor)
      on conflict(organization_id,id) do update set name=excluded.name,description=excluded.description,stage_id=excluded.stage_id,created_from=excluded.created_from,created_before=excluded.created_before,updated_at=now();
  elsif p_command in ('inquiry.review','inquiry.link','inquiry.handoff') then
    result:=(p_input->>'id')::uuid;
    select * into i from public.marketing_inquiries where organization_id=p_organization_id and id=result for update;
    if not found then raise exception 'That lead is no longer here.' using errcode='P0002'; end if;
    if i.status='handed_off' then return result; end if;
    if p_command='inquiry.review' then
      target:=p_input->>'status';
      if target not in ('in_review','disqualified') or i.status='disqualified' then raise exception 'This lead can’t be changed that way from where it is now.'; end if;
      update public.marketing_inquiries set status=target,reviewed_by=actor,reviewed_at=now() where organization_id=p_organization_id and id=result;
    else
      if i.status='disqualified' then raise exception 'A disqualified lead cannot be given a contact.'; end if;
      customer:=coalesce(nullif(p_input->>'customer','')::uuid,i.customer_id);
      if customer is null and p_command='inquiry.handoff' and p_input->>'create'='true' then
        if not app.has_capability(p_organization_id,'customer.create') then raise exception 'Your role cannot add contacts.' using errcode='42501'; end if;
        customer:=public.create_customer(p_organization_id,btrim(p_input->>'name'),nullif(lower(btrim(p_input->>'email')),''),nullif(btrim(p_input->>'phone'),''),'{}');
      end if;
      if customer is null or not exists(select 1 from public.contacts where organization_id=p_organization_id and id=customer) then raise exception 'Choose a contact in this business.'; end if;
      update public.marketing_inquiries set customer_id=customer,status=case when p_command='inquiry.handoff' then 'handed_off' else 'in_review' end,
        reviewed_by=actor,reviewed_at=now(),handed_off_at=case when p_command='inquiry.handoff' then now() end where organization_id=p_organization_id and id=result;
    end if;
  else raise exception 'Unknown Marketing command' using errcode='22023'; end if;
  insert into public.events(organization_id,actor_id,entity_type,entity_id,action,payload)
    values(p_organization_id,actor,case when p_command like 'campaign.%' then 'marketing_campaign' when p_command like 'audience.%' then 'marketing_audience' else 'marketing_inquiry' end,result,p_command,
      jsonb_strip_nulls(jsonb_build_object('status',p_input->>'status','customer_id',customer,'form_id',p_input->>'form','audience_id',p_input->>'audience','page_id',p_input->>'page')));
  return result;
end $function$;

-- 4. What a sale came from --------------------------------------------------------------------

alter table public.opportunities add column source_inquiry_id uuid;
alter table public.opportunities add constraint opportunities_source_inquiry_same_org
  foreign key (organization_id, source_inquiry_id) references public.marketing_inquiries (organization_id, id) on delete restrict;
create index opportunities_source_inquiry on public.opportunities (organization_id, source_inquiry_id) where source_inquiry_id is not null;

-- The opportunity's existing key carries its contact, so a job or subscription can only name an
-- opportunity of its own contact: the reference itself holds that rule.
alter table public.work_items add column source_opportunity_id uuid, add column source_inquiry_id uuid;
alter table public.work_items add constraint work_items_source_opportunity_same_contact
  foreign key (organization_id, customer_id, source_opportunity_id) references public.opportunities (organization_id, customer_id, id) on delete restrict;
alter table public.work_items add constraint work_items_source_inquiry_same_org
  foreign key (organization_id, source_inquiry_id) references public.marketing_inquiries (organization_id, id) on delete restrict;
-- One origin: an opportunity already says which lead it came from.
alter table public.work_items add constraint work_items_one_origin check (num_nonnulls(source_opportunity_id, source_inquiry_id) <= 1);
alter table public.work_items add constraint work_items_origin_has_contact check (customer_id is not null or num_nonnulls(source_opportunity_id, source_inquiry_id) = 0);
create index work_items_source_opportunity on public.work_items (organization_id, source_opportunity_id) where source_opportunity_id is not null;
create index work_items_source_inquiry on public.work_items (organization_id, source_inquiry_id) where source_inquiry_id is not null;

alter table public.subscriptions add column source_opportunity_id uuid;
alter table public.subscriptions add constraint subscriptions_source_opportunity_same_contact
  foreign key (organization_id, customer_id, source_opportunity_id) references public.opportunities (organization_id, customer_id, id) on delete restrict;
create index subscriptions_source_opportunity on public.subscriptions (organization_id, source_opportunity_id) where source_opportunity_id is not null;

-- An origin is a fact about how the record began: it is never moved to another, and a lead's
-- opportunity or job is for the contact that lead became.
create function app.origin_stays_true() returns trigger
language plpgsql security definer set search_path to '' as $function$
declare v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end; v_new jsonb := to_jsonb(new); v_key text;
begin
  if tg_op = 'UPDATE' then
    foreach v_key in array array['source_inquiry_id', 'source_opportunity_id'] loop
      if v_old->>v_key is not null and v_new->>v_key is distinct from v_old->>v_key then
        raise exception 'Where this came from cannot be changed.' using errcode = '22023';
      end if;
    end loop;
    if v_new->>'customer_id' is distinct from v_old->>'customer_id'
       and coalesce(v_old->>'source_inquiry_id', v_old->>'source_opportunity_id') is not null then
      raise exception 'The contact comes from the lead or opportunity this began with.' using errcode = '22023';
    end if;
  end if;
  if v_new->>'source_inquiry_id' is not null and (v_old is null or v_old->>'source_inquiry_id' is null) and not exists (
    select 1 from public.marketing_inquiries i
     where i.organization_id = new.organization_id and i.id = (v_new->>'source_inquiry_id')::uuid
       and i.status = 'handed_off' and i.customer_id = new.customer_id) then
    raise exception 'Give the lead a contact first; this is for that contact.' using errcode = '22023';
  end if;
  return new;
end $function$;
create trigger opportunity_origin before insert or update of source_inquiry_id, customer_id on public.opportunities
  for each row execute function app.origin_stays_true();
create trigger work_item_origin before insert or update of source_inquiry_id, source_opportunity_id, customer_id on public.work_items
  for each row execute function app.origin_stays_true();
create trigger subscription_origin before update of source_opportunity_id, customer_id on public.subscriptions
  for each row execute function app.origin_stays_true();

-- 5. Creating a job or a subscription from one ------------------------------------------------
-- The contact comes from the origin, never from the caller. Creation itself stays with the
-- commands that own it, with their events, checklist, pricing and feature rules.

create function public.create_work_from_origin(
  p_organization_id uuid, p_opportunity_id uuid, p_inquiry_id uuid, p_title text, p_status_id uuid, p_location_id uuid,
  p_resource_ids uuid[], p_asset_id uuid, p_custom jsonb, p_item_id uuid default null, p_quantity integer default 1)
returns uuid language plpgsql security definer set search_path to '' as $function$
declare v_customer uuid; v_work uuid;
begin
  if (select auth.uid()) is null or p_organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(p_organization_id, 'work_item.create') then
    raise exception 'You cannot add work items here.' using errcode = '42501';
  end if;
  if num_nonnulls(p_opportunity_id, p_inquiry_id) <> 1 then
    raise exception 'A job starts from one lead or one opportunity.' using errcode = '22023';
  end if;
  if p_opportunity_id is not null then
    select o.customer_id into v_customer from public.opportunities o where o.organization_id = p_organization_id and o.id = p_opportunity_id for share;
  else
    perform app.require_lead_access(p_organization_id);
    select i.customer_id into v_customer from public.marketing_inquiries i
     where i.organization_id = p_organization_id and i.id = p_inquiry_id and i.status = 'handed_off' for share;
  end if;
  if v_customer is null then
    raise exception 'That lead or opportunity is no longer here, or the lead has no contact yet.' using errcode = '22023';
  end if;
  if p_item_id is null then
    v_work := public.create_work_item(p_organization_id, p_title, p_status_id, v_customer, p_location_id, p_resource_ids, p_asset_id, p_custom);
  else
    v_work := public.create_work_from_service(p_organization_id, p_title, p_status_id, v_customer, p_location_id, p_resource_ids, p_asset_id, p_custom, p_item_id, p_quantity);
  end if;
  update public.work_items set source_opportunity_id = p_opportunity_id, source_inquiry_id = p_inquiry_id
   where organization_id = p_organization_id and id = v_work;
  return v_work;
end $function$;
revoke all on function public.create_work_from_origin(uuid, uuid, uuid, text, uuid, uuid, uuid[], uuid, jsonb, uuid, integer) from public, anon;
grant execute on function public.create_work_from_origin(uuid, uuid, uuid, text, uuid, uuid, uuid[], uuid, jsonb, uuid, integer) to authenticated;

create function public.create_subscription_from_opportunity(
  p_organization_id uuid, p_opportunity_id uuid, p_item_id uuid, p_currency text, p_billing_interval text, p_starts_on date,
  p_ends_on date default null, p_quantity integer default 1, p_agreed_amount_minor bigint default null, p_note text default '')
returns uuid language plpgsql security definer set search_path to '' as $function$
declare v_customer uuid; v_subscription uuid;
begin
  perform app.require_subscription_manager(p_organization_id);
  select o.customer_id into v_customer from public.opportunities o where o.organization_id = p_organization_id and o.id = p_opportunity_id for share;
  if v_customer is null then raise exception 'That opportunity is no longer here.' using errcode = '22023'; end if;
  v_subscription := public.create_subscription(p_organization_id, v_customer, p_item_id, p_currency, p_billing_interval, p_starts_on, p_ends_on, p_quantity, p_agreed_amount_minor, p_note);
  update public.subscriptions set source_opportunity_id = p_opportunity_id where organization_id = p_organization_id and id = v_subscription;
  return v_subscription;
end $function$;
revoke all on function public.create_subscription_from_opportunity(uuid, uuid, uuid, text, text, date, date, integer, bigint, text) from public, anon;
grant execute on function public.create_subscription_from_opportunity(uuid, uuid, uuid, text, text, date, date, integer, bigint, text) to authenticated;

create or replace view public.opportunity_worklist with (security_invoker = true) as
 SELECT o.id,
    o.organization_id,
    o.customer_id,
    o.title,
    o.stage_id,
    o.amount_minor,
    o.currency,
    o.owner_membership_id,
    o.expected_close_on,
    o.created_at,
    o.created_by,
    f.id AS next_follow_up_id,
    f.title AS next_follow_up_title,
    f.due_at AS next_follow_up_due_at,
    (EXISTS ( SELECT 1
           FROM public.crm_tasks future
          WHERE ((future.organization_id = o.organization_id) AND (future.opportunity_id = o.id) AND (future.status = 'open'::text) AND (future.due_at >= now())))) AS has_future_follow_up,
    o.source_inquiry_id
   FROM (public.opportunities o
     LEFT JOIN LATERAL ( SELECT crm_tasks.id,
            crm_tasks.title,
            crm_tasks.due_at
           FROM public.crm_tasks
          WHERE ((crm_tasks.organization_id = o.organization_id) AND (crm_tasks.opportunity_id = o.id) AND (crm_tasks.status = 'open'::text))
          ORDER BY crm_tasks.due_at, crm_tasks.id
         LIMIT 1) f ON (true));

-- 6. Reading leads ----------------------------------------------------------------------------

-- Who a response is from, read from its own answers so nobody retypes them: the first email and
-- phone questions, and the short questions that ask for a person's name. Never stored.
create function app.lead_person(p_definition jsonb, p_answers jsonb)
returns jsonb language sql immutable set search_path to '' as $function$
  select jsonb_build_object(
    'name', (select nullif(left(btrim(string_agg(btrim(p_answers->>(f->>'id')), ' ' order by n)), 200), '')
               from jsonb_array_elements(p_definition->'fields') with ordinality x(f, n)
              where f->>'type' = 'short_text' and f->>'label' ~* '\m(name|nom|prénom|prenom)\M'
                and f->>'label' !~* '(company|business|organi[sz]ation|entreprise|compagnie)'),
    'email', (select nullif(btrim(p_answers->>(f->>'id')), '') from jsonb_array_elements(p_definition->'fields') with ordinality x(f, n)
               where f->>'type' = 'email' and nullif(btrim(p_answers->>(f->>'id')), '') is not null order by n limit 1),
    'phone', (select nullif(btrim(p_answers->>(f->>'id')), '') from jsonb_array_elements(p_definition->'fields') with ordinality x(f, n)
               where f->>'type' = 'phone' and nullif(btrim(p_answers->>(f->>'id')), '') is not null order by n limit 1))
$function$;

create function public.read_leads(p_organization_id uuid, p_filters jsonb default '{}')
returns jsonb language plpgsql stable security definer set search_path to '' as $function$
declare
  v_id uuid := nullif(p_filters->>'id', '')::uuid;
  v_zone text; v_from timestamptz; v_until timestamptz; v_result jsonb;
  v_search text := replace(replace(replace(btrim(coalesce(p_filters->>'q', '')), '\', ''), '%', ''), '_', '');
  v_page integer := greatest(1, least(100000, coalesce(nullif(p_filters->>'page', '')::integer, 1)));
begin
  perform app.require_lead_access(p_organization_id);
  select o.timezone into v_zone from public.organizations o where o.id = p_organization_id;
  v_from := nullif(p_filters->>'from', '')::date::timestamp at time zone v_zone;
  v_until := (nullif(p_filters->>'to', '')::date + 1)::timestamp at time zone v_zone;
  with leads as (
    select i.*, c.name as contact_name, s.answers, r.definition, app.lead_person(r.definition, s.answers) as person
      from public.marketing_inquiries i
      join public.form_submissions s on s.organization_id = i.organization_id and s.id = i.submission_id
      join public.form_revisions r on r.organization_id = s.organization_id and r.form_id = s.form_id and r.id = s.form_revision_id
      left join public.contacts c on c.organization_id = i.organization_id and c.id = i.customer_id
     where i.organization_id = p_organization_id
       and (v_id is null or i.id = v_id)
       and case coalesce(p_filters->>'status', '') when '' then true when 'waiting' then i.status in ('new', 'in_review') else i.status = p_filters->>'status' end
       and (nullif(p_filters->>'campaign', '') is null or i.campaign_id = (p_filters->>'campaign')::uuid)
       and (coalesce(p_filters->>'attributed', '') <> 'true' or i.campaign_id is not null)
       and (v_from is null or (case when p_filters->>'handoff' = 'true' then i.handed_off_at else i.occurred_at end) >= v_from)
       and (v_until is null or (case when p_filters->>'handoff' = 'true' then i.handed_off_at else i.occurred_at end) < v_until)
  ), found as (
    select * from leads l where v_search = ''
       or concat_ws(' ', l.person->>'name', l.person->>'email', l.person->>'phone', l.contact_name, l.form_name_at_capture, l.campaign_name_at_capture) ilike '%' || v_search || '%'
  ), page as (
    select * from found order by occurred_at desc, id limit 50 offset (v_page - 1) * 50
  )
  select jsonb_build_object(
    'total', (select count(*) from found),
    'leads', coalesce((select jsonb_agg(jsonb_build_object(
      'id', p.id, 'status', p.status, 'person', p.person, 'contactId', p.customer_id, 'contactName', p.contact_name,
      'formId', p.form_id, 'formName', p.form_name_at_capture, 'submissionId', p.submission_id,
      'campaignId', p.campaign_id, 'campaignName', p.campaign_name_at_capture,
      'source', p.source, 'context', p.source_context - 'campaign_token', 'occurredAt', p.occurred_at)
      || case when v_id is null then '{}'::jsonb else jsonb_build_object(
        'answers', p.answers, 'definition', p.definition,
        'opportunities', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'title', o.title) order by o.created_at)
          from public.opportunities o where o.organization_id = p.organization_id and o.source_inquiry_id = p.id), '[]'::jsonb),
        'jobs', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'title', w.title) order by w.created_at)
          from public.work_items w where w.organization_id = p.organization_id and w.source_inquiry_id = p.id), '[]'::jsonb)) end
      order by p.occurred_at desc, p.id) from page p), '[]'::jsonb)
  ) into v_result;
  return v_result;
end $function$;
revoke all on function public.read_leads(uuid, jsonb) from public, anon;
grant execute on function public.read_leads(uuid, jsonb) to authenticated;
revoke all on function app.lead_person(jsonb, jsonb) from public, anon, authenticated;
revoke all on function app.form_follows_its_template() from public, anon, authenticated;
revoke all on function app.origin_stays_true() from public, anon, authenticated;
