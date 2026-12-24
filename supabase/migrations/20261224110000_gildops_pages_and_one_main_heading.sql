-- GildOps' own pages beyond the homepage, and two rules the first composition release left open.
--
-- 1. An `intro` in a visual document may ask for the hosting page's own actions (`pageActions`).
--    A product page's actions come from its catalogue availability, never from the document; the
--    document can only say where they go. Its own actions stay links inside the site.
-- 2. A page has one main heading. A composition whose words open the page (an `intro` at level 1)
--    takes the place of the page's hero: the guard refuses a page with two of them, or with one
--    and a hero section, so a page's heading never has two sources.
-- 3. `published_gold_page(slug)` reads one page of GildOps' published website, for the GildOps
--    routes that draw a page of their own from it (`/dialer`). Only the paths those routes serve
--    are readable here; any other page of GildOps' site stays unpublished at the root, as before.
--    Same projection, same revision rule as `published_gold_homepage`: one published snapshot.

-- ---------------------------------------------------------------------------
-- 1. The page's own actions
-- ---------------------------------------------------------------------------

create or replace function app.visual_content_ok(p_value jsonb)
returns boolean language sql immutable set search_path = '' as $fn$
  select coalesce(case p_value ->> 'component'
    when 'intro' then app.jsonb_has_only_keys(p_value, array['component','label','heading','level','body','actions','pageActions'])
      and (p_value -> 'pageActions' is null or jsonb_typeof(p_value -> 'pageActions') = 'boolean')
      and app.visual_text_ok(p_value -> 'label', 0, 40) and app.visual_text_ok(p_value -> 'heading', 1, 160)
      and (p_value -> 'level') in ('1'::jsonb, '2'::jsonb) and app.visual_text_ok(p_value -> 'body', 0, 600)
      and jsonb_typeof(p_value -> 'actions') = 'array' and jsonb_array_length(p_value -> 'actions') <= 2
      and not exists (select 1 from jsonb_array_elements(p_value -> 'actions') a where not coalesce(app.public_link_is_valid(a), false))
    when 'link' then app.jsonb_has_only_keys(p_value, array['component','title','body','href'])
      and app.visual_text_ok(p_value -> 'title', 1, 120) and app.visual_text_ok(p_value -> 'body', 0, 300)
      and jsonb_typeof(p_value -> 'href') = 'string' and app.public_internal_href_ok(btrim(p_value ->> 'href'))
    when 'text' then app.jsonb_has_only_keys(p_value, array['component','title','body'])
      and app.visual_text_ok(p_value -> 'title', 1, 120) and app.visual_text_ok(p_value -> 'body', 0, 400)
    else false end, false);
$fn$;

-- ---------------------------------------------------------------------------
-- 2. One main heading per page
-- ---------------------------------------------------------------------------

create or replace function app.guard_public_site_revision()
returns trigger language plpgsql set search_path = '' as $fn$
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

  if tg_op = 'UPDATE' and old.status in ('published', 'archived', 'discarded') and
     (new.pages is distinct from old.pages or new.navigation is distinct from old.navigation or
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

-- ---------------------------------------------------------------------------
-- 3. GildOps' served pages
-- ---------------------------------------------------------------------------

create function public.published_gold_page(p_slug text)
returns jsonb language sql stable security definer set search_path = '' as $fn$
  select jsonb_build_object(
    'siteId', snap ->> 'siteId', 'organizationId', snap ->> 'organizationId', 'pageId', page ->> 'id',
    'revisionId', snap ->> 'revisionId', 'revisionNumber', (snap ->> 'revisionNumber')::integer,
    'seoTitle', page ->> 'seoTitle', 'seoDescription', page ->> 'seoDescription', 'sections', page -> 'sections',
    'forms', snap -> 'forms', 'profile', snap -> 'profile', 'brand', snap -> 'brand')
  from public.platform_settings ps
  join public.public_sites s on s.organization_id = ps.gold_public_organization_id and s.id = ps.gold_public_site_id
  cross join lateral (select app.public_site_snapshot(s.organization_id, s.current_published_revision_id) as snap) x
  cross join lateral (select h.value as page from jsonb_array_elements(x.snap -> 'pages') h
                       where not (h.value ->> 'isHome')::boolean and h.value ->> 'slug' = p_slug limit 1) y
  -- The paths GildOps' routes serve from the website (`features/marketing-site/pages.tsx`).
  where ps.singleton and s.current_published_revision_id is not null and p_slug = any (array['dialer']);
$fn$;

revoke all on function public.published_gold_page(text) from public;
grant execute on function public.published_gold_page(text) to anon, authenticated;
