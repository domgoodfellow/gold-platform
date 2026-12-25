-- Every page of GildOps' own website can be edited in Studio. The application holds a complete
-- built-in page for each of its routes; a revision that has a page at that path marked `complete`
-- is served in its place, and removing that page returns to the built-in one. No stored revision
-- changes, so nothing public changes when this is applied.
--
-- New for any website: questions and answers (`faq`), facts in six layouts (`details`), a hero on a
-- tinted panel, a hero or closing action without a first link, and a link name (`anchor`) for any
-- ordinary section. For GildOps' own only: its products, its working parts, a product page's own
-- actions, and the closing band's colour. The Zod schema in lib/domain/public-site/schema.ts states
-- the same rules.
--
-- Safe before or after the application that uses it: a projection carries `complete` only when a
-- page has it, and until this is applied every route draws its built-in page.

create function app.public_list_ok(p_list jsonb, p_min integer, p_max integer)
returns boolean language plpgsql immutable set search_path = '' as $fn$
begin
  if p_list is null or jsonb_typeof(p_list) <> 'array' then return false; end if;
  return jsonb_array_length(p_list) between p_min and p_max;
end;
$fn$;

-- One item of a `details` section: it has a title or words, and perhaps smaller points.
create function app.public_detail_item_ok(p_item jsonb)
returns boolean language plpgsql immutable set search_path = '' as $fn$
begin
  if jsonb_typeof(p_item) <> 'object' or not app.jsonb_has_only_keys(p_item, array['title','body','points'])
     or not app.public_text_ok(p_item,'title',0,120) or not app.public_text_ok(p_item,'body',0,600)
     or btrim(coalesce(p_item ->> 'title', '') || coalesce(p_item ->> 'body', '')) = '' then
    return false;
  end if;
  if not (p_item ? 'points') then return true; end if;
  if not app.public_list_ok(p_item -> 'points', 1, 12) then return false; end if;
  return not exists (select 1 from jsonb_array_elements(p_item -> 'points') q
                      where not coalesce(jsonb_typeof(q) = 'object' and app.jsonb_has_only_keys(q, array['title','body'])
                        and app.public_text_ok(q,'title',0,120) and app.public_text_ok(q,'body',1,500), false));
end;
$fn$;

revoke all on function app.public_list_ok(jsonb, integer, integer), app.public_detail_item_ok(jsonb) from public, anon, authenticated;

-- As before (20261225120000), with the new kinds, the link name and the page's own actions.
create or replace function app.public_section_problem(p_item jsonb)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $fn$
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

  -- The name a link reaches this section by, the same for every ordinary kind.
  if p_item ? 'anchor' then
    if v_kind in ('composition','connected') or not coalesce(jsonb_typeof(p_item -> 'anchor') = 'string'
        and (p_item ->> 'anchor') ~ '^[A-Za-z][A-Za-z0-9-]{0,39}$', false) then
      return 'a section''s link name is letters, numbers and hyphens';
    end if;
    p_item := p_item - 'anchor';
  end if;
  -- A page's own actions lead its hero or closing action; the first link is then not needed.
  if v_kind in ('hero','cta') and p_item ? 'pageActions' then
    if p_item -> 'pageActions' <> 'true'::jsonb then return 'a section either leads with the page''s own actions or does not say'; end if;
    p_item := p_item - 'pageActions';
  end if;

  if v_kind = 'hero' then
    if not (app.jsonb_has_only_keys(p_item, array['id','kind','variant','eyebrow','heading','body','primaryCta','secondaryCta'])
        and coalesce(p_item ->> 'variant', '') in ('centered','left','preview','panel')
        and app.public_text_ok(p_item,'eyebrow',0,100) and app.public_text_ok(p_item,'heading',1,160)
        and app.public_text_ok(p_item,'body',1,600) and app.public_optional_link_ok(p_item,'primaryCta')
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
        and app.public_optional_link_ok(p_item,'primaryCta') and app.public_optional_link_ok(p_item,'secondaryCta')) then
      return 'a closing action section does not match the supported fields';
    end if;
  elsif v_kind = 'form' then
    if not (app.jsonb_has_only_keys(p_item, array['id','kind','heading','body','formId'])
        and app.public_text_ok(p_item,'heading',1,240) and app.public_text_ok(p_item,'body',0,600)
        and jsonb_typeof(p_item -> 'formId') = 'string'
        and (p_item ->> 'formId') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
      return 'a form section does not match the supported fields';
    end if;
  elsif v_kind = 'faq' then
    if not coalesce(app.jsonb_has_only_keys(p_item, array['id','kind','heading','items'])
        and app.public_text_ok(p_item,'heading',1,240) and app.public_list_ok(p_item -> 'items', 1, 20), false)
       or exists (select 1 from jsonb_array_elements(p_item -> 'items') q
                   where not coalesce(jsonb_typeof(q) = 'object' and app.jsonb_has_only_keys(q, array['question','answer'])
                     and app.public_text_ok(q,'question',1,240) and app.public_text_ok(q,'answer',1,1200), false)) then
      return 'a questions section does not match the supported fields';
    end if;
  elsif v_kind = 'details' then
    if not coalesce(app.jsonb_has_only_keys(p_item, array['id','kind','layout','heading','body','items','note','link'])
        and jsonb_typeof(p_item -> 'layout') = 'string' and p_item ->> 'layout' in ('columns','stages','steps','panel','plain','beside')
        and app.public_text_ok(p_item,'heading',0,240) and app.public_text_ok(p_item,'body',0,600) and app.public_text_ok(p_item,'note',0,600)
        and app.public_optional_link_ok(p_item,'link') and app.public_list_ok(p_item -> 'items', 0, 12), false)
       or exists (select 1 from jsonb_array_elements(p_item -> 'items') i where not coalesce(app.public_detail_item_ok(i), false)) then
      return 'a details section does not match the supported fields';
    end if;
    if btrim(p_item ->> 'heading') = '' and jsonb_array_length(p_item -> 'items') = 0 then return 'a details section says nothing'; end if;
  elsif v_kind = 'offerings' then
    if not coalesce(app.jsonb_has_only_keys(p_item, array['id','kind','heading','body','items'])
        and app.public_text_ok(p_item,'heading',1,240) and app.public_text_ok(p_item,'body',0,600)
        and app.public_list_ok(p_item -> 'items', 1, 12), false)
       or exists (select 1 from jsonb_array_elements(p_item -> 'items') i
                   where not coalesce(jsonb_typeof(i) = 'object' and app.jsonb_has_only_keys(i, array['product','summary','needs','worksWith'])
                     and jsonb_typeof(i -> 'product') = 'string' and length(i ->> 'product') <= 60 and (i ->> 'product') ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
                     and app.public_text_ok(i,'summary',1,600) and app.public_text_ok(i,'needs',0,400) and app.public_text_ok(i,'worksWith',0,400), false))
       or (select count(*) <> count(distinct i ->> 'product') from jsonb_array_elements(p_item -> 'items') i) then
      return 'a products section does not match the supported fields';
    end if;
  elsif v_kind = 'live' then
    if not coalesce(app.jsonb_has_only_keys(p_item, array['id','kind','part']) and jsonb_typeof(p_item -> 'part') = 'string'
        and p_item ->> 'part' in ('plans','integrations','contact_form','consultation_form'), false) then
      return 'that working part is not supported';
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

-- As before (20261225120000), with complete pages and one section to a link name.
create or replace function app.public_site_content_problem(p_pages jsonb, p_navigation jsonb)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $fn$
declare
  v_page jsonb; v_section jsonb; v_item jsonb; v_problem text; v_homes integer := 0;
  v_slug text; v_slugs text[] := '{}'; v_ids text[] := '{}'; v_page_ids text[] := '{}'; v_id text;
  v_anchors text[];
  v_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  if jsonb_typeof(p_pages) <> 'array' or jsonb_array_length(p_pages) not between 1 and 50 then
    return 'a website holds between 1 and 50 pages';
  end if;
  if jsonb_typeof(p_navigation) <> 'array' or jsonb_array_length(p_navigation) > 20 then
    return 'navigation holds at most 20 items';
  end if;

  for v_page in select value from jsonb_array_elements(p_pages) loop
    if not app.jsonb_has_only_keys(v_page, array['id','name','slug','isHome','seoTitle','seoDescription','sections','presentation','complete']) then
      return 'a page does not match the supported fields';
    end if;
    if v_page ? 'complete' and (v_page -> 'complete' <> 'true'::jsonb or v_page -> 'isHome' = 'true'::jsonb) then
      return 'only a page that replaces a built-in one says it is complete';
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
    -- The names some kinds of section already carry.
    v_anchors := array['products','how-it-works','contact'];
    for v_section in select value from jsonb_array_elements(v_page -> 'sections') loop
      v_problem := app.public_section_problem(v_section);
      if v_problem is not null then return v_problem; end if;
      if (v_section ->> 'id') = any(v_ids) then return 'two sections share an id'; end if;
      v_ids := v_ids || (v_section ->> 'id');
      if v_section ? 'anchor' then
        if (v_section ->> 'anchor') = any(v_anchors) then return format('two sections of a page use the link name #%s', v_section ->> 'anchor'); end if;
        v_anchors := v_anchors || (v_section ->> 'anchor');
      end if;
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

-- As before (20261225130000), and what belongs to GildOps' site stays there.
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

-- As before (20261225130000), for every page a GildOps route serves.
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
    || case when page ? 'complete' then jsonb_build_object('complete', page -> 'complete') else '{}'::jsonb end
    || case when snap ? 'frame' then jsonb_build_object('frame', snap -> 'frame') else '{}'::jsonb end
  from public.platform_settings ps
  join public.public_sites s on s.organization_id = ps.gold_public_organization_id and s.id = ps.gold_public_site_id
  cross join lateral (select app.public_site_snapshot(s.organization_id, s.current_published_revision_id) as snap) x
  cross join lateral (select h.value as page from jsonb_array_elements(x.snap -> 'pages') h
                       where not (h.value ->> 'isHome')::boolean and h.value ->> 'slug' = p_slug limit 1) y
  -- The paths GildOps' routes serve from the website (`lib/marketing/pages.ts`). The Dialer's opening
  -- was authored before the rest of its page could be; every other page is served once it is complete,
  -- so a page someone happened to keep at one of these paths does not appear on its own.
  where ps.singleton and s.current_published_revision_id is not null and p_slug = any (array['contact','customer-service','demo','dialer','how-it-works','integrations','operations','pricing','products','sales'])
    and (p_slug = 'dialer' or page ? 'complete');
$fn$;

-- As before (20261225130000), with the closing band.
create or replace function app.public_site_frame_problem(p_frame jsonb)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $fn$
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
    if not coalesce(jsonb_typeof(v_part) = 'object' and app.jsonb_has_only_keys(v_part, array['light','dark','gold','footer','closing']) and v_part <> '{}'::jsonb, false) then
      return 'the colours do not match the supported fields';
    end if;
    foreach v_scheme in array array['light','dark'] loop
      if v_part ? v_scheme and not coalesce(jsonb_typeof(v_part -> v_scheme) = 'object' and v_part -> v_scheme <> '{}'::jsonb
          and app.jsonb_has_only_keys(v_part -> v_scheme, array['page','text','panel','band','quiet','detail']), false) then
        return 'the colours do not match the supported fields';
      end if;
    end loop;
    for v_entry in
      select e.value from jsonb_each(v_part) e where e.key in ('gold','footer','closing')
      union all select e.value from jsonb_each(coalesce(v_part -> 'light', '{}'::jsonb)) e
      union all select e.value from jsonb_each(coalesce(v_part -> 'dark', '{}'::jsonb)) e
    loop
      if jsonb_typeof(v_entry.value) <> 'string' or (v_entry.value #>> '{}') !~ '^#[0-9a-f]{6}$' then return 'a colour is a hex value'; end if;
    end loop;
  end if;
  return null;
end;
$fn$;
