-- A website keeps every version (owner decision, 2026-12-26).
--
-- Saving no longer writes over the last save: it adds a version, and the one before it stays, read-only,
-- as `saved`. Opening an earlier version copies it forward as the newest one, whatever is being worked
-- on, because nothing is lost by it. A version can be named, and history says who saved it.
--
-- Review follows permission. Someone who may publish (`organization.manage`, as before) publishes the
-- version they are looking at. `website.edit` is new: it edits, previews and sends a version for
-- review, and cannot publish.

-- 1. The permission. Every role that already managed the website holds it too, so nobody loses
-- anything and a role with everything still has everything.
create function pg_temp.add_website_edit() returns void
language plpgsql as $$
declare v_constraint text; v_known text[];
begin
  select pg_get_constraintdef(oid) into v_constraint from pg_constraint
    where conrelid = 'public.roles'::regclass and conname = 'roles_capabilities_known';
  select array_agg(distinct m[1]) into v_known from regexp_matches(v_constraint, '''([^'']+)''::text', 'g') m;
  alter table public.roles drop constraint roles_capabilities_known;
  execute format('alter table public.roles add constraint roles_capabilities_known check (capabilities <@ array[%s]::text[])',
    (select string_agg(quote_literal(c), ',' order by c) from (select unnest(v_known) union select 'website.edit') k(c)));
  -- Only additions, so no business can be left without someone who manages roles.
  alter table public.roles disable trigger roles_capabilities_update_guard;
  update public.roles set capabilities = capabilities || array['website.edit']
    where 'organization.manage' = any(capabilities) and not 'website.edit' = any(capabilities);
  alter table public.roles enable trigger roles_capabilities_update_guard;
end $$;
select pg_temp.add_website_edit();
drop function pg_temp.add_website_edit();

-- Template and draft-setup roles gain it by the same rule.
create function pg_temp.with_website_edit(p_role jsonb) returns jsonb
language sql immutable as $$
  select case when coalesce(p_role->'capabilities' ? 'organization.manage', false) and not p_role->'capabilities' ? 'website.edit'
    then jsonb_set(p_role, '{capabilities}', (p_role->'capabilities') || '["website.edit"]'::jsonb) else p_role end;
$$;
update public.industry_templates t
   set shape = jsonb_set(t.shape, '{roles}', (select jsonb_agg(pg_temp.with_website_edit(r) order by position)
       from jsonb_array_elements(t.shape->'roles') with ordinality as e(r, position)))
 where jsonb_typeof(t.shape->'roles') = 'array' and jsonb_array_length(t.shape->'roles') > 0;
update public.configuration_proposals p
   set shape = jsonb_set(p.shape, '{roles}', (select jsonb_agg(pg_temp.with_website_edit(r) order by position)
       from jsonb_array_elements(p.shape->'roles') with ordinality as e(r, position)))
 where p.outcome in ('draft', 'failed') and jsonb_typeof(p.shape->'roles') = 'array' and jsonb_array_length(p.shape->'roles') > 0;
drop function pg_temp.with_website_edit(jsonb);

create function app.require_public_site_editor(p_organization_id uuid)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null or p_organization_id not in (select app.current_tenant_ids())
     or not (app.has_capability(p_organization_id, 'organization.manage') or app.has_capability(p_organization_id, 'website.edit')) then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  return v_actor;
end $$;
revoke all on function app.require_public_site_editor(uuid) from public, anon, authenticated, service_role;

-- 2. A version that was saved over, and a name for one worth finding again.
alter table public.public_site_revisions
  add column name text check (name is null or length(btrim(name)) between 1 and 80);
alter table public.public_site_revisions drop constraint public_site_revisions_status_known;
alter table public.public_site_revisions add constraint public_site_revisions_status_known
  check (status in ('draft', 'in_review', 'saved', 'published', 'archived', 'discarded'));
alter table public.public_site_revisions drop constraint public_site_revisions_lifecycle;
alter table public.public_site_revisions add constraint public_site_revisions_lifecycle check (
  (status = 'draft' and submitted_at is null and published_at is null and discarded_at is null)
  or (status = 'in_review' and submitted_at is not null and published_at is null and discarded_at is null)
  or (status = 'saved' and published_at is null and discarded_at is null)
  or (status = 'published' and submitted_at is not null and published_at is not null and discarded_at is null)
  or (status = 'archived' and published_at is not null and archived_at is not null and discarded_at is null)
  or (status = 'discarded' and published_at is null and discarded_at is not null and discarded_by is not null));

-- A saved-over version is as fixed as a published one; only its name may change.
CREATE OR REPLACE FUNCTION app.guard_public_site_revision()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_problem text;
begin
  if tg_op = 'INSERT' or new.pages is distinct from old.pages or new.navigation is distinct from old.navigation then
    v_problem := app.public_site_content_problem(new.pages, new.navigation);
    if v_problem is not null then
      raise exception 'the website does not match the supported vocabulary: %', v_problem using errcode = '23514';
    end if;
    if exists (
      select 1 from jsonb_path_query(new.pages, '$[*].sections[*] ? (@.kind == "form").formId') ref
       where not exists (
         select 1 from public.forms f
          where f.organization_id = new.organization_id and f.id = (ref #>> '{}')::uuid and f.archived_at is null)
    ) then
      raise exception 'the website names a form that does not exist in this organization' using errcode = '23503';
    end if;
    -- One main heading per page: a composition that opens the page takes the place of its hero.
    if exists (
      select 1 from jsonb_array_elements(new.pages) p
      cross join lateral (
        select count(*) filter (where s ->> 'kind' = 'composition' and jsonb_path_exists(s,
                 '$.document.fragments[*].content ? (@.component == "intro" && @.level == 1)')) as openings,
               count(*) filter (where s ->> 'kind' = 'hero') as heroes
          from jsonb_array_elements(p -> 'sections') s) c
       where c.openings > 0 and c.openings + c.heroes > 1
    ) then
      raise exception 'a page has more than one main heading' using errcode = '23514';
    end if;
    if jsonb_path_exists(new.pages, '$[*].sections[*] ? (@.kind == "connected")')
       and app.public_site_experience(new.organization_id, new.site_id) <> 'gildops_marketing' then
      raise exception 'connected sections are available on GildOps'' own website only' using errcode = '23514';
    end if;
    if (jsonb_path_exists(new.pages, '$[*].sections[*] ? (@.kind == "offerings" || @.kind == "live" || @.pageActions == true)')
        or jsonb_path_exists(new.pages, '$[*] ? (@.complete == true)'))
       and app.public_site_experience(new.organization_id, new.site_id) <> 'gildops_marketing' then
      raise exception 'products, working parts and built-in pages are available on GildOps'' own website only' using errcode = '23514';
    end if;
    if jsonb_path_exists(new.pages, '$[*].sections[*] ? (@.kind == "composition")') then
      if app.public_site_experience(new.organization_id, new.site_id) <> 'gildops_marketing' then
        raise exception 'compositions are available on GildOps'' own website only' using errcode = '23514';
      end if;
      if exists (
        select 1 from jsonb_path_query(new.pages, '$[*].sections[*] ? (@.kind == "composition").source ? (@ != null)') src
         where not exists (
           select 1 from public.public_composition_template_versions v
            where v.organization_id = new.organization_id and v.template_id = (src ->> 'templateId')::uuid
              and v.version = (src ->> 'version')::integer)
      ) then
        raise exception 'the website names a composition template that does not exist in this organization' using errcode = '23503';
      end if;
    end if;
  end if;

  if new.frame is not null and (tg_op = 'INSERT' or new.frame is distinct from old.frame) then
    v_problem := app.public_site_frame_problem(new.frame);
    if v_problem is not null then
      raise exception 'the website does not match the supported vocabulary: %', v_problem using errcode = '23514';
    end if;
    -- A business's website takes its header from its navigation and its colours from Branding.
    if app.public_site_experience(new.organization_id, new.site_id) <> 'gildops_marketing' then
      raise exception 'a header, footer and colours of its own are available on GildOps'' own website only' using errcode = '23514';
    end if;
  end if;

  if tg_op = 'UPDATE' and old.status in ('saved', 'published', 'archived', 'discarded') and
     (new.pages is distinct from old.pages or new.navigation is distinct from old.navigation or new.frame is distinct from old.frame or
      new.revision_number is distinct from old.revision_number or
      new.created_at is distinct from old.created_at or new.created_by is distinct from old.created_by or
      new.base_revision_id is distinct from old.base_revision_id or
      new.copied_from_revision_id is distinct from old.copied_from_revision_id) then
    raise exception 'a published website revision is immutable' using errcode = '55000';
  end if;
  if tg_op = 'UPDATE' and old.status = 'discarded' and (to_jsonb(new) - 'name') is distinct from (to_jsonb(old) - 'name') then
    raise exception 'a discarded website revision is a fixed record' using errcode = '55000';
  end if;
  return new;
end;
$function$;

-- A draft that is still exactly another version of the same website holds nothing of its own, and
-- would keep Studio opening on it instead of on the live website.
update public.public_site_revisions d set status = 'saved'
 where d.status = 'draft' and exists (
   select 1 from public.public_site_revisions o
    where o.organization_id = d.organization_id and o.site_id = d.site_id and o.id <> d.id
      and o.pages = d.pages and o.navigation = d.navigation and o.frame is not distinct from d.frame);

-- 3. Saving. The version being worked on is kept and a new one takes its place. A version nobody has
-- saved into yet (just started, just opened from history) is written into instead: what it held is
-- still in the version it came from. Saving what is already saved changes nothing. The caller may have
-- opened any version, so two people saving at once leave two versions, not one lost.
drop function public.update_public_site_draft(uuid, uuid, jsonb, jsonb, jsonb);
create function public.update_public_site_draft(p_organization_id uuid, p_revision_id uuid, p_pages jsonb, p_navigation jsonb, p_frame jsonb default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid; v_from public.public_site_revisions; v_working public.public_site_revisions;
  v_frame jsonb; v_id uuid; v_number integer;
begin
  v_actor := app.require_public_site_editor(p_organization_id);
  select r.* into v_from from public.public_site_revisions r where r.organization_id = p_organization_id and r.id = p_revision_id;
  if v_from.id is null then raise exception 'that version is not in this organization' using errcode = 'GD001'; end if;
  perform 1 from public.public_sites s where s.organization_id = p_organization_id and s.id = v_from.site_id for update;
  select r.* into v_working from public.public_site_revisions r
   where r.organization_id = p_organization_id and r.site_id = v_from.site_id and r.status in ('draft', 'in_review') for update;
  v_frame := case when p_frame is null then v_from.frame when p_frame = '{}'::jsonb then null else p_frame end;

  if v_working.id = v_from.id and v_working.status = 'draft' and v_working.updated_at is null then
    update public.public_site_revisions set pages = p_pages, navigation = p_navigation, frame = v_frame, updated_at = now()
     where organization_id = p_organization_id and id = v_working.id;
    v_id := v_working.id; v_number := v_working.revision_number;
  elsif v_from.pages = p_pages and v_from.navigation = p_navigation and v_from.frame is not distinct from v_frame then
    return v_from.id;
  else
    if v_working.id is not null then
      update public.public_site_revisions set status = 'saved' where organization_id = p_organization_id and id = v_working.id;
    end if;
    select max(revision_number) + 1 into v_number from public.public_site_revisions
     where organization_id = p_organization_id and site_id = v_from.site_id;
    insert into public.public_site_revisions (organization_id, site_id, revision_number, status, pages, navigation, frame,
      created_source, created_by, updated_at, base_revision_id, copied_from_revision_id)
    values (p_organization_id, v_from.site_id, v_number, 'draft', p_pages, p_navigation, v_frame, 'account', v_actor, now(),
      -- What was live when this work began, so publishing still says when that has changed since.
      case when v_from.status = 'published' then v_from.id else v_from.base_revision_id end, v_from.id)
    returning id into v_id;
  end if;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'public_site_revision', v_id, 'public_site.draft_updated', jsonb_build_object('revision_number', v_number));
  return v_id;
end $$;
revoke all on function public.update_public_site_draft(uuid, uuid, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.update_public_site_draft(uuid, uuid, jsonb, jsonb, jsonb) to authenticated;

-- 4. Opening an earlier version no longer waits for the current one to be discarded.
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
    from public.public_sites s where s.organization_id = p_organization_id for update;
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

-- 5. Publishing takes the newest version, reviewed or not: who may publish needs nobody's review.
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

-- 6. The rest of what editing needs, for whoever may edit.
CREATE OR REPLACE FUNCTION public.submit_public_site_revision(p_organization_id uuid, p_revision_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actor uuid; v_found uuid;
begin
  v_actor := app.require_public_site_editor(p_organization_id);
  update public.public_site_revisions set status = 'in_review', submitted_at = now(), submitted_by = v_actor
   where organization_id = p_organization_id and id = p_revision_id and status = 'draft' returning id into v_found;
  if v_found is null then raise exception 'only the newest version can be sent for review' using errcode = 'GD001'; end if;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'public_site_revision', p_revision_id, 'public_site.submitted', '{}'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.discard_public_site_draft(p_organization_id uuid, p_revision_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actor uuid; v_revision public.public_site_revisions; v_published uuid; v_stale boolean;
begin
  v_actor := app.require_public_site_editor(p_organization_id);
  select r.* into v_revision from public.public_site_revisions r
   where r.organization_id = p_organization_id and r.id = p_revision_id and r.status in ('draft', 'in_review')
     for update;
  if v_revision.id is null then
    raise exception 'only a working draft in this organization can be discarded' using errcode = 'GD001';
  end if;
  select current_published_revision_id into v_published from public.public_sites
   where organization_id = p_organization_id and id = v_revision.site_id;
  v_stale := app.public_site_draft_is_stale(v_revision);

  update public.public_site_revisions set status = 'discarded', discarded_at = now(), discarded_by = v_actor
   where organization_id = p_organization_id and id = p_revision_id;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'public_site_revision', p_revision_id, 'public_site.draft_discarded',
          jsonb_build_object('revision_number', v_revision.revision_number, 'previous_status', v_revision.status,
                             'base_revision_id', v_revision.base_revision_id, 'published_revision_id', v_published,
                             'was_stale', v_stale));
end;
$function$;

CREATE OR REPLACE FUNCTION public.public_site_preview(p_organization_id uuid, p_revision_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform app.require_public_site_editor(p_organization_id);
  return app.public_site_snapshot(p_organization_id, p_revision_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.public_site_revision_context(p_organization_id uuid, p_revision_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_result jsonb;
begin
  perform app.require_public_site_editor(p_organization_id);
  select jsonb_build_object(
    'experience', app.public_site_experience(r.organization_id, r.site_id),
    'revisionId', r.id, 'number', r.revision_number, 'status', r.status, 'createdSource', r.created_source,
    'stale', app.public_site_draft_is_stale(r),
    'publishedRevisionId', s.current_published_revision_id,
    'publishedRevisionNumber', (select p.revision_number from public.public_site_revisions p
                                 where p.organization_id = s.organization_id and p.id = s.current_published_revision_id))
    into v_result
    from public.public_site_revisions r
    join public.public_sites s on s.organization_id = r.organization_id and s.id = r.site_id
   where r.organization_id = p_organization_id and r.id = p_revision_id;
  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_composition_templates(p_organization_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform app.require_public_site_editor(p_organization_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'version', t.latest_version, 'updatedAt', t.updated_at)
                     order by t.updated_at desc, t.id)
      from public.public_composition_templates t
     where t.organization_id = p_organization_id), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.composition_template_document(p_organization_id uuid, p_template_id uuid, p_version integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_document jsonb;
begin
  perform app.require_public_site_editor(p_organization_id);
  select v.document into v_document from public.public_composition_template_versions v
   where v.organization_id = p_organization_id and v.template_id = p_template_id and v.version = p_version;
  if v_document is null then raise exception 'that template version is not in this organization' using errcode = 'GD001'; end if;
  return v_document;
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_composition_template(p_organization_id uuid, p_template_id uuid, p_name text, p_document jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actor uuid; v_id uuid; v_version integer;
begin
  v_actor := app.require_public_site_editor(p_organization_id);
  if p_name is null or length(btrim(p_name)) not between 1 and 80 then
    raise exception 'a template needs a name of up to 80 characters' using errcode = '22023';
  end if;
  if (select count(*) from public.public_composition_templates where organization_id = p_organization_id) >= 200
     and p_template_id is null then
    raise exception 'a business keeps at most 200 composition templates' using errcode = '54000';
  end if;
  if p_template_id is null then
    insert into public.public_composition_templates (organization_id, name, latest_version, created_by)
    values (p_organization_id, btrim(p_name), 1, v_actor) returning id, latest_version into v_id, v_version;
  else
    update public.public_composition_templates set latest_version = latest_version + 1, name = btrim(p_name), updated_at = now()
     where organization_id = p_organization_id and id = p_template_id
    returning id, latest_version into v_id, v_version;
    if v_id is null then raise exception 'that template is not in this organization' using errcode = 'GD001'; end if;
  end if;
  insert into public.public_composition_template_versions (organization_id, template_id, version, document, created_by)
  values (p_organization_id, v_id, v_version, p_document, v_actor);
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'public_composition_template', v_id, 'public_composition_template.version_saved',
          jsonb_build_object('version', v_version));
  return jsonb_build_object('templateId', v_id, 'version', v_version);
end;
$function$;

CREATE OR REPLACE FUNCTION public.public_site_editor_state(p_organization_id uuid)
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
      from public.public_site_revisions h where h.organization_id = s.organization_id and h.site_id = s.id), '[]'::jsonb)
  ) into v_result
  from public.public_sites s where s.organization_id = p_organization_id;
  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION app.public_site_revision_json(r public_site_revisions)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', r.id, 'number', r.revision_number, 'name', r.name, 'status', r.status,
    'pages', r.pages, 'navigation', r.navigation, 'createdAt', r.created_at, 'createdSource', r.created_source,
    'updatedAt', r.updated_at, 'submittedAt', r.submitted_at, 'publishedAt', r.published_at,
    'baseRevisionId', r.base_revision_id,
    'baseRevisionNumber', (select b.revision_number from public.public_site_revisions b
                            where b.organization_id = r.organization_id and b.site_id = r.site_id and b.id = r.base_revision_id),
    'copiedFromRevisionId', r.copied_from_revision_id,
    'copiedFromRevisionNumber', (select c.revision_number from public.public_site_revisions c
                                  where c.organization_id = r.organization_id and c.site_id = r.site_id and c.id = r.copied_from_revision_id),
    'stale', app.public_site_draft_is_stale(r))
    || case when app.public_site_experience(r.organization_id, r.site_id) = 'gildops_marketing' then jsonb_build_object('frame', r.frame) else '{}'::jsonb end;
$function$;

-- A page can hold a form, so whoever edits it may see which forms there are to choose from.
CREATE OR REPLACE FUNCTION public.list_forms(p_organization_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform app.require_public_site_editor(p_organization_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', f.id, 'name', f.name, 'slug', f.slug, 'publicKey', f.public_key,
      'archived', f.archived_at is not null,
      'publishedRevisionNumber', pub.revision_number,
      'publishedAt', pub.published_at,
      'hasDraft', exists (select 1 from public.form_revisions d
                           where d.organization_id = f.organization_id and d.form_id = f.id and d.status = 'draft'),
      'submissionCount', (select count(*) from public.form_submissions s
                           where s.organization_id = f.organization_id and s.form_id = f.id),
      'lastSubmittedAt', (select max(s.submitted_at) from public.form_submissions s
                           where s.organization_id = f.organization_id and s.form_id = f.id),
      'updatedAt', f.updated_at,
      'placements', app.form_placements(f.organization_id, f.id)
    ) order by f.archived_at is not null, f.updated_at desc)
    from public.forms f
    left join public.form_revisions pub on pub.organization_id = f.organization_id
      and pub.form_id = f.id and pub.id = f.current_published_revision_id
    where f.organization_id = p_organization_id
  ), '[]'::jsonb);
end;
$function$;

create function public.name_public_site_version(p_organization_id uuid, p_revision_id uuid, p_name text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid; v_name text := nullif(btrim(coalesce(p_name, '')), ''); v_found uuid;
begin
  v_actor := app.require_public_site_editor(p_organization_id);
  if length(v_name) > 80 then raise exception 'a version name is at most 80 characters' using errcode = '22023'; end if;
  update public.public_site_revisions set name = v_name
   where organization_id = p_organization_id and id = p_revision_id returning id into v_found;
  if v_found is null then raise exception 'that version is not in this organization' using errcode = 'GD001'; end if;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'public_site_revision', p_revision_id, 'public_site.version_named', jsonb_build_object('name', v_name));
end $$;
revoke all on function public.name_public_site_version(uuid, uuid, text) from public, anon;
grant execute on function public.name_public_site_version(uuid, uuid, text) to authenticated;
