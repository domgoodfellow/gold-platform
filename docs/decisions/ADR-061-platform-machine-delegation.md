# ADR-061 — Platform machine delegation for scheduled provider checks

**Date:** 2026-12-04
**Status:** Accepted
**Supersedes:** None
**Extends:** ADR-060's automation boundary: one delegated, observational check may now run on a schedule.
**Superseded by:** None
**Origin:** Owner work order, Administration Closure & Delegated Platform Operations (Phase 2).

## Context

ADR-060 made human and Agent provider checks share one application operation, and recorded that no
scheduled check could run: the scheduler (`automation_runner`) and integration automations
(`ExecutionContext.for_automation`) hold no platform permission and no Membership in the operating
Organization, and neither a retained human session nor the provider runtime's own credential is
delegation.

The existing models were inspected before adding any structure:

- **Tenant automation rules** (`automation_rules`, `automation_runs`) belong to one Organization, are
  readable by every member and are managed with the tenant `automation.manage` permission. Their
  triggers are about jobs (events, a time before a job starts, readings, counters); there is no
  recurring clock trigger. A provider check stored as a rule in GildOps' Organization would show
  platform infrastructure to members without platform authority and let tenant permission pause or
  resume it.
- **Integration tool grants** have the right shape (one principal, one target, revocation by status)
  but their targets are tenant Connections, granted with `integration.manage`. Platform provider
  infrastructure and Connections are different axes (ADR-016).
- **Agent tool grants** live in a published Agent's policy and run only under the asking operator's
  session.
- **Platform staff capabilities** belong to people. Giving the automation actor `platform.providers`
  would be the unrestricted machine authority this decision exists to avoid.

None can carry a narrow, revocable platform authority, so one small structure is added.

## Decision

1. **The principal is a delegation.** `platform_machine_delegations` records one non-human principal:
   its name, the operating Organization, exactly one provider account, the operations it may run, how
   often, who delegated it and when, whether it is paused, and whether and by whom it was revoked. A
   delegation is deterministic work, not an Agent; no model is invoked.
2. **Operations are observational only.** The vocabulary is `verify` (connection and account health)
   and `reconcile` (carrier subaccounts against recorded bindings). Repair, provisioning, purchase,
   closure, release and credential Reveal cannot be named. Scope (account and operations) is fixed
   once delegated; widening it is a new delegation by the operator who widens it.
3. **Delegating needs current platform authority.** Delegate, change, pause/resume, revoke and read
   require a non-anonymous caller with live `platform.providers` and Membership in the configured
   operating Organization (`provider_check_actor`). Each change is recorded in the events ledger on the
   account it concerns.
4. **A delegation holds no authority of its own.** At every use (the scheduler's claim, the execution
   context, the evidence recorder) the database decides again: the delegation is active and not
   revoked, the operation was delegated, the operating Organization is unchanged, and the delegator
   still holds `platform.providers`, operating Membership and a non-anonymous account. A delegation can
   never outlast or exceed a current person's authority. Pausing stops future runs; it does not
   withdraw authority from a run already claimed. Revocation and loss of the delegator's authority do.
5. **The existing clock runs it, through the existing provider runtime.** The automation clock
   (`/tasks/automation-tick`) asks the provider runtime (`provider_operator`) to claim what is due.
   Claiming moves the delegation's next run past itself, so overlapping ticks never run one check twice.
   A refused delegation is recorded as refused in the same transaction and returned only to be counted.
   The provider runtime runs the same check operation that human and Agent checks use; only how
   authority is proved differs: a person's own token, or the delegation decided again by the database.
   `automation_runner` gains no grant. The clock's response holds counts only.
6. **Evidence names who, what, why and the result.** Scheduled results are `provider.account_checked`
   events in the operating Organization, like every other check. The actor is the automation actor
   (a real account that can never sign in, as for automation rules); the payload names the trigger
   (`schedule`), the delegation, its name and its delegator. Results distinguish a completed check that
   found nothing (`no_problems`), a completed check that found something to act on (`problems_found`),
   a check that could not complete (`not_completed`, for example the carrier was unreachable) and a
   refused run (`refused`). Scheduled runs that could not complete or were refused also appear in
   Reliability → Failures as platform-wide; findings do not, because they are not failures of scheduled
   work.
7. **Credentials stay with the provider runtime.** The delegated context returns account metadata
   only. The credential is read inside the provider runtime to call the carrier, exactly as for a
   human check, and results are redacted before they are kept.
8. **Investigation stays a person's choice.** No model runs for a scheduled check. A recorded finding
   can be opened with Review with Agent, which runs under the operator's own session and the published
   Agent's grants (ADR-060). Corrective actions stay with the existing authorized management operations.
   Existing automation event triggers are about jobs and run without any person present, so they
   cannot start a platform Agent investigation; that would need a separately decided Agent delegation.

## Consequences

- Operators can schedule, run now, pause, resume, rename, change the interval of and revoke one check
  per provider account from the Twilio Dashboard. Run now uses the same check sequence under the
  operator's own authority and is recorded as theirs. A check the clock has not claimed for half an
  hour after it was due is shown as overdue.
- A delegation stops working as soon as its delegator loses provider authority or operating Membership.
  Its runs are then recorded as refused until an operator with authority revokes it and delegates again.
- Reconciliation states observed by a scheduled run are applied only to bindings under the delegated
  account.
- An interrupted run (the runtime stopped after claiming) leaves no evidence; the next run happens at
  the next interval. Exactly-once external execution is not promised.
- A carrier outage during a scheduled verification is recorded as `not_completed`. The account's stored
  verification state follows the existing verification behavior, which records the failed attempt.
- Local simulated provider tests establish application behavior only. Hosted scheduling requires the
  deployed clock, the migration and real carrier acceptance.

## Rejected alternatives

- **A provider check as a tenant automation rule.** Exposes platform infrastructure to tenant members
  and tenant permissions, and needs job-free triggers the rule model does not have.
- **Reusing integration tool grants.** Mixes provider infrastructure with tenant Connections (ADR-016).
- **Giving the automation actor platform permissions.** Unrestricted, unattributable machine authority.
- **Keeping an operator's session or token for later.** Impersonation; a session is not delegation.
- **An Agent on a schedule.** Adds a model where a deterministic check suffices, and Agents run only
  under a person's session.
- **A separate provider scheduler.** The existing clock, provider runtime and events ledger already do
  each part.

## Enforcement / current owners

- `docs/security.md` (machine delegation authority)
- `docs/integrations.md` (scheduled provider checks)
- `docs/data.md` (`platform_machine_delegations`, check evidence)
- `docs/architecture.md` (execution path)
- `docs/operations.md` (operating and investigating scheduled checks)
- `supabase/migrations/20261204062936_platform_machine_delegation.sql`
- Tests: `apps/api/tests/component/test_provider_schedules.py`, `apps/api/tests/component/test_provider_checks.py`,
  `apps/web/tests/integration/database/provider-machine-delegation.test.ts`
