-- Visual compositions are authored data.
--
-- A visual document (apps/web/lib/domain/public-site/visual-document.ts) is one Kintsugi
-- composition as JSON: canvas limits, reusable materials, fragments in layer order with content
-- bound to registered components, the stored geometry of every width, gold, light, and motion as a
-- named behaviour with the animation tracks it produced. The renderer is code; a document is never
-- code. It holds no HTML, CSS, script, component name outside the registry, URL to another site or
-- unbounded number.
--
-- 1. `app.visual_document_problem` repeats the document rules and resource limits. It is
--    authoritative for every writer; the Zod schema is the better error message.
-- 2. A website page may hold a `composition` section: the document, the template version it was
--    made from (or none), and which parts of it the business changed. It is the business's own copy,
--    so editing the template later never changes a draft or a published page. Draft, preview,
--    publish and restore are the website revision's own: nothing new.
-- 3. Composition sections are available on GildOps' own marketing site only, for now; the guard
--    refuses them on any other site.
-- 4. A business's composition templates: named, with immutable numbered versions. An instance
--    pins one version; a new version never reaches an instance until someone updates it in Studio.

-- ---------------------------------------------------------------------------
-- 1. The document rules
-- ---------------------------------------------------------------------------

create function app.visual_id_ok(p_value jsonb)
returns boolean language sql immutable set search_path = '' as $fn$
  select coalesce(jsonb_typeof(p_value) = 'string' and (p_value #>> '{}') ~ '^[a-z][a-z0-9-]{0,31}$', false);
$fn$;

create function app.visual_hex_ok(p_value jsonb)
returns boolean language sql immutable set search_path = '' as $fn$
  select coalesce(jsonb_typeof(p_value) = 'string' and (p_value #>> '{}') ~ '^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$', false);
$fn$;

create function app.visual_number_ok(p_value jsonb, p_min numeric, p_max numeric)
returns boolean language sql immutable set search_path = '' as $fn$
  select coalesce(jsonb_typeof(p_value) = 'number' and (p_value #>> '{}')::numeric between p_min and p_max, false);
$fn$;

create function app.visual_integer_ok(p_value jsonb, p_min numeric, p_max numeric)
returns boolean language sql immutable set search_path = '' as $fn$
  select coalesce(app.visual_number_ok(p_value, p_min, p_max)
    and (p_value #>> '{}')::numeric = trunc((p_value #>> '{}')::numeric), false);
$fn$;

create function app.visual_text_ok(p_value jsonb, p_min integer, p_max integer)
returns boolean language sql immutable set search_path = '' as $fn$
  select coalesce(jsonb_typeof(p_value) = 'string' and length(btrim(p_value #>> '{}')) between p_min and p_max, false);
$fn$;

-- An array of points [x, y], each inside a grid of p_columns by p_rows units.
create function app.visual_points_ok(p_value jsonb, p_min integer, p_max integer, p_columns numeric, p_rows numeric)
returns boolean language sql immutable set search_path = '' as $fn$
  select coalesce(jsonb_typeof(p_value) = 'array' and jsonb_array_length(p_value) between p_min and p_max
    and not exists (
      select 1 from jsonb_array_elements(p_value) pt
       where not coalesce(jsonb_typeof(pt) = 'array' and jsonb_array_length(pt) = 2
         and app.visual_number_ok(pt -> 0, 0, p_columns) and app.visual_number_ok(pt -> 1, 0, p_rows), false)), false);
$fn$;

create function app.visual_paint_ok(p_value jsonb)
returns boolean language sql immutable set search_path = '' as $fn$
  select coalesce(app.jsonb_has_only_keys(p_value, array['top','bottom','sheen','ink','muted','reflectivity'])
    and app.visual_hex_ok(p_value -> 'top') and app.visual_hex_ok(p_value -> 'bottom') and app.visual_hex_ok(p_value -> 'sheen')
    and app.visual_hex_ok(p_value -> 'ink') and app.visual_hex_ok(p_value -> 'muted')
    and app.visual_number_ok(p_value -> 'reflectivity', 0, 1), false);
$fn$;

create function app.visual_gold_tone_ok(p_value jsonb)
returns boolean language sql immutable set search_path = '' as $fn$
  select coalesce(app.jsonb_has_only_keys(p_value, array['shadow','metal','reflection','groove'])
    and app.visual_hex_ok(p_value -> 'shadow') and app.visual_hex_ok(p_value -> 'metal')
    and app.visual_hex_ok(p_value -> 'reflection') and app.visual_hex_ok(p_value -> 'groove'), false);
$fn$;

create function app.visual_offset_ok(p_value jsonb)
returns boolean language sql immutable set search_path = '' as $fn$
  select coalesce(app.jsonb_has_only_keys(p_value, array['dx','dy','rot'])
    and app.visual_number_ok(p_value -> 'dx', -60, 60) and app.visual_number_ok(p_value -> 'dy', -60, 60)
    and app.visual_number_ok(p_value -> 'rot', -45, 45), false);
$fn$;

-- Content bound to a fragment through one of the registered components.
create function app.visual_content_ok(p_value jsonb)
returns boolean language sql immutable set search_path = '' as $fn$
  select coalesce(case p_value ->> 'component'
    when 'intro' then app.jsonb_has_only_keys(p_value, array['component','label','heading','level','body','actions'])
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

-- Why one width's layout cannot be drawn, or null.
create function app.visual_layout_problem(p_layout jsonb, p_fragments text[], p_name text)
returns text language plpgsql immutable set search_path = '' as $fn$
declare
  v_columns numeric; v_rows numeric; v_cells bigint; v_distinct bigint; v_seams integer;
begin
  if not coalesce(app.jsonb_has_only_keys(p_layout, array['columns','rows','roughness','areas','outlines','edges','seams','shimmer'])
      and app.visual_integer_ok(p_layout -> 'columns', 1, 24) and app.visual_integer_ok(p_layout -> 'rows', 1, 24)
      and app.jsonb_has_only_keys(p_layout -> 'roughness', array['x','y','seed'])
      and app.visual_number_ok(p_layout #> '{roughness,x}', 0, 0.3) and app.visual_number_ok(p_layout #> '{roughness,y}', 0, 0.3)
      and app.visual_text_ok(p_layout #> '{roughness,seed}', 1, 40)
      and jsonb_typeof(p_layout -> 'areas') = 'object' and jsonb_typeof(p_layout -> 'outlines') = 'object'
      and jsonb_typeof(p_layout -> 'edges') = 'object' and jsonb_typeof(p_layout -> 'seams') = 'array'
      and jsonb_typeof(p_layout -> 'shimmer') = 'array', false) then
    return format('the %s layout does not match the supported fields', p_name);
  end if;
  v_columns := (p_layout ->> 'columns')::numeric;
  v_rows := (p_layout ->> 'rows')::numeric;

  -- Areas: every fragment once, inside the grid, tiling it exactly.
  if (select coalesce(array_agg(k order by k), '{}') from jsonb_object_keys(p_layout -> 'areas') k)
     is distinct from (select coalesce(array_agg(f order by f), '{}') from unnest(p_fragments) f) then
    return format('the %s layout must place every piece once', p_name);
  end if;
  if exists (
    select 1 from jsonb_each(p_layout -> 'areas') a
     where not coalesce(jsonb_typeof(a.value) = 'array' and jsonb_array_length(a.value) = 4
       and app.visual_integer_ok(a.value -> 0, 0, 23) and app.visual_integer_ok(a.value -> 1, 0, 23)
       and app.visual_integer_ok(a.value -> 2, 1, 24) and app.visual_integer_ok(a.value -> 3, 1, 24)
       and (a.value ->> 0)::numeric + (a.value ->> 2)::numeric <= v_columns
       and (a.value ->> 1)::numeric + (a.value ->> 3)::numeric <= v_rows, false)) then
    return format('a piece reaches outside the %s grid', p_name);
  end if;
  select count(*), count(distinct (x, y)) into v_cells, v_distinct
    from jsonb_each(p_layout -> 'areas') a,
         generate_series((a.value ->> 0)::integer, (a.value ->> 0)::integer + (a.value ->> 2)::integer - 1) x,
         generate_series((a.value ->> 1)::integer, (a.value ->> 1)::integer + (a.value ->> 3)::integer - 1) y;
  if v_cells <> v_distinct then return format('two pieces overlap in the %s layout', p_name); end if;
  if v_cells <> v_columns * v_rows then return format('the %s layout leaves part of the grid empty', p_name); end if;

  -- Outlines for every fragment; edges only for fragments; every point inside the grid.
  if (select coalesce(array_agg(k order by k), '{}') from jsonb_object_keys(p_layout -> 'outlines') k)
     is distinct from (select coalesce(array_agg(f order by f), '{}') from unnest(p_fragments) f) then
    return format('the %s layout needs an outline for every piece', p_name);
  end if;
  if exists (select 1 from jsonb_each(p_layout -> 'outlines') o where not app.visual_points_ok(o.value, 3, 240, v_columns, v_rows)) then
    return format('a point lies outside the %s grid', p_name);
  end if;
  if exists (select 1 from jsonb_object_keys(p_layout -> 'edges') k where not (k = any(p_fragments))) then
    return format('the %s layout has an edge for a piece that does not exist', p_name);
  end if;
  if exists (
    select 1 from jsonb_each(p_layout -> 'edges') e
     where not coalesce(jsonb_typeof(e.value) = 'array' and jsonb_array_length(e.value) <= 12
       and not exists (select 1 from jsonb_array_elements(e.value) run where not app.visual_points_ok(run, 2, 240, v_columns, v_rows)), false)) then
    return format('a point lies outside the %s grid', p_name);
  end if;

  -- Seams: between two different fragments, inside the grid, filling forwards.
  v_seams := jsonb_array_length(p_layout -> 'seams');
  if v_seams > 160 then return format('the %s layout has too many seams', p_name); end if;
  if exists (
    select 1 from jsonb_array_elements(p_layout -> 'seams') s
     where not coalesce(app.jsonb_has_only_keys(s, array['between','points','fill'])
       and jsonb_typeof(s -> 'between') = 'array' and jsonb_array_length(s -> 'between') = 2
       and app.visual_id_ok(s #> '{between,0}') and app.visual_id_ok(s #> '{between,1}')
       and (s #>> '{between,0}') <> (s #>> '{between,1}')
       and (s #>> '{between,0}') = any(p_fragments) and (s #>> '{between,1}') = any(p_fragments)
       and app.jsonb_has_only_keys(s -> 'fill', array['start','end'])
       and app.visual_number_ok(s #> '{fill,start}', -1, 1) and app.visual_number_ok(s #> '{fill,end}', 0, 1)
       and (s #>> '{fill,end}')::numeric > (s #>> '{fill,start}')::numeric, false)) then
    return format('a seam in the %s layout must lie between two different pieces and fill forwards', p_name);
  end if;
  if exists (select 1 from jsonb_array_elements(p_layout -> 'seams') s where not app.visual_points_ok(s -> 'points', 2, 240, v_columns, v_rows)) then
    return format('a point lies outside the %s grid', p_name);
  end if;
  if jsonb_array_length(p_layout -> 'shimmer') > 6 or exists (
    select 1 from jsonb_array_elements(p_layout -> 'shimmer') i
     where not app.visual_integer_ok(i, 0, greatest(v_seams - 1, -1))) then
    return format('a glint in the %s layout names a seam that does not exist', p_name);
  end if;
  return null;
end;
$fn$;

-- Why a visual document cannot be stored, or null. The Zod schema in visual-document.ts states the
-- same rules; `visual-documents.test.ts` holds the two to the same verdicts.
create function app.visual_document_problem(p_document jsonb)
returns text language plpgsql immutable set search_path = '' as $fn$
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
     where not coalesce(app.jsonb_has_only_keys(f, array['id','label','material','content'])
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
      and app.jsonb_has_only_keys(v_motion -> 'behavior', array['mode','seed','missing','order','distance','rotation','stagger','seamFill'])
      and jsonb_typeof(v_motion #> '{behavior,mode}') = 'string' and v_motion #>> '{behavior,mode}' in ('assembly','repair')
      and app.visual_text_ok(v_motion #> '{behavior,seed}', 1, 40)
      and v_motion -> 'behavior' ? 'missing'
      and (v_motion #> '{behavior,missing}' = 'null'::jsonb or app.visual_id_ok(v_motion #> '{behavior,missing}'))
      and jsonb_typeof(v_motion #> '{behavior,order}') = 'string' and v_motion #>> '{behavior,order}' in ('outside-in','inside-out','reading')
      and app.visual_number_ok(v_motion #> '{behavior,distance}', 0, 1) and app.visual_number_ok(v_motion #> '{behavior,rotation}', 0, 1)
      and app.visual_number_ok(v_motion #> '{behavior,stagger}', 0, 1) and app.visual_number_ok(v_motion #> '{behavior,seamFill}', 0.05, 0.5)
      and jsonb_typeof(v_motion -> 'easing') = 'string' and v_motion ->> 'easing' in ('settle','firm','smooth','linear')
      and app.visual_number_ok(v_motion -> 'lift', 0, 1)
      and app.jsonb_has_only_keys(v_motion -> 'scroll', array['anchor','start','end','smoothing'])
      and jsonb_typeof(v_motion #> '{scroll,anchor}') = 'string' and v_motion #>> '{scroll,anchor}' in ('viewport','page-top')
      and app.visual_number_ok(v_motion #> '{scroll,start}', 0, 2) and app.visual_number_ok(v_motion #> '{scroll,end}', 0, 2)
      and app.visual_number_ok(v_motion #> '{scroll,smoothing}', 0, 1)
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
  v_scroll := v_motion -> 'scroll';
  v_start := (v_scroll ->> 'start')::numeric;
  v_end := (v_scroll ->> 'end')::numeric;
  if (v_scroll ->> 'anchor' = 'page-top' and v_end <= v_start) or (v_scroll ->> 'anchor' = 'viewport' and v_end >= v_start) then
    return 'the composition must be whole after it starts';
  end if;
  if abs(v_end - v_start) < 0.1 then return 'leave at least a tenth of a window between start and whole'; end if;
  return null;
end;
$fn$;

revoke all on function app.visual_id_ok(jsonb), app.visual_hex_ok(jsonb), app.visual_number_ok(jsonb, numeric, numeric),
  app.visual_integer_ok(jsonb, numeric, numeric), app.visual_text_ok(jsonb, integer, integer),
  app.visual_points_ok(jsonb, integer, integer, numeric, numeric), app.visual_paint_ok(jsonb), app.visual_gold_tone_ok(jsonb),
  app.visual_offset_ok(jsonb), app.visual_content_ok(jsonb), app.visual_layout_problem(jsonb, text[], text),
  app.visual_document_problem(jsonb)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. The composition section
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
  else
    return 'that kind of section is not supported';
  end if;
  return null;
end;
$fn$;

-- ---------------------------------------------------------------------------
-- 4. Composition templates (before the guard, which names them)
-- ---------------------------------------------------------------------------

create table public.public_composition_templates (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  id              uuid not null default gen_random_uuid(),
  name            text not null check (length(btrim(name)) between 1 and 80),
  latest_version  integer not null check (latest_version >= 1),
  created_by      uuid not null references auth.users(id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  primary key (organization_id, id)
);

create table public.public_composition_template_versions (
  organization_id uuid not null,
  template_id     uuid not null,
  version         integer not null check (version >= 1),
  document        jsonb not null,
  created_by      uuid not null references auth.users(id),
  created_at      timestamptz not null default now(),
  primary key (organization_id, template_id, version),
  foreign key (organization_id, template_id) references public.public_composition_templates (organization_id, id) on delete cascade
);

-- A version is a fixed record: it is checked as it is written, and never changes after.
create function app.guard_composition_template_version()
returns trigger language plpgsql set search_path = '' as $fn$
declare v_problem text;
begin
  if tg_op = 'UPDATE' then
    raise exception 'a composition template version is immutable' using errcode = '55000';
  end if;
  v_problem := app.visual_document_problem(new.document);
  if v_problem is not null then
    raise exception 'the composition does not match the supported vocabulary: %', v_problem using errcode = '23514';
  end if;
  return new;
end;
$fn$;
revoke all on function app.guard_composition_template_version() from public, anon, authenticated;

create trigger public_composition_template_versions_guard before insert or update on public.public_composition_template_versions
  for each row execute function app.guard_composition_template_version();

alter table public.public_composition_templates enable row level security;
alter table public.public_composition_templates force row level security;
alter table public.public_composition_template_versions enable row level security;
alter table public.public_composition_template_versions force row level security;
-- Read and written only through the functions below.
revoke all on public.public_composition_templates, public.public_composition_template_versions from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The revision guard: composition sections on GildOps' site only, templates of this business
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
-- 5. Template functions, for anyone who manages the business's website
-- ---------------------------------------------------------------------------

-- Saves a document as a new template (p_template_id null) or as the next version of one. Returns
-- the template and the version written. Earlier versions, and every composition made from them,
-- are unchanged.
create function public.save_composition_template(p_organization_id uuid, p_template_id uuid, p_name text, p_document jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare v_actor uuid; v_id uuid; v_version integer;
begin
  v_actor := app.require_public_site_manager(p_organization_id);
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
$fn$;

create function public.list_composition_templates(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform app.require_public_site_manager(p_organization_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'version', t.latest_version, 'updatedAt', t.updated_at)
                     order by t.updated_at desc, t.id)
      from public.public_composition_templates t
     where t.organization_id = p_organization_id), '[]'::jsonb);
end;
$fn$;

-- One version's document, exactly as it was saved.
create function public.composition_template_document(p_organization_id uuid, p_template_id uuid, p_version integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v_document jsonb;
begin
  perform app.require_public_site_manager(p_organization_id);
  select v.document into v_document from public.public_composition_template_versions v
   where v.organization_id = p_organization_id and v.template_id = p_template_id and v.version = p_version;
  if v_document is null then raise exception 'that template version is not in this organization' using errcode = 'GD001'; end if;
  return v_document;
end;
$fn$;

revoke all on function public.save_composition_template(uuid, uuid, text, jsonb),
  public.list_composition_templates(uuid), public.composition_template_document(uuid, uuid, integer)
  from public, anon;
grant execute on function public.save_composition_template(uuid, uuid, text, jsonb),
  public.list_composition_templates(uuid), public.composition_template_document(uuid, uuid, integer)
  to authenticated;
