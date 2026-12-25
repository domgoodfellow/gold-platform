-- Connected sections (continuity experiment 2): a website section that holds adjacent full-width
-- page sections of ordinary content components, and one network of lines joining them.
--
-- The document (`gildops.connected-sections` version 1) keeps three things apart: the sections and
-- their components (laid out by the page, never by coordinates), the network (lines through named
-- anchors on the components, the page's sides, a section's top or bottom, or a point of another
-- line), and the gold's travel along it as the reader scrolls. Every name is a stable id; nothing in
-- a document is a selector, markup, style, script or address. Content uses the registered
-- components (`app.visual_content_ok`).
--
-- The Zod schema in connected-sections.ts states the same rules; public-site-compositions.test.ts
-- holds the two to the same verdicts. Like compositions, connected sections are GildOps' own for now.

-- ---------------------------------------------------------------------------
-- 1. The document
-- ---------------------------------------------------------------------------

-- The anchors a component has: its box always, its divider when it is a panel with a title, and one
-- per demonstration item.
create function app.connected_anchor_ok(p_anchor jsonb, p_components jsonb)
returns boolean language sql immutable set search_path = '' as $fn$
  select coalesce(jsonb_typeof(p_anchor) = 'object' and app.jsonb_has_only_keys(p_anchor, array['component','point'])
    and app.visual_id_ok(p_anchor -> 'component') and jsonb_typeof(p_anchor -> 'point') = 'string'
    and p_components ? (p_anchor ->> 'component')
    and (
      (p_anchor ->> 'point') in ('top-left','top','top-right','right','bottom-right','bottom','bottom-left','left')
      or ((p_anchor ->> 'point') in ('divider-start','divider-end')
          and p_components #>> array[p_anchor ->> 'component', 'surface'] = 'panel'
          and p_components #>> array[p_anchor ->> 'component', 'content', 'component'] <> 'intro')
      or ((p_anchor ->> 'point') ~ '^item-[1-6]$'
          and p_components #>> array[p_anchor ->> 'component', 'content', 'component'] = 'demo'
          and substr(p_anchor ->> 'point', 6)::integer <= jsonb_array_length(p_components #> array[p_anchor ->> 'component', 'content', 'items']))
    ), false);
$fn$;

-- Why a connected sections document cannot be stored, or null.
create function app.connected_document_problem(p_document jsonb)
returns text language plpgsql immutable set search_path = '' as $fn$
declare
  v_band jsonb; v_component jsonb; v_path jsonb; v_point jsonb; v_other jsonb; v_scroll jsonb;
  v_components jsonb := '{}'::jsonb; v_paths jsonb := '{}'::jsonb; v_bands text[] := '{}';
  v_index integer; v_free boolean; v_was_free boolean; v_breakpoint text; v_start numeric; v_end numeric;
begin
  if jsonb_typeof(p_document) <> 'object' then return 'connected sections must be an object'; end if;
  -- Resource limit. The editor counts compact JSON; stored text adds spacing, so the bound is twice its limit.
  if length(p_document::text) > 131072 then return 'the connected sections are too large'; end if;
  if not coalesce(app.jsonb_has_only_keys(p_document, array['format','version','name','canvas','bands','network','gold','motion'])
      and p_document -> 'format' = '"gildops.connected-sections"'::jsonb and p_document -> 'version' = '1'::jsonb, false) then
    return 'not a supported connected sections format';
  end if;
  if not app.visual_text_ok(p_document -> 'name', 1, 80) then return 'connected sections need a name'; end if;
  if not coalesce(app.jsonb_has_only_keys(p_document -> 'canvas', array['maxWidth','contentWidth'])
      and app.visual_integer_ok(p_document #> '{canvas,maxWidth}', 960, 1920)
      and app.visual_integer_ok(p_document #> '{canvas,contentWidth}', 640, 1440), false) then
    return 'the widths do not match the supported fields';
  end if;

  -- Sections and their components.
  if not coalesce(jsonb_typeof(p_document -> 'bands') = 'array' and jsonb_array_length(p_document -> 'bands') between 1 and 3, false) then
    return 'connected sections hold one to three sections';
  end if;
  for v_band in select value from jsonb_array_elements(p_document -> 'bands') loop
    if not coalesce(jsonb_typeof(v_band) = 'object' and app.jsonb_has_only_keys(v_band, array['id','label','tone','components'])
        and app.visual_id_ok(v_band -> 'id') and app.visual_text_ok(v_band -> 'label', 1, 60)
        and jsonb_typeof(v_band -> 'tone') = 'string' and (v_band ->> 'tone') in ('page','tint')
        and jsonb_typeof(v_band -> 'components') = 'array' and jsonb_array_length(v_band -> 'components') between 1 and 4, false) then
      return 'a section does not match the supported fields';
    end if;
    if (v_band ->> 'id') = any(v_bands) then return 'two sections share an id'; end if;
    v_bands := v_bands || (v_band ->> 'id');
    for v_component in select value from jsonb_array_elements(v_band -> 'components') loop
      if not coalesce(jsonb_typeof(v_component) = 'object'
          and app.jsonb_has_only_keys(v_component, array['id','label','surface','span','start','content'])
          and v_component ?& array['id','label','surface','span','content']
          and app.visual_id_ok(v_component -> 'id') and app.visual_text_ok(v_component -> 'label', 1, 60)
          and jsonb_typeof(v_component -> 'surface') = 'string' and (v_component ->> 'surface') in ('panel','plain')
          and app.jsonb_has_only_keys(v_component -> 'span', array['medium','wide']) and v_component -> 'span' ?& array['medium','wide']
          and app.visual_integer_ok(v_component #> '{span,medium}', 1, 12) and app.visual_integer_ok(v_component #> '{span,wide}', 1, 12)
          and (v_component -> 'start' is null or (app.jsonb_has_only_keys(v_component -> 'start', array['medium','wide'])
            and (v_component #> '{start,medium}' is null or app.visual_integer_ok(v_component #> '{start,medium}', 1, 12))
            and (v_component #> '{start,wide}' is null or app.visual_integer_ok(v_component #> '{start,wide}', 1, 12))))
          and app.visual_content_ok(v_component -> 'content'), false) then
        return 'a component does not match the supported fields';
      end if;
      if v_components ? (v_component ->> 'id') then return 'two components share an id'; end if;
      if v_component #>> '{content,component}' = 'intro' and v_component #> '{content,level}' = '1'::jsonb then
        return 'a component cannot hold the page''s main heading';
      end if;
      foreach v_breakpoint in array array['medium','wide'] loop
        if v_component #> array['start', v_breakpoint] is not null
           and (v_component #>> array['start', v_breakpoint])::integer + (v_component #>> array['span', v_breakpoint])::integer - 1 > 12 then
          return 'a component reaches past the twelfth column';
        end if;
      end loop;
      v_components := v_components || jsonb_build_object(v_component ->> 'id', v_component);
    end loop;
  end loop;

  -- The network: every line, then how its points refer to components, sections and other lines.
  if not coalesce(app.jsonb_has_only_keys(p_document -> 'network', array['paths'])
      and jsonb_typeof(p_document #> '{network,paths}') = 'array' and jsonb_array_length(p_document #> '{network,paths}') <= 24, false) then
    return 'the network does not match the supported fields';
  end if;
  for v_path in select value from jsonb_array_elements(p_document #> '{network,paths}') loop
    if not coalesce(jsonb_typeof(v_path) = 'object' and app.jsonb_has_only_keys(v_path, array['id','label','style','widths','points'])
        and v_path ?& array['id','label','style','widths','points']
        and app.visual_id_ok(v_path -> 'id') and app.visual_text_ok(v_path -> 'label', 1, 60)
        and jsonb_typeof(v_path -> 'style') = 'string' and (v_path ->> 'style') in ('gold','crack')
        and jsonb_typeof(v_path -> 'widths') = 'array' and jsonb_array_length(v_path -> 'widths') between 1 and 3
        and not exists (select 1 from jsonb_array_elements(v_path -> 'widths') w
                         where jsonb_typeof(w) <> 'string' or (w #>> '{}') not in ('compact','medium','wide'))
        and (select count(distinct w) from jsonb_array_elements_text(v_path -> 'widths') w) = jsonb_array_length(v_path -> 'widths')
        and jsonb_typeof(v_path -> 'points') = 'array' and jsonb_array_length(v_path -> 'points') between 2 and 12
        and not exists (
          select 1 from jsonb_array_elements(v_path -> 'points') p
           where not coalesce(jsonb_typeof(p) = 'object'
             and (p -> 'via' is null or (jsonb_typeof(p -> 'via') = 'string' and (p ->> 'via') in ('straight','across','down')))
             and (
               (app.jsonb_has_only_keys(p, array['at','via']) and p ? 'at')
               or (app.jsonb_has_only_keys(p, array['edge','via']) and jsonb_typeof(p -> 'edge') = 'string' and (p ->> 'edge') in ('left','right'))
               or (app.jsonb_has_only_keys(p, array['band','side','via']) and app.visual_id_ok(p -> 'band')
                   and jsonb_typeof(p -> 'side') = 'string' and (p ->> 'side') in ('top','bottom'))
               or (app.jsonb_has_only_keys(p, array['join','via']) and jsonb_typeof(p -> 'join') = 'object'
                   and app.jsonb_has_only_keys(p -> 'join', array['path','point']) and app.visual_id_ok(p #> '{join,path}')
                   and app.visual_integer_ok(p #> '{join,point}', 1, 12))
             ), false)), false) then
      return 'a line does not match the supported fields';
    end if;
    if v_paths ? (v_path ->> 'id') then return 'two lines share an id'; end if;
    v_paths := v_paths || jsonb_build_object(v_path ->> 'id', v_path);
  end loop;
  for v_path in select value from jsonb_array_elements(p_document #> '{network,paths}') loop
    v_index := 0; v_was_free := false;
    for v_point in select value from jsonb_array_elements(v_path -> 'points') loop
      v_index := v_index + 1;
      v_free := v_point ? 'edge' or v_point ? 'band';
      if v_point ? 'at' and not app.connected_anchor_ok(v_point -> 'at', v_components) then
        return 'a line names a point that no component has';
      end if;
      if v_point ? 'band' and not ((v_point ->> 'band') = any(v_bands)) then return 'a line names a section that does not exist'; end if;
      if v_point ? 'join' then
        v_other := v_paths -> (v_point #>> '{join,path}');
        if v_other is null or (v_other ->> 'id') = (v_path ->> 'id') then return 'a line joins a line that does not exist'; end if;
        if (v_point #>> '{join,point}')::integer > jsonb_array_length(v_other -> 'points') then return 'a line joins another at a point it does not have'; end if;
        if exists (select 1 from jsonb_array_elements_text(v_path -> 'widths') w where not (v_other -> 'widths') ? w) then
          return 'a line branches from another at a width where that line is not drawn';
        end if;
        if (v_other -> 'points' -> ((v_point #>> '{join,point}')::integer - 1)) ? 'join' then return 'a line joins a point that is itself a branch'; end if;
      end if;
      if v_index > 1 and v_free and v_was_free then
        return 'two neighbouring points both take their place from a neighbour';
      end if;
      v_was_free := v_free;
    end loop;
  end loop;

  if not coalesce(app.jsonb_has_only_keys(p_document -> 'gold', array['light','dark','width'])
      and app.visual_gold_tone_ok(p_document #> '{gold,light}') and app.visual_gold_tone_ok(p_document #> '{gold,dark}')
      and app.visual_number_ok(p_document #> '{gold,width}', 1, 4), false) then
    return 'the gold does not match the supported fields';
  end if;

  v_scroll := p_document #> '{motion,scroll}';
  if not coalesce(app.jsonb_has_only_keys(p_document -> 'motion', array['origin','scroll'])
      and app.jsonb_has_only_keys(v_scroll, array['anchor','start','end','smoothing'])
      and jsonb_typeof(v_scroll -> 'anchor') = 'string' and (v_scroll ->> 'anchor') in ('viewport','page-top')
      and app.visual_number_ok(v_scroll -> 'start', -2, 2) and app.visual_number_ok(v_scroll -> 'end', -2, 2)
      and app.visual_number_ok(v_scroll -> 'smoothing', 0, 1), false) then
    return 'the motion does not match the supported fields';
  end if;
  if not app.connected_anchor_ok(p_document #> '{motion,origin}', v_components) then
    return 'the gold must start from a point a component has';
  end if;
  v_start := (v_scroll ->> 'start')::numeric; v_end := (v_scroll ->> 'end')::numeric;
  if (v_scroll ->> 'anchor' = 'page-top' and v_end <= v_start) or (v_scroll ->> 'anchor' = 'viewport' and v_end >= v_start) then
    return 'the gold must finish after it starts';
  end if;
  if abs(v_end - v_start) < 0.1 then return 'leave at least a tenth of a window between start and finish'; end if;
  return null;
end;
$fn$;

revoke all on function app.connected_anchor_ok(jsonb, jsonb), app.connected_document_problem(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. The connected section: a website section holding one connected sections document.
-- As before (20261224100000), and connected sections are a kind.
-- ---------------------------------------------------------------------------

create or replace function app.public_section_problem(p_item jsonb)
returns text language plpgsql immutable set search_path = '' as $fn$
declare v_kind text; v_problem text;
begin
  if jsonb_typeof(p_item) <> 'object' then return 'a section must be an object'; end if;
  if coalesce(p_item ->> 'id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return 'every section needs an id';
  end if;
  v_kind := p_item ->> 'kind';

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

-- ---------------------------------------------------------------------------
-- 3. The revision guard: as before (20261224110000), and connected sections are GildOps' own for now.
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
