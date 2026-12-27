-- Websites for clients, and private links to show a version to somebody (owner decision, 2026-12-26).
--
-- A client's website is another website of the business that builds it, with a customer on it. It is
-- edited, versioned and previewed like the business's own, and is never public from here: a hostname,
-- a sitemap, an assistant or a campaign only ever reads a published website, and this one cannot have
-- one. It goes live from the client's own account, where it is handed over as a version.
--
-- A link shows one version to whoever holds it, with no account, and takes their answer.

-- 1. One website of the business's own, and one for each customer.
alter table public.public_sites add column customer_id uuid;
-- Who the website speaks for. The business's own website reads its public profile and Branding instead.
alter table public.public_sites add column identity jsonb;
alter table public.public_sites add constraint public_sites_customer_same_org
  foreign key (organization_id, customer_id) references public.contacts(organization_id, id);
alter table public.public_sites add constraint public_sites_client_identity check (
  (customer_id is null and identity is null)
  or (customer_id is not null and coalesce(jsonb_typeof(identity) = 'object' and jsonb_typeof(identity -> 'displayName') = 'string', false)));
alter table public.public_sites add constraint public_sites_client_is_not_public
  check (customer_id is null or current_published_revision_id is null);
alter table public.public_sites drop constraint public_sites_organization_id_key;
create unique index public_sites_one_of_its_own on public.public_sites (organization_id) where customer_id is null;
create unique index public_sites_one_per_customer on public.public_sites (organization_id, customer_id) where customer_id is not null;

-- 2. Private links. Reached only through the functions below. The link is kept readable, like a portal
-- invitation, because the person who sent it has to be able to find it again.
create table public.public_site_shares (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  site_id uuid not null,
  revision_id uuid not null,
  token text not null unique check (length(token) >= 32),
  recipient text check (recipient is null or length(btrim(recipient)) between 1 and 200),
  created_at timestamptz not null default now(),
  created_by uuid not null references auth.users(id),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_viewed_at timestamptz,
  response text check (response in ('approved', 'changes_requested')),
  response_note text check (response_note is null or length(response_note) <= 2000),
  responded_name text check (responded_name is null or length(btrim(responded_name)) between 1 and 200),
  responded_at timestamptz,
  -- Every answer given, oldest first: the person answering has no account an event could name.
  answers jsonb not null default '[]'::jsonb check (jsonb_typeof(answers) = 'array' and jsonb_array_length(answers) <= 50),
  primary key (organization_id, id),
  constraint public_site_shares_revision_in_site foreign key (organization_id, site_id, revision_id)
    references public.public_site_revisions(organization_id, site_id, id) on delete cascade,
  constraint public_site_shares_answer_is_whole check ((response is null) = (responded_at is null) and (response is not null or (response_note is null and responded_name is null)))
);
create index public_site_shares_by_site on public.public_site_shares (organization_id, site_id, created_at desc);
create index public_site_shares_created_by on public.public_site_shares (created_by);
alter table public.public_site_shares enable row level security;
alter table public.public_site_shares force row level security;
revoke all on public.public_site_shares from public, anon, authenticated;

-- 3. The functions that assumed one website for each business.
CREATE OR REPLACE FUNCTION app.bootstrap_gold_public_site(p_organization_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_site uuid; v_revision uuid; v_published uuid;
begin
  if not exists (select 1 from public.organizations where id = p_organization_id) then
    raise exception 'the GOLD organization does not exist' using errcode = '23503';
  end if;

  insert into public.public_sites (organization_id, created_by) values (p_organization_id, null)
  on conflict (organization_id) where customer_id is null do update set default_locale = public.public_sites.default_locale
  returning id, current_published_revision_id into v_site, v_published;

  if v_published is null then
    insert into public.public_site_revisions (
      organization_id, site_id, revision_number, status, pages, navigation, created_source, submitted_at, published_at
    ) values (
      p_organization_id, v_site,
      coalesce((select max(revision_number) from public.public_site_revisions where organization_id = p_organization_id and site_id = v_site), 0) + 1,
      'published',
      jsonb_build_array(jsonb_build_object(
        'id', gen_random_uuid(), 'name', 'Home', 'slug', '', 'isHome', true,
        'seoTitle', 'GildOps | AI, automation and business software',
        'seoDescription', 'Websites, online booking, workflow automation and connected sales and operations software, set up with you. Use one product or several.',
        'sections', app.with_section_ids(app.default_gold_homepage_sections()))),
      '[]'::jsonb, 'migration', now(), now()
    ) returning id into v_revision;
    update public.public_sites set current_published_revision_id = v_revision
     where organization_id = p_organization_id and id = v_site;
  end if;

  update public.platform_settings set gold_public_organization_id = p_organization_id, gold_public_site_id = v_site
   where singleton;
  return v_site;
end;
$function$;

CREATE OR REPLACE FUNCTION app.public_site_snapshot(p_organization_id uuid, p_revision_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'siteId', r.site_id, 'organizationId', r.organization_id, 'revisionId', r.id,
    'revisionNumber', r.revision_number, 'status', r.status,
    'pages', r.pages, 'navigation', r.navigation,
    'forms', app.website_form_projections(r.organization_id, r.pages),
    'profile', case when s.customer_id is not null then s.identity - 'accent' else jsonb_build_object('displayName', coalesce(op.display_name, o.name), 'tagline', op.tagline,
      'intro', op.intro, 'contactEmail', op.contact_email, 'contactPhone', op.contact_phone, 'address', op.address) end,
    'brand', case when s.customer_id is not null then jsonb_build_object('accent', s.identity -> 'accent', 'headingFont', 'sans', 'bodyFont', 'sans', 'logoPath', null)
      else jsonb_build_object('accent', b.accent, 'headingFont', coalesce(b.heading_font, 'sans'),
      'bodyFont', coalesce(b.body_font, 'sans'), 'logoPath', b.logo_path) end)
    || case when r.frame is not null then jsonb_build_object('frame', r.frame) else '{}'::jsonb end
  from public.public_site_revisions r
  join public.public_sites s on s.organization_id = r.organization_id and s.id = r.site_id
  join public.organizations o on o.id = r.organization_id
  left join public.organization_profiles op on op.organization_id = o.id
  left join public.brand_settings b on b.organization_id = o.id
  where r.organization_id = p_organization_id and r.id = p_revision_id;
$function$;

CREATE OR REPLACE FUNCTION app.service_artifact_summaries(p_tenant uuid)
 RETURNS TABLE(kind text, id uuid, label text, artifact_status text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select 'website',s.id,'Website',case when s.current_published_revision_id is null then 'Unpublished' else 'Published' end
  from public.public_sites s where s.organization_id=p_tenant and s.customer_id is null and p_tenant in(select app.current_tenant_ids()) and app.has_capability(p_tenant,'organization.manage')
  union all
  select 'form',f.id,f.name,case when f.archived_at is not null then 'Archived' when f.current_published_revision_id is null then 'Unpublished' else 'Published' end
  from public.forms f where f.organization_id=p_tenant and p_tenant in(select app.current_tenant_ids()) and app.has_capability(p_tenant,'organization.manage')
  union all
  select 'ai_deployment',d.id,d.display_name,case when d.enabled then 'Enabled configuration · runtime not verified' else 'Disabled configuration' end
  from public.ai_assistant_deployments d where d.organization_id=p_tenant and p_tenant in(select app.current_tenant_ids()) and app.has_capability(p_tenant,'organization.manage')
  union all
  select 'automation',a.id,a.name,case when a.enabled then 'Enabled' else 'Disabled' end
  from public.automation_rules a where a.organization_id=p_tenant and p_tenant in(select app.current_tenant_ids()) and app.module_enabled(p_tenant,'automations')
  union all
  select 'portal',p.id,'Customer portal',case when p.published_revision_id is null then 'Unpublished' else 'Published' end
  from public.portal_definitions p where p.organization_id=p_tenant and p_tenant in(select app.current_tenant_ids()) and app.has_capability(p_tenant,'organization.manage');
$function$;

drop function public.public_site_editor_state(uuid);
CREATE OR REPLACE FUNCTION public.public_site_editor_state(p_organization_id uuid, p_site_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_result jsonb;
begin
  perform app.require_public_site_editor(p_organization_id);
  select jsonb_build_object(
    'siteId', s.id,
    'client', case when s.customer_id is null then null else s.identity || jsonb_build_object('customerId', s.customer_id) end,
    'experience', app.public_site_experience(s.organization_id, s.id),
    'published', (select app.public_site_revision_json(r) from public.public_site_revisions r
                   where r.organization_id = s.organization_id and r.site_id = s.id and r.id = s.current_published_revision_id),
    'working', (select app.public_site_revision_json(r) from public.public_site_revisions r
                 where r.organization_id = s.organization_id and r.site_id = s.id and r.status in ('draft', 'in_review')),
    'history', coalesce((select jsonb_agg(jsonb_build_object(
        'id', h.id, 'number', h.revision_number, 'status', h.status, 'createdAt', h.created_at,
        'createdSource', h.created_source, 'publishedAt', h.published_at, 'archivedAt', h.archived_at,
        'discardedAt', h.discarded_at, 'updatedAt', h.updated_at, 'name', h.name,
        'savedBy', (select m.display_name from public.memberships m where m.organization_id = h.organization_id and m.user_id = h.created_by limit 1),
        'copiedFromRevisionNumber', (select c.revision_number from public.public_site_revisions c
                                      where c.organization_id = h.organization_id and c.site_id = h.site_id and c.id = h.copied_from_revision_id))
        order by h.revision_number desc)
      from public.public_site_revisions h where h.organization_id = s.organization_id and h.site_id = s.id), '[]'::jsonb),
    'shares', coalesce((select jsonb_agg(jsonb_build_object(
        'id', l.id, 'token', l.token, 'revisionId', l.revision_id, 'recipient', l.recipient, 'createdAt', l.created_at,
        'expiresAt', l.expires_at, 'viewedAt', l.last_viewed_at, 'response', l.response, 'note', l.response_note,
        'respondedName', l.responded_name, 'respondedAt', l.responded_at, 'answers', l.answers,
        'number', (select v.revision_number from public.public_site_revisions v
                    where v.organization_id = l.organization_id and v.site_id = l.site_id and v.id = l.revision_id))
        order by l.created_at desc)
      from public.public_site_shares l
      where l.organization_id = s.organization_id and l.site_id = s.id and l.revoked_at is null), '[]'::jsonb)
  ) into v_result
  from public.public_sites s where s.organization_id = p_organization_id
     and case when p_site_id is null then s.customer_id is null else s.id = p_site_id end;
  return v_result;
end;
$function$;
revoke all on function public.public_site_editor_state(uuid, uuid) from public, anon;
grant execute on function public.public_site_editor_state(uuid, uuid) to authenticated;

drop function public.create_public_site(uuid, text);
CREATE OR REPLACE FUNCTION public.create_public_site(p_organization_id uuid, p_template_key text DEFAULT NULL::text, p_customer_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid; v_site uuid; v_revision uuid; v_name text; v_description text;
  v_pages jsonb; v_navigation jsonb; v_content jsonb; v_identity jsonb;
begin
  if p_customer_id is null then v_actor := app.require_public_site_manager(p_organization_id);
  else v_actor := app.require_public_site_editor(p_organization_id); end if;
  if p_customer_id is not null then
    if not app.has_capability(p_organization_id, 'customer.read') then raise exception 'insufficient privilege' using errcode = '42501'; end if;
    select jsonb_build_object('displayName', btrim(c.name), 'tagline', null, 'intro', null, 'contactEmail', c.email, 'contactPhone', c.phone, 'address', null, 'accent', null)
      into v_identity from public.contacts c where c.organization_id = p_organization_id and c.id = p_customer_id and c.archived_at is null;
    if v_identity is null then raise exception 'that customer is not in this organization' using errcode = 'GD001'; end if;
    if exists (select 1 from public.public_sites where organization_id = p_organization_id and customer_id = p_customer_id) then
      raise exception 'this customer already has a website here' using errcode = 'GD001';
    end if;
  elsif exists (select 1 from public.public_sites where organization_id = p_organization_id and customer_id is null) then
    raise exception 'this organization already has a website' using errcode = 'GD001';
  end if;

  select left(coalesce(nullif(btrim(op.display_name), ''), o.name), 70),
         left(coalesce(nullif(btrim(op.tagline), ''), nullif(btrim(op.display_name), ''), o.name), 180)
    into v_name, v_description
    from public.organizations o left join public.organization_profiles op on op.organization_id = o.id
   where o.id = p_organization_id;
  if v_identity is not null then v_name := left(v_identity ->> 'displayName', 70); v_description := left(v_identity ->> 'displayName', 180); end if;

  if p_template_key is null then
    v_pages := jsonb_build_array(jsonb_build_object(
      'id', gen_random_uuid(), 'name', 'Home', 'slug', '', 'isHome', true,
      'seoTitle', v_name, 'seoDescription', v_description, 'sections', '[]'::jsonb));
    v_navigation := '[]'::jsonb;
  else
    select t.pages, t.navigation into v_pages, v_navigation from public.public_site_templates t where t.key = p_template_key;
    if v_pages is null then raise exception 'that template does not exist' using errcode = 'GD001'; end if;
    v_content := app.rekey_site_content(v_pages, v_navigation);
    -- The business's own name heads its pages; the starter's wording stays where it is wording.
    v_pages := (select jsonb_agg(p.value || jsonb_build_object('seoTitle', left(
        case when (p.value ->> 'isHome')::boolean then v_name else (p.value ->> 'name') || ' | ' || v_name end, 70))
        order by p.ordinality) from jsonb_array_elements(v_content -> 'pages') with ordinality p);
    v_navigation := v_content -> 'navigation';
  end if;

  insert into public.public_sites (organization_id, created_by, customer_id, identity)
  values (p_organization_id, v_actor, p_customer_id, v_identity) returning id into v_site;
  insert into public.public_site_revisions (organization_id, site_id, revision_number, status, pages, navigation, created_source, created_by)
  values (p_organization_id, v_site, 1, 'draft', v_pages, v_navigation, 'account', v_actor) returning id into v_revision;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'public_site_revision', v_revision, 'public_site.created',
          jsonb_build_object('template_key', p_template_key) || case when p_customer_id is null then '{}'::jsonb else jsonb_build_object('customer_id', p_customer_id) end);
  return v_revision;
end;
$function$;
revoke all on function public.create_public_site(uuid, text, uuid) from public, anon;
grant execute on function public.create_public_site(uuid, text, uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.create_public_site_draft(p_organization_id uuid, p_from_revision_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid; v_site uuid; v_published uuid; v_source public.public_site_revisions;
  v_revision uuid; v_number integer; v_untouched boolean;
begin
  v_actor := app.require_public_site_editor(p_organization_id);
  select s.id, s.current_published_revision_id into v_site, v_published
    from public.public_sites s where s.organization_id = p_organization_id
     and case when p_from_revision_id is null then s.customer_id is null
              else s.id = (select f.site_id from public.public_site_revisions f where f.organization_id = p_organization_id and f.id = p_from_revision_id) end
     for update;
  if v_site is null then raise exception 'no public website is configured for this organization' using errcode = 'GD001'; end if;

  select id, status = 'draft' and updated_at is null and copied_from_revision_id is not null into v_revision, v_untouched
    from public.public_site_revisions
   where organization_id = p_organization_id and site_id = v_site and status in ('draft', 'in_review');
  if v_revision is not null then
    if p_from_revision_id is null or p_from_revision_id = v_revision then return v_revision; end if;
  end if;

  select r.* into v_source from public.public_site_revisions r
   where r.organization_id = p_organization_id and r.site_id = v_site
     and r.id = coalesce(p_from_revision_id, v_published);
  if v_source.id is null then raise exception 'there is no revision to start from' using errcode = 'GD001'; end if;

  -- A copy nobody saved into holds nothing of its own, so the next one opened takes its place.
  if v_untouched and v_source.id is distinct from v_published then
    update public.public_site_revisions set pages = v_source.pages, navigation = v_source.navigation, frame = v_source.frame,
           base_revision_id = v_published, copied_from_revision_id = v_source.id, created_by = v_actor
     where organization_id = p_organization_id and id = v_revision;
    return v_revision;
  end if;

  -- The version being worked on stays in history, as it was last saved.
  update public.public_site_revisions set status = 'saved'
   where organization_id = p_organization_id and site_id = v_site and id = v_revision;
  -- Going back to the live version needs no copy: with nothing newer, the live one is what is edited.
  if p_from_revision_id is not null and v_source.id = v_published then return v_published; end if;

  select coalesce(max(revision_number), 0) + 1 into v_number from public.public_site_revisions
   where organization_id = p_organization_id and site_id = v_site;
  insert into public.public_site_revisions (
    organization_id, site_id, revision_number, status, pages, navigation, frame, created_source, created_by,
    base_revision_id, copied_from_revision_id)
  values (p_organization_id, v_site, v_number, 'draft', v_source.pages, v_source.navigation, v_source.frame, 'account', v_actor,
    v_published, v_source.id)
  returning id into v_revision;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'public_site_revision', v_revision,
          case when v_source.id is distinct from v_published then 'public_site.restored' else 'public_site.draft_created' end,
          jsonb_build_object('revision_number', v_number, 'copied_from', v_source.id,
                             'copied_from_number', v_source.revision_number, 'base_revision_id', v_published));
  return v_revision;
end;
$function$;

CREATE OR REPLACE FUNCTION public.publish_public_site_revision(p_organization_id uuid, p_revision_id uuid, p_replace_newer boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actor uuid; v_revision public.public_site_revisions; v_previous uuid; v_previous_number integer; v_stale boolean;
begin
  v_actor := app.require_public_site_manager(p_organization_id);
  select r.* into v_revision from public.public_site_revisions r
   where r.organization_id = p_organization_id and r.id = p_revision_id and r.status in ('draft', 'in_review') for update;
  if v_revision.id is null then raise exception 'only the newest version can be published' using errcode = 'GD001'; end if;
  if exists (select 1 from public.public_sites s where s.organization_id = p_organization_id and s.id = v_revision.site_id and s.customer_id is not null) then
    raise exception 'a client''s website goes live from the client''s own account' using errcode = 'GD001';
  end if;
  select current_published_revision_id into v_previous from public.public_sites
   where organization_id = p_organization_id and id = v_revision.site_id for update;
  v_stale := app.public_site_draft_is_stale(v_revision);
  if v_stale and not coalesce(p_replace_newer, false) then
    select revision_number into v_previous_number from public.public_site_revisions
     where organization_id = p_organization_id and id = v_previous;
    raise exception 'version % was started before version % was published; publishing it would replace newer content',
      v_revision.revision_number, v_previous_number using errcode = 'GD002';
  end if;
  if v_previous is not null then
    update public.public_site_revisions set status = 'archived', archived_at = now()
     where organization_id = p_organization_id and site_id = v_revision.site_id and id = v_previous and status = 'published';
  end if;
  update public.public_site_revisions set status = 'published', published_at = now(), published_by = v_actor,
         submitted_at = coalesce(submitted_at, now()), submitted_by = coalesce(submitted_by, v_actor)
   where organization_id = p_organization_id and site_id = v_revision.site_id and id = p_revision_id;
  update public.public_sites set current_published_revision_id = p_revision_id
   where organization_id = p_organization_id and id = v_revision.site_id;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'public_site_revision', p_revision_id, 'public_site.published',
          jsonb_build_object('previous_revision_id', v_previous, 'base_revision_id', v_revision.base_revision_id,
                             'replaced_newer', v_stale));
end;
$function$;

CREATE OR REPLACE FUNCTION public.home_studio_summary(p_organization_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb;
begin
  perform app.require_public_site_manager(p_organization_id);
  with working as (
    select r.id,r.status,r.revision_number,r.created_at,s.id as site_id,s.identity->>'displayName' as client from public.public_site_revisions r
    join public.public_sites s on s.organization_id=r.organization_id and s.id=r.site_id
    where r.organization_id=p_organization_id and r.status in ('draft','in_review')
  ), drafts as (
    select r.id,r.form_id,r.created_at,f.name from public.form_revisions r
    join public.forms f on f.organization_id=r.organization_id and f.id=r.form_id
    where r.organization_id=p_organization_id and r.status='draft' and f.archived_at is null
  ), changes as (
    -- What somebody asked to change, until a version saved after they asked.
    select l.id,l.site_id,l.responded_at,coalesce(l.responded_name,l.recipient) as name,s.identity->>'displayName' as client from public.public_site_shares l
    join public.public_sites s on s.organization_id=l.organization_id and s.id=l.site_id
    where l.organization_id=p_organization_id and l.response='changes_requested' and l.revoked_at is null and not exists (
      select 1 from public.public_site_revisions n where n.organization_id=l.organization_id and n.site_id=l.site_id and coalesce(n.updated_at,n.created_at)>l.responded_at)
  ), published as (
    select r.id,r.revision_number,r.published_at from public.public_sites s
    join public.public_site_revisions r on r.organization_id=s.organization_id and r.id=s.current_published_revision_id
    where s.organization_id=p_organization_id and r.status='published'
  )
  select jsonb_build_object(
    'workingTotal',(select count(*) from working),
    'draftTotal',(select count(*) from drafts),
    'working',coalesce((select jsonb_agg(x order by x.created_at desc,x.id) from (select * from working order by created_at desc,id limit 5) x),'[]'::jsonb),
    'drafts',coalesce((select jsonb_agg(x order by x.created_at desc,x.id) from (select * from drafts order by created_at desc,id limit 5) x),'[]'::jsonb),
    'changes',coalesce((select jsonb_agg(x order by x.responded_at desc,x.id) from (select * from changes order by responded_at desc,id limit 5) x),'[]'::jsonb),
    'published',coalesce((select jsonb_agg(x order by x.published_at desc,x.id) from (select * from published order by published_at desc,id limit 5) x),'[]'::jsonb)
  ) into result;
  return result;
end $function$;

-- A contact with a website keeps it: the contact is archived, not deleted.
CREATE OR REPLACE FUNCTION app.contact_retained_records(p_organization_id uuid, p_contact_id uuid)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select array_remove(array[
    case when exists (select 1 from public.opportunities x where x.organization_id = p_organization_id
                        and (x.customer_id = p_contact_id or x.primary_person_id = p_contact_id)) then 'opportunities' end,
    case when exists (select 1 from public.crm_tasks x where x.organization_id = p_organization_id and x.customer_id = p_contact_id) then 'tasks' end,
    case when exists (select 1 from public.calls x where x.organization_id = p_organization_id and x.customer_id = p_contact_id) then 'calls' end,
    case when exists (select 1 from public.conversations x where x.organization_id = p_organization_id and x.customer_id = p_contact_id)
           or exists (select 1 from public.communication_threads x where x.organization_id = p_organization_id and x.customer_id = p_contact_id) then 'conversations' end,
    case when exists (select 1 from public.invoices x where x.organization_id = p_organization_id and x.customer_id = p_contact_id)
           or exists (select 1 from public.subscriptions x where x.organization_id = p_organization_id and x.customer_id = p_contact_id)
           or exists (select 1 from public.expense_attributions x where x.organization_id = p_organization_id and x.contact_id = p_contact_id)
           or exists (select 1 from public.customer_commercial_proposals x where x.organization_id = p_organization_id and x.customer_id = p_contact_id)
           or exists (select 1 from public.customer_proposal_invites x where x.organization_id = p_organization_id and x.customer_id = p_contact_id)
           or exists (select 1 from public.customer_proposal_handoffs x where x.organization_id = p_organization_id and x.customer_id = p_contact_id) then 'finance' end,
    case when exists (select 1 from public.work_items x where x.organization_id = p_organization_id and x.customer_id = p_contact_id)
           or exists (select 1 from public.assets x where x.organization_id = p_organization_id and x.customer_id = p_contact_id) then 'work' end,
    case when exists (select 1 from public.support_cases x where x.organization_id = p_organization_id and x.customer_id = p_contact_id) then 'support' end,
    case when exists (select 1 from public.service_engagements x where x.organization_id = p_organization_id and x.customer_id = p_contact_id)
           or exists (select 1 from public.public_sites x where x.organization_id = p_organization_id and x.customer_id = p_contact_id)
           or exists (select 1 from public.client_tenant_relationships x where x.organization_id = p_organization_id and x.customer_id = p_contact_id)
           or exists (select 1 from public.customer_notification_settings x where x.organization_id = p_organization_id and x.customer_id = p_contact_id)
           or exists (select 1 from public.customer_notification_recipients x where x.organization_id = p_organization_id and x.customer_id = p_contact_id)
           or exists (select 1 from app.notification_jobs x where x.organization_id = p_organization_id and x.customer_id = p_contact_id)
           or exists (select 1 from app.notification_challenges x where x.organization_id = p_organization_id and x.customer_id = p_contact_id) then 'services' end,
    case when exists (select 1 from public.external_actors x where x.organization_id = p_organization_id and x.customer_id = p_contact_id)
           or exists (select 1 from public.customer_portal_invites x where x.organization_id = p_organization_id and x.customer_id = p_contact_id) then 'portal' end,
    case when exists (select 1 from public.marketing_inquiries x where x.organization_id = p_organization_id and x.customer_id = p_contact_id)
           or exists (select 1 from public.form_submissions x where x.organization_id = p_organization_id and x.customer_id = p_contact_id) then 'forms' end,
    case when exists (select 1 from public.customer_discovery_snapshots x where x.organization_id = p_organization_id and x.customer_id = p_contact_id) then 'discovery' end,
    case when exists (select 1 from public.document_links x where x.organization_id = p_organization_id and x.customer_id = p_contact_id) then 'documents' end,
    case when exists (select 1 from public.contact_affiliations x where x.organization_id = p_organization_id
                        and (x.person_id = p_contact_id or x.company_id = p_contact_id)) then 'affiliations' end,
    case when exists (select 1 from public.report_definitions x where x.organization_id = p_organization_id and x.customer_id = p_contact_id) then 'reports' end
  ]::text[], null);
$function$;

-- 4. The websites a business is building for its customers, newest work first.
create function public.client_websites(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_public_site_editor(p_organization_id);
  return coalesce((select jsonb_agg(jsonb_build_object(
      'siteId', s.id, 'customerId', s.customer_id, 'name', s.identity ->> 'displayName',
      'versionId', r.id, 'versionNumber', r.revision_number, 'status', r.status, 'savedAt', coalesce(r.updated_at, r.created_at),
      'response', l.response, 'respondedAt', l.responded_at, 'answeredVersionNumber', l.revision_number)
      order by coalesce(r.updated_at, r.created_at) desc, s.id)
    from public.public_sites s
    left join lateral (select * from public.public_site_revisions v where v.organization_id = s.organization_id and v.site_id = s.id
                        order by v.revision_number desc limit 1) r on true
    left join lateral (select h.response, h.responded_at, v.revision_number from public.public_site_shares h
                         join public.public_site_revisions v on v.organization_id = h.organization_id and v.site_id = h.site_id and v.id = h.revision_id
                        where h.organization_id = s.organization_id and h.site_id = s.id and h.revoked_at is null and h.response is not null
                        order by h.responded_at desc limit 1) l on true
   where s.organization_id = p_organization_id and s.customer_id is not null), '[]'::jsonb);
end $$;

create function public.save_client_website_details(p_organization_id uuid, p_site_id uuid, p_details jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid; v_identity jsonb; v_key text; v_value text; v_limit integer;
begin
  v_actor := app.require_public_site_editor(p_organization_id);
  v_identity := '{}'::jsonb;
  for v_key, v_limit in select * from (values ('displayName', 200), ('tagline', 200), ('intro', 2000), ('contactEmail', 200), ('contactPhone', 50), ('address', 500), ('accent', 7)) k(name, most) loop
    v_value := nullif(btrim(coalesce(p_details ->> v_key, '')), '');
    if length(v_value) > v_limit then raise exception '% is too long', v_key using errcode = '22023'; end if;
    v_identity := v_identity || jsonb_build_object(v_key, v_value);
  end loop;
  if v_identity ->> 'displayName' is null then raise exception 'the website needs a business name' using errcode = '22023'; end if;
  if v_identity ->> 'accent' !~ '^#[0-9a-f]{6}$' then raise exception 'the colour is not a hex colour' using errcode = '22023'; end if;
  update public.public_sites set identity = v_identity where organization_id = p_organization_id and id = p_site_id and customer_id is not null;
  if not found then raise exception 'that client website is not in this organization' using errcode = 'GD001'; end if;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'public_site', p_site_id, 'public_site.details_saved', '{}'::jsonb);
end $$;

-- 5. Links.
create function public.create_public_site_share(p_organization_id uuid, p_revision_id uuid, p_recipient text default null, p_days integer default 30)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_actor uuid; v_site uuid; v_id uuid;
begin
  v_actor := app.require_public_site_editor(p_organization_id);
  if p_days is null or p_days not between 1 and 90 then raise exception 'a link lasts between 1 and 90 days' using errcode = '22023'; end if;
  select site_id into v_site from public.public_site_revisions where organization_id = p_organization_id and id = p_revision_id;
  if v_site is null then raise exception 'that version is not in this organization' using errcode = 'GD001'; end if;
  insert into public.public_site_shares (organization_id, site_id, revision_id, token, recipient, created_by, expires_at)
  values (p_organization_id, v_site, p_revision_id, replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
          nullif(btrim(coalesce(p_recipient, '')), ''), v_actor, now() + make_interval(days => p_days))
  returning id into v_id;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'public_site_revision', p_revision_id, 'public_site.shared', jsonb_build_object('share_id', v_id, 'days', p_days));
  return v_id;
end $$;

-- The same link, showing another version. Their answer was about the one before it, so it is asked again.
create function public.point_public_site_share(p_organization_id uuid, p_share_id uuid, p_revision_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid; v_previous uuid;
begin
  v_actor := app.require_public_site_editor(p_organization_id);
  select l.revision_id into v_previous from public.public_site_shares l
    join public.public_site_revisions r on r.organization_id = l.organization_id and r.site_id = l.site_id and r.id = p_revision_id
   where l.organization_id = p_organization_id and l.id = p_share_id and l.revoked_at is null for update of l;
  if v_previous is null then raise exception 'that link has ended' using errcode = 'GD001'; end if;
  if v_previous = p_revision_id then return; end if;
  update public.public_site_shares set revision_id = p_revision_id, last_viewed_at = null, response = null, response_note = null, responded_name = null, responded_at = null,
         expires_at = greatest(expires_at, now() + interval '30 days')
   where organization_id = p_organization_id and id = p_share_id;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'public_site_revision', p_revision_id, 'public_site.share_updated', jsonb_build_object('share_id', p_share_id, 'previous_revision_id', v_previous));
end $$;

create function public.revoke_public_site_share(p_organization_id uuid, p_share_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid; v_revision uuid;
begin
  v_actor := app.require_public_site_editor(p_organization_id);
  update public.public_site_shares set revoked_at = now() where organization_id = p_organization_id and id = p_share_id and revoked_at is null returning revision_id into v_revision;
  if v_revision is null then raise exception 'that link has ended' using errcode = 'GD001'; end if;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'public_site_revision', v_revision, 'public_site.share_revoked', jsonb_build_object('share_id', p_share_id));
end $$;

create function public.shared_public_site(p_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.public_site_shares;
begin
  select * into v from public.public_site_shares where token = p_token and revoked_at is null and expires_at > now();
  if v.id is null then return null; end if;
  -- Someone in the business opening its own link has not read it for the person it was sent to.
  if v.organization_id not in (select app.current_tenant_ids()) then
    update public.public_site_shares set last_viewed_at = now() where organization_id = v.organization_id and id = v.id;
  end if;
  return jsonb_build_object(
    'site', app.public_site_snapshot(v.organization_id, v.revision_id),
    'experience', app.public_site_experience(v.organization_id, v.site_id),
    'from', (select coalesce(op.display_name, o.name) from public.organizations o left join public.organization_profiles op on op.organization_id = o.id where o.id = v.organization_id),
    'recipient', v.recipient, 'response', v.response, 'note', v.response_note, 'respondedName', v.responded_name, 'respondedAt', v.responded_at);
end $$;

-- An answer can be changed for as long as the link works; each one is kept.
create function public.answer_public_site_share(p_token text, p_revision_id uuid, p_response text, p_name text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.public_site_shares; v_name text := nullif(btrim(coalesce(p_name, '')), ''); v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into v from public.public_site_shares where token = p_token and revoked_at is null and expires_at > now() for update;
  if v.id is null then raise exception 'this link has ended' using errcode = 'GD001'; end if;
  if v.revision_id <> p_revision_id then raise exception 'a newer version is here now: reload the page to see it' using errcode = 'GD001'; end if;
  if p_response is null or p_response not in ('approved', 'changes_requested') then raise exception 'that answer is not one of the choices' using errcode = '22023'; end if;
  if v_name is null or length(v_name) > 200 then raise exception 'add your name' using errcode = '22023'; end if;
  if length(v_note) > 2000 then raise exception 'keep the note under 2,000 characters' using errcode = '22023'; end if;
  if p_response = 'changes_requested' and v_note is null then raise exception 'say what should change' using errcode = '22023'; end if;
  if jsonb_array_length(v.answers) >= 50 then raise exception 'this link has had too many answers: ask for a new one' using errcode = 'GD001'; end if;
  update public.public_site_shares set response = p_response, response_note = v_note, responded_name = v_name, responded_at = now(),
         last_viewed_at = coalesce(last_viewed_at, now()),
         answers = answers || jsonb_build_object('number', (select r.revision_number from public.public_site_revisions r
                     where r.organization_id = v.organization_id and r.site_id = v.site_id and r.id = v.revision_id),
                   'response', p_response, 'note', v_note, 'name', v_name, 'at', now())
   where organization_id = v.organization_id and id = v.id;
end $$;

-- 6. Handing a client's website over: the version becomes the newest one of the website in the client's
-- own account, where they publish it. Whoever hands it over must be able to edit both.
create function public.hand_over_client_website(p_organization_id uuid, p_revision_id uuid, p_to_organization_id uuid, p_without_approval boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_actor uuid; v_from public.public_site_revisions; v_site public.public_sites; v_id uuid; v_number integer; v_by text;
begin
  v_actor := app.require_public_site_editor(p_organization_id);
  select r.* into v_from from public.public_site_revisions r join public.public_sites s on s.organization_id = r.organization_id and s.id = r.site_id
   where r.organization_id = p_organization_id and r.id = p_revision_id and s.customer_id is not null;
  if v_from.id is null then raise exception 'that client website is not in this organization' using errcode = 'GD001'; end if;
  if p_to_organization_id is null or p_to_organization_id = p_organization_id then raise exception 'choose the client''s own account' using errcode = '22023'; end if;
  perform app.require_public_site_editor(p_to_organization_id);
  if not coalesce(p_without_approval, false) and not exists (
    select 1 from public.public_site_shares l where l.organization_id = p_organization_id and l.site_id = v_from.site_id
       and l.revision_id = v_from.id and l.response = 'approved') then
    raise exception 'the client has not approved version %', v_from.revision_number using errcode = 'GD002';
  end if;
  if jsonb_path_exists(v_from.pages, '$[*].sections[*] ? (@.kind == "form")') then
    raise exception 'this website shows one of your forms, which the client''s account does not have: remove the form section first, and add their form there' using errcode = 'GD001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('public_site:' || p_to_organization_id::text, 0));
  select * into v_site from public.public_sites where organization_id = p_to_organization_id and customer_id is null for update;
  if v_site.id is null then
    perform app.require_public_site_manager(p_to_organization_id);
    insert into public.public_sites (organization_id, created_by) values (p_to_organization_id, v_actor) returning * into v_site;
  end if;
  update public.public_site_revisions set status = 'saved' where organization_id = p_to_organization_id and site_id = v_site.id and status in ('draft', 'in_review');
  select coalesce(max(revision_number), 0) + 1 into v_number from public.public_site_revisions where organization_id = p_to_organization_id and site_id = v_site.id;
  select coalesce(op.display_name, o.name) into v_by from public.organizations o left join public.organization_profiles op on op.organization_id = o.id where o.id = p_organization_id;
  insert into public.public_site_revisions (organization_id, site_id, revision_number, status, pages, navigation, created_source, created_by, updated_at, base_revision_id, name)
  values (p_to_organization_id, v_site.id, v_number, 'draft', v_from.pages, v_from.navigation, 'account', v_actor, now(), v_site.current_published_revision_id, left('From ' || v_by, 80))
  returning id into v_id;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'public_site_revision', v_from.id, 'public_site.handed_over', jsonb_build_object('revision_number', v_from.revision_number)),
         (p_to_organization_id, v_actor, 'public_site_revision', v_id, 'public_site.received', jsonb_build_object('revision_number', v_number));
  return v_id;
end $$;

do $$
declare f text;
begin
  foreach f in array array['client_websites(uuid)', 'save_client_website_details(uuid,uuid,jsonb)', 'create_public_site_share(uuid,uuid,text,integer)',
    'point_public_site_share(uuid,uuid,uuid)', 'revoke_public_site_share(uuid,uuid)', 'hand_over_client_website(uuid,uuid,uuid,boolean)'] loop
    execute format('revoke all on function public.%s from public, anon; grant execute on function public.%s to authenticated', f, f);
  end loop;
  foreach f in array array['shared_public_site(text)', 'answer_public_site_share(text,uuid,text,text,text)'] loop
    execute format('revoke all on function public.%s from public; grant execute on function public.%s to anon, authenticated', f, f);
  end loop;
end $$;
