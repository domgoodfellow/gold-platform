-- Portals, card payments and unattended agents follow what a business holds, and only the billing
-- environment a database declares can satisfy a subscription (ADR-079; the rest of roadmap 2.1.8).
--
-- The portal and its card payments still asked for an `organization_modules` row, which no Plan writes:
-- a business entitled by its Plan had invitation links that never opened, and one that had lapsed kept
-- taking payments. They now ask `app.feature_operational`, as rules and booking do (ADR-078).
--
-- Starting a payment is gated. Recording one is not: provider callbacks, the reference a processor
-- returns for a request already made, refunds and past invoices never ask what a business holds.

-- ---------------------------------------------------------------------------------------------------
-- 1. Which billing environment counts
-- ---------------------------------------------------------------------------------------------------

-- Declared here once, and read by the application and by unattended work alike. The default is `live`, so
-- a database nobody has configured never accepts a sandbox subscription. A test or staging database
-- declares `sandbox` deliberately; nothing falls back from one to the other.
alter table public.platform_settings
  add column billing_environment text not null default 'live'
    constraint platform_settings_billing_environment_check check (billing_environment in ('live', 'sandbox'));

comment on column public.platform_settings.billing_environment is
  'The one environment whose subscriptions count for service access. Subscriptions recorded in the other are kept and ignored.';

create function public.platform_billing_environment()
returns text language sql stable security definer set search_path = '' as $$
  select s.billing_environment from public.platform_settings s where s.singleton
$$;
revoke all on function public.platform_billing_environment() from public, anon;
grant execute on function public.platform_billing_environment() to authenticated;

create or replace function app.service_access_permitted(p_organization_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  with plan as (
    select p.billable
      from public.organization_plan_assignments a
      join public.platform_plans p on p.id = a.plan_id
     where a.organization_id = p_organization_id and a.plan_kind = 'plan'
       and a.period_start <= current_date and a.period_end > current_date
     order by a.period_start desc
     limit 1
  ), held as (
    select s.status
      from public.organization_platform_subscriptions s
     where s.organization_id = p_organization_id
       and s.environment = (select p.billing_environment from public.platform_settings p where p.singleton)
  )
  select not coalesce((select billable from plan), false)
      or exists (select 1 from held where status in ('active', 'trialing'))
      or (exists (select 1 from public.organizations o where o.id = p_organization_id and o.operational_state = 'setup')
          and not exists (select 1 from held where status not in ('incomplete', 'incomplete_expired')))
$$;

-- ---------------------------------------------------------------------------------------------------
-- 2. The catalogue says what is built
-- ---------------------------------------------------------------------------------------------------

-- Timed rules run, and customers reschedule and cancel within the booking policy: both were `planned`.
update public.platform_catalog_features set implementation_state = 'available',
       description = 'A rule fires a set time before or after a job starts.'
 where key = 'schedule_trigger';
update public.platform_catalog_features set implementation_state = 'available' where key = 'rescheduling_cancellation';
-- No rule step changes a customer, places a call or branches: they were `available` or `partial`.
update public.platform_catalog_features set implementation_state = 'planned'
 where key in ('update_customer_action', 'voice_action', 'branching');

-- A business on an older paid term holds a Feature through the module it paid for. These Features came
-- with their module and never said so, so asking for one by name refused businesses that had paid.
insert into public.platform_catalog_runtime_mappings (feature_id, mapping_kind, mapping_value)
select f.id, 'module_key', m.module_key
  from (values
    ('portal_history', 'portal'),
    ('schedule_trigger', 'automations'),
    ('external_condition_trigger', 'automations'),
    ('counter_trigger', 'automations'),
    ('rescheduling_cancellation', 'booking')
  ) as m (feature_key, module_key)
  join public.platform_catalog_features f on f.key = m.feature_key
on conflict do nothing;

-- Every trigger is now a built Feature, so each is asked for in full rather than only for being off.
create or replace function app.automation_permitted(p_organization_id uuid, p_trigger_kind text default null)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.feature_operational(p_organization_id, 'rule_authoring')
     and (p_trigger_kind is null or app.feature_available(p_organization_id, case p_trigger_kind
           when 'event' then 'domain_event_trigger'
           when 'schedule' then 'schedule_trigger'
           when 'external_reading' then 'external_condition_trigger'
           when 'counter_threshold' then 'counter_trigger' end))
$$;

-- ---------------------------------------------------------------------------------------------------
-- 3. The customer portal
-- ---------------------------------------------------------------------------------------------------

create or replace function app.portal_live_content(org uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare p public.portal_definitions; content jsonb;
begin
  if not app.feature_operational(org, 'portal_auth') then return null; end if;
  select * into p from public.portal_definitions where organization_id = org;
  -- Never published: the starting portal, for the customers the business has already invited.
  if not found or p.revision_number = 0 then
    return app.upgrade_portal_content('{"title":"Customer portal","introduction":"","modules":["work","forms","invoices"]}'::jsonb);
  end if;
  select r.content into content from public.portal_revisions r where r.organization_id = org and r.id = p.published_revision_id;
  return app.upgrade_portal_content(content);
end $$;

create or replace function app.portal_exposed(org uuid, kind text, payments boolean default false)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare content jsonb := app.portal_live_content(org);
begin
  if content is null or kind not in ('work', 'invoices', 'forms', 'services') then return false; end if;
  if kind in ('work', 'invoices') and not app.feature_operational(org, 'portal_history') then return false; end if;
  return exists (
    select 1 from jsonb_array_elements(content->'pages') p cross join lateral jsonb_array_elements(p->'modules') m
     where m->>'kind' = kind and (not payments or m->'config'->'payments' = 'true'::jsonb)
       and exists (select 1 from jsonb_array_elements(content->'navigation') n where n->>'pageId' = p->>'id'));
end $$;

create or replace function public.portal_module_availability(p_organization_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare org uuid; internal boolean := false; opened boolean; history boolean;
begin
  if p_organization_id is null then select organization_id into org from public.portal_context();
  elsif app.has_capability(p_organization_id, 'organization.manage') then org := p_organization_id; internal := true; end if;
  if org is null then raise exception 'Portal unavailable' using errcode = '42501'; end if;
  opened := app.feature_operational(org, 'portal_auth');
  history := opened and app.feature_operational(org, 'portal_history');
  return jsonb_build_object(
    'defaultExperience', not exists (select 1 from public.portal_definitions where organization_id = org and revision_number > 0),
    'work', history, 'invoices', history, 'forms', opened,
    'services', opened and (internal or (app.portal_exposed(org, 'services') and exists (
       select 1 from public.service_disclosures s cross join public.portal_context() c
        where s.organization_id = c.organization_id and s.customer_id = c.customer_id and s.published_revision_id is not null))),
    'publish', opened,
    'payments', app.feature_operational(org, 'card_payments'));
end $$;

-- An update that points a customer at a closed portal is not sent, now or when it reopens.
create or replace function app.notification_ineligibility(i public.service_notification_intents)
returns text language plpgsql stable security definer set search_path = '' as $$
declare r public.customer_notification_recipients;
begin
 if not app.feature_operational(i.organization_id,'portal_auth') then return 'The customer portal was not available to this business when this was due'; end if;
 select * into r from public.customer_notification_recipients where organization_id=i.organization_id and customer_id=i.customer_id and id=i.recipient_id;
 if r.id is null or r.withdrawn_at is not null or not i.purpose=any(r.purposes) or r.email_address is distinct from i.email_address or r.consent_at>i.created_at then return 'No verified recipient has opted in to this purpose'; end if;
 if app.notification_suppressed(i.organization_id,r.email_address) then return 'Communications has suppressed this recipient address'; end if;
 if i.email_identity_id is null or not app.email_identity_ready(i.organization_id,i.email_identity_id) then return 'Email identity is not ready; configure Communications'; end if;
 if i.purpose<>'service_review_status_changed' and not exists(select 1 from public.service_disclosures d where d.organization_id=i.organization_id and d.customer_id=i.customer_id and d.engagement_id=i.engagement_id and d.id=i.disclosure_id and d.published_revision_id=i.revision_id) then return 'Publication has been withdrawn or superseded'; end if;
 if i.review_id is not null and not exists(select 1 from public.service_reviews where organization_id=i.organization_id and customer_id=i.customer_id and engagement_id=i.engagement_id and revision_id=i.revision_id and id=i.review_id and ((i.purpose='service_review_status_changed' and state in('withdrawn','superseded')) or (i.purpose<>'service_review_status_changed' and state='pending'))) then return 'Review is no longer eligible'; end if;
 if exists(select 1 from public.service_engagements e join public.client_tenant_relationships rel on rel.organization_id=e.organization_id and rel.id=e.relationship_id where e.organization_id=i.organization_id and e.id=i.engagement_id and rel.status<>'active') then return 'Service relationship ended'; end if;
 return null;
end $$;

-- ---------------------------------------------------------------------------------------------------
-- 4. Card payments: starting one
-- ---------------------------------------------------------------------------------------------------

create or replace function public.external_card_payment_availability(p_invoice_id uuid, p_provider text)
returns table (outstanding_minor bigint, currency text, account_id text)
language plpgsql stable security definer set search_path = '' as $$
declare org uuid;
begin
  select organization_id into org from public.portal_context();
  if org is null or not app.portal_exposed(org, 'invoices', true) then return; end if;
  return query select * from app.external_card_payment_availability(p_invoice_id, p_provider);
end $$;

create or replace function public.begin_external_card_payment(p_invoice_id uuid, p_provider text)
returns table (request_id uuid, outstanding_minor bigint, currency text, account_id text)
language plpgsql security definer set search_path = '' as $$
declare org uuid;
begin
  select organization_id into org from public.portal_context();
  if org is null or not app.portal_exposed(org, 'invoices', true) then
    raise exception 'Payments are not available in this Portal' using errcode = '42501';
  end if;
  return query select * from app.begin_external_card_payment(p_invoice_id, p_provider);
end $$;

create or replace function app.external_card_payment_availability(p_invoice_id uuid, p_provider text)
returns table (outstanding_minor bigint, currency text, account_id text)
language plpgsql stable security definer set search_path = '' as $$
declare v_ctx record; v_account public.payment_accounts;
begin
  select * into v_ctx from app.external_invoice_payment_context(p_invoice_id);
  if v_ctx.organization_id is null or v_ctx.outstanding_minor <= 0
     or not app.feature_operational(v_ctx.organization_id, 'card_payments') then
    return;
  end if;
  -- No fallback account (D27): absence here is absence of a Pay action, never a platform-owned one.
  select * into v_account from public.payment_accounts where organization_id = v_ctx.organization_id and provider = p_provider;
  if v_account.provider is null then return; end if;
  return query select v_ctx.outstanding_minor, v_ctx.currency, v_account.account_id;
end $$;

create or replace function app.begin_external_card_payment(p_invoice_id uuid, p_provider text)
returns table (request_id uuid, outstanding_minor bigint, currency text, account_id text)
language plpgsql security definer set search_path = '' as $$
declare
  v_actor      uuid := (select auth.uid());
  v_ctx        record;
  v_account    public.payment_accounts;
  v_request_id uuid := gen_random_uuid();
begin
  if v_actor is null then
    raise exception 'begin_external_card_payment requires an authenticated caller' using errcode = '42501';
  end if;
  -- Proved again in full: a hidden button is a courtesy and this is the guard (I12). The business, the
  -- amount, the currency and the account all come from the invoice under this caller's own scope.
  select * into v_ctx from app.external_invoice_payment_context(p_invoice_id);
  if v_ctx.organization_id is null then
    raise exception 'no such invoice, or you may not pay it' using errcode = '42501';
  end if;
  if v_ctx.outstanding_minor <= 0 then
    raise exception 'there is nothing outstanding on that invoice' using errcode = 'GD001';
  end if;
  if not app.feature_operational(v_ctx.organization_id, 'card_payments') then
    raise exception 'this business does not accept card payments' using errcode = '42501';
  end if;
  select * into v_account from public.payment_accounts where organization_id = v_ctx.organization_id and provider = p_provider;
  if v_account.provider is null then
    raise exception 'this business has no connected payment account' using errcode = '42501';
  end if;
  -- The row exists before the processor is told anything; its id is the reference the processor returns.
  insert into public.payment_requests (id, organization_id, invoice_id, provider, provider_reference, amount_minor, currency, created_by)
  values (v_request_id, v_ctx.organization_id, p_invoice_id, p_provider, v_request_id::text, v_ctx.outstanding_minor, v_ctx.currency, v_actor);
  return query select v_request_id, v_ctx.outstanding_minor, v_ctx.currency, v_account.account_id;
end $$;

-- A member writes this row under their own permission, so the same question is asked of them here.
-- `security definer` because the resolver is not callable by a signed-in role.
create function app.card_payments_offered(p_organization_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_organization_id in (select app.current_tenant_ids())
     and app.feature_operational(p_organization_id, 'card_payments')
$$;
revoke all on function app.card_payments_offered(uuid) from public;
grant execute on function app.card_payments_offered(uuid) to authenticated;

alter policy payment_requests_insert on public.payment_requests
  with check (
    organization_id in (select app.current_tenant_ids())
    and created_by = (select auth.uid())
    and app.has_capability(organization_id, 'payment.record')
    and app.card_payments_offered(organization_id));

-- ---------------------------------------------------------------------------------------------------
-- 5. Agents that answer with nobody present
-- ---------------------------------------------------------------------------------------------------

-- They already followed the Plan and not the account's standing, so a lapsed business kept spending on
-- answers. A call that finds no agent goes to the route's people, as when the agent is off.
create function app.module_operational(p_organization_id uuid, p_module_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.module_entitled(p_organization_id, p_module_key) and app.service_access_permitted(p_organization_id)
$$;
revoke all on function app.module_operational(uuid, text) from public;

-- One expression changes in each of these, so each is rewritten from its own definition; a definition
-- that does not hold the expression stops the migration.
do $$
declare v_change record; v_definition text;
begin
  for v_change in
    select * from (values
      ('public.resolve_public_assistant(uuid)', 'app.module_entitled(', 'app.module_operational('),
      ('public.resolve_public_agent_turn(uuid,uuid)', 'app.module_entitled(', 'app.module_operational('),
      ('public.admit_voice_agent_session(uuid,uuid)', 'app.module_entitled(', 'app.module_operational('),
      ('public.admit_voice_agent_test(uuid,uuid,uuid,integer)', 'app.module_entitled(', 'app.module_operational('),
      ('public.claim_portal_invite(text)', 'app.module_enabled(v_invite.organization_id, ''portal'')', 'app.feature_operational(v_invite.organization_id, ''portal_auth'')'),
      ('public.publish_portal_draft(uuid,integer)', 'app.module_enabled(p_organization_id,''portal'') or not app.portal_feature_available(p_organization_id,''portal_auth'')', 'app.feature_operational(p_organization_id,''portal_auth'')'),
      ('app.publish_portal_draft(uuid,integer)', 'app.module_enabled(p_organization_id,''portal'')', 'app.feature_operational(p_organization_id,''portal_auth'')'),
      -- A list of what the business has made: it follows what the business holds, not its standing.
      ('app.service_artifact_summaries(uuid)', 'app.module_enabled(p_tenant,''automations'')', 'app.feature_available(p_tenant,''rule_authoring'')')
    ) as c (signature, was, becomes)
  loop
    v_definition := pg_get_functiondef(v_change.signature::regprocedure);
    if position(v_change.was in v_definition) = 0 then
      raise exception '% does not contain %', v_change.signature, v_change.was;
    end if;
    execute replace(v_definition, v_change.was, v_change.becomes);
  end loop;
end $$;

-- Their last callers now ask the shared resolver.
drop function app.portal_feature_available(uuid, text, boolean);
drop function app.module_enabled(uuid, text);
