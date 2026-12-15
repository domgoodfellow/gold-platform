-- Library → Sources and a connection's Resources are read one page at a time, with an exact count,
-- instead of every row in one request. One request was bounded by the API's row limit (`max_rows`),
-- so past it rows vanished without a word and a source beyond it could not be opened.
--
-- Two additions, no change to any existing row, policy or grant:
--
-- 1. An index matching Sources' order (newest first, then name, then id), so a page and its count
--    stay cheap as an organization's inventory grows.
-- 2. `integration_resource_type_counts`: how many resources of each type one connection holds, and
--    how many of them match a name search. A connection's application and type filters show these
--    counts for the whole inventory, never only for the page on screen. It is `security invoker`, so
--    the caller's own row-level security decides which rows are counted: a business counts only its
--    own resources, and a stranger counts nothing.

create index integration_resources_newest_idx
  on public.integration_resources (organization_id, created_at desc, display_name, id);

create function public.integration_resource_type_counts(
  p_organization_id uuid,
  p_connection_id   uuid,
  p_search          text default null
)
returns table (resource_type text, total bigint, matching bigint)
language sql
stable
security invoker
set search_path = ''
as $fn$
  -- `%`, `_` and `\` in a search are matched as written, the same way the application's own page
  -- read escapes them. PostgREST reads `*` in a like pattern as `%` and offers no escape for it, so
  -- it is a wildcard here too: the counts and the rows always agree.
  select r.resource_type,
         count(*) as total,
         count(*) filter (
           where coalesce(btrim(p_search), '') = ''
              or r.display_name ilike
                   '%' || replace(replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_'), '*', '%') || '%'
         ) as matching
    from public.integration_resources r
   where r.organization_id = p_organization_id
     and r.connection_id = p_connection_id
   group by r.resource_type
   order by r.resource_type;
$fn$;

comment on function public.integration_resource_type_counts(uuid, uuid, text) is
  'Per-type resource counts for one connection, all and matching a name search. Security invoker: row-level security on integration_resources decides what is counted.';

revoke all on function public.integration_resource_type_counts(uuid, uuid, text) from public, anon;
grant execute on function public.integration_resource_type_counts(uuid, uuid, text) to authenticated;
