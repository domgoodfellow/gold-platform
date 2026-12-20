-- A business's own hostname can open its public booking page.
--
-- A third surface, as `organization_domains.surface` anticipated: a new value and a new reader,
-- never free text. `book.example.com` opens the business's booking page at its booking address
-- (`organizations.slug`), so a business that already has a website elsewhere adds booking with one
-- DNS record and keeps its site where it is. Resolution is unchanged (`app.resolve_hostname`); the
-- application asks `hostname_booking_slug` where a booking hostname leads.

alter table public.organization_domains drop constraint organization_domains_surface_check;
alter table public.organization_domains
  add constraint organization_domains_surface_check check (surface in ('website', 'portal', 'booking'));

-- Unchanged but for the surface it accepts.
create or replace function public.begin_custom_domain_connection(
  p_organization_id uuid,
  p_hostname        text,
  p_surface         text
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_actor     uuid := (select auth.uid());
  v_host      text := rtrim(lower(btrim(coalesce(p_hostname, ''))), '.');
  v_zone      text;
  v_account   uuid;
  v_entitled  boolean;
  v_id        uuid;
begin
  if v_actor is null then
    raise exception 'begin_custom_domain_connection requires an authenticated caller'
      using errcode = '42501';
  end if;

  if p_organization_id not in (select app.current_tenant_ids())
     or not app.has_capability(p_organization_id, 'organization.manage') then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;

  if v_host = '' or length(v_host) > 253
     or v_host !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$' then
    raise exception 'not a hostname this platform can connect' using errcode = '22023';
  end if;

  if p_surface is null or p_surface not in ('website', 'portal', 'booking') then
    raise exception 'unknown surface: %', p_surface using errcode = '22023';
  end if;

  -- GildOps' own zone is not a custom domain anybody can claim: its addresses come from a slug.
  select ps.platform_public_domain into v_zone from public.platform_settings ps where ps.singleton;
  if v_zone is not null and (v_host = v_zone or right(v_host, length(v_zone) + 1) = '.' || v_zone) then
    raise exception 'that address belongs to GildOps; choose a public name in General settings instead'
      using errcode = '22023';
  end if;

  -- Claimed by an unreleased row anywhere — this business's or another's. Checked here so the
  -- caller gets one distinct refusal, and held by the partial unique index regardless; nothing
  -- about the other claim is selected into a variable, let alone returned.
  if exists (
    select 1 from public.organization_domains d
     where d.hostname operator(extensions.=) v_host::extensions.citext and d.released_at is null
  ) then
    raise exception 'that hostname is already connected' using errcode = '23505';
  end if;

  -- Checked and recorded, not enforced: the canonical Feature is `partial`, so a Product grant does
  -- not cover it, and M17 owns turning this answer into a refusal (CLAUDE.md, Current state).
  select exists (
    select 1
      from public.organization_effective_entitlements(p_organization_id) e
      join public.platform_catalog_features f on f.id = e.feature_id
      join public.platform_catalog_modules m on m.id = f.module_id
     where m.key = 'brand_domains' and f.key = 'custom_domain'
  ) into v_entitled;

  -- The binding is `active` from its first moment, Resend's shape: there is no per-tenant
  -- account at the provider to create, only a name to attach beneath GildOps' own project. It is
  -- placed under the provider's default account when one exists, and never moved afterwards.
  select a.id into v_account
    from public.platform_provider_accounts a
   where a.provider_key = 'vercel' and a.status = 'active' and a.is_default;

  insert into public.organization_provider_bindings
    (organization_id, provider_key, status, provider_account_id)
  values
    (p_organization_id, 'vercel', 'active', v_account)
  on conflict (organization_id, provider_key) do update
    set provider_account_id = coalesce(public.organization_provider_bindings.provider_account_id, excluded.provider_account_id),
        updated_at = now();

  begin
    insert into public.organization_domains
      (organization_id, hostname, surface, provider_key, created_by)
    values
      (p_organization_id, v_host, p_surface, 'vercel', v_actor)
    returning id into v_id;
  exception when unique_violation then
    -- Two callers racing for the same name: the index decided, and the loser hears the same
    -- refusal as above.
    raise exception 'that hostname is already connected' using errcode = '23505';
  end;

  insert into public.events
    (organization_id, actor_id, entity_type, entity_id, action, payload)
  values
    (p_organization_id, v_actor, 'organization', p_organization_id,
     'organization.custom_domain_requested',
     jsonb_build_object('domain_id', v_id, 'hostname', v_host, 'surface', p_surface,
                        'custom_domain_entitled', v_entitled));

  return v_id;
end;
$fn$;

comment on function public.begin_custom_domain_connection(uuid, text, text) is
  'A business naming a hostname it owns for one of its public surfaces. Starts pending; the provider registration and every verification fact are recorded by provider_operator. Refuses a hostname any unreleased row already claims with SQLSTATE 23505 and nothing else.';

revoke all on function public.begin_custom_domain_connection(uuid, text, text) from public, anon;
grant execute on function public.begin_custom_domain_connection(uuid, text, text) to authenticated;

-- Where a booking hostname leads: the business's booking address, only while it publishes
-- bookings (the same test `booking_organization` applies). Empty for any other surface, an
-- unverified or released hostname, a business with no booking address, and a made-up name: one
-- answer, so nothing distinguishes an almost-valid hostname. Accepts no organization id.
create function public.hostname_booking_slug(p_hostname text)
returns text
language sql
stable
security definer
set search_path = ''
as $fn$
  select o.slug
    from app.resolve_hostname(p_hostname) r
    join public.organizations o on o.id = r.organization_id
   where r.surface = 'booking'
     and o.slug is not null
     and app.publishes_bookings(o.id)
   limit 1;
$fn$;

comment on function public.hostname_booking_slug(text) is
  'A booking hostname to the business''s public booking address, while it publishes bookings. Null for anything else. Accepts no organization id.';

revoke all on function public.hostname_booking_slug(text) from public;
grant execute on function public.hostname_booking_slug(text) to anon, authenticated;
