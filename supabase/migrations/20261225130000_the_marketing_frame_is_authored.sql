-- What surrounds every page of GildOps' own website (its header, footer and colours) becomes part
-- of a revision: drafted, previewed, published and restored with the pages. The application holds a
-- complete built-in frame, and `frame` stores only what was changed from it. Null, as every
-- existing revision is, means unchanged, so nothing public changes when this is applied.
--
-- Safe in either order with the application: a projection carries `frame` only when a revision has
-- one, and a save that does not name it leaves the stored one as it is. A business's website has no
-- frame of its own. The Zod schema in lib/domain/public-site/schema.ts states the same rules.

alter table public.public_site_revisions add column frame jsonb
  check (frame is null or (jsonb_typeof(frame) = 'object' and pg_column_size(frame) < 32768));
comment on column public.public_site_revisions.frame is
  'What this revision changed in the built-in header, footer and colours; null when nothing.';

-- Why a frame cannot be stored, or null.
create function app.public_site_frame_problem(p_frame jsonb)
returns text language plpgsql immutable set search_path = '' as $fn$
declare v_part jsonb; v_scheme text; v_entry record;
begin
  if jsonb_typeof(p_frame) <> 'object' or not app.jsonb_has_only_keys(p_frame, array['header','footer','theme']) or p_frame = '{}'::jsonb then
    return 'the frame does not match the supported fields';
  end if;
  if p_frame ? 'header' then
    v_part := p_frame -> 'header';
    if not coalesce(jsonb_typeof(v_part) = 'object' and app.jsonb_has_only_keys(v_part, array['products','links','action']) and v_part <> '{}'::jsonb
        and (not (v_part ? 'products') or v_part -> 'products' = 'false'::jsonb)
        and (not (v_part ? 'action') or (jsonb_typeof(v_part -> 'action') = 'object' and app.public_link_is_valid(v_part -> 'action')))
        and (not (v_part ? 'links') or app.public_frame_links_ok(v_part -> 'links', 0, 8)), false) then
      return 'the header does not match the supported fields';
    end if;
  end if;
  if p_frame ? 'footer' then
    v_part := p_frame -> 'footer';
    if not coalesce(jsonb_typeof(v_part) = 'object' and app.jsonb_has_only_keys(v_part, array['columns'])
        and jsonb_typeof(v_part -> 'columns') = 'array', false) then
      return 'the footer does not match the supported fields';
    end if;
    if jsonb_array_length(v_part -> 'columns') > 4 or exists (
      select 1 from jsonb_array_elements(v_part -> 'columns') c
       where not coalesce(jsonb_typeof(c) = 'object' and app.jsonb_has_only_keys(c, array['heading','links'])
         and app.public_text_ok(c, 'heading', 1, 40) and app.public_frame_links_ok(c -> 'links', 1, 12), false)) then
      return 'a footer column does not match the supported fields';
    end if;
  end if;
  if p_frame ? 'theme' then
    v_part := p_frame -> 'theme';
    if not coalesce(jsonb_typeof(v_part) = 'object' and app.jsonb_has_only_keys(v_part, array['light','dark','gold','footer']) and v_part <> '{}'::jsonb, false) then
      return 'the colours do not match the supported fields';
    end if;
    foreach v_scheme in array array['light','dark'] loop
      if v_part ? v_scheme and not coalesce(jsonb_typeof(v_part -> v_scheme) = 'object' and v_part -> v_scheme <> '{}'::jsonb
          and app.jsonb_has_only_keys(v_part -> v_scheme, array['page','text','panel','band','quiet','detail']), false) then
        return 'the colours do not match the supported fields';
      end if;
    end loop;
    for v_entry in
      select e.value from jsonb_each(v_part) e where e.key in ('gold','footer')
      union all select e.value from jsonb_each(coalesce(v_part -> 'light', '{}'::jsonb)) e
      union all select e.value from jsonb_each(coalesce(v_part -> 'dark', '{}'::jsonb)) e
    loop
      if jsonb_typeof(v_entry.value) <> 'string' or (v_entry.value #>> '{}') !~ '^#[0-9a-f]{6}$' then return 'a colour is a hex value'; end if;
    end loop;
  end if;
  return null;
end;
$fn$;

create function app.public_frame_links_ok(p_links jsonb, p_min integer, p_max integer)
returns boolean language plpgsql immutable set search_path = '' as $fn$
begin
  if p_links is null or jsonb_typeof(p_links) <> 'array' then return false; end if;
  return jsonb_array_length(p_links) between p_min and p_max and not exists (
    select 1 from jsonb_array_elements(p_links) l where not coalesce(jsonb_typeof(l) = 'object' and app.public_link_is_valid(l), false));
end;
$fn$;

revoke all on function app.public_site_frame_problem(jsonb), app.public_frame_links_ok(jsonb, integer, integer) from public, anon, authenticated;

-- As before (20261225110000), and a frame is checked, kept to GildOps' site and immutable once published.
create or replace function app.guard_public_site_revision()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $fn$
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

  if tg_op = 'UPDATE' and old.status in ('published', 'archived', 'discarded') and
     (new.pages is distinct from old.pages or new.navigation is distinct from old.navigation or new.frame is distinct from old.frame or
      new.revision_number is distinct from old.revision_number or
      new.created_at is distinct from old.created_at or new.created_by is distinct from old.created_by or
      new.base_revision_id is distinct from old.base_revision_id or
      new.copied_from_revision_id is distinct from old.copied_from_revision_id) then
    raise exception 'a published website revision is immutable' using errcode = '55000';
  end if;
  if tg_op = 'UPDATE' and old.status = 'discarded' and new is distinct from old then
    raise exception 'a discarded website revision is a fixed record' using errcode = '55000';
  end if;
  return new;
end;
$fn$;

-- As before, and a new or restored draft starts from its source's frame.
create or replace function public.create_public_site_draft(p_organization_id uuid, p_from_revision_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $fn$
declare
  v_actor uuid; v_site uuid; v_published uuid; v_source public.public_site_revisions;
  v_revision uuid; v_number integer;
begin
  v_actor := app.require_public_site_manager(p_organization_id);
  select s.id, s.current_published_revision_id into v_site, v_published
    from public.public_sites s where s.organization_id = p_organization_id for update;
  if v_site is null then raise exception 'no public website is configured for this organization' using errcode = 'GD001'; end if;

  select id into v_revision from public.public_site_revisions
   where organization_id = p_organization_id and site_id = v_site and status in ('draft', 'in_review');
  if v_revision is not null then
    if p_from_revision_id is not null then
      raise exception 'this website already has a working draft: discard it before restoring another revision' using errcode = 'GD001';
    end if;
    return v_revision;
  end if;

  select r.* into v_source from public.public_site_revisions r
   where r.organization_id = p_organization_id and r.site_id = v_site
     and r.id = coalesce(p_from_revision_id, v_published);
  if v_source.id is null then raise exception 'there is no revision to start from' using errcode = 'GD001'; end if;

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
$fn$;

-- A save may name the frame: an empty one returns it to the built-in one, none leaves it alone.
drop function public.update_public_site_draft(uuid, uuid, jsonb, jsonb);
create function public.update_public_site_draft(p_organization_id uuid, p_revision_id uuid, p_pages jsonb, p_navigation jsonb, p_frame jsonb default null)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $fn$
declare v_actor uuid; v_found uuid;
begin
  v_actor := app.require_public_site_manager(p_organization_id);
  update public.public_site_revisions set pages = p_pages, navigation = p_navigation,
      frame = case when p_frame is null then frame when p_frame = '{}'::jsonb then null else p_frame end, updated_at = now()
   where organization_id = p_organization_id and id = p_revision_id and status = 'draft'
  returning id into v_found;
  if v_found is null then raise exception 'only a draft in this organization can be edited' using errcode = 'GD001'; end if;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'public_site_revision', p_revision_id, 'public_site.draft_updated', '{}'::jsonb);
end;
$fn$;
revoke all on function public.update_public_site_draft(uuid, uuid, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.update_public_site_draft(uuid, uuid, jsonb, jsonb, jsonb) to authenticated;

-- The editor is told of a frame, even an unchanged one, only where there is one to change.
create or replace function app.public_site_revision_json(r public_site_revisions)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $fn$
  select jsonb_build_object('id', r.id, 'number', r.revision_number, 'status', r.status,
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
$fn$;

create or replace function app.public_site_snapshot(p_organization_id uuid, p_revision_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $fn$
  select jsonb_build_object(
    'siteId', r.site_id, 'organizationId', r.organization_id, 'revisionId', r.id,
    'revisionNumber', r.revision_number, 'status', r.status,
    'pages', r.pages, 'navigation', r.navigation,
    'forms', app.website_form_projections(r.organization_id, r.pages),
    'profile', jsonb_build_object('displayName', coalesce(op.display_name, o.name), 'tagline', op.tagline,
      'intro', op.intro, 'contactEmail', op.contact_email, 'contactPhone', op.contact_phone, 'address', op.address),
    'brand', jsonb_build_object('accent', b.accent, 'headingFont', coalesce(b.heading_font, 'sans'),
      'bodyFont', coalesce(b.body_font, 'sans'), 'logoPath', b.logo_path))
    || case when r.frame is not null then jsonb_build_object('frame', r.frame) else '{}'::jsonb end
  from public.public_site_revisions r
  join public.organizations o on o.id = r.organization_id
  left join public.organization_profiles op on op.organization_id = o.id
  left join public.brand_settings b on b.organization_id = o.id
  where r.organization_id = p_organization_id and r.id = p_revision_id;
$fn$;

create or replace function public.published_gold_homepage()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $fn$
  select jsonb_build_object(
    'siteId', snap ->> 'siteId', 'organizationId', snap ->> 'organizationId', 'pageId', home ->> 'id',
    'revisionId', snap ->> 'revisionId', 'revisionNumber', (snap ->> 'revisionNumber')::integer,
    'seoTitle', home ->> 'seoTitle', 'seoDescription', home ->> 'seoDescription', 'sections', home -> 'sections',
    'forms', snap -> 'forms', 'profile', snap -> 'profile', 'brand', snap -> 'brand')
    || case when home ? 'presentation' then jsonb_build_object('presentation', home -> 'presentation') else '{}'::jsonb end
    || case when snap ? 'frame' then jsonb_build_object('frame', snap -> 'frame') else '{}'::jsonb end
  from public.platform_settings ps
  join public.public_sites s on s.organization_id = ps.gold_public_organization_id and s.id = ps.gold_public_site_id
  cross join lateral (select app.public_site_snapshot(s.organization_id, s.current_published_revision_id) as snap) x
  cross join lateral (select h.value as home from jsonb_array_elements(x.snap -> 'pages') h
                       where (h.value ->> 'isHome')::boolean limit 1) y
  where ps.singleton and s.current_published_revision_id is not null;
$fn$;

create or replace function public.published_gold_page(p_slug text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $fn$
  select jsonb_build_object(
    'siteId', snap ->> 'siteId', 'organizationId', snap ->> 'organizationId', 'pageId', page ->> 'id',
    'revisionId', snap ->> 'revisionId', 'revisionNumber', (snap ->> 'revisionNumber')::integer,
    'seoTitle', page ->> 'seoTitle', 'seoDescription', page ->> 'seoDescription', 'sections', page -> 'sections',
    'forms', snap -> 'forms', 'profile', snap -> 'profile', 'brand', snap -> 'brand')
    || case when page ? 'presentation' then jsonb_build_object('presentation', page -> 'presentation') else '{}'::jsonb end
    || case when snap ? 'frame' then jsonb_build_object('frame', snap -> 'frame') else '{}'::jsonb end
  from public.platform_settings ps
  join public.public_sites s on s.organization_id = ps.gold_public_organization_id and s.id = ps.gold_public_site_id
  cross join lateral (select app.public_site_snapshot(s.organization_id, s.current_published_revision_id) as snap) x
  cross join lateral (select h.value as page from jsonb_array_elements(x.snap -> 'pages') h
                       where not (h.value ->> 'isHome')::boolean and h.value ->> 'slug' = p_slug limit 1) y
  -- The paths GildOps' routes serve from the website (`features/marketing-site/pages.tsx`).
  where ps.singleton and s.current_published_revision_id is not null and p_slug = any (array['dialer']);
$fn$;
