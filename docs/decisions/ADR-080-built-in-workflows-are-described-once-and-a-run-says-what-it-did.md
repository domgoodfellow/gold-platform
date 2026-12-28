# ADR-080 — Built-in workflows are described once, and a run says what it did

**Date:** 2026-12-28 (Phase W3)
**Status:** Accepted
**Supersedes:** ADR-055, decision 5 and the part of decision 1 that a drawing always comes from stored rows
**Superseded by:** None

## Context

A business could see the workflows it wrote, and a short list of what GildOps does for it. Most of what the product does by itself (following up enquiries, sending invoices, routing calls, taking bookings) was described nowhere, so nobody could see its steps, settings or requirements without reading code. A run recorded that it finished or failed, but not what started it, what each step did or which message it produced.

## Decision

1. **One registry, in code, that runs nothing.** `lib/domain/automation/registry` describes each built-in workflow: key, revision, owner workspace, trigger, steps with their decisions and fallbacks, required Features and permissions, settings, records and the events that prove a step happened. The code that performs the work is unchanged and stays the only authority. Stored workflows are joined at read time. Nothing is copied into the database.
2. **Three owners.** A business owns the workflows it wrote. *Managed by GildOps* workflows come with a Feature and belong to the workspace that owns the work. *System* workflows belong to the platform and appear only in Administration, under the platform permission each names. They, and every source path and requirement, stay on the server.
3. **Seen where the work is.** Automations → Workflows holds one collection. A workspace's Configure menu opens it filtered to that workspace, so a business without Automations still finds what its Features do. Each entry needs its Feature and one of its permissions.
4. **Built-in workflows are drawn, and never editable there.** They may branch and loop, because the code does. Their steps carry no stored row and no edit operation, and link to the page that owns each setting. A stored rule still cannot branch, and nothing suggests it can.
5. **Enabled is not working.** An entry is Enabled or Disabled, from the Feature's own state, and says Needs setup apart, from the Feature's and the sender's readiness. Activity is shown only from recorded events. Where nothing is recorded, nothing is claimed.
6. **A run names its cause, its revision and each step.** `automation_run_steps` says done, queued, skipped, failed or undone, and points to the record it made. A queued message carries its run, so a person can follow an event to a delivery report. Accepted by a provider is never called delivered.
7. **Only passing failures are tried again:** a deadlock, a lock, a lost connection or a full disk. The whole run is repeated, at most three times, within two hours, by the clock, and only if the workflow is unedited and access is still held. Everything in a run is inside one transaction, so a repeat cannot double anything. A message that may have reached a provider is still never sent again.
8. **The clock reports itself.** Each worker records when it started and finished and whether it failed, in numbers only (`scheduled_task_health`), for platform staff with `platform.health`.

## What stays from ADR-055

A stored workflow is drawn from its rows and edited through the existing commands. No graph is stored, no free connections are offered, and `app.run_automation` is the only engine.

## Consequences

- A change to a built-in process changes its description in the same commit. Tests hold it to real settings, records, events, files, Features, schedules and callbacks. They cannot prove that the wording of a step is right.
- Runs made before the migration have no steps or cause, and say so.
- A suspended workflow records one withheld entry a day, not one for each event.

## Rejected alternatives

- **Storing built-in workflows as rules, or seeding them for each business.** Two copies of one process, and a second engine.
- **Tracing every built-in workflow run.** Their owners already keep records. A second history would disagree with them.
- **Showing system workflows to businesses as read-only.** They expose how the platform is run and answer no question a business has.

## Enforcement / current owners

`docs/product.md`, `docs/architecture.md` → Automation architecture; `workflow-registry.test.ts`, `workflow-catalogue-alignment.test.ts`, `automation-run-evidence.test.ts`.
