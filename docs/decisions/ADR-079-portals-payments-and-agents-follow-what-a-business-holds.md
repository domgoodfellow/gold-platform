# ADR-079 — Portals, card payments and unattended agents follow what a business holds

**Date:** 2026-12-28 (Phase W3; completes roadmap 2.1.8)
**Status:** Accepted
**Supersedes:** ADR-078, decision 2, in one part: which billing environment counts. **Extends** the rest of it.
**Superseded by:** None

## Context

ADR-078 made workflows and booking follow what a business holds. The customer portal and the card payments it takes still asked for an old module row, which no Plan writes. Agents that answer with nobody present followed the Plan but not whether the account was in good standing.

The database also did not know which billing environment the deployment uses. With no live subscription it accepted a sandbox one, so on a production deployment a test subscription could have opened a paid product.

## Decision

1. **Portals and starting a card payment ask `app.feature_operational`.** Opening the portal needs `portal_auth`, its work and invoice records need `portal_history`, and a card payment needs `card_payments`. The published layout and the customer's own scope still apply on top. `app.portal_feature_available` and `app.module_enabled` are dropped.
2. **Starting is not settling.** Losing access stops new payment requests, from a customer or a member. Provider callbacks, reconciliation, refunds and every financial record ask nothing about access.
3. **Agents with nobody present also need good standing.** A call that finds no agent goes to the route's people, as when the agent is switched off.
4. **A deployment declares its billing environment in the database.** `platform_settings.billing_environment` is `live` unless somebody declares `sandbox`. Only a subscription in that environment counts, in the database and the application, with no fall back. The application refuses to start a checkout when its own billing setting names the other environment.
5. **The feature catalogue says what is built.** The time trigger and customer rescheduling are available. Changing a customer, placing a call and branching are planned. Features that came with an older paid module are mapped to it, so asking by name does not refuse a business that paid.

## Consequences

- Portals open for businesses whose Plan includes one, and close where only a module row was left behind. `supabase/preflight/20261228_portals_payments_and_agents.sql` lists both before release.
- **A non-production deployment must declare `sandbox`**, or businesses on test subscriptions lose access there.
- A customer cannot reach records through the portal while the business is suspended. Their link and the records are kept and work again when access returns.
- Access closes the portal's pages and its operations, not the row policies: those still answer only whose record it is, as for every other product. A customer who keeps a signed-in session and calls the database directly can still read their own invoices and work, and nobody else's.

## Rejected alternatives

- **Reading the environment from the web application's settings on each call.** The database cannot check what a caller claims.
- **Letting a customer keep paying open invoices during a suspension.** Not decided here: it would be a policy change. Payments already started still settle.

## Enforcement / current owners

`docs/security.md`, `docs/public-web.md`, `docs/data.md`; `portal-commercial-access.test.ts`, `service-access.test.ts`.
