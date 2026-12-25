-- Two additions to the visual document format, both reusable by any composition:
--
-- 1. A seam may be a crack (`"style": "crack"`): a faint hairline in the page or a surface that no
--    gold fills. Motion never fills it, and it never carries a glint. Without `style` a seam is gold,
--    exactly as before, so every stored document keeps its meaning.
-- 2. A fragment's content may be a demonstration (`"component": "demo"`): a title and up to six
--    items, each a line of words with an optional symbol from a closed set, a quieter detail and an
--    optional mark, arranged as a call, a board of cards, the steps of a rule or a day's agenda. It is
--    text only, like every other component: no markup, image, address or style.
--
-- The Zod schema in visual-document.ts states the same rules; public-site-compositions.test.ts
-- holds the two to the same verdicts.

-- Why one width's layout cannot be drawn, or null. As before, and a seam may be a crack.
create or replace function app.visual_layout_problem(p_layout jsonb, p_fragments text[], p_name text)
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
     where not coalesce(app.jsonb_has_only_keys(s, array['between','points','fill','style'])
       and (s -> 'style' is null or s -> 'style' = '"crack"'::jsonb)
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
  if exists (
    select 1 from jsonb_array_elements(p_layout -> 'shimmer') i
     where (p_layout -> 'seams' -> (i #>> '{}')::integer ->> 'style') = 'crack') then
    return format('a glint in the %s layout runs along a crack; only gold seams catch the light', p_name);
  end if;
  return null;
end;
$fn$;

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
    when 'demo' then app.jsonb_has_only_keys(p_value, array['component','view','title','items'])
      and (p_value ->> 'view') in ('call','board','steps','agenda') and jsonb_typeof(p_value -> 'view') = 'string'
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
$fn$;
