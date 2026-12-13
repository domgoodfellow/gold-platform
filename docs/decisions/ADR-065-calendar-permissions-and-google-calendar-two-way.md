# ADR-065 — Calendar permissions, event assignment and Google Calendar two-way synchronization

**Date:** 2026-12-13
**Status:** Accepted (owner work order "Integration Architecture & Calendar Operational Verification" and the owner's answers on write-back modes, conflicts, permissions and scope, 2026-12-13). Built and tested against local PostgreSQL and mocked Google responses; not yet verified against a live Google account.
**Supersedes:** The native Calendar event rights in `docs/security.md` (membership reads and creates; the creator or `organization.manage` edits and cancels) and the "Calendar write-back … require additional reviewed contracts" line in `docs/integrations.md`.
**Superseded by:** None

## Context

Native Calendar events were readable and creatable by every member, and editable by their creator or by anyone holding `organization.manage`. There was no way to give an event to someone, to limit a role to viewing, or to tell an event a person made from one an assistant proposed or one that came from Google. Google calendars could be discovered and read into Library records, but nothing was ever written back, and the integration contract required a reviewed contract before any write.

The owner chose to prove the integration architecture end to end on Google Calendar: one real provider, both directions, under the existing Connection, resource discovery and synchronization machinery rather than a second path.

## Decision

1. **Five Calendar permissions.**
   - `calendar.read` lets a person see native events and Library records from calendars.
   - `calendar.event.create` lets them add events, and change or cancel their own events and events assigned to them.
   - `calendar.event.manage` lets them change or cancel anyone's event.
   - `calendar.event.assign` lets them give an event to someone else or take it back.
   - `calendar.configure` lets them choose how a connected calendar synchronizes, and also needs `integration.manage`.

   Existing access is kept (owner choice "Add, keep access"). Every role receives read and create. Roles with `organization.manage`, and unrestricted roles, also receive manage and assign. Roles holding both `integration.manage` and `work_item.schedule` also receive configure. Industry templates and unapplied configuration proposals are updated the same way.
2. **Four separate facts on every event.** Each event records:
   - who created it (`created_by`; none for an event that came from Google);
   - who it is assigned to (`assignee_membership_id`, a membership in the same business);
   - what acted (`acting_principal`: a person, the assistant, an automation or synchronization);
   - where it started (`origin`: GildOps or an external calendar).

   The database refuses an external event that names a creator, and a GildOps event that does not. Platform staff authority never stands in for any of these; every check is the person's own permission in that business.
3. **Events change only through commands.** The commands are `save_calendar_event`, `assign_calendar_event`, `cancel_calendar_event`, `resolve_calendar_conflict` and `retry_calendar_event_push`. Signed-in users can no longer insert, update or delete calendar events directly. Each change is written to the business's Activity with the person and the acting principal.
4. **Each Google calendar has its own mode.**
   - **Import only** is the default. The calendar's events appear read-only, as records, never as native events.
   - **Publish only**: GildOps events sent to this calendar are created, changed and cancelled in Google. A change made in Google is overwritten on the next read.
   - **Two-way**: GildOps events and Google's events stay in step in both directions. Events first made in Google become native events with an external origin.

   Publish only and Two-way need an active Connection holding the `calendar.events` scope and owner or writer access to that calendar. They also need a workspace: in Two-way, Google's events belong to it; in Publish only, new events in it default to this calendar. Nothing is synchronized until someone chooses a mode for that calendar.
5. **Conflicts.** By default, an event changed in both places is flagged, and a person chooses which version to keep. Two-way calendars can instead let the place the event was created win, or let the latest change win (owner choice). A flagged event cannot be saved until the conflict is resolved.
6. **Idempotent writes.** A GildOps event's own id, without hyphens, is its Google event id. Sending a creation twice can therefore never make two copies, and Google's "already exists" answer becomes an update. Every update and cancellation sends the last version GildOps saw. If Google has a newer one, the change is not applied, and the calendar is read again before anything else is sent.
7. **Retries and health.** Each event's link records its state: waiting to send, in step, conflict, error, deleted in Google, or no longer synchronized.
   - A refused or unreachable provider is retried with increasing delays and shown as an error after eight attempts.
   - A refused permission or expired credentials stop at once.
   - The event panel shows the state and offers Send again.

   Sending happens just after a save, and again on every synchronization run.
8. **Leaving a mode.**
   - Moving a calendar to Import only detaches its links and leaves Google untouched.
   - Leaving Two-way cancels the events that came from Google and detaches them.
   - Entering Two-way reads the calendar again from the start.
9. **The assistant proposes; a person confirms.** The assistant can propose an event (`propose_calendar_event`). It is created only when the person confirms it, under that person's own permissions, and records the assistant as the acting principal.

## Consequences

- Existing Google Connections must reconnect to grant the new `calendar.events` scope before any calendar can publish.
- Recurring Google series are not imported as native events or shown on the Calendar; the Calendar says how many series it left out.
- Events are not yet created by automations. The `automation` acting principal is reserved, and the automation action is not built.
- Microsoft calendars stay read-only.
- An event deleted in Google while in Publish only is marked deleted in Google. There is no action yet to publish it again.

## Rejected alternatives

- **Synchronize every discovered calendar automatically.** A business's personal and shared calendars would be copied without anyone choosing.
- **One business-wide write-back setting.** Different calendars serve different purposes; the owner chose a mode per calendar.
- **A second synchronization pipeline for calendars.** Inbound changes are applied inside the existing resource synchronization lease, before its page is committed, so a failure rereads the page instead of losing it.
- **Copying CRM Tasks or Work into Google.** Tasks and Work stay projections of their own records; only native events are synchronized.

## Enforcement / current owners

- Migration `supabase/migrations/20261213120000_calendar_permissions_assignment_and_google_two_way.sql`.
- `apps/api/app/connectors/google.py`, `apps/api/app/services/integrations/calendar.py`, `apps/api/app/services/integrations/synchronization.py`, `apps/api/api/tasks/integration_sync.py`, `apps/api/app/ai/actions.py`.
- `apps/web/lib/domain/calendar/events.ts`, `apps/web/lib/domain/calendar/connected-calendars.ts`, `apps/web/lib/application/calendar/organization-calendar.ts`, `apps/web/features/calendar/`, `apps/web/features/integrations/sources/calendar-sync-settings.tsx`, `apps/web/lib/domain/assistant/actions.ts`, `apps/web/lib/domain/tenancy/capabilities.ts`.
- `apps/web/tests/integration/database/calendar-sync-and-permissions.test.ts`, `apps/web/tests/integration/database/calendar-events.test.ts`, `apps/api/tests/contract/test_calendar_write_back.py`.

Executable schema, tests and source remain authoritative for implementation details. Live acceptance against a Google test calendar is described in `docs/testing.md`.
