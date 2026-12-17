# ADR-067 — Number usage policies: the server decides what kind of call it is

**Date:** 2026-12-17
**Status:** Accepted (owner work order "GildOps — Slice 1.2: Telephone number purposes, outbound identity and usage policies", 2026-12-17). Built and tested against local PostgreSQL on a disposable stack, with the carrier replaced by a recorder. No carrier, hosted or provider acceptance.
**Supersedes:** The rule in `docs/surfaces/communications.md` and `docs/security.md` that any number a member may call from may place any call, and `open_call`'s acceptance of whatever number it was told to call from (`20261216130000`, and every earlier version).
**Superseded by:** None

## Context

A business's main, reception and support numbers are the ones its customers know. Ringing strangers from them for sales puts the numbers people call back at risk: carriers and handsets label numbers that make a lot of cold calls, and customers stop answering. The business had no way to say that a number is not for sales calls. `purpose` (general, main, reception, sales, support) was a label with no effect.

Inspection also found two ways round the one outbound resolver (`20261115000001`):

- `open_call` accepted any `p_from_number`. Only `placeCall` asked the resolver first, so a member calling `open_call` directly could record a call from any number, including another business's.
- The calling service's `add_to_room` checked that the person may place calls and that both numbers looked like telephone numbers. It never asked whether the room was a call of that business, or whether the numbers were that call's. Members could also insert a `calls` row with a room name directly.

## Decision

1. **Ten things about a number stay apart.** These are:
   - origin: provisioned, external, browser or SIP;
   - ownership: GildOps holds it, or the business brought it;
   - purpose: what the business calls it;
   - assignment and sharing: who dials from it;
   - channel switches: whether it takes or places calls or texts;
   - permitted outbound uses: new;
   - provider readiness: derived from the provider;
   - an operational restriction: new;
   - reputation observations: none recorded;
   - inbound routing: unchanged.

   None of these is derived from another, except that a purpose has recommended uses.
2. **A number's permitted uses.** The three uses are `callback` (returning a call or working a callback), `service` (calling an existing customer) and `sales` (everything else). Recommended defaults:

   | Purpose | Return calls and callbacks | Calls to customers | Sales calls |
   | --- | --- | --- | --- |
   | Main line | Yes | Yes | No |
   | Reception | Yes | Yes | No |
   | Support | Yes | Yes | No |
   | Sales | Yes | Yes | Yes |
   | General | Yes | Yes | No, until the business decides |

   Changing the purpose without choosing uses takes the new purpose's recommendation. Choosing uses records the decision (`outbound_uses_reviewed`). A business that runs on one number allows sales calls on it.
3. **The kind of call is the server's reading of the records.** `app.outbound_call_use` reads only the destination and the call list entry, never a purpose the browser declares:
   - an open callback entry for the number being rung, or a number that called the business, is a return call;
   - a customer's number (lifecycle `customer`) is a customer call;
   - anything else (leads, prospects, numbers that belong to nobody) is a sales call.

   An entry that is not for the number being rung is ignored. Unclear means sales.
4. **Filter, then rank, in the one resolver.** `app.outbound_number_candidates` gains the use and the number of the call being returned. It reports each number the member may dial from with whether it is eligible and why not. A return call prefers the number the caller reached, when the member may already use it: a preference is never a grant. `resolve_outbound_number` returns only an eligible number. A number that was named is used or refused, never swapped. `outbound_number_options` lists eligible numbers first and keeps the others, so a screen can say why a number cannot place this call.
5. **Source and destination are checked separately, where the call is opened.** `open_call` keeps the destination rule (`app.outbound_destination_allowed`). It now also requires the number it is told to call from to be an eligible candidate for this member and this kind of call. It records the use (`calls.outbound_use`) and the number asked for (`calls.requested_phone_number_id`, null for Automatic). It runs with definer rights and makes the checks the `calls` insert policy made. Members can no longer insert a room name into `calls`.
6. **A leg is the call's.** Before ringing anyone into a room, the calling service asks `call_leg_permitted` under the person's own token. The room must be a live call of that business, rung from the number the call already has, to its own customer or to a participant the database recorded first. Transfers and added participants therefore propagate the call's identity and cannot introduce another. No transfer or conference behaviour was added.
7. **A restriction pauses outbound calls from a number, with a reason.** It is set and lifted by a member who manages the business. Inbound calls and calls already in progress carry on, and every change is recorded as an event.
8. **Existing numbers keep working.** Every existing number takes its purpose's recommended uses and is marked undecided. No number is switched off and no general number becomes a sales number. The consequence is that a general number stops placing sales calls until the business decides. The Numbers list says how many general numbers are waiting for that decision; the recovery is to allow sales calls in the number's Usage section.

## Alternatives considered

- **Let the caller say what the call is for.** Rejected: a label the browser sends is not evidence. Any member could get round a restriction by choosing a different label.
- **Make general numbers allow sales calls, as they did in effect.** Rejected by the work order: it would silently classify every general number as a sales number. Kept as the recommended product decision to revisit if businesses find the change disruptive (see Consequences).
- **A separate policy resolver beside the identity resolver.** Rejected: two answers to "which number may place this call" could disagree. The use is an argument to the one resolver.
- **Rotating numbers to avoid spam labels.** Rejected: evasion is not a product feature. A number that is being labelled is paused with a reason, and the business decides what to do.
- **Recording carrier reputation now.** Rejected: no provider reports it to GildOps yet, and a made-up score or registration status would be worse than none.

## Consequences

- A business whose only number is a general or protected number, and which makes sales calls, is refused until a manager allows sales calls on a number. The refusal says so in words the member can act on, and the Numbers list flags the decision.
- The browser-side "Call from" asks the server which numbers may place the call once the destination is known. Automatic's reason and the kind of call are shown, and a chosen number that cannot place this call is held with the reason rather than replaced.
- Automation and AI agents do not place outbound calls today. When they do, they must open calls through the same `open_call` and leg checks, as an identity with its own membership and permissions. A trusted server process that skips the Dialer entitlement, the usage policy or the destination rule is not an acceptable shortcut. No such path exists now.
- What a handset or carrier shows as the caller is the carrier's decision. GildOps controls which number it asks the carrier to present, and nothing more. External (business-owned) numbers depend on the carrier accepting them as a caller ID.

## Evidence

- `supabase/migrations/20261217100000_number_usage_policies.sql`.
- `apps/web/tests/integration/database/outbound-identity.test.ts`, `phone-numbers.test.ts`, `call-list-workflow.test.ts`, `callback-attempts-and-contacts.test.ts` and `callback-dialer-entitlement.test.ts`.
- `apps/web/tests/unit/calling-options.test.ts`.
- `apps/api/tests/component/test_call_operations.py`.
- Live carrier acceptance is outstanding (`docs/integrations.md`).
