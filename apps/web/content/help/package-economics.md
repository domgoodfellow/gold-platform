---
id: help-package-economics
slug: package-economics
title: Simulate a package's margin
summary: Read a plan's expected revenue, direct costs and margin, and what makes a result incomplete.
category: finance
keywords: package simulator, package economics, plan, allowance, usage, margin target, direct costs, cost coverage, incomplete, draft scenario
related: monthly-and-annual-prices, price-a-service
destination: area:finance-planning
destinationLabel: Open Planning
status: published
audience: operators
revision: 2
reviewed: 2026-12-22
owner: GildOps product
locale: en
---

## What it does

The Package simulator in Finance → Planning estimates one plan's monthly revenue, direct costs, contribution and gross margin at a level of usage. It is offered only to a business that sells plans with usage allowances, to people who can read costs. Nothing is saved unless you save a draft scenario, and no price or agreement changes.

## What you can simulate

- **Plan price**: the plan as it is published.
- **Draft scenario**: candidate prices and expected usage you saved for comparison.
- **Business agreement**: what one business has agreed to pay.

Choose a **Usage** level to see revenue and costs at low, expected or heavy use, or with every allowance used in full. **Usage sensitivity** draws the direct costs at each level as bars and says how much contribution changes between expected and maximum usage; choosing a bar simulates that level. **Candidate prices** appears when there is more than one price to compare, such as a draft scenario's candidates or a price you type.

## Monthly or annual

Choose a **Price basis**. A monthly price is read as it is. An annual price is read as its monthly equivalent, and **Billing basis** shows the contracted price, the monthly equivalent and the cash it brings in the first year. If a plan has no price in the basis you choose, the simulation says so rather than using the other one.

## Incomplete results

A margin is only stated when every price and every cost it depends on is known. When something is missing, **Margin cannot be stated** lists it, for example a usage charge with no price, a cost with no recorded rate or an amount in a currency with no exchange rate, and links to where the rate is recorded if you can record it. A cost with a missing rate reads **Unknown**, with the part that is known beside it (for example CA$54.00 known · 1 missing rate); it is never shown as zero. Contribution and margin read — until every rate is recorded, and an incomplete result is never shown as healthy.

A cost whose rates are all recorded at zero reads **Confirmed zero**. An allowance with no cost model, such as a count of users, reads **Not modeled**: it adds nothing because nothing is modelled for it, not because it is free.

## Estimated and recorded

A simulation is an estimate at current rates. It is recalculated each time and is not a record of what a business was charged or what it cost.

## Related

- [Monthly and annual prices](help:monthly-and-annual-prices)
- [Price a service with Planning](help:price-a-service)
