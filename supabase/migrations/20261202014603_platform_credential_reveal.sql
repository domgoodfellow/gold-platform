-- Explicit human disclosure, separate from machine use and metadata reads (ADR-059).
create function public.reveal_provider_account_credential(p_account_id uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_operating uuid;
  v_secret text;
begin
  if coalesce(((select auth.jwt())->>'is_anonymous')::boolean, true) then
    raise exception 'account identity required' using errcode = '42501';
  end if;
  perform app.require_platform_capability('platform.providers');
  v_operating := public.caller_operating_organization_id();
  if v_operating is null then
    raise exception 'operating organization membership required' using errcode = '42501';
  end if;
  perform set_config('response.headers', '[{"Cache-Control":"no-store"}]', true);

  select d.decrypted_secret into v_secret
    from public.platform_provider_accounts a
    join vault.decrypted_secrets d on d.id = a.secret_id
   where a.id = p_account_id;
  if v_secret is null then
    raise exception 'no stored credential available' using errcode = '22023';
  end if;

  insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
  values (v_operating, (select auth.uid()), 'provider_account', p_account_id,
          'provider.credential_revealed', '{}'::jsonb);
  return v_secret;
end;
$fn$;

revoke all on function public.reveal_provider_account_credential(uuid) from public, anon;
grant execute on function public.reveal_provider_account_credential(uuid) to authenticated;

comment on function public.reveal_provider_account_credential(uuid) is
  'Explicit, audited credential disclosure to a live platform.providers operator with operating-organization membership. Metadata/list reads remain secret-free.';
