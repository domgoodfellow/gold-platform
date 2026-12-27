-- How a page's stone is broken is part of the page (owner decision, 2026-12-26).
--
-- Additive and optional: a page's cracks and fractures, how long a composition holds the page while
-- its pieces land, what a working part's place says before it arrives, and a telephone keypad among
-- the demonstrations. A page that says none of this is worked out by the application.

create function app.stone_place_ok(p_place jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(jsonb_typeof(p_place) = 'object' and app.jsonb_has_only_keys(p_place, array['piece','at'])
    and jsonb_typeof(p_place -> 'piece') = 'string' and length(p_place ->> 'piece') between 1 and 120
    and app.visual_number_ok(p_place -> 'at', 0, 1), false);
$$;
create function app.public_stone_ok(p_stone jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(
    jsonb_typeof(p_stone) = 'object' and app.jsonb_has_only_keys(p_stone, array['cut','fractures','cracks'])
    and p_stone ?| array['cut','fractures','cracks']
    and (not (p_stone ? 'cut') or (jsonb_typeof(p_stone -> 'cut') = 'string' and p_stone ->> 'cut' ~ '^[a-z0-9]{1,16}$'))
    and (not (p_stone ? 'fractures') or (jsonb_typeof(p_stone -> 'fractures') = 'string' and p_stone ->> 'fractures' in ('none','few','many')))
    and (not (p_stone ? 'cracks') or (jsonb_typeof(p_stone -> 'cracks') = 'array' and jsonb_array_length(p_stone -> 'cracks') <= 400
      and not exists (select 1 from jsonb_array_elements(p_stone -> 'cracks') c where not coalesce(
        jsonb_typeof(c) = 'object' and app.jsonb_has_only_keys(c, array['id','from','to','weight'])
        and jsonb_typeof(c -> 'id') = 'string' and c ->> 'id' ~ '^[a-z0-9-]{1,40}$'
        and jsonb_typeof(c -> 'weight') = 'string' and c ->> 'weight' in ('seam','fine','hairline')
        -- A crack starts on a piece; a small break starts on another crack and ends in the stone.
        and (app.stone_place_ok(c -> 'from') or (
          jsonb_typeof(c -> 'from') = 'object' and app.jsonb_has_only_keys(c -> 'from', array['crack','at'])
          and jsonb_typeof(c #> '{from,crack}') = 'string' and c #>> '{from,crack}' ~ '^[a-z0-9-]{1,40}$'
          and app.visual_number_ok(c #> '{from,at}', 0, 1) and c -> 'to' ? 'away'))
        and (app.stone_place_ok(c -> 'to') or (
          jsonb_typeof(c -> 'to') = 'object' and app.jsonb_has_only_keys(c -> 'to', array['away'])
          and jsonb_typeof(c #> '{to,away}') = 'array' and jsonb_array_length(c #> '{to,away}') = 2
          and app.visual_number_ok(c #> '{to,away,0}', -120, 120) and app.visual_number_ok(c #> '{to,away,1}', -120, 120))), false)))),
    false);
$$;
revoke all on function app.public_stone_ok(jsonb) from public, anon, authenticated, service_role;
revoke all on function app.stone_place_ok(jsonb) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION app.public_section_problem(p_item jsonb)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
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
    if not coalesce(app.jsonb_has_only_keys(p_item, array['id','kind','part','gap']) and jsonb_typeof(p_item -> 'part') = 'string'
        and p_item ->> 'part' in ('plans','integrations','contact_form','consultation_form')
        and (not (p_item ? 'gap') or (jsonb_typeof(p_item -> 'gap') = 'object' and app.jsonb_has_only_keys(p_item -> 'gap', array['title','body'])
          and app.visual_text_ok(p_item #> '{gap,title}', 1, 60) and app.visual_text_ok(p_item #> '{gap,body}', 0, 120))), false) then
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
$function$;

CREATE OR REPLACE FUNCTION app.public_site_content_problem(p_pages jsonb, p_navigation jsonb)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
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
        and app.jsonb_has_only_keys(v_page -> 'presentation', array['flow','entrance','overview','stone'])
        and v_page -> 'presentation' ?| array['flow','entrance','overview','stone']
        and (not (v_page -> 'presentation' ? 'overview') or (jsonb_typeof(v_page #> '{presentation,overview}') = 'object'
          and app.jsonb_has_only_keys(v_page #> '{presentation,overview}', array['heading','body'])
          and app.visual_text_ok(v_page #> '{presentation,overview,heading}', 1, 120) and app.visual_text_ok(v_page #> '{presentation,overview,body}', 0, 300)))
        and (not (v_page -> 'presentation' ? 'stone') or app.public_stone_ok(v_page #> '{presentation,stone}'))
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
$function$;

CREATE OR REPLACE FUNCTION app.visual_content_ok(p_value jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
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
    when 'demo' then app.jsonb_has_only_keys(p_value, array['component','view','title','items'])
      and (p_value ->> 'view') in ('call','board','steps','agenda','talk','facts','wave','chart','keypad') and jsonb_typeof(p_value -> 'view') = 'string'
      and app.visual_text_ok(p_value -> 'title', 1, 60)
      and jsonb_typeof(p_value -> 'items') = 'array' and jsonb_array_length(p_value -> 'items') between 1 and 6
      and not exists (
        select 1 from jsonb_array_elements(p_value -> 'items') i
         where not coalesce(jsonb_typeof(i) = 'object' and app.jsonb_has_only_keys(i, array['icon','text','meta','marked'])
           and (i -> 'icon' is null or (jsonb_typeof(i -> 'icon') = 'string'
             and (i ->> 'icon') in ('phone','message','person','mail','bolt','job','calendar','invoice','check','clock','list')))
           and app.visual_text_ok(i -> 'text', 1, 60) and app.visual_text_ok(i -> 'meta', 0, 40)
           and (i -> 'marked' is null or jsonb_typeof(i -> 'marked') = 'boolean'), false))
    else false end, false);
$function$;

CREATE OR REPLACE FUNCTION app.visual_document_problem(p_document jsonb)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  v_fragments text[]; v_materials text[]; v_tracked text[]; v_problem text; v_breakpoint text;
  v_motion jsonb; v_scroll jsonb; v_start numeric; v_end numeric;
begin
  if jsonb_typeof(p_document) <> 'object' then return 'a composition must be an object'; end if;
  -- Resource limit. The editor counts compact JSON; stored text adds spacing, so the bound is twice its limit.
  if length(p_document::text) > 262144 then return 'the composition is too large'; end if;
  if not coalesce(app.jsonb_has_only_keys(p_document, array['format','version','name','canvas','materials','fragments','layouts','gold','lighting','motion'])
      and p_document -> 'format' = '"gildops.visual-document"'::jsonb and p_document -> 'version' = '1'::jsonb, false) then
    return 'not a supported composition format';
  end if;
  if not app.visual_text_ok(p_document -> 'name', 1, 80) then return 'a composition needs a name'; end if;
  if not coalesce(app.jsonb_has_only_keys(p_document -> 'canvas', array['maxWidth','rowMin','compact'])
      and app.visual_integer_ok(p_document #> '{canvas,maxWidth}', 960, 1920)
      and app.visual_number_ok(p_document #> '{canvas,rowMin}', 0, 16)
      and p_document #>> '{canvas,compact}' in ('full','reduced','still')
      and jsonb_typeof(p_document #> '{canvas,compact}') = 'string', false) then
    return 'the composition boundaries do not match the supported fields';
  end if;

  -- Materials.
  if not coalesce(jsonb_typeof(p_document -> 'materials') = 'array'
      and jsonb_array_length(p_document -> 'materials') between 1 and 12, false) then
    return 'a composition has one to twelve materials';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_document -> 'materials') m
     where not coalesce(app.visual_id_ok(m -> 'id') and app.visual_text_ok(m -> 'label', 1, 40) and case
       when m -> 'ground' = 'true'::jsonb then app.jsonb_has_only_keys(m, array['id','label','ground'])
       when m -> 'ground' = 'false'::jsonb then app.jsonb_has_only_keys(m, array['id','label','ground','light','dark'])
         and app.visual_paint_ok(m -> 'light') and app.visual_paint_ok(m -> 'dark')
       else false end, false)) then
    return 'a material does not match the supported fields';
  end if;
  select array_agg(m ->> 'id') into v_materials from jsonb_array_elements(p_document -> 'materials') m;
  if cardinality(v_materials) <> (select count(distinct x) from unnest(v_materials) x) then return 'two materials share an id'; end if;

  -- Fragments, in layer order.
  if not coalesce(jsonb_typeof(p_document -> 'fragments') = 'array'
      and jsonb_array_length(p_document -> 'fragments') between 2 and 24, false) then
    return 'a composition has two to twenty-four pieces';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_document -> 'fragments') f
     where not coalesce(app.jsonb_has_only_keys(f, array['id','label','material','content','place','gap'])
       and (not (f ? 'gap') or (jsonb_typeof(f -> 'gap') = 'object' and app.jsonb_has_only_keys(f -> 'gap', array['title','body'])
         and app.visual_text_ok(f #> '{gap,title}', 1, 60) and app.visual_text_ok(f #> '{gap,body}', 0, 120)))
       and (not (f ? 'place') or (jsonb_typeof(f -> 'place') = 'object' and app.jsonb_has_only_keys(f -> 'place', array['x','y'])
         and jsonb_typeof(f #> '{place,x}') = 'string' and f #>> '{place,x}' in ('start','center','end','fill')
         and jsonb_typeof(f #> '{place,y}') = 'string' and f #>> '{place,y}' in ('start','center','end')))
       and app.visual_id_ok(f -> 'id') and app.visual_text_ok(f -> 'label', 1, 60) and app.visual_id_ok(f -> 'material')
       and f ? 'content' and (f -> 'content' = 'null'::jsonb or app.visual_content_ok(f -> 'content')), false)) then
    return 'a piece does not match the supported fields';
  end if;
  select array_agg(f ->> 'id') into v_fragments from jsonb_array_elements(p_document -> 'fragments') f;
  if cardinality(v_fragments) <> (select count(distinct x) from unnest(v_fragments) x) then return 'two pieces share an id'; end if;
  if exists (select 1 from jsonb_array_elements(p_document -> 'fragments') f where not ((f ->> 'material') = any(v_materials))) then
    return 'a piece uses a material that does not exist';
  end if;
  if (select count(*) from jsonb_array_elements(p_document -> 'fragments') f
       where f #>> '{content,component}' = 'intro' and f #> '{content,level}' = '1'::jsonb) > 1 then
    return 'a composition has at most one main heading';
  end if;

  -- Layouts, one per width.
  if not coalesce(app.jsonb_has_only_keys(p_document -> 'layouts', array['compact','medium','wide'])
      and p_document -> 'layouts' ?& array['compact','medium','wide'], false) then
    return 'a composition needs a narrow, medium and wide layout';
  end if;
  foreach v_breakpoint in array array['compact','medium','wide'] loop
    v_problem := app.visual_layout_problem(p_document -> 'layouts' -> v_breakpoint, v_fragments,
      case v_breakpoint when 'compact' then 'narrow' else v_breakpoint end);
    if v_problem is not null then return v_problem; end if;
  end loop;

  -- Gold and light.
  if not coalesce(app.jsonb_has_only_keys(p_document -> 'gold', array['light','dark','width','glow','shimmer'])
      and app.visual_gold_tone_ok(p_document #> '{gold,light}') and app.visual_gold_tone_ok(p_document #> '{gold,dark}')
      and app.visual_number_ok(p_document #> '{gold,width}', 1, 6) and app.visual_number_ok(p_document #> '{gold,glow}', 0, 1)
      and jsonb_typeof(p_document #> '{gold,shimmer}') = 'boolean'
      and app.jsonb_has_only_keys(p_document -> 'lighting', array['intensity','angle','follow'])
      and app.visual_number_ok(p_document #> '{lighting,intensity}', 0, 1)
      and app.visual_number_ok(p_document #> '{lighting,angle}', -45, 45)
      and jsonb_typeof(p_document #> '{lighting,follow}') = 'boolean', false) then
    return 'the gold or light does not match the supported fields';
  end if;

  -- Motion: the named behaviour and its tracks.
  v_motion := p_document -> 'motion';
  if not coalesce(app.jsonb_has_only_keys(v_motion, array['behavior','easing','lift','scroll','socket','tracks'])
      and app.jsonb_has_only_keys(v_motion -> 'behavior', array['mode','seed','missing','origin','order','distance','rotation','stagger','seamFill','from'])
      and (not (v_motion -> 'behavior' ? 'from') or v_motion #> '{behavior,from}' in ('"side"'::jsonb, '"below"'::jsonb))
      and jsonb_typeof(v_motion #> '{behavior,mode}') = 'string' and v_motion #>> '{behavior,mode}' in ('assembly','repair','connect')
      and app.visual_text_ok(v_motion #> '{behavior,seed}', 1, 40)
      and v_motion -> 'behavior' ? 'missing'
      and (v_motion #> '{behavior,missing}' = 'null'::jsonb or app.visual_id_ok(v_motion #> '{behavior,missing}'))
      and (not (v_motion -> 'behavior' ? 'origin') or v_motion #> '{behavior,origin}' = 'null'::jsonb or app.visual_id_ok(v_motion #> '{behavior,origin}'))
      and jsonb_typeof(v_motion #> '{behavior,order}') = 'string' and v_motion #>> '{behavior,order}' in ('outside-in','inside-out','reading')
      and app.visual_number_ok(v_motion #> '{behavior,distance}', 0, 1) and app.visual_number_ok(v_motion #> '{behavior,rotation}', 0, 1)
      and app.visual_number_ok(v_motion #> '{behavior,stagger}', 0, 1) and app.visual_number_ok(v_motion #> '{behavior,seamFill}', 0.05, 0.5)
      and jsonb_typeof(v_motion -> 'easing') = 'string' and v_motion ->> 'easing' in ('settle','firm','smooth','linear')
      and app.visual_number_ok(v_motion -> 'lift', 0, 1)
      and app.jsonb_has_only_keys(v_motion -> 'scroll', array['anchor','start','end','smoothing','hold'])
      and jsonb_typeof(v_motion #> '{scroll,anchor}') = 'string' and v_motion #>> '{scroll,anchor}' in ('viewport','page-top')
      and app.visual_number_ok(v_motion #> '{scroll,start}', 0, 2) and app.visual_number_ok(v_motion #> '{scroll,end}', 0, 2)
      and app.visual_number_ok(v_motion #> '{scroll,smoothing}', 0, 1)
      and (not (v_motion -> 'scroll' ? 'hold') or app.visual_number_ok(v_motion #> '{scroll,hold}', 0, 4))
      and v_motion ? 'socket' and (v_motion -> 'socket' = 'null'::jsonb or app.visual_id_ok(v_motion -> 'socket'))
      and jsonb_typeof(v_motion -> 'tracks') = 'array' and jsonb_array_length(v_motion -> 'tracks') <= 24, false) then
    return 'the motion does not match the supported fields';
  end if;
  if exists (
    select 1 from jsonb_array_elements(v_motion -> 'tracks') t
     where not coalesce(app.jsonb_has_only_keys(t, array['fragment','start','end','from'])
       and app.visual_id_ok(t -> 'fragment') and (t ->> 'fragment') = any(v_fragments)
       and app.visual_number_ok(t -> 'start', 0, 1) and app.visual_number_ok(t -> 'end', 0, 1)
       and (t ->> 'end')::numeric > (t ->> 'start')::numeric
       and app.jsonb_has_only_keys(t -> 'from', array['compact','medium','wide'])
       and app.visual_offset_ok(t #> '{from,compact}') and app.visual_offset_ok(t #> '{from,medium}')
       and app.visual_offset_ok(t #> '{from,wide}'), false)) then
    return 'an animation does not match the supported fields';
  end if;
  select coalesce(array_agg(t ->> 'fragment'), '{}') into v_tracked from jsonb_array_elements(v_motion -> 'tracks') t;
  if cardinality(v_tracked) <> (select count(distinct x) from unnest(v_tracked) x) then return 'a piece has two animations'; end if;
  if v_motion -> 'socket' <> 'null'::jsonb and not ((v_motion ->> 'socket') = any(v_tracked)) then
    return 'only a moving piece can leave a socket';
  end if;
  if v_motion #> '{behavior,missing}' <> 'null'::jsonb and not ((v_motion #>> '{behavior,missing}') = any(v_fragments)) then
    return 'the missing piece does not exist';
  end if;
  if v_motion #>> '{behavior,mode}' = 'repair' and v_motion #> '{behavior,missing}' = 'null'::jsonb then
    return 'a repair needs its missing piece';
  end if;
  if coalesce(v_motion #> '{behavior,origin}', 'null'::jsonb) <> 'null'::jsonb and not ((v_motion #>> '{behavior,origin}') = any(v_fragments)) then
    return 'the piece the gold runs out from does not exist';
  end if;
  if v_motion #>> '{behavior,mode}' = 'connect' and coalesce(v_motion #> '{behavior,origin}', 'null'::jsonb) = 'null'::jsonb then
    return 'a connection needs the piece its gold runs out from';
  end if;
  if v_motion #>> '{behavior,mode}' = 'connect' and jsonb_array_length(v_motion -> 'tracks') > 0 then
    return 'in a connection nothing moves';
  end if;
  v_scroll := v_motion -> 'scroll';
  v_start := (v_scroll ->> 'start')::numeric;
  v_end := (v_scroll ->> 'end')::numeric;
  if (v_scroll ->> 'anchor' = 'page-top' and v_end <= v_start) or (v_scroll ->> 'anchor' = 'viewport' and v_end >= v_start) then
    return 'the composition must be whole after it starts';
  end if;
  if abs(v_end - v_start) < 0.1 then return 'leave at least a tenth of a window between start and whole'; end if;
  return null;
end;
$function$;
