---
id: help-support-cases
slug: support-cases
title: Support cases and queues
summary: Track a customer's problem from report to resolution, with an owner, a queue and a target time.
category: support
keywords: case, ticket, queue, service level, target, priority, escalate, resolve, close, reopen, internal note
related: customers-and-crm, conversations
destination: area:support-cases
destinationLabel: Open Cases
pages: area:support-queue-workbench, area:support-service-levels-view, settings:support-queues, settings:support-service-levels
status: published
audience: operators
revision: 1
reviewed: 2026-12-21
owner: GildOps product
locale: en
---

## What it does

A case is one customer problem or request, from when it is reported until it is resolved. Each case has a number, a priority (Urgent, High, Normal or Low), and can have an owner, a queue and the customer it is for. A case can also link the conversation, call, Work item, invoice, asset or location it is about. Linking points to those records; it never moves or copies them.

## Who can use it

You need **View Support Cases, private history and reports** to see cases, queues, service levels and reports. Other permissions add to it:

- **Create Support Cases** to open a case.
- **Edit and escalate Cases and add internal notes**.
- **Assign Support Cases and queues** to choose an owner or a queue.
- **Resolve, close and explicitly reopen Support Cases**.
- **Set up Support queues and service levels** to change queues and targets.

## Open and work a case

1. Choose **New Case** and give it a title, a description and a priority. Choose the customer, owner and queue if you know them.
2. Move it from New to Open or Waiting as the work goes on.
3. Add internal notes as you go. Customers never see them.
4. Choose **Escalate Case** when it needs more attention. You give a reason and may raise the priority or change the owner or queue.

## Resolve, close and reopen

**Resolve Case** asks for a resolution summary. A resolved case can then be closed. To change a resolved or closed case, reopen it first and give the reason. Every change is kept in the case's history.

## Queues and service levels

A queue groups cases for the people who handle them. A service level sets how long cases of one priority may take, for one queue or for every queue. When a case is created, the service level that matches its priority and queue is recorded on it, with the time it is due. The time counts every hour from when the case was created, not only working hours.

Queues and service levels are set up from **Settings** on Support's pages.

## Limits

- A conversation or call does not become a case by itself. Someone creates the case.
- A case's target is set when the case is created. Changing its priority or queue later does not choose a new one.
