# ADR-078 — What a business holds decides what runs for it

**Date:** 2026-12-27 (Phase W2; part of roadmap 2.1.8)
**Status:** Accepted
**Supersedes:** None
**Superseded by:** ADR-079, for which billing environment's subscription counts (decision 2). ADR-079 and ADR-080 also close the open points below on portals, retries and what started a run. ADR-055 (one graph drawn from the stored rule) is unchanged.

## Context

Pages asked a business's resolved Features; the workflow engine, the queued-message worker and public booking asked for an `organization_modules` row. Nothing writes that row when a Plan is assigned. A business entitled by its Plan could write a rule and switch it on, and it never ran and never said so. A business that switched the Feature off, or whose subscription had lapsed, kept its rules running because the row was still there.

Two further defects sat beside it. Any member could insert a `work_item.*` activity event, and so start a rule for a change that never happened. The engine also held its own copies of creating, moving and scheduling Work: jobs it raised had no checklist, and its events named the stage differently.

## Decision

1. **One answer.** `app.feature_operational(organization, feature)` is: built, granted by the business's Plan, add-on or paid legacy term, not switched off by it, and service access permitted. The engine, the queues and public booking ask it. No row in `organization_modules` grants anything by itself, and GildOps' own business is resolved like any other.
2. **Service access is read in the database too.** `app.service_access_permitted` follows `resolveServiceAccess`; a test compares them in every state. A live subscription outranks a sandbox one, because the database does not know which billing environment the application uses.
3. **Four questions stay apart.** Permission (may this person), entitlement (does the business hold it), service access (is the account in standing) and readiness (sender, connection, bookable work) are each checked by their owner.
4. **Rules follow Rule authoring.** Every Plan that grants it grants the built triggers. The trigger's and each step's own Feature is checked for being switched off, not for being granted, because some have no legacy equivalent and the time trigger is still catalogued as planned.
5. **Losing access suspends; it deletes nothing.** Rules, settings, history and names stay. A queued message or tool call that comes due without access is `withheld` for good. One that may already have reached a provider is `uncertain`, never called unsent.
6. **Coming back starts from now.** Events that passed are not replayed, withheld work is not released, and counter lines crossed meanwhile are marked as passed. A time or weather rule acts on jobs still inside its window.
7. **A rule that would start by surprise is held.** The migration switches off each enabled rule whose business had no Automations row (it could never have run) and records `held_for_review_at`. A person switches it on. An absence of runs is not used as evidence.
8. **Only a real change to Work starts a rule.** The six Work events that rules listen for are written by the Work operations through `app.record_work_item_event`. No signed-in person may insert one, whatever their role. Other activity events are unchanged.
9. **A rule uses the operations a person uses** to create, move and schedule Work. Events name the stage as `to_status_id`; readers accept the older `status_id`, and history is not rewritten.
10. **A booking already made stays the customer's to see and cancel.** New bookings and rescheduling need Booking; cancelling needs only the business's own booking policy.

## Consequences

- Forward migration `20261227140000`. Apply it before the web release and run `supabase/preflight/20261227_automation_and_booking_access.sql` first (`docs/deployment.md`).
- Booking pages open for businesses whose Plan includes Booking and that have bookable work, and close for those without it.
- A withheld tool call is recorded as a failed run with the reason, because runs have no third outcome.
- Still open: whether a customer may also reschedule after access is lost; portals still ask the legacy module (2.1.8); a rule's failed timed step is not tried again; a run does not name the event that started it.

## Alternatives considered

- **Write the module row whenever a Plan is assigned.** Rejected: two records of one fact, which disagree on every expiry, add-on and subscription change.
- **Use `app.module_entitled`.** Rejected: it passes when any Feature of the module is held, ignores whether it is built, and does not know service access.
- **Let previously silent rules start.** Rejected: customers could receive messages from rules nobody has looked at since they were written.
