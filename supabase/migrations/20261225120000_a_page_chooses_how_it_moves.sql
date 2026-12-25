-- A website page may choose how it moves: how one section hands over to the next (`flow`), and how
-- its sections arrive (`entrance`), which a section may set for itself (`motion`). All of it is
-- optional and closed. A page that says nothing is exactly the page it was, and no stored revision
-- is touched. Compositions and connected sections already own their motion, so they refuse it.
--
-- The Zod schema in lib/domain/public-site/schema.ts states the same rules.

-- As before (20261225110000), and an ordinary section may say how it arrives.
create or replace function app.public_section_problem(p_item jsonb)
returns text language plpgsql immutable set search_path = '' as $fn$
declare v_kind text; v_problem text;
begin
  if jsonb_typeof(p_item) <> 'object' then return 'a section must be an object'; end if;
  if coalesce(p_item ->> 'id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return 'every section needs an id';
  end if;
  v_kind := p_item ->> 'kind';
  -- How the section arrives, the same choice for every ordinary kind: judged once, then set aside.
  if p_item ? 'motion' then
    if v_kind in ('composition','connected') then return 'that kind of section owns its motion'; end if;
    if not coalesce(jsonb_typeof(p_item -> 'motion') = 'object' and app.jsonb_has_only_keys(p_item -> 'motion', array['entrance'])
        and jsonb_typeof(p_item #> '{motion,entrance}') = 'string'
        and (p_item #>> '{motion,entrance}') in ('none','rise','slide','grow','unfold','wipe'), false) then
      return 'a section arrives in a way that is not supported';
    end if;
    p_item := p_item - 'motion';
  end if;

  if v_kind = 'hero' then
    if not (app.jsonb_has_only_keys(p_item, array['id','kind','variant','eyebrow','heading','body','primaryCta','secondaryCta'])
        and coalesce(p_item ->> 'variant', '') in ('centered','left','preview')
        and app.public_text_ok(p_item,'eyebrow',0,100) and app.public_text_ok(p_item,'heading',1,160)
        and app.public_text_ok(p_item,'body',1,600) and app.public_link_is_valid(p_item -> 'primaryCta')
        and app.public_optional_link_ok(p_item,'secondaryCta')) then
      return 'a hero section does not match the supported fields';
    end if;
  elsif v_kind = 'problem' then
    if not (app.jsonb_has_only_keys(p_item, array['id','kind','heading','paragraphs'])
        and app.public_text_ok(p_item,'heading',1,240) and jsonb_typeof(p_item -> 'paragraphs') = 'array'
        and jsonb_array_length(p_item -> 'paragraphs') between 1 and 4
        and not exists (select 1 from jsonb_array_elements(p_item -> 'paragraphs') q
                         where jsonb_typeof(q) <> 'string' or length(btrim(q #>> '{}')) not between 1 and 600)) then
      return 'a problem section does not match the supported fields';
    end if;
  elsif v_kind = 'content' then
    if not (app.jsonb_has_only_keys(p_item, array['id','kind','eyebrow','heading','paragraphs'])
        and app.public_text_ok(p_item,'eyebrow',0,100) and app.public_text_ok(p_item,'heading',1,240)
        and jsonb_typeof(p_item -> 'paragraphs') = 'array' and jsonb_array_length(p_item -> 'paragraphs') between 1 and 6
        and not exists (select 1 from jsonb_array_elements(p_item -> 'paragraphs') q
                         where jsonb_typeof(q) <> 'string' or length(btrim(q #>> '{}')) not between 1 and 800)) then
      return 'a content section does not match the supported fields';
    end if;
  elsif v_kind = 'capabilities' then
    if not (app.jsonb_has_only_keys(p_item, array['id','kind','variant','eyebrow','heading','body','items'])
        and (not (p_item ? 'variant') or (jsonb_typeof(p_item -> 'variant') = 'string' and p_item ->> 'variant' in ('cards','list')))
        and app.public_text_ok(p_item,'eyebrow',0,100) and app.public_text_ok(p_item,'heading',1,240)
        and app.public_text_ok(p_item,'body',1,600) and app.public_card_items_are_valid(p_item -> 'items', 9)) then
      return 'a capabilities section does not match the supported fields';
    end if;
  elsif v_kind = 'process' then
    if not (app.jsonb_has_only_keys(p_item, array['id','kind','eyebrow','heading','items'])
        and app.public_text_ok(p_item,'eyebrow',0,100) and app.public_text_ok(p_item,'heading',1,240)
        and app.public_process_items_are_valid(p_item -> 'items')) then
      return 'a process section does not match the supported fields';
    end if;
  elsif v_kind = 'trust' then
    if not (app.jsonb_has_only_keys(p_item, array['id','kind','eyebrow','heading','items'])
        and app.public_text_ok(p_item,'eyebrow',0,100) and app.public_text_ok(p_item,'heading',1,240)
        and app.public_text_items_are_valid(p_item -> 'items', 6)) then
      return 'a trust section does not match the supported fields';
    end if;
  elsif v_kind = 'cta' then
    if not (app.jsonb_has_only_keys(p_item, array['id','kind','heading','body','primaryCta','secondaryCta'])
        and app.public_text_ok(p_item,'heading',1,240) and app.public_text_ok(p_item,'body',1,600)
        and app.public_link_is_valid(p_item -> 'primaryCta') and app.public_optional_link_ok(p_item,'secondaryCta')) then
      return 'a closing action section does not match the supported fields';
    end if;
  elsif v_kind = 'form' then
    if not (app.jsonb_has_only_keys(p_item, array['id','kind','heading','body','formId'])
        and app.public_text_ok(p_item,'heading',1,240) and app.public_text_ok(p_item,'body',0,600)
        and jsonb_typeof(p_item -> 'formId') = 'string'
        and (p_item ->> 'formId') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
      return 'a form section does not match the supported fields';
    end if;
  elsif v_kind = 'composition' then
    if not coalesce(app.jsonb_has_only_keys(p_item, array['id','kind','document','source','overrides'])
        and p_item ?& array['document','source','overrides']
        and (p_item -> 'source' = 'null'::jsonb or (
          app.jsonb_has_only_keys(p_item -> 'source', array['templateId','version'])
          and jsonb_typeof(p_item #> '{source,templateId}') = 'string'
          and (p_item #>> '{source,templateId}') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          and app.visual_integer_ok(p_item #> '{source,version}', 1, 2147483647)))
        and jsonb_typeof(p_item -> 'overrides') = 'array' and jsonb_array_length(p_item -> 'overrides') <= 9
        and not exists (select 1 from jsonb_array_elements(p_item -> 'overrides') o
                         where jsonb_typeof(o) <> 'string'
                            or (o #>> '{}') not in ('name','canvas','materials','fragments','content','layouts','gold','lighting','motion')), false) then
      return 'a composition section does not match the supported fields';
    end if;
    v_problem := app.visual_document_problem(p_item -> 'document');
    if v_problem is not null then return 'a composition section: ' || v_problem; end if;
  elsif v_kind = 'connected' then
    if not coalesce(app.jsonb_has_only_keys(p_item, array['id','kind','document']) and p_item ? 'document', false) then
      return 'connected sections do not match the supported fields';
    end if;
    v_problem := app.connected_document_problem(p_item -> 'document');
    if v_problem is not null then return 'connected sections: ' || v_problem; end if;
  else
    return 'that kind of section is not supported';
  end if;
  return null;
end;
$fn$;

-- As before (20261022000052), and a page may say how it moves.
create or replace function app.public_site_content_problem(p_pages jsonb, p_navigation jsonb)
returns text language plpgsql immutable set search_path = '' as $fn$
declare
  v_page jsonb; v_section jsonb; v_item jsonb; v_problem text; v_homes integer := 0;
  v_slug text; v_slugs text[] := '{}'; v_ids text[] := '{}'; v_page_ids text[] := '{}'; v_id text;
  v_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  if jsonb_typeof(p_pages) <> 'array' or jsonb_array_length(p_pages) not between 1 and 50 then
    return 'a website holds between 1 and 50 pages';
  end if;
  if jsonb_typeof(p_navigation) <> 'array' or jsonb_array_length(p_navigation) > 20 then
    return 'navigation holds at most 20 items';
  end if;

  for v_page in select value from jsonb_array_elements(p_pages) loop
    if not app.jsonb_has_only_keys(v_page, array['id','name','slug','isHome','seoTitle','seoDescription','sections','presentation']) then
      return 'a page does not match the supported fields';
    end if;
    -- How the page moves. Only a choice is stored, so an empty one is refused.
    if v_page ? 'presentation' and not coalesce(jsonb_typeof(v_page -> 'presentation') = 'object'
        and app.jsonb_has_only_keys(v_page -> 'presentation', array['flow','entrance'])
        and v_page -> 'presentation' ?| array['flow','entrance']
        and (not (v_page -> 'presentation' ? 'flow') or (jsonb_typeof(v_page #> '{presentation,flow}') = 'string'
          and (v_page #>> '{presentation,flow}') in ('stack','sideways','fade')))
        and (not (v_page -> 'presentation' ? 'entrance') or (jsonb_typeof(v_page #> '{presentation,entrance}') = 'string'
          and (v_page #>> '{presentation,entrance}') in ('rise','slide','grow','unfold','wipe'))), false) then
      return 'a page moves in a way that is not supported';
    end if;
    v_id := v_page ->> 'id';
    if coalesce(v_id, '') !~ v_uuid then return 'every page needs an id'; end if;
    if v_id = any(v_page_ids) then return 'two pages share an id'; end if;
    v_page_ids := v_page_ids || v_id;
    if not (app.public_text_ok(v_page,'name',1,80) and app.public_text_ok(v_page,'seoTitle',1,70)
        and app.public_text_ok(v_page,'seoDescription',1,180)) then
      return 'a page needs a name, a title of at most 70 characters and a description of at most 180';
    end if;
    if jsonb_typeof(v_page -> 'isHome') <> 'boolean' then return 'a page must say whether it is the homepage'; end if;
    v_slug := v_page ->> 'slug';
    if jsonb_typeof(v_page -> 'slug') <> 'string' then return 'a page needs a path'; end if;
    if (v_page ->> 'isHome')::boolean then
      v_homes := v_homes + 1;
      if v_slug <> '' then return 'the homepage lives at the root and has no path of its own'; end if;
    else
      if v_slug !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' or length(v_slug) > 60 then
        return 'a page path is lowercase letters, numbers and hyphens';
      end if;
      if v_slug = any(app.public_site_reserved_slugs()) then return format('/%s is reserved by the platform', v_slug); end if;
      if v_slug = any(v_slugs) then return format('two pages share the path /%s', v_slug); end if;
      v_slugs := v_slugs || v_slug;
    end if;
    if jsonb_typeof(v_page -> 'sections') <> 'array' or jsonb_array_length(v_page -> 'sections') > 60 then
      return 'a page holds at most 60 sections';
    end if;
    for v_section in select value from jsonb_array_elements(v_page -> 'sections') loop
      v_problem := app.public_section_problem(v_section);
      if v_problem is not null then return v_problem; end if;
      if (v_section ->> 'id') = any(v_ids) then return 'two sections share an id'; end if;
      v_ids := v_ids || (v_section ->> 'id');
    end loop;
  end loop;
  if v_homes <> 1 then return 'a website has exactly one homepage'; end if;

  v_ids := '{}';
  for v_item in select value from jsonb_array_elements(p_navigation) loop
    if not (app.jsonb_has_only_keys(v_item, array['id','label','target'])
        and coalesce(v_item ->> 'id', '') ~ v_uuid and app.public_text_ok(v_item,'label',1,60)
        and jsonb_typeof(v_item -> 'target') = 'object') then
      return 'a navigation item needs an id, a label and a destination';
    end if;
    if (v_item ->> 'id') = any(v_ids) then return 'two navigation items share an id'; end if;
    v_ids := v_ids || (v_item ->> 'id');
    if v_item #>> '{target,type}' = 'page' then
      if not (app.jsonb_has_only_keys(v_item -> 'target', array['type','pageId'])
          and (v_item #>> '{target,pageId}') = any(v_page_ids)) then
        return 'navigation points at a page that does not exist';
      end if;
    elsif v_item #>> '{target,type}' = 'external' then
      if not (app.jsonb_has_only_keys(v_item -> 'target', array['type','href'])
          and coalesce(v_item #>> '{target,href}', '') ~ '^https://[^[:space:]<>"]{3,250}$') then
        return 'an external link must be a full https address';
      end if;
    else
      return 'a navigation destination is a page or an external link';
    end if;
  end loop;
  return null;
end;
$fn$;

-- GildOps' own pages carry the choice to their routes. The key is present only when a page has
-- made one, so an application that does not know it yet keeps reading every other page.
create or replace function public.published_gold_homepage()
returns jsonb language sql stable security definer set search_path = '' as $fn$
  select jsonb_build_object(
    'siteId', snap ->> 'siteId', 'organizationId', snap ->> 'organizationId', 'pageId', home ->> 'id',
    'revisionId', snap ->> 'revisionId', 'revisionNumber', (snap ->> 'revisionNumber')::integer,
    'seoTitle', home ->> 'seoTitle', 'seoDescription', home ->> 'seoDescription', 'sections', home -> 'sections',
    'forms', snap -> 'forms', 'profile', snap -> 'profile', 'brand', snap -> 'brand')
    || case when home ? 'presentation' then jsonb_build_object('presentation', home -> 'presentation') else '{}'::jsonb end
  from public.platform_settings ps
  join public.public_sites s on s.organization_id = ps.gold_public_organization_id and s.id = ps.gold_public_site_id
  cross join lateral (select app.public_site_snapshot(s.organization_id, s.current_published_revision_id) as snap) x
  cross join lateral (select h.value as home from jsonb_array_elements(x.snap -> 'pages') h
                       where (h.value ->> 'isHome')::boolean limit 1) y
  where ps.singleton and s.current_published_revision_id is not null;
$fn$;

create or replace function public.published_gold_page(p_slug text)
returns jsonb language sql stable security definer set search_path = '' as $fn$
  select jsonb_build_object(
    'siteId', snap ->> 'siteId', 'organizationId', snap ->> 'organizationId', 'pageId', page ->> 'id',
    'revisionId', snap ->> 'revisionId', 'revisionNumber', (snap ->> 'revisionNumber')::integer,
    'seoTitle', page ->> 'seoTitle', 'seoDescription', page ->> 'seoDescription', 'sections', page -> 'sections',
    'forms', snap -> 'forms', 'profile', snap -> 'profile', 'brand', snap -> 'brand')
    || case when page ? 'presentation' then jsonb_build_object('presentation', page -> 'presentation') else '{}'::jsonb end
  from public.platform_settings ps
  join public.public_sites s on s.organization_id = ps.gold_public_organization_id and s.id = ps.gold_public_site_id
  cross join lateral (select app.public_site_snapshot(s.organization_id, s.current_published_revision_id) as snap) x
  cross join lateral (select h.value as page from jsonb_array_elements(x.snap -> 'pages') h
                       where not (h.value ->> 'isHome')::boolean and h.value ->> 'slug' = p_slug limit 1) y
  -- The paths GildOps' routes serve from the website (`features/marketing-site/pages.tsx`).
  where ps.singleton and s.current_published_revision_id is not null and p_slug = any (array['dialer']);
$fn$;
