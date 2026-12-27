-- A business sets how its own app looks before anybody changes it for themselves.
--
-- One row per business: the visual style, corners, spacing and background its members' app starts
-- from. A member's own Appearance still comes first; a field they left alone follows this one. An
-- absent row, or a null, is the platform's own look, so nothing changes for a business that has
-- said nothing. Kept apart from brand_settings because a brand is also drawn on pages strangers
-- open, and none of this ever is: no external policy, and no public projection reads it.
create table public.app_style_settings (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  preset text check (preset in ('minimal', 'layered', 'expressive')),
  density text check (density in ('compact', 'comfortable')),
  shape text check (shape in ('square', 'rounded', 'soft')),
  background text check (background in ('none', 'gradient', 'grid', 'ambient3d')),
  updated_at timestamptz not null default now(),
  updated_by uuid not null references auth.users (id)
);

comment on table public.app_style_settings is
  'Where the look of one business''s app starts: style, spacing, corners, background. A member''s own appearance comes first. Never drawn on a public page.';

alter table public.app_style_settings enable row level security;
alter table public.app_style_settings force row level security;
revoke all on public.app_style_settings from anon, authenticated;

create policy app_style_settings_select on public.app_style_settings
  for select to authenticated
  using (organization_id in (select app.current_tenant_ids()));
create policy app_style_settings_insert on public.app_style_settings
  for insert to authenticated
  with check (organization_id in (select app.current_tenant_ids()) and updated_by = (select auth.uid()) and app.has_capability(organization_id, 'organization.manage'));
create policy app_style_settings_update on public.app_style_settings
  for update to authenticated
  using (organization_id in (select app.current_tenant_ids()) and app.has_capability(organization_id, 'organization.manage'))
  with check (organization_id in (select app.current_tenant_ids()) and updated_by = (select auth.uid()) and app.has_capability(organization_id, 'organization.manage'));

grant select on public.app_style_settings to authenticated;
grant insert (organization_id, preset, density, shape, background, updated_at, updated_by) on public.app_style_settings to authenticated;
grant update (preset, density, shape, background, updated_at, updated_by) on public.app_style_settings to authenticated;

-- One write path with one event; the policies above decide. Empty means the platform's own.
create function public.set_app_style(p_organization_id uuid, p_preset text, p_density text, p_shape text, p_background text)
returns void
language plpgsql
volatile
set search_path = ''
as $fn$
declare
  v_actor uuid := (select auth.uid());
begin
  if v_actor is null then
    raise exception 'set_app_style requires an authenticated caller' using errcode = '42501';
  end if;
  insert into public.app_style_settings (organization_id, preset, density, shape, background, updated_by)
  values (p_organization_id, nullif(p_preset, ''), nullif(p_density, ''), nullif(p_shape, ''), nullif(p_background, ''), v_actor)
  on conflict (organization_id) do update
    set preset = excluded.preset, density = excluded.density, shape = excluded.shape, background = excluded.background,
        updated_at = now(), updated_by = excluded.updated_by;
  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (p_organization_id, v_actor, 'organization', p_organization_id, 'organization.app_style_updated',
    jsonb_build_object('preset', nullif(p_preset, ''), 'density', nullif(p_density, ''), 'shape', nullif(p_shape, ''), 'background', nullif(p_background, '')));
end;
$fn$;

revoke all on function public.set_app_style(uuid, text, text, text, text) from public, anon;
grant execute on function public.set_app_style(uuid, text, text, text, text) to authenticated;

notify pgrst, 'reload schema';
