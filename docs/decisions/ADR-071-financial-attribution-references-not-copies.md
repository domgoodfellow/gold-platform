# ADR-071 — Financial attribution is a typed reference, never a copy or a share

**Date:** 2026-12-22
**Status:** Accepted (owner work order "Cross-workspace financial attribution", Finance Slice 1A)
**Supersedes:** None
**Superseded by:** None

## Context

Finance Slice 1A records organization expenses. Before that model settles, other workspaces need a way to say what an expense was for (a job, a contact, a campaign), and later to build profitability across workspaces, without each workspace keeping its own cost records. Work already records costs on Work items (`work_item_costs`), and that must remain their only source.

Three shortcuts were available: a generic `(entity_type, entity_id)` link that any workspace could use, a cost column added to each operational table, or links that carry an amount so per-record totals are easy to read.

## Decision

1. **One owner per financial fact.** Finance owns expenses, invoices and payments; Work owns Work costs. Other workspaces reference a fact and never copy it.
2. **Attribution is a typed reference.** `expense_attributions` names the expense's root posting and exactly one target, each target through its own same-organization foreign key (the `document_links` / `support_case_links` pattern, ADR-043). Slice 1A supports contacts, Work items, Work types and marketing campaigns. A new target needs its own column, read-permission rule, destination and tests.
3. **No amount on an attribution.** Organization totals read postings only. An expense attributed to several records is counted once, and per-record figures are never added together to make an organization total.
4. **Allocation is separate and deferred.** Splitting an amount across records will be its own Finance record, with shares that add up to the posting's net amount. Attribution never implies a share.
5. **A link follows the expense.** Attributions name the root posting, so corrections and reclassification neither lose nor duplicate them.
6. **A member links only what they can read.** Managing expenses does not grant the right to read contacts or campaigns. A linked record the viewer cannot read is shown without its name or a link.

The full contract (provenance, attribution, classification, settlement, allocation; supported and deferred relationships; duplicate-prevention rules) is in `docs/domain-model.md` → *Financial attribution*.

## Consequences

- Linking an expense to a Work item does not change that Work item's recorded cost or `invoiced_and_incurred`. A report showing both lists the two sources side by side.
- An attributed contact is retained like one with invoices (`app.contact_retained_records` → `finance`), and an attributed Work type cannot be deleted. Removing the attribution deletes the reference; the event keeps its history.
- Each new target is a forward migration adding one column, which is deliberate friction against placeholder integrations.

## Rejected alternatives

- **A polymorphic `(entity_type, entity_id)` link.** Cannot be a foreign key, so nothing stops it naming another business's record or a deleted one (ADR-043).
- **A cost or expense column on each operational table.** Spreads Finance into every domain and gives an expense one owner record.
- **Amounts on attribution rows.** Invites summing per-record figures into totals and double counting; it is allocation under another name.
- **Copying Work costs into expenses** so one table holds all costs. Two sources of the same cost would drift apart and double count.

## Enforcement / current owners

`supabase/migrations/20261222140000_expense_attributions.sql` (table, commands, retention), `lib/domain/finance/expense-attributions.ts`, `features/finance/expenses/expense-attributions.tsx`. Current contracts: `docs/domain-model.md` (*Financial attribution*), `docs/data.md`, `docs/security.md` (*Organization expenses*), `docs/surfaces/finance.md` (*Expenses*). Tests: `tests/integration/database/finance-expense-attributions.test.ts`, `tests/unit/expense-attributions.test.ts`, `tests/component/expense-attributions.test.tsx`.
