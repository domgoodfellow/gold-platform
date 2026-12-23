# ADR-073 — Saved Product pricing scenarios with immutable revisions

**Date:** 2026-12-22 (rights, lifecycle, paging and history accuracy settled 2026-12-23, Phase 2.1.6A.1)
**Status:** Accepted
**Supersedes:** None
**Superseded by:** None

## Context

Product pricing (ADR-072) estimates what one unit of a service costs to deliver and prices it at three target margins, but nothing is kept: closing the page loses the estimate, and nobody can see how a price was reached or how it changed. Operators need to save an estimate under a name, revise it, see its history and compare versions, without the estimate ever acting as a price.

Six different things are called a price or a cost around Planning, and this decision keeps them apart:

| Thing | Where it lives | What it is |
| --- | --- | --- |
| Scratch calculation | Planning → Product pricing, in the browser only | An unsaved estimate. Nothing is written. |
| Saved scenario | `pricing_scenarios` | A named estimate the business keeps. Planning only. |
| Historical revision | `pricing_scenario_revisions` | One saved state of a scenario, never changed. |
| Current catalog price | `price_book_items` | What the business sells the item for today. Changed only in Catalog & Pricing. |
| Published selling price | The catalog, quotes, subscriptions and invoices that use it | What a customer is offered, agrees to and pays. |
| Package economics | Planning → Package simulator (GildOps' own operating organization only) | GildOps' margin on its own plans. Never a tenant's figures. |

## Decision

1. **A pricing scenario belongs to the organization and is planning, never a commercial fact.** `pricing_scenarios` holds a stable identifier, a name, the priced unit, a lifecycle (active or archived), the creator, timestamps, the current revision and a decision note. Saving changes no catalog price, quote, subscription, customer plan, entitlement, invoice, recorded-financials report or AI access: nothing a customer buys or pays. The operator package drafts (`package_draft_scenarios`) are unchanged.
2. **Each save is an immutable revision that keeps everything needed to read it again.** `pricing_scenario_revisions` holds:
   - the scenario's name and decision note at that save;
   - the priced unit, the currency and its number of decimal places (`currency_digits`, set by the server);
   - the whole cost model as entered (labor hours in thousandths, amounts in minor units) and the zero-cost explanation;
   - all three strategies' target margins in basis points and the selected strategy;
   - the catalog evidence (item, name, unit, amount, currency and when it was read);
   - a rationale, the results, the calculation version, the author and the time.
   An exchange rate and its source date are reserved: calculation version 1 never converts and the page offers no conversion. A trigger refuses every update, from any role.
3. **The database computes the figures, and refuses figures nobody reviewed.** A client sends inputs and the figures it showed (`p_reviewed`: the estimated cost and each strategy's price and catalog difference). `app.pricing_scenario_results` (calculation version 1) recomputes them with integer arithmetic identical to `calculatePricingScenario`:
   - labor rounded half up once;
   - the price rounded up so the target margin holds;
   - margin as profit over price, truncated to hundredths of a percent.
   If the recomputed figures differ from the reviewed ones, nothing is saved (`40001`, `pricing_scenario_figures_changed`), so a figure that changed between showing and saving, such as a catalog price, is shown again before it can be kept. Inputs are validated again in the database: every cost known and non-negative, three margins below 100%, an explanation for any zero cost, amounts within the safe range.
4. **Revisions only move forward.** Saving needs the expected current revision; a stale one is a conflict (`40001`, `pricing_scenario_conflict`) naming the current revision, and nothing is written. Each save carries a request identifier unique in the organization, so a repeated request answers with what the first one saved. Restoring a past revision copies its inputs, catalog evidence and stored figures forward as the next revision; duplicating copies one revision into revision 1 of a new scenario. Both pass the source's stored results as the reviewed figures, so they keep the figures exactly or refuse.
5. **Catalog evidence stays as it was saved until it is refreshed on purpose.** Revising a scenario carries the open revision's catalog evidence forward unchanged (`p_catalog_from_revision`), even if the catalog has since been repriced, renamed or archived. Refresh catalog price shows what changed (name, unit, amount) and each strategy's catalog difference before and after, and saves a new revision only when confirmed. It is refused when the item is archived, no longer sold per unit or gone: the saved comparison stays as it was. Nothing in Planning ever changes a catalog price.
6. **Rights follow cost confidentiality.** Every saved scenario holds cost figures, so:
   - Reading scenarios, their history and comparisons needs an active membership, a pricing Feature (Price book or Quoting) and `cost.read`. The row policies ask `app.pricing_scenarios_readable`, one definer check that answers only about the caller's own active memberships, as `app.expenses_allowed` does for expenses, because signed-in people may not run the Feature resolver directly.
   - Creating, revising, restoring a revision, duplicating, renaming, archiving and bringing back also need `price.manage` (`app.require_pricing_scenario_manager`, asked by every command).
   - A missing Feature is told apart from a missing permission (`feature_unavailable`). No API role may write the tables or run the internal functions.
   - These are existing capabilities. There is no separate archive, restore or scenario permission, and no role gained a capability for this.
   - A member who may use Product pricing without `cost.read` keeps the scratch calculator and receives no saved scenario: no names, amounts, identifiers, revision details or counts. A shared address naming a scenario is not found for them. The calculator's catalog comparison reads only selling prices, which every member may already read, never expected costs.
7. **Every scenario and revision can be reached.** Open and Compare list scenarios 20 a page, History lists revisions 25 a page. Scenarios are ordered by last change, then identifier, so equal times still have one order; revisions by number. Search covers every scenario the person may read, and rights are checked before any row or count is returned. Compare keeps its chosen revisions while searching and paging.
8. **Comparison never mixes units or currencies.** Two or three revisions, of one scenario or several, are compared at each one's chosen strategy against the first, from the figures stored with each revision: money as signed differences, margin in percentage points. Revisions in different currencies, currency precisions or priced units are not compared. Columns are headed Revision N when all come from one scenario, otherwise by scenario name and revision.
9. **Unsaved changes are never discarded silently.** Revert changes (in the menu, only while there are unsaved changes, after confirming) returns the screen to the open revision. It writes nothing and keeps the scenario and revision number, unlike restoring a revision, which saves a new one. Opening another scenario or revision, starting a new one, leaving the page, following a link (including switching organization) and browser Back all ask first while changes are unsaved. Switching between Planning views keeps the draft.
10. **Future calculation versions do not rewrite history.** A revision keeps its calculation version and stored results, and history and comparison read those stored results. A new version adds a new database calculation and a matching TypeScript one. Older revisions keep their version. Restoring or duplicating an older revision copies its stored figures, so a version whose arithmetic differs refuses rather than changing them. Saving a revision opened from an older version recalculates under the current version only when the person saves, after the new figures have been shown.

## Consequences

- Planning → Product pricing shows the scenario name (or New scenario), the revision open, an honest saved or unsaved state, one primary action (Save) and a menu: New scenario, Revert changes (only while unsaved), Open, History, Compare and, for people who may change scenarios, Rename, Duplicate, Refresh catalog price, Archive and Restore scenario. The address names the scenario and revision open.
- Standard roles: Administrator holds `price.manage` and `cost.read` and may read and change scenarios. Manager and Sales hold `report.read` without `cost.read`. They lost saved scenarios when this was settled and keep the scratch calculator. Dispatcher, Support, Technician and Viewer never had access. A business that wants another role to see scenarios grants it `cost.read` in Settings → Roles.
- Forecasting (Phase 2.1.7) may read saved scenarios as planning inputs. It must not treat one as a recorded or contracted price. Composed offerings (2.1.6B), supplier costs and alternatives (2.1.6C) and commercial positioning (2.1.6D, proposed) build on these revisions without making them prices.
