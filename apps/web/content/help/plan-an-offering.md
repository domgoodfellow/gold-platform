---
id: help-plan-an-offering
slug: plan-an-offering
title: Plan an offering with Planning
summary: Combine products and services into one offering and see its one-time and monthly revenue, direct costs and margin.
category: finance
keywords: planning, offering, bundle, package, components, setup fee, monthly, annual, usage, pay as you go, included units, overage, channels, gross margin
related: price-a-service, monthly-and-annual-prices, finance
destination: area:finance-planning
destinationLabel: Open Planning
status: published
audience: operators
revision: 1
reviewed: 2026-12-23
owner: GildOps product
locale: en
---

## What it does

**Offerings** in Finance → Planning puts several products and services together and works out what the combination brings in and costs. One-time amounts, such as a setup fee, are always kept apart from monthly ones. Nothing here changes your catalog, a subscription or what a customer can use, and nothing is set up for anyone.

## Who can use it

The same people as Product pricing: people who manage prices, read financial reports or read costs, in a business that has the price book or quoting. Saving offerings and opening saved ones needs the permission to read costs, and saving also needs the permission to manage prices. Without them you can still build an offering and see its figures; it is not kept.

## Add components

Choose **Add component**. In **Start from**, pick an item from your catalog to copy its current price (and its expected cost, if you can read costs), or keep **Custom component** to type your own. Changing a copied price here never changes the catalog.

For each component you can set:

- **Quantity**.
- **One-time price**, **Recurring price** and whether it is billed **Monthly** or **Annually**. An annual price counts as one twelfth each month.
- **Usage-based price**: the **Unit** (for example *segment* or *minute*), **Price per unit**, how many units are **Included a month** and how many you **Expect a month**. Units beyond those included are charged at the price per unit. Use 0 included for pay as you go.
- **Allowance basis**, once the quantity is more than 1: **Shared across the component** (for example 2,000 minutes shared by 10 users) or **Per unit purchased** (for example 500 minutes per agent, so 3 agents include 1,500).
- **In the offering**: **Included**, or **Optional**. An optional component counts only while it is ticked in the table.
- Direct costs: **One-time cost**, **Monthly cost** and **Cost per usage unit**. Leave a cost empty if you don't know it; enter 0 only when it really costs nothing. If you can read costs, **Use a pricing scenario** links a saved Product pricing scenario in the same currency. In **From the scenario**, choose **Estimated cost only** to keep your own selling price, or **Estimated cost and suggested price** to fill **One-time price** with the scenario's suggested price. You can still change that price; the hint shows the price it was changed from. The offering keeps the scenario revision you chose, even if the scenario is revised later.

Each component stands on its own. You can offer email and SMS without voice or website chat, and adding or removing one changes only its own figures.

## Read the figures

The four figures at the top are **One-time revenue**, **Projected monthly revenue** (its **recurring base** of monthly and annual prices, plus **estimated usage**), **Monthly direct costs** and **Gross margin** on projected monthly revenue. Estimated usage depends on your expected units, so it is always shown apart from the recurring base. **Usage assumptions** lets you change the expected units in place. **Projected results** adds one-time costs, gross profit and the first twelve months. The chart shows each component's monthly direct cost and gross profit.

While any cost is empty, direct costs and margin read **Unknown**, with the amount known so far and how many costs are missing. A missing cost is never counted as zero.

For example, a receptionist offering with a 1,500 setup fee, 149, 49, 19 and 5 a month, and SMS at 0.04 a segment with none included, is projected at 302 a month at 2,000 segments: a recurring base of 222 and 80 of estimated usage. The setup fee is one-time revenue, not monthly.

## Save and reopen

Choose **Save** to keep the offering under a name. Each later save is a new revision; earlier ones never change. From the **⋯** menu, **Open…** finds a saved offering by name and **History…** lists its revisions with who saved them and what changed. **Revert changes** puts the screen back to the revision you opened. If someone else saved the offering while you were editing, or a figure changed after it was shown, your save is refused so you can review it.

## Limits

- An offering you have not saved is lost when you leave the page. You are asked first.
- Changing the currency removes every component. You are asked first.
- Amounts are before tax.
