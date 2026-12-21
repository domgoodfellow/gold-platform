---
id: help-callbacks
slug: callbacks
title: Schedule and work callbacks
summary: Promise to call someone back, give it an owner and a time, and see it through.
category: communications
keywords: callback, call back, missed call, unknown caller, reschedule, reassign, no further action
related: dialer-and-call-list, business-phone-numbers
destination: area:calls
destinationLabel: Open Dialer
status: published
audience: operators
revision: 1
reviewed: 2026-12-21
owner: GildOps product
locale: en
---

## What it does

A callback is a promise to call someone back about a call they made. It belongs to that call, so you can schedule one even when the caller is not a contact yet. Each call has at most one open callback, so two calls from the same person are two promises.

## Who can use it

You need **Create, edit, complete and cancel CRM tasks**, together with **Place calls and record their outcome** or **View contacts**. The business needs the Dialer.

## Schedule a callback

You can start from the Dialer after a call, from call history, or from the call's own record.

1. Choose **Schedule callback**.
2. Under **When**, choose In 15 minutes, In 1 hour, Tomorrow, or Custom for a date and time. Times are in the business's time zone.
3. Choose who it is **Assigned to**.
4. Enter the **Reason for callback**. Notes are optional.
5. Save.

If the call already has a callback, the dialog edits it rather than making a second one. If the contact already has an entry on the call list, it is shown, and it moves only if you choose it.

## Work a callback

Callbacks appear on the Dialer's call list under **Callbacks**, and missed calls waiting for review appear on Home.

- **Call back** rings the number the person called from. Each attempt is recorded against the callback.
- **Reschedule** and **Reassign** change its time or owner.
- **Complete callback** closes it. **Cancel callback** closes it with a reason.
- On a missed call with nothing to do, choose **No further action**.

## Unknown callers

A caller linked to no contact shows as Unknown caller with their number. From the call record you can link the call to an existing contact, or create one and link it. Linking keeps the callback's time, owner and call. GildOps never creates or merges a contact on its own.

## Limits

- A callback rings only the number the person called from. There is no alternate number.
- There are no reminders beyond Home and the call list.
- A withheld caller has no number to ring.

## Related

- [The Dialer and the call list](help:dialer-and-call-list)
