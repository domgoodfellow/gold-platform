# ADR-076 — A lead is followed to the sale

**Status:** Accepted
**Date:** 2026-12-26
**Extends:** ADR-071 (references, not copies), ADR-008 (canonical ownership)

## Context

The workspaces shared contacts, and money followed a job from price to payment, but nothing recorded which lead started an opportunity or which opportunity became a job. Marketing could not say what a campaign earned and CRM could not say what a deal did. Only a campaign's own responses became leads; every other form response waited in Studio.

## Decision

1. **Every enquiry form makes leads.** A public response becomes a lead in CRM, with or without a campaign. A form says whether it does; new forms do, and a form started from the customer feedback template does not. A response through a campaign's link always does. Portal and booking responses never do.
2. **CRM works leads.** Leads is a CRM destination. Marketing owns which campaign gets the credit, and Studio keeps the response. The one lead record stays `marketing_inquiries`; there is no second one. *Amended 2026-12-28:* the record is an enquiry. A lead is any contact whose lifecycle is Lead, as the domain model has always said, and Leads lists those with waiting enquiries above them.
3. **Three links, by reference.** An opportunity may name its lead. A job may name its opportunity or its lead, never both. A subscription may name its opportunity. Invoices and payments follow the job or subscription and gain nothing.
4. **An origin is a fact.** It is for the same contact, which the database holds, and is never changed. It is always optional: walk-ins and manual entries have none.
5. **The lead that started the deal gets the credit.** Other campaigns the contact came through may be listed without a share. Repeat work is not credited to the first campaign.

## Consequences

- Whoever may see contacts may see leads, and whoever may change contacts may work them. Marketing's permissions keep what they had.
- Showing results along the chain (the contact, the opportunity, the campaign) is later work and reads these links.
- A lead's name, email and phone are read from its answers each time and stored only when somebody makes a contact of them.

## Rejected alternatives

- A lead record in CRM beside Marketing's: two owners of one fact.
- Copying the campaign onto the opportunity, job or invoice: the copies would drift.
- Weighted credit across campaigns: the weights would be guesses. Every lead is kept, so it can be added later.
- Creating an opportunity automatically for each lead: most small shops go straight to a job.
