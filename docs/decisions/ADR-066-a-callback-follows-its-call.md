# ADR-066 — A callback follows its call, with or without a contact

**Date:** 2026-12-16
**Status:** Accepted (owner work order "GildOps — Telephony follow-up and callback foundation", 2026-12-16). Built and tested against local PostgreSQL on a disposable stack; no carrier, hosted or provider acceptance.
**Supersedes:** The "one open Call task per contact" rule in `docs/domain-model.md`, `docs/data.md` and `docs/surfaces/communications.md`, which was recorded as a limitation left for a later decision, and the scheduling behaviour of `schedule_callback` from `20261116000001`, which moved the contact's open Call task without showing it.
**Superseded by:** None

## Context

A callback was the contact's one open Call task, moved to a new time and marked as following a call. A caller nobody had linked to a contact could not be called back at all, because every task needed a contact and the business would have had to invent one. Scheduling a callback for a known contact silently moved whatever Call task they already had, so a second inquiry replaced the first one's reason, owner and time.

## Decision

1. **A callback is a Call task that names its originating call.** The call, not a contact, is what the commitment is to. `crm_tasks.customer_id` may be null only for such a task. Its number is read from the call (`app.call_return_number`) and never stored on the task, so editing a callback cannot change who is rung, and a withheld or carrier stand-in number gives no number.
2. **Two uniqueness rules replace one.** A contact has at most one open ordinary entry (the call list's duplicate protection, unchanged for adds), and a call at most one open callback. One contact may have several callbacks, one per call. Two calls from one number are two commitments; nothing merges them or guesses who called.
3. **Scheduling never changes what it was not told to.** `schedule_callback` locks the call, returns its open callback unchanged when there is one, refuses a closed one unless the member says they mean another, and moves the contact's ordinary entry only when that entry is named after being shown.
4. **Identity is confirmed by a member.** Linking a call to a contact (which needs `customer.read`) carries its open callbacks to the contact. GildOps never creates or links a contact on its own.
5. **Separate lifecycles stay separate.** Who called, why, the call's outcome, the callback's status and any sale are different records. An attempt is recorded on the outbound call (`calls.call_task_id`) and leaves the callback open; a missed call can be marked as needing no further action (`calls.follow_up_dismissed_at`) without an outcome; the call's status is never changed by any of these.
6. **Returning a call uses the existing destination rule.** No permission is broadened: a member with `call.place` rings the originating call's real number; any other number still needs `call.dial_manual`. The received-caller branch now excludes the carrier's stand-ins for withheld callers.
7. **The call list comes with the Dialer.** A business with the Dialer and without Tasks works its callbacks; putting contacts on the list still needs Tasks and `customer.read`. The database enforces the Dialer for callbacks as the application does (owner work order "GildOps — Callback foundation finalization", 2026-12-16; `20261216140000`), by the resolver's own rule rather than a separate callback entitlement.

## Alternatives considered

- **A separate callback table.** Rejected: it would be a second source of truth beside `crm_tasks`, with its own list, counts, Home attention and permissions to keep in step with the call list.
- **A placeholder contact for each unknown caller.** Rejected: a phone number is not an identity, and placeholder contacts would pollute the directory, merge different people who share a number, and need cleaning up later.
- **Storing the return number on the task.** Rejected: the task would then hold a dialing destination that an edit could change, and the number would drift from the call that justifies ringing it.

## Consequences

- CRM's task list and dashboard leave out callbacks with no contact until they are linked; the Dialer's call list and Home show them. Home counts each callback in exactly one source.
- A calling session's Auto-advance never prepares a callback with no contact, or one not yet due; those are chosen by hand.
- Completed under the owner's work order "GildOps — Callback foundation completion and regression coverage" (2026-12-16), within decisions 4 and 5: an attempt is recorded in the same transaction as its call (`open_call`), from the page and the pop-out window alike, and the server checks the entry rather than trusting it; Create and link creates a contact and links the call in one transaction, after offering any contacts already holding the number, and never merges (`20261216130000`).
- Future voicemail, transcription and AI receptionist sources may only suggest a caller, reason or time for a member to confirm; they cannot create, reopen or dial (`docs/surfaces/communications.md`, Callbacks).
