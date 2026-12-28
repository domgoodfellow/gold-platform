-- Read-only preflight for 20261227140000 (Automations and public booking run on what a business holds).
-- Run it against the target database before applying the migration, and keep the output:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/preflight/20261227_automation_and_booking_access.sql
--
-- Everything runs in a read-only transaction that is rolled back. It prints ids, trigger and step kinds
-- and counts: no business or rule names, no customers, no recipients, no message text.
--
-- What becomes of each rule:
--   running         ran before and runs after
--   held            on, but could never run: switched off for its owner to review
--   held_no_access  as above, and the business could not run it today either
--   suspended       running until now without access: stays on, and runs again only if access returns
--   owner_disabled  switched off by the business: unchanged
begin transaction read only;

\echo '1. Already applied? (false before the release; after it, held rules read owner_disabled below)'
select exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'automation_rules' and column_name = 'held_for_review_at') as applied;

\echo '2. Rules by what becomes of them'
with service as (
  select o.id as organization_id, o.operational_state,
         (select p.billable from public.organization_plan_assignments a join public.platform_plans p on p.id = a.plan_id
           where a.organization_id = o.id and a.plan_kind = 'plan' and a.period_start <= current_date and a.period_end > current_date
           order by a.period_start desc limit 1) as billable
    from public.organizations o
), held_subscription as (
  select s.organization_id, s.status from public.organization_platform_subscriptions s
   where s.environment = 'live' or not exists (select 1 from public.organization_platform_subscriptions l
           where l.organization_id = s.organization_id and l.environment = 'live')
), access as (
  select v.organization_id,
         exists (select 1 from public.organization_modules m where m.organization_id = v.organization_id and m.module_key = 'automations') as automations_before,
         exists (select 1 from public.organization_modules m where m.organization_id = v.organization_id and m.module_key = 'booking') as booking_before,
         app.feature_available(v.organization_id, 'rule_authoring') as holds_automations,
         app.feature_available(v.organization_id, 'booking') as holds_booking,
         not coalesce(v.billable, false)
           or exists (select 1 from held_subscription h where h.organization_id = v.organization_id and h.status in ('active', 'trialing'))
           or (v.operational_state = 'setup' and not exists (select 1 from held_subscription h
                where h.organization_id = v.organization_id and h.status not in ('incomplete', 'incomplete_expired'))) as in_service
    from service v
), rules as (
  select r.id, r.organization_id, r.trigger_kind, r.created_at,
         case when not r.enabled then 'owner_disabled'
              when a.automations_before and a.holds_automations and a.in_service and not switched.off then 'running'
              when a.automations_before then 'suspended'
              when a.holds_automations and a.in_service and not switched.off then 'held'
              else 'held_no_access' end as becomes,
         coalesce((select string_agg(distinct x.action_kind || coalesce(':' || x.channel, ''), ',') from public.automation_actions x where x.rule_id = r.id), 'none') as steps
    from public.automation_rules r
    join access a on a.organization_id = r.organization_id
    cross join lateral (select exists (
      select 1 from public.organization_feature_activation_overrides o join public.platform_catalog_features f on f.id = o.feature_id
       where o.organization_id = r.organization_id and f.key = case r.trigger_kind
         when 'event' then 'domain_event_trigger' when 'schedule' then 'schedule_trigger'
         when 'external_reading' then 'external_condition_trigger' when 'counter_threshold' then 'counter_trigger' end) as off) switched
)
select becomes, count(*) as rules, count(distinct organization_id) as businesses,
       count(*) filter (where steps like '%notify%') as rules_that_message_customers
  from rules group by becomes order by becomes;

\echo '3. Every rule that changes: held, held_no_access or suspended'
with service as (
  select o.id as organization_id, o.operational_state,
         (select p.billable from public.organization_plan_assignments a join public.platform_plans p on p.id = a.plan_id
           where a.organization_id = o.id and a.plan_kind = 'plan' and a.period_start <= current_date and a.period_end > current_date
           order by a.period_start desc limit 1) as billable
    from public.organizations o
), held_subscription as (
  select s.organization_id, s.status from public.organization_platform_subscriptions s
   where s.environment = 'live' or not exists (select 1 from public.organization_platform_subscriptions l
           where l.organization_id = s.organization_id and l.environment = 'live')
), access as (
  select v.organization_id,
         exists (select 1 from public.organization_modules m where m.organization_id = v.organization_id and m.module_key = 'automations') as automations_before,
         exists (select 1 from public.organization_modules m where m.organization_id = v.organization_id and m.module_key = 'booking') as booking_before,
         app.feature_available(v.organization_id, 'rule_authoring') as holds_automations,
         app.feature_available(v.organization_id, 'booking') as holds_booking,
         not coalesce(v.billable, false)
           or exists (select 1 from held_subscription h where h.organization_id = v.organization_id and h.status in ('active', 'trialing'))
           or (v.operational_state = 'setup' and not exists (select 1 from held_subscription h
                where h.organization_id = v.organization_id and h.status not in ('incomplete', 'incomplete_expired'))) as in_service
    from service v
), rules as (
  select r.id, r.organization_id, r.trigger_kind, r.created_at,
         case when not r.enabled then 'owner_disabled'
              when a.automations_before and a.holds_automations and a.in_service and not switched.off then 'running'
              when a.automations_before then 'suspended'
              when a.holds_automations and a.in_service and not switched.off then 'held'
              else 'held_no_access' end as becomes,
         coalesce((select string_agg(distinct x.action_kind || coalesce(':' || x.channel, ''), ',') from public.automation_actions x where x.rule_id = r.id), 'none') as steps
    from public.automation_rules r
    join access a on a.organization_id = r.organization_id
    cross join lateral (select exists (
      select 1 from public.organization_feature_activation_overrides o join public.platform_catalog_features f on f.id = o.feature_id
       where o.organization_id = r.organization_id and f.key = case r.trigger_kind
         when 'event' then 'domain_event_trigger' when 'schedule' then 'schedule_trigger'
         when 'external_reading' then 'external_condition_trigger' when 'counter_threshold' then 'counter_trigger' end) as off) switched
)
select organization_id, id as rule_id, trigger_kind, steps, becomes, created_at::date as written_on
  from rules where becomes in ('held', 'held_no_access', 'suspended') order by becomes, organization_id, created_at limit 1000;

\echo '4. Already queued for a business without access: never sent or called after the release'
with service as (
  select o.id as organization_id, o.operational_state,
         (select p.billable from public.organization_plan_assignments a join public.platform_plans p on p.id = a.plan_id
           where a.organization_id = o.id and a.plan_kind = 'plan' and a.period_start <= current_date and a.period_end > current_date
           order by a.period_start desc limit 1) as billable
    from public.organizations o
), held_subscription as (
  select s.organization_id, s.status from public.organization_platform_subscriptions s
   where s.environment = 'live' or not exists (select 1 from public.organization_platform_subscriptions l
           where l.organization_id = s.organization_id and l.environment = 'live')
), access as (
  select v.organization_id,
         exists (select 1 from public.organization_modules m where m.organization_id = v.organization_id and m.module_key = 'automations') as automations_before,
         exists (select 1 from public.organization_modules m where m.organization_id = v.organization_id and m.module_key = 'booking') as booking_before,
         app.feature_available(v.organization_id, 'rule_authoring') as holds_automations,
         app.feature_available(v.organization_id, 'booking') as holds_booking,
         not coalesce(v.billable, false)
           or exists (select 1 from held_subscription h where h.organization_id = v.organization_id and h.status in ('active', 'trialing'))
           or (v.operational_state = 'setup' and not exists (select 1 from held_subscription h
                where h.organization_id = v.organization_id and h.status not in ('incomplete', 'incomplete_expired'))) as in_service
    from service v
)
select a.organization_id,
       (select count(*) from public.message_deliveries d where d.organization_id = a.organization_id and d.state in ('queued', 'sending')) as messages,
       (select count(*) from public.integration_action_queue q where q.organization_id = a.organization_id and q.state in ('queued', 'claimed')) as tool_calls
  from access a
 where not (a.holds_automations and a.in_service)
   and (exists (select 1 from public.message_deliveries d where d.organization_id = a.organization_id and d.state in ('queued', 'sending'))
     or exists (select 1 from public.integration_action_queue q where q.organization_id = a.organization_id and q.state in ('queued', 'claimed')));

\echo '5. Public booking pages that open or close (only businesses with a bookable work type)'
with service as (
  select o.id as organization_id, o.operational_state,
         (select p.billable from public.organization_plan_assignments a join public.platform_plans p on p.id = a.plan_id
           where a.organization_id = o.id and a.plan_kind = 'plan' and a.period_start <= current_date and a.period_end > current_date
           order by a.period_start desc limit 1) as billable
    from public.organizations o
), held_subscription as (
  select s.organization_id, s.status from public.organization_platform_subscriptions s
   where s.environment = 'live' or not exists (select 1 from public.organization_platform_subscriptions l
           where l.organization_id = s.organization_id and l.environment = 'live')
), access as (
  select v.organization_id,
         exists (select 1 from public.organization_modules m where m.organization_id = v.organization_id and m.module_key = 'automations') as automations_before,
         exists (select 1 from public.organization_modules m where m.organization_id = v.organization_id and m.module_key = 'booking') as booking_before,
         app.feature_available(v.organization_id, 'rule_authoring') as holds_automations,
         app.feature_available(v.organization_id, 'booking') as holds_booking,
         not coalesce(v.billable, false)
           or exists (select 1 from held_subscription h where h.organization_id = v.organization_id and h.status in ('active', 'trialing'))
           or (v.operational_state = 'setup' and not exists (select 1 from held_subscription h
                where h.organization_id = v.organization_id and h.status not in ('incomplete', 'incomplete_expired'))) as in_service
    from service v
)
select a.organization_id, case when a.booking_before then 'closes' else 'opens' end as booking_page,
       (select count(*) from public.work_items w join public.work_item_types t on t.id = w.type_id
         where w.organization_id = a.organization_id and t.booking_status_id is not null
           and lower(w.scheduled_during) > now() and not w.status_releases_resource) as upcoming_bookable_work
  from access a
 where a.booking_before is distinct from (a.holds_booking and a.in_service)
   and exists (select 1 from public.work_item_types t where t.organization_id = a.organization_id and t.booking_status_id is not null)
 order by booking_page, a.organization_id;

rollback;
