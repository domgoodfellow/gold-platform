-- Library → Sources becomes a working collection: each source is read with the account it came
-- from, that account's connection health and its synchronization, then searched, filtered, sorted
-- and paged in the database. A connection's Resources page reads through the same view.
--
-- Two additions, no change to any existing row, table, policy or grant:
--
-- 1. `integration_source_records`, a view of each resource with its connection and its
--    synchronization. It is `security_invoker`, so the reader's own row-level security on
--    `integration_resources`, `integration_connections` and `integration_resource_syncs` decides
--    every row and every joined value, exactly as reading the three tables directly would. It
--    exposes no column a member could not already read, and leaves out what pages never need: the
--    stored file's path, provider metadata (only a resource's parent folder id is kept), raw
--    connection and synchronization errors, cursors and leases.
--
--    `availability` folds the resource's own state and its connection's health into one value a
--    person can act on, while `status` and `connection_status` keep the two facts apart:
--      connection_unavailable  the connection is in any state but active or disconnected (needs
--                              attention, still connecting, or a state added later), or cannot be read
--      account_disconnected    the account was disconnected
--      not_found               the last listing no longer found it
--      available               the resource is active and so is its connection (an uploaded file
--                              has no connection to fail)
--      needs_attention         the resource itself needs attention, or is in a state added later
--    Connection problems come first (approved precedence); only an active resource on an active
--    connection, or an active upload, is ever available.
--    `availability_rank` orders those problems first; `status_rank` orders a connection's own
--    resources as needs attention, available, then no longer found.
--
--    `kind_key` is what a person reads as the resource's type, as a key, not a label: the resource
--    type, or for an uploaded file `file_upload.` and its name's extension (`file_upload.csv`).
--    The labels live with the application (one definition, translatable); a type sort asks the
--    database for each label's kinds in label order, so this column is what it filters on.
--
-- 2. `integration_source_facets`: how many resources each connection holds of each type and kind,
--    for the collection's filter options and its type order. Grouped in the database, so neither
--    depends on reading every resource; security invoker, so a reader counts only what they may read.

create view public.integration_source_records with (security_invoker = true) as
select r.id,
       r.organization_id,
       r.connection_id,
       r.resource_type,
       r.display_name,
       r.external_id,
       r.status,
       r.created_at,
       nullif(r.metadata ->> 'parent_id', '') as parent_external_id,
       c.connector_key,
       c.account_label,
       c.status as connection_status,
       c.created_at as connection_created_at,
       s.enabled as sync_enabled,
       s.state as sync_state,
       s.last_success_at,
       case
         when r.resource_type = 'file_upload'
           then 'file_upload.' || coalesce(lower(substring(btrim(r.display_name) from '\.([A-Za-z0-9]{2,5})$')), '')
         else r.resource_type
       end as kind_key,
       case r.status when 'needs_attention' then 1 when 'active' then 2 else 3 end as status_rank,
       case
         when r.connection_id is not null and (c.id is null or c.status not in ('active', 'disconnected')) then 'connection_unavailable'
         when c.status = 'disconnected' then 'account_disconnected'
         when r.status = 'disabled' then 'not_found'
         when r.status = 'active' then 'available'
         else 'needs_attention'
       end as availability,
       -- The same conditions in the same order as `availability`, so a rank never disagrees with its label.
       case
         when r.connection_id is not null and (c.id is null or c.status not in ('active', 'disconnected')) then 2
         when c.status = 'disconnected' then 3
         when r.status = 'disabled' then 5
         when r.status = 'active' then 4
         else 1
       end as availability_rank
  from public.integration_resources r
  left join public.integration_connections c
    on c.organization_id = r.organization_id and c.id = r.connection_id
  left join public.integration_resource_syncs s
    on s.organization_id = r.organization_id and s.resource_id = r.id;

comment on view public.integration_source_records is
  'Each resource with its connection and synchronization, for Library Sources and a connection''s Resources. Security invoker: the reader''s row-level security on all three tables applies.';

revoke all on public.integration_source_records from public, anon;
grant select on public.integration_source_records to authenticated;

create function public.integration_source_facets(p_organization_id uuid)
returns table (connection_id uuid, resource_type text, kind_key text, total bigint)
language sql
stable
security invoker
set search_path = ''
as $fn$
  -- Through the view, so `kind_key` is written once; the unused joins are removed by the planner.
  select v.connection_id, v.resource_type, v.kind_key, count(*) as total
    from public.integration_source_records v
   where v.organization_id = p_organization_id
   group by v.connection_id, v.resource_type, v.kind_key
   order by v.connection_id nulls first, v.resource_type, v.kind_key;
$fn$;

comment on function public.integration_source_facets(uuid) is
  'Resources per connection, type and kind (a null connection is an upload), for Library Sources'' filter options and type order. Security invoker: row-level security behind integration_source_records decides what is counted.';

revoke all on function public.integration_source_facets(uuid) from public, anon;
grant execute on function public.integration_source_facets(uuid) to authenticated;
