---
id: help-import-contacts
slug: import-contacts
title: Import and review contacts
summary: Bring contacts in from a CSV, a Library file or a connected worksheet, and check every change first.
category: crm
keywords: import, csv, spreadsheet, worksheet, duplicates, mapping, contacts, upload
related: customers-and-crm, connecting-apps
destination: area:customers
destinationLabel: Open Contacts
pages: library:sources
status: published
audience: operators
revision: 2
reviewed: 2026-12-28
owner: GildOps product
locale: en
---

## What it does

An import reads rows from a file or a connected worksheet and turns them into contacts. Nothing is written until you have reviewed the changes and applied them.

## Who can use it

You need **Connect external data sources and run imports**. Each row is still checked against **Add contacts** and **Edit contacts**, so the import cannot do anything you could not do by hand.

## Before you start

- For a spreadsheet you keep elsewhere, connect the account first under Settings → Connections.
- Make sure each row has a name, and an email or phone number where you have one. Matching uses them.

## Import contacts

1. Open CRM → Contacts and choose **Add contacts**.
2. Choose **Import records**.
3. **Choose source:** upload a CSV, pick a Library file, a connected worksheet or a saved source.
4. **Map fields:** say which column holds which detail.
5. **Review changes:** check each new contact and each update. An update shows the current and incoming values side by side.
6. **Apply** the changes you accept.
7. **Results** lists what was created, updated, skipped or failed.

## Large files

A file can hold tens of thousands of rows, up to 25 MB. GildOps prepares it first and shows how far it is. Keep that page open; if you leave, it continues when you come back. More than 100 rows are then imported in the background, so you can leave. **Stop importing** keeps what is already in, and **Import** continues from there.

## How duplicates are handled

Rows match an existing contact by the source's own ID, then by email. A row that matches only by phone number, or by an email several contacts share, waits for a person to decide. Nothing is merged on its own.

## What happens next

Every import is kept under Library → Sources with its report. A connected worksheet can be synchronized again later; it opens the same review.

## Limits

- A CSV is a snapshot. Changing the file later does not change your contacts.
- Removing a source never deletes the contacts it created.

## Related

- [Customers and the CRM](help:customers-and-crm)
- [Connecting other apps](help:connecting-apps)
