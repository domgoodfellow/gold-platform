-- Developer owns the technical registry (ADR-062).
--
-- `platform.catalogue` used to cover two different jobs: engineering the platform (what Products,
-- Modules and Features exist and how far each is built, which meters exist, which connectors and
-- connector apps are registered and what they support) and shaping what GildOps offers (what a
-- plan switches on, which starting templates new businesses may choose). The first is now the
-- Developer area's, under its own permission, `platform.developer`. The second stays with
-- `platform.catalogue`, whose plan and template functions and policies are untouched.
--
-- No record is moved, copied or rewritten. Every member of staff who held `platform.catalogue`
-- before this migration also holds `platform.developer` after it, so nobody loses what they could
-- do; from here on the two are granted separately.

-- ---------------------------------------------------------------------------
-- 1. The permission
-- ---------------------------------------------------------------------------

alter table public.platform_staff drop constraint platform_staff_capabilities_known;
alter table public.platform_staff add constraint platform_staff_capabilities_known
  check (capabilities <@ array['platform.organizations', 'platform.catalogue', 'platform.providers', 'platform.health', 'platform.developer']::text[]);
alter table public.platform_staff alter column capabilities
  set default array['platform.organizations', 'platform.catalogue', 'platform.providers', 'platform.health', 'platform.developer']::text[];

update public.platform_staff
   set capabilities = capabilities || array['platform.developer']
 where 'platform.catalogue' = any (capabilities)
   and not ('platform.developer' = any (capabilities));

-- ---------------------------------------------------------------------------
-- 2. The registry's functions: the same bodies, checked against the Developer permission
-- ---------------------------------------------------------------------------

do $$
declare v_fn regprocedure; v_def text;
begin
  foreach v_fn in array array[
    'public.update_catalog_product(text, text, text, text, text, integer)'::regprocedure,
    'public.update_catalog_module(uuid, text, text, integer)'::regprocedure,
    'public.update_catalog_feature(uuid, text, text, text, text, text, text, boolean, boolean, text[], text[], integer)'::regprocedure,
    'public.update_platform_product(text, text, text, text, integer)'::regprocedure,
    'public.platform_meter_observations()'::regprocedure,
    'public.upsert_platform_connector(text, text, text, text, text, text, text, text, boolean, integer, text, text, text, text, text[])'::regprocedure,
    'public.set_platform_connector_app(text, text, text, text, integer, text, text, text)'::regprocedure,
    'public.remove_platform_connector_app(text, text)'::regprocedure,
    'public.set_connector_app_feature(uuid, uuid, text, text)'::regprocedure,
    'public.remove_connector_app_feature(uuid, uuid)'::regprocedure,
    'public.platform_connector_usage()'::regprocedure]
  loop
    v_def := pg_get_functiondef(v_fn);
    if position('''platform.catalogue''' in v_def) = 0 then
      raise exception '% does not name platform.catalogue', v_fn;
    end if;
    execute replace(v_def, '''platform.catalogue''', '''platform.developer''');
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 3. The registry's reads and the connector logos
-- ---------------------------------------------------------------------------

drop policy platform_connectors_select on public.platform_connectors;
create policy platform_connectors_select on public.platform_connectors as permissive for select to authenticated
  using ((is_public OR ( SELECT app.has_platform_capability('platform.developer') AS has_platform_capability)));

drop policy platform_connector_app_features_select on public.platform_connector_app_features;
create policy platform_connector_app_features_select on public.platform_connector_app_features as permissive for select to authenticated
  using (( SELECT ( SELECT app.has_platform_capability('platform.developer') AS has_platform_capability) AS is_platform_staff));

drop policy platform_catalog_runtime_mappings_select on public.platform_catalog_runtime_mappings;
create policy platform_catalog_runtime_mappings_select on public.platform_catalog_runtime_mappings as permissive for select to authenticated
  using (((mapping_kind <> 'provider_key'::text)
       OR ( SELECT (( SELECT app.has_platform_capability('platform.developer') AS has_platform_capability)
                 OR ( SELECT app.has_platform_capability('platform.providers') AS has_platform_capability)) AS is_platform_staff)));

-- Provider services and what they support are read beside the registry (a feature's required
-- capabilities, a connector app's service states) and by provider operators.
drop policy platform_provider_services_select on public.platform_provider_services;
create policy platform_provider_services_select on public.platform_provider_services as permissive for select to authenticated
  using (( SELECT (( SELECT app.has_platform_capability('platform.providers') AS has_platform_capability)
                OR ( SELECT app.has_platform_capability('platform.developer') AS has_platform_capability)) AS is_platform_staff));

drop policy platform_provider_service_features_select on public.platform_provider_service_features;
create policy platform_provider_service_features_select on public.platform_provider_service_features as permissive for select to authenticated
  using (( SELECT (( SELECT app.has_platform_capability('platform.providers') AS has_platform_capability)
                OR ( SELECT app.has_platform_capability('platform.developer') AS has_platform_capability)) AS is_platform_staff));

drop policy platform_providers_platform_select on public.platform_providers;
create policy platform_providers_platform_select on public.platform_providers as permissive for select to authenticated
  using (( SELECT (( SELECT app.has_platform_capability('platform.providers') AS has_platform_capability)
                OR ( SELECT app.has_platform_capability('platform.developer') AS has_platform_capability)
                OR ( SELECT app.platform_seller_has('cost.read') AS seller_permission)) AS is_platform_staff));

drop policy connector_logos_insert on storage.objects;
create policy connector_logos_insert on storage.objects as permissive for insert to authenticated
  with check (((bucket_id = 'connector-logos'::text) AND ( SELECT app.has_platform_capability('platform.developer') AS has_platform_capability)));

drop policy connector_logos_update on storage.objects;
create policy connector_logos_update on storage.objects as permissive for update to authenticated
  using (((bucket_id = 'connector-logos'::text) AND ( SELECT app.has_platform_capability('platform.developer') AS has_platform_capability)))
  with check (((bucket_id = 'connector-logos'::text) AND ( SELECT app.has_platform_capability('platform.developer') AS has_platform_capability)));

drop policy connector_logos_delete on storage.objects;
create policy connector_logos_delete on storage.objects as permissive for delete to authenticated
  using (((bucket_id = 'connector-logos'::text) AND ( SELECT app.has_platform_capability('platform.developer') AS has_platform_capability)));
