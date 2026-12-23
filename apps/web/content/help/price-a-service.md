---
id: help-price-a-service
slug: price-a-service
title: Price a service with Planning
summary: Estimate what a service costs to deliver, then compare selling prices at different margins.
category: finance
keywords: planning, pricing, estimate, cost, labor, supplier, gross margin, markup, selling price, strategy, compare prices
related: finance, monthly-and-annual-prices, plan-an-offering, package-economics
destination: area:finance-planning
destinationLabel: Open Planning
status: published
audience: operators
revision: 3
reviewed: 2026-12-22
owner: GildOps product
locale: en
---

## What it does

Product pricing in Finance → Planning works out a selling price from what one unit of a service costs you to deliver. It compares three target margins side by side. You can save an estimate as a scenario and come back to it; saving never changes a catalog price, quote or invoice.

## Who can use it

People who manage prices, read financial reports or read costs, in a business that has the price book or quoting.

## Estimate the cost

Enter, for one unit:

- **Labor hours** and **Cost per hour**. Combine everyone's time into one figure if that is simpler; the labor cost is shown beneath them.
- **Materials**, **Suppliers** and **Other direct costs**.

A cost you leave empty is unknown, and the price stays unknown until you enter it. A cost of zero is allowed, but you are asked to say why in **Why is a cost zero?**, so a forgotten cost never reads as free.

## Target gross margin

Gross margin is profit as a share of the selling price, not a markup on cost. At a cost of 1,250:

- a 50% margin gives a price of 2,500 and a profit of 1,250;
- a 30% margin gives 1,785.72 and a profit of 535.72;
- a 65% margin gives 3,571.43 and a profit of 2,321.43.

The price is rounded up to the smallest unit of the currency, so the margin still holds after rounding. A margin must be at least 0% and less than 100%.

## Compare selling prices

Enter a margin for **Conservative**, **Balanced** and **Premium** under **Target gross margin (%)**. **Price build-up** shows each price as its estimated cost and its gross profit, with the total at the end of each bar, and one sentence compares the chosen strategy with the one beside it, for example *Balanced earns CA$714.28 more gross profit per unit than Conservative*. **Strategy comparison** shows each one's target, price, profit and margin. Choose a strategy in the chart or the table (or move with the arrow keys) to make it the summary at the top; changing a target does not change which one is chosen.

To see how a price compares with what you charge today, choose an item in **Compare with catalog item**. Only an item in the same currency can be compared.

## Save and compare scenarios

Choose **Save** to keep an estimate under a name and the unit it prices, for example *Receptionist setup* per *setup*. Each later save is a new revision; earlier revisions never change. The name, the revision and **Saved** or **Not saved** sit at the end of the toolbar.

From **Scenario actions**:

- **Revert changes** appears while you have unsaved changes. It puts the screen back to the revision you opened and saves nothing.
- **Open** finds any saved scenario by name, a page at a time. Choose **Archived** under **Show** to see archived ones.
- **History** lists every revision, who saved it and what changed. **Restore** saves an earlier revision again as the newest; nothing is lost.
- **Compare** sets two or three revisions side by side, from one scenario or several, each at its chosen strategy. Money shows as differences from the first, and margin as a change in points (pp). Revisions in different currencies or units are not compared.
- **Rename**, **Duplicate** and **Archive** keep every revision.
- **Refresh catalog price** shows what changed in the catalog since the scenario was saved, and saves a new revision only if you confirm. Until then, the scenario keeps the catalog price it was saved with, even if the catalog changes.

If someone else saved the same scenario while you were editing, your save is refused and you can open their revision. If a figure changed after it was shown, for example a catalog price, the save is refused so you can review it.

Saved scenarios contain costs, so opening them needs the permission to read costs, and saving or changing them also needs the permission to manage prices. Without the permission to read costs, you can still price a service here; you just can't save it or see saved scenarios.

Saving a scenario changes nothing a customer buys or pays: catalog prices, quotes, subscriptions and invoices stay as they are.

## Estimated and recorded

Planning shows estimates. Financial reports show what was recorded: what was invoiced and the costs entered against the work. An estimate is never a result, and a recorded figure with missing costs is never a full cost of delivery.

## Limits

- An estimate you have not saved is lost when you leave the page, reload, go back or open another scenario. You are asked first.
- Changing the currency removes the amounts you typed. You are asked first, and told which amounts. **New scenario** in **Scenario actions** starts again from empty, after asking if anything is unsaved.
- Amounts are before tax.

## Related

- [Quotes, invoices and payments](help:finance)
- [Monthly and annual prices](help:monthly-and-annual-prices)
