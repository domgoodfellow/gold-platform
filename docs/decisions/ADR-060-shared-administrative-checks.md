# ADR-060 — Administrative checks share authorized application operations

**Recorded:** 2026-12-03
**Status:** Accepted
**Extended by:** ADR-061 (Automation boundary: a delegated, observational check may run on a schedule)
**Origin:** Owner work order, Platform Administration: UI Refinement & Agentic Operations.

## Decision

Human verification and reconciliation and registered Agent tools call the same provider application service in `apps/api`. The existing tool registry and loop dispatch narrow application operations alongside the existing SQL read tools. The application operation proves the current caller's nonanonymous identity, `platform.providers` and Membership in the configured operating Organization before reading accounts or invoking adapters. Published agents additionally require their explicit published tool grants. Admission is repeated at execution; context and a model's arguments grant no authority.

Checks may inspect metadata, verify connectivity, compare recorded bindings with carrier observations and review existing evidence. Verification and reconciliation record diagnostic evidence, not autonomous infrastructure changes. Corrective recommendations require a person to review and invoke the existing authorized management operation. Credential Reveal remains a separate audited human operation under ADR-059 and is never a tool.

Completed check results are sanitized, bounded and retained as `provider.account_checked` in the existing event ledger. The provider runtime alone writes them and rechecks the originating actor's current authority. History retains actor, operating scope, account, trigger, request identity and structured result. Sequential replay of a request identity returns the first retained result; a conflicting actor/account/operation is refused. Concurrent observational requests can both reach the carrier, but retain one result. This does not promise exactly-once external execution or record an unfinished attempt as complete.

## Automation boundary

ADR-061 now supplies the platform machine principal this section required; the rest of the section
records the boundary as it stood.

The existing scheduler runs as `automation_runner`; integration execution represents an automation by a rule identity and Connection tool grant (`ExecutionContext.for_automation`), without a human caller token. Neither contract delegates platform permissions or operating-Organization Membership to a rule. Those identities cannot call these checks or write their receipts. No scheduled provider check is enabled. A future platform machine principal needs an explicit scope, delegated check permissions, revocation and provenance contract before the same application operation can admit it. A retained human session or the provider runtime's credential is not delegation.

## Consequences

- The observational comparison moves from the web domain into the shared API application service; its lifecycle, drift and orphan tests move with it. Provisioning, duplicate resolution and repair commands retain their existing owners.
- The existing ledger and Agent support rail expose the same evidence; no additional inventory, task system, incident store, tool registry or execution loop is introduced.
- Diagnostics remain distinct from connectivity, organization readiness, recommendations, approvals and resolution. A verified account never establishes organization readiness; a recommendation never authorizes a repair.
- Local simulated provider acceptance establishes application behavior only. Hosted migration, live carrier checks, autonomous repairs and ElevenLabs remain separate work.

## Canonical owners

`docs/architecture.md`, `docs/security.md`, `docs/integrations.md`, `docs/data.md` and `docs/surfaces/ai.md`.
