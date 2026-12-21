-- Organization Knowledge articles (ADR-069).
--
-- A business writes its own procedures, policies and training material in Library → Knowledge.
-- This migration:
--
--   1. adds three permissions — knowledge.read, knowledge.edit, knowledge.publish — granted so that
--      no existing role loses anything: every role may read, and roles that change business
--      settings (or hold every earlier permission) may also write and publish;
--   2. adds an article and its revisions. A published revision never changes again; editing a
--      published article starts a draft that readers do not see; every revision is kept;
--   3. moves every change behind functions that check those permissions, refuse a change based on
--      a version that is no longer current, and leave one entry in the business's event log;
--   4. lets a member read only through row-level security on their own active membership: a
--      published article with knowledge.read, drafts, archived articles and history with
--      knowledge.edit. Platform staff authority never stands in.
--
-- "Published" is internal. Nothing here is readable signed out, nothing is offered to an AI agent
-- (agents still read only published websites through ai_assistant_knowledge_sources), and nothing is shared
-- outside the organization.

-- ---------------------------------------------------------------------------
-- 1. Permissions
-- ---------------------------------------------------------------------------
create function pg_temp.add_knowledge_capabilities() returns void
language plpgsql as $$
declare
  v_constraint text; v_before text[]; v_after text[];
  v_add constant text[] := array['knowledge.read', 'knowledge.edit', 'knowledge.publish'];
begin
  select pg_get_constraintdef(oid) into v_constraint from pg_constraint
    where conrelid = 'public.roles'::regclass and conname = 'roles_capabilities_known';
  select array_agg(distinct m[1]) into v_before from regexp_matches(v_constraint, '''([^'']+)''::text', 'g') m;
  v_after := v_before || array(select c from unnest(v_add) c where not c = any(v_before));
  alter table public.roles drop constraint roles_capabilities_known;
  execute format('alter table public.roles add constraint roles_capabilities_known check (capabilities <@ array[%s]::text[])',
    (select string_agg(quote_literal(c), ',' order by c) from unnest(v_after) c));
  -- Only additions, so no business can be left without someone who manages roles.
  alter table public.roles disable trigger roles_capabilities_update_guard;
  update public.roles set capabilities = capabilities || array['knowledge.read']
    where not 'knowledge.read' = any(capabilities);
  update public.roles set capabilities = capabilities
      || array(select c from unnest(array['knowledge.edit', 'knowledge.publish']) c where not c = any(capabilities))
    where ('organization.manage' = any(capabilities) or capabilities @> v_before)
      and not capabilities @> array['knowledge.edit', 'knowledge.publish'];
  alter table public.roles enable trigger roles_capabilities_update_guard;
  if (select tgenabled from pg_trigger where tgrelid = 'public.roles'::regclass and tgname = 'roles_capabilities_update_guard') <> 'O' then
    raise exception 'roles_capabilities_update_guard was not restored';
  end if;
end $$;
select pg_temp.add_knowledge_capabilities();
drop function pg_temp.add_knowledge_capabilities();

-- Template and draft-setup roles gain the same, by the same rules.
create function pg_temp.knowledge_role(p_role jsonb) returns jsonb
language sql immutable as $$
  select jsonb_set(p_role, '{capabilities}', to_jsonb(array(select distinct c from unnest(
    array(select jsonb_array_elements_text(coalesce(p_role->'capabilities', '[]'::jsonb)))
    || array['knowledge.read']
    || case when coalesce(p_role->'capabilities' ? 'organization.manage', false)
            then array['knowledge.edit', 'knowledge.publish'] else array[]::text[] end) c order by c)));
$$;
-- A template's roles are copies of the role presets (`lib/domain/tenancy/role-presets.ts`): a role
-- named after a preset takes that preset's knowledge permissions; any other role takes the rule above.
create function pg_temp.knowledge_template_role(p_role jsonb) returns jsonb
language sql immutable as $$
  select coalesce(
    (select jsonb_set(p_role, '{capabilities}', to_jsonb(array(select distinct c from unnest(
       array(select jsonb_array_elements_text(coalesce(p_role->'capabilities', '[]'::jsonb))) || preset.knowledge) c order by c)))
       from (values
         ('Administrator', array['knowledge.read', 'knowledge.edit', 'knowledge.publish']),
         ('Manager', array['knowledge.read', 'knowledge.edit', 'knowledge.publish']),
         ('Sales', array['knowledge.read']),
         ('Support', array['knowledge.read']),
         ('Dispatcher', array['knowledge.read']),
         ('Technician', array['knowledge.read']),
         ('Viewer', array['knowledge.read'])) as preset(name, knowledge)
      where preset.name = p_role->>'name'),
    pg_temp.knowledge_role(p_role));
$$;
update public.industry_templates t
   set shape = jsonb_set(t.shape, '{roles}', (
     select jsonb_agg(pg_temp.knowledge_template_role(r) order by position)
       from jsonb_array_elements(t.shape->'roles') with ordinality as e(r, position)))
 where jsonb_typeof(t.shape->'roles') = 'array'
   and exists (select 1 from jsonb_array_elements(t.shape->'roles') r where not coalesce(r->'capabilities' ? 'knowledge.read', false));
with updated as (
  update public.configuration_proposals p
     set shape = jsonb_set(p.shape, '{roles}', (
       select jsonb_agg(pg_temp.knowledge_role(r) order by position)
         from jsonb_array_elements(p.shape->'roles') with ordinality as e(r, position)))
   where p.outcome in ('draft', 'failed')
     and jsonb_typeof(p.shape->'roles') = 'array'
     and exists (select 1 from jsonb_array_elements(p.shape->'roles') r where not coalesce(r->'capabilities' ? 'knowledge.read', false))
  returning p.id, p.organization_id, p.outcome
)
insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  select organization_id, '00000000-0000-4000-8000-0000000000a3', 'configuration_proposal', id, 'configuration_proposal.roles_updated',
         jsonb_build_object('added', 'knowledge permissions', 'outcome', outcome, 'recorded_by', 'migration',
           'migration', '20261221100000_organization_knowledge_articles')
    from updated;
drop function pg_temp.knowledge_template_role(jsonb);
drop function pg_temp.knowledge_role(jsonb);

-- ---------------------------------------------------------------------------
-- 2. Articles and revisions
-- ---------------------------------------------------------------------------
create table public.knowledge_articles (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  draft_revision_id uuid,
  published_revision_id uuid,
  version integer not null default 1 check (version > 0),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  updated_by uuid not null references auth.users (id),
  updated_at timestamptz not null default now(),
  archived_by uuid references auth.users (id),
  archived_at timestamptz,
  primary key (organization_id, id),
  unique (id),
  -- Lifecycle and pointers agree: never-published drafts have only a draft; a published article
  -- has a published revision; an archived one remembers when.
  check ((status = 'draft' and published_revision_id is null and draft_revision_id is not null and archived_at is null)
      or (status = 'published' and published_revision_id is not null and archived_at is null)
      or (status = 'archived' and archived_at is not null and archived_by is not null))
);

comment on table public.knowledge_articles is
  'An organization''s own article in Library → Knowledge (ADR-069). Internal to the organization: published means visible to its members with knowledge.read, never public and never read by an AI agent. Changed only through the knowledge article functions.';
comment on column public.knowledge_articles.version is
  'Raised by every change. A change names the version it was based on and is refused if the article has moved on, so nobody''s work is overwritten silently.';

create table public.knowledge_article_revisions (
  organization_id uuid not null,
  article_id uuid not null,
  id uuid not null default gen_random_uuid(),
  revision_number integer not null check (revision_number > 0),
  title text not null check (length(btrim(title)) between 1 and 200),
  summary text not null default '' check (length(summary) <= 500),
  category text not null default '' check (length(category) <= 80),
  body text not null default '' check (length(body) <= 200000),
  change_note text not null default '' check (length(change_note) <= 500),
  restored_from_revision_id uuid,
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  updated_by uuid not null references auth.users (id),
  updated_at timestamptz not null default now(),
  published_by uuid references auth.users (id),
  published_at timestamptz,
  primary key (organization_id, id),
  unique (id),
  unique (organization_id, article_id, revision_number),
  -- A revision belongs to an article of the same organization; another organization's article
  -- cannot be named.
  foreign key (organization_id, article_id) references public.knowledge_articles (organization_id, id) on delete cascade,
  check ((published_at is null) = (published_by is null))
);

alter table public.knowledge_article_revisions
  add constraint knowledge_revision_restored_from_same_article
  foreign key (organization_id, restored_from_revision_id) references public.knowledge_article_revisions (organization_id, id);
alter table public.knowledge_articles
  add constraint knowledge_article_draft_belongs_here
  foreign key (organization_id, draft_revision_id) references public.knowledge_article_revisions (organization_id, id) deferrable initially deferred,
  add constraint knowledge_article_published_belongs_here
  foreign key (organization_id, published_revision_id) references public.knowledge_article_revisions (organization_id, id) deferrable initially deferred;

create index knowledge_articles_listing on public.knowledge_articles (organization_id, status, updated_at desc);
create index knowledge_article_revisions_history on public.knowledge_article_revisions (organization_id, article_id, revision_number desc);

comment on table public.knowledge_article_revisions is
  'One revision of a knowledge article. A published revision (published_at set) never changes again; the working draft is the one revision without published_at and is updated in place until it is published.';

-- A published revision is immutable, and a revision always stays with its article.
create function app.guard_knowledge_article_revision()
returns trigger language plpgsql set search_path = '' as $fn$
begin
  if tg_op = 'DELETE' then
    if old.published_at is not null and exists (select 1 from public.knowledge_articles a where a.organization_id = old.organization_id and a.id = old.article_id) then
      raise exception 'A published revision is kept.' using errcode = '55000';
    end if;
    return old;
  end if;
  if old.published_at is not null then
    raise exception 'A published revision cannot be changed. Edit the article to start a draft.' using errcode = '55000';
  end if;
  if new.organization_id is distinct from old.organization_id or new.article_id is distinct from old.article_id
     or new.revision_number is distinct from old.revision_number or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at then
    raise exception 'A revision stays with its article.' using errcode = '55000';
  end if;
  return new;
end
$fn$;
revoke all on function app.guard_knowledge_article_revision() from public;
create trigger knowledge_article_revision_guard
  before update or delete on public.knowledge_article_revisions
  for each row execute function app.guard_knowledge_article_revision();

-- ---------------------------------------------------------------------------
-- 3. Who may read
-- ---------------------------------------------------------------------------
alter table public.knowledge_articles enable row level security;
alter table public.knowledge_articles force row level security;
alter table public.knowledge_article_revisions enable row level security;
alter table public.knowledge_article_revisions force row level security;
revoke all on public.knowledge_articles from public, anon, authenticated;
revoke all on public.knowledge_article_revisions from public, anon, authenticated;
grant select on public.knowledge_articles to authenticated;
grant select on public.knowledge_article_revisions to authenticated;

create policy knowledge_articles_read on public.knowledge_articles
  for select to authenticated
  using (app.has_capability(organization_id, 'knowledge.edit')
      or (status = 'published' and app.has_capability(organization_id, 'knowledge.read')));

create policy knowledge_article_revisions_read on public.knowledge_article_revisions
  for select to authenticated
  using (app.has_capability(organization_id, 'knowledge.edit')
      or (app.has_capability(organization_id, 'knowledge.read') and exists (
            select 1 from public.knowledge_articles a
             where a.organization_id = knowledge_article_revisions.organization_id
               and a.id = knowledge_article_revisions.article_id
               and a.status = 'published'
               and a.published_revision_id = knowledge_article_revisions.id)));

-- ---------------------------------------------------------------------------
-- 4. Changes, only through these functions
-- ---------------------------------------------------------------------------

-- The article a change is about, locked, after the caller's permission and the version are checked.
create function app.knowledge_article_for_change(p_organization_id uuid, p_article_id uuid, p_expected_version integer, p_capability text)
returns public.knowledge_articles language plpgsql volatile security definer set search_path = '' as $fn$
declare v_article public.knowledge_articles;
begin
  if (select auth.uid()) is null or not app.has_capability(p_organization_id, p_capability) then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  select * into v_article from public.knowledge_articles
   where organization_id = p_organization_id and id = p_article_id for update;
  if not found then
    raise exception 'That article could not be found.' using errcode = 'P0002';
  end if;
  if p_expected_version is distinct from v_article.version then
    raise exception 'Someone else changed this article. Reload it, then apply your changes again.' using errcode = '40001';
  end if;
  return v_article;
end
$fn$;
revoke all on function app.knowledge_article_for_change(uuid, uuid, integer, text) from public, anon, authenticated;

create function app.knowledge_article_text(p_title text, p_summary text, p_category text, p_body text, p_change_note text)
returns void language plpgsql immutable set search_path = '' as $fn$
begin
  if p_title is null or length(btrim(p_title)) = 0 then raise exception 'Enter a title.' using errcode = '22023'; end if;
  if length(btrim(p_title)) > 200 then raise exception 'A title can be up to 200 characters.' using errcode = '22023'; end if;
  if length(coalesce(p_summary, '')) > 500 then raise exception 'A summary can be up to 500 characters.' using errcode = '22023'; end if;
  if length(coalesce(p_category, '')) > 80 then raise exception 'A category can be up to 80 characters.' using errcode = '22023'; end if;
  if length(coalesce(p_body, '')) > 200000 then raise exception 'An article can be up to 200,000 characters.' using errcode = '22023'; end if;
  if length(coalesce(p_change_note, '')) > 500 then raise exception 'A change note can be up to 500 characters.' using errcode = '22023'; end if;
end
$fn$;
revoke all on function app.knowledge_article_text(text, text, text, text, text) from public, anon, authenticated;

create function app.record_knowledge_event(p_organization_id uuid, p_article_id uuid, p_action text, p_payload jsonb)
returns void language sql volatile security definer set search_path = '' as $fn$
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, (select auth.uid()), 'knowledge_article', p_article_id, p_action, p_payload);
$fn$;
revoke all on function app.record_knowledge_event(uuid, uuid, text, jsonb) from public, anon, authenticated;

create function public.create_knowledge_article(
  p_organization_id uuid, p_title text, p_summary text default '', p_category text default '', p_body text default ''
) returns table (article_id uuid, version integer)
language plpgsql volatile security definer set search_path = '' as $fn$
declare v_actor uuid := (select auth.uid()); v_article uuid := gen_random_uuid(); v_revision uuid := gen_random_uuid();
begin
  if v_actor is null or not app.has_capability(p_organization_id, 'knowledge.edit') then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  perform app.knowledge_article_text(p_title, p_summary, p_category, p_body, '');
  insert into public.knowledge_articles (organization_id, id, status, draft_revision_id, created_by, updated_by)
    values (p_organization_id, v_article, 'draft', v_revision, v_actor, v_actor);
  insert into public.knowledge_article_revisions (organization_id, article_id, id, revision_number, title, summary, category, body, created_by, updated_by)
    values (p_organization_id, v_article, v_revision, 1, btrim(p_title), btrim(coalesce(p_summary, '')), btrim(coalesce(p_category, '')), coalesce(p_body, ''), v_actor, v_actor);
  perform app.record_knowledge_event(p_organization_id, v_article, 'knowledge_article.created', jsonb_build_object('revision_number', 1));
  return query select v_article, 1;
end
$fn$;
revoke all on function public.create_knowledge_article(uuid, text, text, text, text) from public, anon;
grant execute on function public.create_knowledge_article(uuid, text, text, text, text) to authenticated;

-- Saves the working draft, starting one from the published revision when there is none.
create function public.save_knowledge_article_draft(
  p_organization_id uuid, p_article_id uuid, p_expected_version integer,
  p_title text, p_summary text default '', p_category text default '', p_body text default '', p_change_note text default ''
) returns integer
language plpgsql volatile security definer set search_path = '' as $fn$
declare v_actor uuid := (select auth.uid()); v_article public.knowledge_articles; v_revision uuid; v_next integer;
begin
  v_article := app.knowledge_article_for_change(p_organization_id, p_article_id, p_expected_version, 'knowledge.edit');
  if v_article.status = 'archived' then
    raise exception 'This article is archived. Restore it before editing.' using errcode = '55000';
  end if;
  perform app.knowledge_article_text(p_title, p_summary, p_category, p_body, p_change_note);
  if v_article.draft_revision_id is null then
    select coalesce(max(revision_number), 0) + 1 into v_next from public.knowledge_article_revisions
     where organization_id = p_organization_id and article_id = p_article_id;
    insert into public.knowledge_article_revisions (organization_id, article_id, revision_number, title, summary, category, body, change_note, created_by, updated_by)
      values (p_organization_id, p_article_id, v_next, btrim(p_title), btrim(coalesce(p_summary, '')), btrim(coalesce(p_category, '')), coalesce(p_body, ''), btrim(coalesce(p_change_note, '')), v_actor, v_actor)
      returning id into v_revision;
    perform app.record_knowledge_event(p_organization_id, p_article_id, 'knowledge_article.draft_started', jsonb_build_object('revision_number', v_next));
  else
    update public.knowledge_article_revisions
       set title = btrim(p_title), summary = btrim(coalesce(p_summary, '')), category = btrim(coalesce(p_category, '')),
           body = coalesce(p_body, ''), change_note = btrim(coalesce(p_change_note, '')), updated_by = v_actor, updated_at = now()
     where organization_id = p_organization_id and id = v_article.draft_revision_id;
    v_revision := v_article.draft_revision_id;
  end if;
  update public.knowledge_articles
     set draft_revision_id = v_revision, version = version + 1, updated_by = v_actor, updated_at = now()
   where organization_id = p_organization_id and id = p_article_id;
  return v_article.version + 1;
end
$fn$;
revoke all on function public.save_knowledge_article_draft(uuid, uuid, integer, text, text, text, text, text) from public, anon;
grant execute on function public.save_knowledge_article_draft(uuid, uuid, integer, text, text, text, text, text) to authenticated;

create function public.publish_knowledge_article(p_organization_id uuid, p_article_id uuid, p_expected_version integer)
returns integer
language plpgsql volatile security definer set search_path = '' as $fn$
declare v_actor uuid := (select auth.uid()); v_article public.knowledge_articles; v_number integer;
begin
  v_article := app.knowledge_article_for_change(p_organization_id, p_article_id, p_expected_version, 'knowledge.publish');
  if v_article.status = 'archived' then
    raise exception 'This article is archived. Restore it before publishing.' using errcode = '55000';
  end if;
  if v_article.draft_revision_id is null then
    raise exception 'There is no draft to publish.' using errcode = '55000';
  end if;
  update public.knowledge_article_revisions set published_at = now(), published_by = v_actor
   where organization_id = p_organization_id and id = v_article.draft_revision_id
   returning revision_number into v_number;
  update public.knowledge_articles
     set status = 'published', published_revision_id = v_article.draft_revision_id, draft_revision_id = null,
         version = version + 1, updated_by = v_actor, updated_at = now()
   where organization_id = p_organization_id and id = p_article_id;
  perform app.record_knowledge_event(p_organization_id, p_article_id, 'knowledge_article.published', jsonb_build_object('revision_number', v_number));
  return v_article.version + 1;
end
$fn$;
revoke all on function public.publish_knowledge_article(uuid, uuid, integer) from public, anon;
grant execute on function public.publish_knowledge_article(uuid, uuid, integer) to authenticated;

-- Throws the working draft away. An article that was never published has nothing to fall back
-- to, so it is archived instead.
create function public.discard_knowledge_article_draft(p_organization_id uuid, p_article_id uuid, p_expected_version integer)
returns integer
language plpgsql volatile security definer set search_path = '' as $fn$
declare v_actor uuid := (select auth.uid()); v_article public.knowledge_articles; v_number integer;
begin
  v_article := app.knowledge_article_for_change(p_organization_id, p_article_id, p_expected_version, 'knowledge.edit');
  if v_article.draft_revision_id is null then
    raise exception 'There is no draft to discard.' using errcode = '55000';
  end if;
  if v_article.published_revision_id is null then
    raise exception 'This article has never been published. Archive it instead.' using errcode = '55000';
  end if;
  update public.knowledge_articles
     set draft_revision_id = null, version = version + 1, updated_by = v_actor, updated_at = now()
   where organization_id = p_organization_id and id = p_article_id;
  delete from public.knowledge_article_revisions where organization_id = p_organization_id and id = v_article.draft_revision_id
    returning revision_number into v_number;
  perform app.record_knowledge_event(p_organization_id, p_article_id, 'knowledge_article.draft_discarded', jsonb_build_object('revision_number', v_number));
  return v_article.version + 1;
end
$fn$;
revoke all on function public.discard_knowledge_article_draft(uuid, uuid, integer) from public, anon;
grant execute on function public.discard_knowledge_article_draft(uuid, uuid, integer) to authenticated;

-- Copies an earlier revision into the working draft. Every revision stays as it was.
create function public.restore_knowledge_article_revision(p_organization_id uuid, p_article_id uuid, p_revision_id uuid, p_expected_version integer)
returns integer
language plpgsql volatile security definer set search_path = '' as $fn$
declare v_actor uuid := (select auth.uid()); v_article public.knowledge_articles; v_source public.knowledge_article_revisions; v_revision uuid; v_next integer;
begin
  v_article := app.knowledge_article_for_change(p_organization_id, p_article_id, p_expected_version, 'knowledge.edit');
  if v_article.status = 'archived' then
    raise exception 'This article is archived. Restore it before editing.' using errcode = '55000';
  end if;
  select * into v_source from public.knowledge_article_revisions
   where organization_id = p_organization_id and article_id = p_article_id and id = p_revision_id;
  if not found then
    raise exception 'That revision could not be found.' using errcode = 'P0002';
  end if;
  if v_article.draft_revision_id is null then
    select coalesce(max(revision_number), 0) + 1 into v_next from public.knowledge_article_revisions
     where organization_id = p_organization_id and article_id = p_article_id;
    insert into public.knowledge_article_revisions (organization_id, article_id, revision_number, title, summary, category, body, change_note, restored_from_revision_id, created_by, updated_by)
      values (p_organization_id, p_article_id, v_next, v_source.title, v_source.summary, v_source.category, v_source.body,
              format('Restored from revision %s', v_source.revision_number), v_source.id, v_actor, v_actor)
      returning id into v_revision;
  else
    if v_article.draft_revision_id = p_revision_id then
      raise exception 'That revision is the current draft.' using errcode = '55000';
    end if;
    update public.knowledge_article_revisions
       set title = v_source.title, summary = v_source.summary, category = v_source.category, body = v_source.body,
           change_note = format('Restored from revision %s', v_source.revision_number), restored_from_revision_id = v_source.id,
           updated_by = v_actor, updated_at = now()
     where organization_id = p_organization_id and id = v_article.draft_revision_id;
    v_revision := v_article.draft_revision_id;
  end if;
  update public.knowledge_articles
     set draft_revision_id = v_revision, version = version + 1, updated_by = v_actor, updated_at = now()
   where organization_id = p_organization_id and id = p_article_id;
  perform app.record_knowledge_event(p_organization_id, p_article_id, 'knowledge_article.revision_restored', jsonb_build_object('from_revision_number', v_source.revision_number));
  return v_article.version + 1;
end
$fn$;
revoke all on function public.restore_knowledge_article_revision(uuid, uuid, uuid, integer) from public, anon;
grant execute on function public.restore_knowledge_article_revision(uuid, uuid, uuid, integer) to authenticated;

create function public.archive_knowledge_article(p_organization_id uuid, p_article_id uuid, p_expected_version integer)
returns integer
language plpgsql volatile security definer set search_path = '' as $fn$
declare v_actor uuid := (select auth.uid()); v_article public.knowledge_articles;
begin
  v_article := app.knowledge_article_for_change(p_organization_id, p_article_id, p_expected_version, 'knowledge.publish');
  if v_article.status = 'archived' then
    raise exception 'This article is already archived.' using errcode = '55000';
  end if;
  update public.knowledge_articles
     set status = 'archived', archived_at = now(), archived_by = v_actor, version = version + 1, updated_by = v_actor, updated_at = now()
   where organization_id = p_organization_id and id = p_article_id;
  perform app.record_knowledge_event(p_organization_id, p_article_id, 'knowledge_article.archived', '{}'::jsonb);
  return v_article.version + 1;
end
$fn$;
revoke all on function public.archive_knowledge_article(uuid, uuid, integer) from public, anon;
grant execute on function public.archive_knowledge_article(uuid, uuid, integer) to authenticated;

-- Back to published when there is a published revision, otherwise back to a draft.
create function public.unarchive_knowledge_article(p_organization_id uuid, p_article_id uuid, p_expected_version integer)
returns integer
language plpgsql volatile security definer set search_path = '' as $fn$
declare v_actor uuid := (select auth.uid()); v_article public.knowledge_articles;
begin
  v_article := app.knowledge_article_for_change(p_organization_id, p_article_id, p_expected_version, 'knowledge.publish');
  if v_article.status <> 'archived' then
    raise exception 'This article is not archived.' using errcode = '55000';
  end if;
  update public.knowledge_articles
     set status = case when published_revision_id is null then 'draft' else 'published' end,
         archived_at = null, archived_by = null, version = version + 1, updated_by = v_actor, updated_at = now()
   where organization_id = p_organization_id and id = p_article_id;
  perform app.record_knowledge_event(p_organization_id, p_article_id, 'knowledge_article.unarchived', '{}'::jsonb);
  return v_article.version + 1;
end
$fn$;
revoke all on function public.unarchive_knowledge_article(uuid, uuid, integer) from public, anon;
grant execute on function public.unarchive_knowledge_article(uuid, uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Reading a page of articles
-- ---------------------------------------------------------------------------
-- Runs as the caller, so row-level security decides what is listed. A reader sees each article as
-- its published revision; a writer sees the working draft where there is one. Search covers the
-- title, summary, category and body of the revision shown, with % and _ taken as text.
create function public.knowledge_article_page(
  p_organization_id uuid, p_query text default '', p_status text default '', p_category text default '',
  p_limit integer default 25, p_offset integer default 0
) returns jsonb
language sql stable security invoker set search_path = '' as $fn$
  with shown as (
    select a.id, a.status, a.version, a.updated_at, a.updated_by, a.created_by,
           a.draft_revision_id is not null as has_draft, a.published_revision_id is not null as has_published,
           r.title, r.summary, r.category, r.body, r.revision_number
      from public.knowledge_articles a
      join public.knowledge_article_revisions r
        on r.organization_id = a.organization_id
       and r.id = case when app.has_capability(a.organization_id, 'knowledge.edit')
                       then coalesce(a.draft_revision_id, a.published_revision_id)
                       else a.published_revision_id end
     where a.organization_id = p_organization_id
       and (case when coalesce(p_status, '') = '' then a.status <> 'archived' else a.status = p_status end)
       and (coalesce(p_category, '') = '' or lower(r.category) = lower(p_category))
       and (coalesce(btrim(p_query), '') = '' or not exists (
             select 1 from regexp_split_to_table(lower(btrim(p_query)), '\s+') term
              where position(term in lower(r.title || ' ' || r.summary || ' ' || r.category || ' ' || r.body)) = 0))
  )
  select jsonb_build_object(
    'total', (select count(*) from shown),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'status', s.status, 'version', s.version, 'updatedAt', s.updated_at, 'updatedBy', s.updated_by,
        'hasDraft', s.has_draft, 'hasPublished', s.has_published,
        'title', s.title, 'summary', s.summary, 'category', s.category, 'revisionNumber', s.revision_number)
        order by s.updated_at desc, s.id)
      from (select * from shown order by updated_at desc, id limit greatest(1, least(coalesce(p_limit, 25), 100)) offset greatest(0, coalesce(p_offset, 0))) s), '[]'::jsonb),
    'categories', coalesce((select jsonb_agg(distinct r.category order by r.category)
        from public.knowledge_articles a
        join public.knowledge_article_revisions r on r.organization_id = a.organization_id
         and r.id = case when app.has_capability(a.organization_id, 'knowledge.edit')
                         then coalesce(a.draft_revision_id, a.published_revision_id) else a.published_revision_id end
       where a.organization_id = p_organization_id and a.status <> 'archived' and r.category <> ''), '[]'::jsonb));
$fn$;
revoke all on function public.knowledge_article_page(uuid, text, text, text, integer, integer) from public, anon;
grant execute on function public.knowledge_article_page(uuid, text, text, text, integer, integer) to authenticated;
