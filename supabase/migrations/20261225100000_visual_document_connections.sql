-- A third motion behaviour for visual documents, reusable by any composition: a connection.
--
-- In a connection nothing moves. The composition is drawn whole, and the gold runs out along its gold
-- seams from one piece (`motion.behavior.origin`), nearest seams first, as the reader scrolls; cracks
-- stay as they are. A connection has no animation tracks. `origin` is optional and absent in the two
-- existing behaviours, so every stored document keeps its meaning.
--
-- The Zod schema in visual-document.ts states the same rules; public-site-compositions.test.ts holds
-- the two to the same verdicts.

-- Why a visual document cannot be stored, or null. As before, and a connection is a behaviour.
create or replace function app.visual_document_problem(p_document jsonb)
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
      and app.jsonb_has_only_keys(v_motion -> 'behavior', array['mode','seed','missing','origin','order','distance','rotation','stagger','seamFill'])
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
$fn$;

revoke all on function app.visual_document_problem(jsonb) from public, anon, authenticated;
