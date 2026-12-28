-- Read-only preflight for 20261228100000 (portals, card payments and unattended agents follow what a
-- business holds). Run it against the target database before applying the migration, and keep the output:
--
--   psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -v billing=live -f supabase/preflight/20261228_portals_payments_and_agents.sql
--
-- `billing` is the environment this deployment will declare: live for production, sandbox elsewhere.
-- Everything runs in a read-only transaction that is rolled back. It prints ids, states and counts: no
-- business, customer or agent names, no invitations and no amounts.
begin transaction read only;

\echo '1. Already applied?'
select exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'platform_settings' and column_name = 'billing_environment') as applied;

\echo '2. Customer portals that change'
with service as (
  select o.id as organization_id,
         not coalesce((select p.billable from public.organization_plan_assignments a join public.platform_plans p on p.id = a.plan_id
              where a.organization_id = o.id and a.plan_kind = 'plan' and a.period_start <= current_date and a.period_end > current_date
              order by a.period_start desc limit 1), false)
           or exists (select 1 from public.organization_platform_subscriptions s
              where s.organization_id = o.id and s.environment = :'billing' and s.status in ('active', 'trialing'))
           or (o.operational_state = 'setup' and not exists (select 1 from public.organization_platform_subscriptions s
              where s.organization_id = o.id and s.environment = :'billing' and s.status not in ('incomplete', 'incomplete_expired'))) as good
    from public.organizations o
), portal as (
  select o.id as organization_id,
         exists (select 1 from public.organization_modules m where m.organization_id = o.id and m.module_key = 'portal') as switched_on_before,
         app.feature_available(o.id, 'portal_auth') as holds_portal,
         v.good as in_good_standing,
         (select count(*) from public.customer_portal_invites i where i.organization_id = o.id and i.revoked_at is null) as invitations
    from public.organizations o join service v on v.organization_id = o.id
)
select case when switched_on_before then 'closes' else 'opens' end as becomes, organization_id, holds_portal, in_good_standing, invitations
  from portal where switched_on_before is distinct from (holds_portal and in_good_standing)
 order by becomes, organization_id limit 1000;

\echo '3. Businesses with a connected payment account that stop starting card payments'
with service as (
  select o.id as organization_id,
         not coalesce((select p.billable from public.organization_plan_assignments a join public.platform_plans p on p.id = a.plan_id
              where a.organization_id = o.id and a.plan_kind = 'plan' and a.period_start <= current_date and a.period_end > current_date
              order by a.period_start desc limit 1), false)
           or exists (select 1 from public.organization_platform_subscriptions s
              where s.organization_id = o.id and s.environment = :'billing' and s.status in ('active', 'trialing'))
           or (o.operational_state = 'setup' and not exists (select 1 from public.organization_platform_subscriptions s
              where s.organization_id = o.id and s.environment = :'billing' and s.status not in ('incomplete', 'incomplete_expired'))) as good
    from public.organizations o
)
select distinct a.organization_id, app.feature_available(a.organization_id, 'card_payments') as holds_card_payments, v.good as in_good_standing
  from public.payment_accounts a join service v on v.organization_id = a.organization_id
 where not (app.feature_available(a.organization_id, 'card_payments') and v.good)
 order by a.organization_id limit 1000;

\echo '4. Businesses whose only good subscription is in the other billing environment: they lose paid access'
with service as (
  select o.id as organization_id,
         not coalesce((select p.billable from public.organization_plan_assignments a join public.platform_plans p on p.id = a.plan_id
              where a.organization_id = o.id and a.plan_kind = 'plan' and a.period_start <= current_date and a.period_end > current_date
              order by a.period_start desc limit 1), false)
           or exists (select 1 from public.organization_platform_subscriptions s
              where s.organization_id = o.id and s.environment = :'billing' and s.status in ('active', 'trialing'))
           or (o.operational_state = 'setup' and not exists (select 1 from public.organization_platform_subscriptions s
              where s.organization_id = o.id and s.environment = :'billing' and s.status not in ('incomplete', 'incomplete_expired'))) as good
    from public.organizations o
)
select s.organization_id, s.environment, s.status
  from public.organization_platform_subscriptions s join service v on v.organization_id = s.organization_id
 where s.environment <> :'billing' and s.status in ('active', 'trialing') and not v.good
 order by s.organization_id limit 1000;

\echo '5. Businesses with an agent switched on for calls or a website whose account is not in good standing: it stops answering'
with service as (
  select o.id as organization_id,
         not coalesce((select p.billable from public.organization_plan_assignments a join public.platform_plans p on p.id = a.plan_id
              where a.organization_id = o.id and a.plan_kind = 'plan' and a.period_start <= current_date and a.period_end > current_date
              order by a.period_start desc limit 1), false)
           or exists (select 1 from public.organization_platform_subscriptions s
              where s.organization_id = o.id and s.environment = :'billing' and s.status in ('active', 'trialing'))
           or (o.operational_state = 'setup' and not exists (select 1 from public.organization_platform_subscriptions s
              where s.organization_id = o.id and s.environment = :'billing' and s.status not in ('incomplete', 'incomplete_expired'))) as good
    from public.organizations o
)
select d.organization_id, count(*) as deployments
  from public.ai_assistant_deployments d join service v on v.organization_id = d.organization_id
 where d.enabled and not v.good
 group by d.organization_id order by d.organization_id limit 1000;

rollback;
