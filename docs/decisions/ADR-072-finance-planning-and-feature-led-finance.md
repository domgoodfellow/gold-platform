# ADR-072 — Finance Planning, feature-led Finance operations and monthly equivalents

**Date:** 2026-12-22
**Status:** Accepted (owner decisions 1–4 and the shared-calculation modification, Phase 2.1.5 work order)
**Supersedes:** None
**Superseded by:** None

## Context

Phase 2.1.4 made most Finance commands follow the feature that sells them (ADR-049). Several operations still did not: issuing a subscription invoice by hand, pricing Work, sending a proposal, recording expected costs and provider prices. The Finance Dashboard read invoice data for every business and hid what did not apply. Pricing estimates lived in two places, a planner inside Financial reports and a package simulator under Economics, each with its own arithmetic, and the simulator read every plan price as monthly.

## Decision

1. **The heading follows the layout.** In the continuous layout a workspace's heading is its name (Finance, CRM, Communications); in the focused layout the location is "Finance › Dashboard" and the heading is the page.
2. **Each Finance operation follows its commercial responsibility.**
   - Issuing a subscription invoice by hand needs Subscriptions and Invoices. Creating or changing a subscription needs Subscriptions; a standalone invoice and a manual payment need Invoices. Stripe settlement and provider refunds keep their own settlement rules; kept invoice history keeps the historical access policy.
   - Pricing Work and sending or editing a proposal need Quoting (`app.quoting_allowed`). Accepting a proposal keeps the existing customer and external acceptance rules.
   - A priced line is always a copy of a catalog price, made by one internal function no API role may call (`20261222180000_priced_lines_come_only_from_their_source.sql`). Pricing by hand reaches it only through `add_work_item_priced_line` (membership, `work_item.price`, then Quoting); online booking reaches it directly, so a valid booking is priced without Quoting. No role may insert a priced line itself.
   - Expected costs and provider prices on a price book item need the price book change rule; a provider price on an agreement needs Subscriptions for the platform seller.
   - The checks are in the database (`20261222170000_finance_operations_follow_their_features.sql`) and repeated in the pages only to hide what would be refused. No new entitlement engine and no universal historical exception.
3. **The Dashboard reads only what it may show.** `financeDashboardAccess` derives, from the effective features and the member's permissions, which tiles, widgets, activity and actions apply, and `loadFinanceOperating` reads nothing else. An Expenses-only business sees expenses; a subscriptions business sees recurring revenue. A saved layout is kept and an unreadable widget is left out of it.
4. **Annual prices are compared as monthly equivalents, and the three figures stay apart.** An annual price of 1,200 is a contracted 1,200 per year, a monthly equivalent of 100 and 1,200 of cash in month 1. The monthly equivalent is rounded half up to the currency's smallest unit and the twelve-month residual is shown. A one-time fee is never recurring revenue. A simulation names its basis and never substitutes the other one silently.
5. **Calculators share primitives, not engines.** `lib/domain/finance/calculations.ts` owns currency precision, integer money arithmetic, rounding, exchange-rate conversion, margin, price for a margin and billing-frequency normalization. The product pricing planner and the package simulator keep their own domain rules and both use these primitives.
6. **Planning is one Finance destination for estimates.** `/finance/planning` offers Product pricing (Price book or Quoting, with `price.manage`, `report.read` or `cost.read`) and the Package simulator (the operator Package economics feature and `cost.read`), chosen by `?view=`. One view offered means no switcher; none means the page does not exist. The old planner in Financial reports and `/finance/economics/packages` are retired and removed, not redirected (docs/data.md, route retirement). Both views stay mounted, so switching keeps unsaved input. The sidebar, Help's Open action and the page read one set of access paths on the Planning area, each pairing a view's Features with its permissions, so none offers Planning where the page would refuse it.

## Consequences

- Ordinary businesses never see supplier rates or the package simulator; the operator features remain GildOps-only.
- Financial reports shows recorded results only; Planning shows estimates only.
- Forecasting (Phase 2.1.6 and 2.1.7) will read recorded subscriptions and expenses through the same monthly-equivalent rule and shared primitives, and stay separate from Planning's single-unit estimates (docs/roadmap.md).
