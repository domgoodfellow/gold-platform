/**
 * Where the code behind each built-in workflow lives, and the scheduled and callback addresses that start
 * it. Kept apart from the registry because it names outside services, which the domain layer never does,
 * and because it must not leave the server: only Administration reads the addresses (ADR-080).
 */
export const WORKFLOW_SOURCES: Readonly<Record<string, { code: readonly string[]; routes?: readonly string[] }>> = {
  'marketing.inquiry': { code: ['supabase/migrations/20261022000060_marketing_operating_workspace.sql'] },
  'crm.follow_up': { code: ['apps/web/lib/domain/follow-ups'] },
  'crm.import': { code: ['supabase/migrations/20261022000069_open_source_integration_library.sql'] },
  'crm.service_updates': { code: ['apps/api/api/tasks/customer_notifications.py', 'supabase/migrations/20261022000084_customer_notification_delivery_reliability.sql'] },
  'crm.service_review': { code: ['supabase/migrations/20261022000077_customer_service_reviews.sql'] },
  'support.case': { code: ['supabase/migrations/20261022000061_support_operating_workspace.sql'] },
  'finance.quote': { code: ['supabase/migrations/20261119200533_finance_work_customer_quotes.sql'] },
  'finance.invoice': { code: ['supabase/migrations/20261222120000_invoicing_follows_the_feature_a_business_holds.sql'] },
  'finance.card_payment': { code: ['apps/api/api/webhooks/stripe/payments.py', 'apps/web/lib/domain/billing/card-payments.ts'] },
  'finance.subscription_invoice': { code: ['supabase/migrations/20261121000001_finance_owns_gildops_subscriptions_and_costs.sql'] },
  'work.booking': { code: ['supabase/migrations/20261022000045_a_booking_has_a_policy_apart_from_feasibility.sql', 'supabase/migrations/20261227140000_automations_run_on_what_a_business_holds.sql'] },
  'work.booking_change': { code: ['apps/web/lib/domain/booking/changes.ts'] },
  'work.progress': { code: ['supabase/migrations/20260831000002_automations.sql'] },
  'studio.publish': { code: ['apps/web/lib/domain/public-site'] },
  'studio.form': { code: ['apps/web/lib/domain/forms'] },
  'studio.domain': { code: ['apps/api/api/commands/organizations/domains.py'] },
  'communications.call_in': { code: ['apps/api/app/services/communications/inbound.py'] },
  'communications.call_out': { code: ['apps/api/api/commands/communications/voice_operations.py', 'apps/api/api/commands/communications/voice_wrap_up_call.py'] },
  'communications.email_in': { code: ['apps/api/api/webhooks/resend/tenant_email.py', 'supabase/migrations/20261022000026_email_is_a_channel_of_messages.sql'] },
  'communications.email_out': { code: ['apps/api/api/commands/communications/email_send.py'] },
  'ai.website_chat': { code: ['apps/api/api/public/chat.py'] },
  'ai.agent_turn': { code: ['apps/web/lib/domain/assistant/actions.ts', 'apps/api/api/commands/ai/ask.py'] },
  'automations.clock': { code: ['apps/api/api/tasks/automation.py', 'supabase/migrations/20261228110000_a_run_says_what_started_it_and_what_each_step_did.sql'] },
  'automations.messages': { code: ['apps/api/api/tasks/automation.py', 'supabase/migrations/20260831000003_messages.sql'] },
  'automations.tool_calls': { code: ['apps/api/api/tasks/automation.py', 'supabase/migrations/20261022000068_integration_tools_follow_up.sql'] },
  'integrations.source_sync': { code: ['apps/api/api/tasks/integration_sync.py', 'supabase/migrations/20261213120000_calendar_permissions_assignment_and_google_two_way.sql'] },
  'knowledge.publish': { code: ['apps/web/lib/domain/knowledge'] },
  'access.invitation': { code: ['apps/api/api/commands/organizations/invitation_email.py'] },
  'access.departure': { code: ['apps/web/lib/domain/tenancy/members.ts'] },
  'onboarding.launch': { code: ['apps/web/lib/domain/configuration/configure.ts', 'apps/web/lib/domain/tenancy/lifecycle.ts'] },
  'platform.clock': { code: ['apps/api/api/tasks/automation.py'], routes: ['/tasks/automation-tick'] },
  'platform.notification_worker': { code: ['apps/api/api/tasks/customer_notifications.py'], routes: ['/tasks/customer-notifications'] },
  'platform.import_worker': { code: ['apps/api/api/tasks/imports.py', 'supabase/migrations/20261228150000_large_imports_finish.sql'], routes: ['/tasks/imports'] },
  'platform.sync_worker': { code: ['apps/api/api/tasks/integration_sync.py'], routes: ['/tasks/integration-sync'] },
  'platform.provider_check': { code: ['supabase/migrations/20261204062936_platform_machine_delegation.sql'] },
  'platform.provision': { code: ['supabase/migrations/20261106000001_a_business_can_start_from_an_industry_template.sql'] },
  'platform.proposal_handoff': { code: ['supabase/migrations/20261121000001_finance_owns_gildops_subscriptions_and_costs.sql'] },
  'platform.entitlement': { code: ['supabase/migrations/20261122000001_one_subscription_and_usage_price_model.sql'] },
  'platform.billing_sync': { code: ['apps/api/api/webhooks/stripe/platform_billing.py'], routes: ['/webhooks/stripe-platform-billing'] },
  'platform.payment_callbacks': { code: ['apps/api/api/webhooks/stripe/payments.py'], routes: ['/webhooks/stripe'] },
  'platform.email_callbacks': { code: ['apps/api/api/webhooks/resend/tenant_email.py', 'apps/api/api/webhooks/resend/invitation_email.py'], routes: ['/webhooks/tenant-email', '/webhooks/invitation-email'] },
  'platform.voice_callbacks': { code: ['apps/api/api/webhooks/twilio'], routes: ['/voice/outbound', '/voice/inbound', '/voice/status', '/voice/recording', '/sms/inbound', '/sms/status', '/voice/agent/events'] },
  'platform.telephony': { code: ['apps/api/api/commands/administration/provider_operations.py'] },
  'platform.inquiry': { code: ['apps/web/lib/domain/public-intake'] },
};

/**
 * Work the registry deliberately leaves out, with the reason, so an omission reads as a decision.
 */
export const NOT_REGISTERED: readonly { what: string; why: string }[] = [
  { what: 'Text messages', why: 'The code exists, but the catalogue marks both text features planned, so no business is offered them.' },
  { what: 'Phone receptionist', why: 'Marked planned: it needs an outside voice service that is not set up. Its callback is listed with calling callbacks.' },
  { what: 'Voicemail, transcription and call summaries', why: 'Not built.' },
  { what: 'Booking confirmations and reminders', why: 'Not built. A business can write a workflow that sends one.' },
  { what: 'Overdue invoice reminders and automatic recurring invoices', why: 'Not built.' },
  { what: 'Service level alerts', why: 'Not built. A passed target is shown, never sent.' },
  { what: 'Permission checks, status order guards, revision locks and upkeep', why: 'Rules every process keeps, not processes of their own.' },
];
