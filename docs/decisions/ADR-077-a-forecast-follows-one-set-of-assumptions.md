# ADR-077 — A forecast follows one set of assumptions across the workspaces

**Date:** 2026-12-27 (Phase 2.1.7, step 1)
**Status:** Accepted
**Supersedes:** None
**Superseded by:** None

## Context

Planning priced one service (ADR-073) and one offering (ADR-074), each for one month. Neither said what happens when it is sold: how many customers, whether there are hours to serve them, or when it pays for itself. Those answers sit in different workspaces, and before any sale there is no history to project from.

A sale can now be followed from its lead to its payment (ADR-076). Each assumption in a forecast therefore has a recorded figure that can later prove it right or wrong: leads and the share won in CRM, prices and costs in Finance, hours in Work.

## Decision

1. **A forecast is planning, never a commercial fact.** It is a fourth view in Finance → Planning. Saving one changes no lead, job, catalog price, subscription, invoice or expense.
2. **One set of assumptions, one panel per workspace.** Market, Sales, Work, Costs and Profit read the same assumptions and are recalculated together. Each panel links to the workspace that owns the real records.
3. **It starts from typed assumptions**, not recorded history, so it is useful before the first sale. What one customer pays and costs may come from a saved offering revision; the person can change it, and the revision keeps the offering's own figures as evidence.
4. **One calculation, in the editor and the database.** Calculation version 1, in integer arithmetic, identical in `calculateForecast` and `app.pricing_forecast_results`, for twelve months. New customers = leads × share won. Customers = last month's − those who leave + new, billed from their first month. Customers are held to the ten-thousandth, so part of one is carried rather than rounded away. Every amount is rounded half up once.
5. **Unknown is never zero.** A priced part without its cost, or no marketing or fixed amount, leaves profit unknown and is counted.
6. **Competitor prices are notes.** Each keeps where it was found and never enters the calculation.
7. **Saving follows offerings**: immutable revisions, figures checked against those reviewed, conflicts naming the current revision, a repeated request saved once.
8. **GildOps first.** The view needs Package economics (GildOps' own plan) and `cost.read`; saving also needs `price.manage`. Offering it to every business is a change to that rule, not to the forecast.
9. **It is called Forecast** because Product pricing already calls a saved price a scenario.

## Consequences

- Forward migration `20261227130000` adds `pricing_forecasts`, `pricing_forecast_revisions` and `save_pricing_forecast`. Without it the view opens and calculates, but Save, Open and History fail.
- An annual price counts as a monthly equivalent (ADR-072); cash timing is not shown.
- Later steps, in order: research that suggests assumptions with sources for a person to accept; recorded figures beside each assumption; starting real work from a forecast. None is built.
- Tax, loans, payroll, seasonal changes and several offerings in one forecast are not included.
