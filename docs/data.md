# GildOps Data & Persistence

## Manual expense postings

Idempotency keys bind to a SHA-256 fingerprint of the submitted expense operation, source record and fields (`20261216010000_expense_retry_payload.sql`). An identical retry returns the prior posting; reuse with changed fields is refused and directs the operator to inspect the saved expense. This also applies to reversals and corrections. Historical requests predating fingerprints are refused on replay rather than assuming the new payload matches. The fingerprint is retry evidence, not a financial calculation or editable monetary fact.

`expense_categories` owns organization category configuration, optional stable starter keys, archival and creation metadata. `expenses` owns manual incurred-expense postings: positive integer minor units, historical currency, incurred calendar date, supplier/payee, description, explicit classification, category ID/name snapshot, optional external reference/document, notes and attributed creation metadata. No mutable balance or financial total is stored. Updates and deletion of postings are refused. A correction appends a same-organization reversal (`correction_of`) and optional replacement (`replacement_of`), preserving the original root and reason; one reversal/replacement per source is enforced. Reclassification follows the same path and preserves the source's monetary facts. Requests serialize on organization/request ID for safe retry. The collection RPC computes exact counts, complete signed classification totals by currency and deterministic 25-row pages from one filtered set. It reads no Work, supplier-cost or estimated-cost ledger. Base migrations are `20261215145000_finance_expenses.sql`, `20261215150000_expense_integrity.sql` and `20261215160000_expense_document_visibility.sql`; database types are generated from a disposable local stack.

`expense_attributions` records which operational record an expense was incurred for (ADR-071; contract in `domain-model.md` → *Financial attribution*). Each row names the expense's root posting and exactly one target (`contact_id`, `work_item_id`, `work_item_type_id` or `marketing_campaign_id`, `expense_attributions_one_target`), each through an organization-leading composite foreign key; a nulls-not-distinct unique key allows one row per expense and target. It has no amount column, and no organization total reads it. `attribute_expense` (resolves any posting to its root, checks the target's read permission, serializes on the pair and returns an existing link on repeat) and `remove_expense_attribution` (deletes the reference) are the only writers; each records an `expense.attributed` or `expense.attribution_removed` event. Reads use the expenses read policy; authenticated callers hold SELECT only. `app.contact_retained_records` counts an attributed contact under `finance`; an attributed Work type blocks deletion through its foreign key. The same migration (`20261222140000_expense_attributions.sql`) re-keys `expenses_one_reversal` and `expenses_one_replacement` with `organization_id` first and scopes the two correction lookups by organization.

## Purpose

This document defines the **canonical data-modeling, persistence, integrity, migration and query rules for GildOps**.

It answers:

- Which information is authoritative?
- How should tenant-owned data be represented?
- Which constraints belong in the database?
- How are identifiers, relationships, time and money modeled?
- When should state be snapshotted, derived, cached or appended?
- How are schema changes introduced safely?
- How should read/write models avoid becoming competing sources of truth?

Canonical domain meaning belongs in `docs/domain-model.md`.

Security and authorization rules belong in `docs/security.md`.

System layering belongs in `docs/architecture.md`.

Implementation status belongs in `docs/roadmap.md`.

---

## Data objective

`memberships.status` is `active`, `suspended` or `removed`, with `status_changed_at`/`status_changed_by` (`20261209200000`). A removed Membership has no `role_id` (`memberships_role_unless_removed`), so it never blocks `delete_role`; a suspended one keeps its role and does. Status changes only through `suspend_membership`, `restore_membership`, `remove_membership` and re-admission in `add_member_by_email`/`accept_invitation`, which reactivate the existing row (the `(organization_id, user_id)` unique index keeps one Membership per person). `invite_member` refuses an active or suspended member and accepts a removed one. `membership_dependencies` counts what still names a member (active number assignments, call routes, open conversations, claimed website conversations, cases, tasks and opportunities, live campaigns, resources) for role managers. `app.require_active_member_reference` triggers refuse a new or changed reference to an inactive Membership on the nine operational tables that reference one (number assignments additionally require `call.place`); `call_participants` keeps its historical attribution unchecked. Suspension and removal release the member's number assignments through `app.release_phone_number_assignment_core` (also behind `release_phone_number_assignment`), recording `phone_number.released` with the reason; numbers and provider resources are untouched. They also hand the member's claimed website conversations (`communication_threads.claimed_by`, state `claimed`) back to `handoff_requested` with no claimant, counted in the membership event (`20261209210000`); restoring does not return them. The `users` allowance counts suspended members and not removed ones. `bootstrap_gold_internal_workspace` refuses a suspended or removed caller (`membership_inactive`), leaves an active caller whose role already holds the requested permissions unchanged, and reports a GildOps Admin name conflict as `role_conflict`. Large functions with one membership check were amended in place against their live definitions; the migration stops if the expected text is not found exactly once.

`dialer_contact_candidates` exposes only the canonical contact-point match for one organization and requires current membership plus `call.place` before its privileged read. It returns at most two candidates to distinguish a unique match from ambiguity; it never links or creates a contact. Call-list additions retain the existing atomic task insert, including composite same-organization owner references, with the chosen due instant, owner and note.

`20261209193920_domestic_phone_contact_matching.sql` extends the existing private phone equality
normalizer to recognize legacy Canadian domestic contact values under the explicit Canada (+1)
dialing default. It does not rewrite contacts or change matcher grants, tenant checks or ambiguity
handling. New application input uses `lib/phone.ts` and maintained international numbering metadata
before writes or calls; the database equality helper is not an international validity parser. Public
function signatures are unchanged, so this migration adds no generated client types.

`20261110000001_conversations_feed.sql` adds a security-invoker, authenticated-read-only view over existing message conversations and website threads. It carries tenant IDs through every join and preserves website claim state and an unknown read state. It creates no new conversation authority or write path.

`calendar_events` stores only native calendar appointments: Organization, workspace, title, start/end instants, an all-day flag, notes, Scheduled/Cancelled status, creator, assignee Membership, acting principal, origin and last change. A positive-duration check, constrained workspace/status vocabulary and an attribution check (external events have no creator and were written by synchronization) apply. `calendar_sync_settings` holds each Google calendar's mode, conflict policy and workspace; `calendar_event_links` holds one event's Google event id, last seen version, synchronized fields hash, conflict and retry state. Both lead their uniqueness with `organization_id`. Writes go only through the calendar commands (ADR-065). Domain projections such as Follow-ups and Work are never duplicated into this table. Events may overlap; creating one does not reserve resources or bypass canonical scheduling feasibility. Tenant RLS and the absence of direct write grants protect scope and attribution.

Personal appearance is an account-owned exception to organization-owned operating records.
`account_appearance_preferences.user_id` references `auth.users(id)` with cascade deletion;
it has no organization column and is not part of `account_profiles` or `brand_settings`.
Migration `20261012000002_account_appearance_preferences.sql` adds closed text checks for
appearance, preset, density, shape and motion, plus `updated_at`. Nullable overrides inherit;
absence is the business's own style, then the platform default. Reads never manufacture rows, Save upserts the
verified account, and Reset clears its appearance overrides. A business's own starting style is
`app_style_settings` (one row per Organization: preset, density, shape, background; migration
`20261227120000_a_business_sets_how_its_app_looks.sql`), written only through `set_app_style`,
which records `organization.app_style_updated`. It is separate from `brand_settings` because no
public page reads it.
Migration `20261025010000_brand_palette_and_background.sql` adds a nullable, checked
`background` (none, gradient, grid, ambient3d) to the same table; null keeps the neutral surface.
Migration `20261211120000_personal_navigation_and_first_run.sql` (ADR-063) adds a nullable,
checked `navigation_layout` (contextual, unified) to the same table: the account's default
navigation layout, null meaning the application default. Saving it upserts only that column, so a
row it creates holds the established appearance defaults. Reset clears the appearance columns and
deletes the row only when no navigation default remains. The same migration adds
`account_profiles.personal_setup` (due, completed, skipped) and `personal_setup_at`; existing
profiles keep null (never offered) and only afterwards does the column default to `due`, so the
profile `app.initialize_account_profile` creates for a new account is the one signal that the
first-run setup is due. Existing RLS on both tables governs them; no new grants or policies.

Personal Dashboard layout is presentation owned by one person in one organization, for one
workspace. `dashboard_layout_preferences` (migration `20261025201138_dashboard_layout_preferences.sql`)
is keyed by user, organization and workspace (`finance` only today), stores a versioned `layout`
(ordered widgets with width, height, presentation, density and hidden flags) and a `revision`.
RLS limits every row to its own person in an organization they currently belong to. A save names
the revision it started from and a stale one is refused, never merged; Reset deletes the row and
the product default applies. The application validates the layout against the workspace's widget
registry before writing, and checks bound the stored shape and size. It is never authorization,
never an organization report dashboard (`dashboards`, `dashboard_reports`) and never appearance.

An organization's processor customer for GildOps' own billing (`platform_billing_customers`) is
written only through commands (migrations `20261031000001_billing_customer_identity_is_claimed_once.sql`
and `20261031000002_billing_customer_identity_has_no_direct_writers.sql`). Ordinary sessions hold no
insert, update or delete grant. `begin_platform_billing_customer` reserves one row per organization
and environment with a `pending:` placeholder for a billing manager, for the `stripe` provider only.
`finalize_platform_billing_customer` is executable only by the `platform_billing_provisioner` machine
role, worn by `apps/api`'s `/platform-billing/customer` after it asked the processor itself with
GildOps' own key; it refuses any other caller identity, requires the requesting person to still hold
`billing.manage`, replaces exactly the reserved placeholder once under a row lock, and refuses an
overwrite, a stale placeholder or a reference already held. No human session can name a processor
customer reference. A finalized reference is unique per provider and environment; placeholders are
excluded and never match an event. The subscription and notice webhook functions resolve the
organization from a finalized reference in the signed event's own provider and environment
(Stripe's `livemode`), ignore an unknown or pending one, and refuse an ambiguous one. The portal
lookup is environment-specific. The migration stops, rather than repairs, if two organizations
already hold one finalized reference.
The same migration adds nullable, hex-checked `secondary` and `highlight` columns to
`brand_settings` (`accent` stays the primary, so existing brands are unchanged), column grants for
them, and the security-invoker `set_brand_palette` write, which records `organization.brand_updated`.

The data model should:

> **Represent reality accurately, preserve important history, make invalid states difficult, and keep authoritative ownership explicit.**

A database is not merely storage.

It is one of the primary places where GildOps enforces:

- tenant isolation;
- referential integrity;
- uniqueness;
- lifecycle constraints;
- transactional correctness;
- historical evidence.

Application code should not repeatedly compensate for ambiguity that the data model could remove.

---

## Sources of truth

### Client/Tenant and engagement persistence

`20261022000070_client_tenant_relationships.sql` adds organization-leading relationship keys, partial active-tuple and originating-handoff uniqueness, explicit Active/Ended lifecycle, actor attribution and immutable provenance. An `AFTER INSERT` handoff trigger creates the relationship in the existing provisioning transaction. `app.backfill_handoff_relationships` uses only authoritative handoff rows, preserves actor/time, deterministically uses the handoff UUID for the initial relationship period, safely repeats and refuses conflicting provenance. No second application write follows provisioning.

`20261022000071_service_engagements.sql` adds engagements, typed deliverable references and Work references. The relationship composite key binds engagement Organization, Customer and target tenant; the deliverable's engagement key binds its target tenant before artifact-specific composite keys verify ownership. This deliberately crosses to the linked tenant's `organization_id`, rather than pretending that artifacts belong to the selling Organization. The schema-conformance test checks the exact supported source/target column pairs. Artifact deletion is restricted while referenced, preserving historical identities; archiving remains in the owning domain.

All four tables force RLS and grant authenticated actors only SELECT. Narrow RPCs own mutations; direct INSERT/UPDATE/DELETE is unavailable. Relationship-ending and reference-attachment commands lock the relationship row, preventing a concurrent attach after ending. Engagement commands lock their row, preserve terminal history and record existing canonical Customer Events. Accepted commercial terms are stored once and never recomputed for display from mutable proposals. No copied operational status is persisted.

Generated types come from `pnpm db:types`. Migration file names follow the version rule in Database migrations.

`20261022000072_tenant_reference_baseline_alignment.sql` reconciles an existing clean-gate violation: library jobs now reference execution through `(organization_id, execution_id)` and use organization-leading execution uniqueness. It preserves execution lookup and cascading cleanup; inconsistent legacy jobs fail the new foreign key rather than being reassigned. This changes no provider operation or connector credential authority.

### Customer service disclosure persistence

`20261022000076_customer_service_disclosures.sql` introduces private versioned drafts, immutable
attributed approval revisions and typed-reference presentation snapshots. Organization-leading
composite foreign keys bind each Customer/Engagement and revision/deliverable pair. No migration
backfills or publishes existing engagements. Table mutations are unavailable to API roles; narrow
RPCs lock rows, compare expected versions and record canonical Customer Events in the same transaction.
Publish revalidates active relationship and independent artifact authority. Withdrawal changes only
the live revision pointer. Termination and engagement transitions do not mutate historical copy,
canonical artifacts, Work, subscription or Finance records. TypeScript and PostgreSQL enforce the
same bounded draft and Services configuration contracts. Generated types use `pnpm db:types`.

### Contact classification and intake ownership

`20261022000098_contact_lifecycle_temperature.sql` extends `customers` with a nullable closed lifecycle and closed lead temperature. Existing lifecycle values stay NULL (Unclassified). The column default remains Lead for intake paths that rely on it (booking, inbound calls, forms), but since `20261024040000_contact_lifecycle_explicit.sql` manual creation (`create_contact`, `create_crm_contact`) stores only a chosen lifecycle, and imports resolve a new row's lifecycle as row-level mapped value, then the reviewer's source-wide default for new rows (`default_lifecycle`), then Unclassified; updates change lifecycle only from a row-level mapped value. `20261024050000_relationship_stage_delete.sql` adds `delete_relationship_stage`, which refuses while any contact or marketing audience uses the stage, and `relationship_stage_usage`. Unrated records absence of a temperature rating. No existing identifiers, stage assignments, foreign keys or relationships are rewritten. `create_contact` and `update_contact` extend the established customer commands transactionally, with exact organization capability checks and classification audit events; existing command signatures remain usable. Types are generated from the local schema using `pnpm db:types`.

`20261022000099_crm_source_sync_review.sql` extends the existing Library mapping `sync_mode` to import/sync, guarded by `configure_crm_import_sync`; only active connected worksheets may select sync. Existing CSV identity remains scoped by filename and explicit source ID (or content fingerprint). Worksheet identity uses the immutable resource ID and provider external row ID. Runs preserve the saved mapping and external-record provenance. For fields with a previous applied source value, updates compare current CRM values with that snapshot and the incoming value. Divergent local edits fail the row with a reconciliation message; the contact and previous source link remain intact. Reconcile the spreadsheet with the local value, or leave the contact unchanged and stop synchronization, then review a fresh run. Missing source rows only change Library reconciliation state; no contact delete command is involved. CRM scheduling remains manual and reviewed.

### CRM Follow-up persistence and operating reads

`20261113000001_one_call_list_entry_and_explicit_removal.sql` holds one open Call task per contact with the partial unique index `crm_tasks_one_open_call_per_contact`. Before creating it, the migration cancels (never deletes) any extra open Call tasks per contact, keeping the one due first (then created first, then the lowest id). Each cancellation is logged with reason `duplicate_call_list_entry` under the data migration account `00000000-0000-4000-8000-0000000000a3` (a real `auth.users` row that can never sign in, like the payment integration `…a1` and automations `…a2`), with the task's creator kept as `task_created_by`. `call_list.remove` is granted to unrestricted administrators, roles holding every permission that existed before the release (each business's founding administrator role and copies of it). Every backfill and every trigger suspension in these migrations runs inside a single statement, so a failure undoes the suspension with everything else and no other session sees a trigger off. `add_call_list_entries` (invoker rights) inserts Call tasks with a conflict skip for contacts the caller can see and returns the contacts actually added. The `call_list_removal_guarded` trigger and `remove_from_call_list` enforce `call_list.remove` (`security.md`). That invariant held until `20261216120000` (below) narrowed it to one open ordinary entry per contact beside one open callback per call.

`20261116000001_call_list_workflow_and_manual_dialing.sql` adds `call.dial_manual` (backfilled to unrestricted administrators only) and the destination rule in `open_call` (`app.outbound_destination_allowed`); `crm_tasks.callback_of_call_id`, a composite reference to the call a Call task is a callback for, written only by `schedule_callback` (its reference and that function were redefined by `20261216120000`, below); and `app.call_list_rows` with `call_list_page` and `call_list_counts`, which compute mine, due and overdue (before today began in the organization's timezone) once for rows and counts alike, accept tasks to leave out (a session's skipped calls), and order by due time then id. `20261119171617_outbound_destination_requires_call_place.sql` redefines `app.outbound_destination_allowed` so it answers true only to a member of the named business holding `call.place`; its call-list and received-call branches had answered any signed-in caller. `open_call` asks only such members, so dialing is unchanged; grants are restated, not widened.

`20261216120000_a_callback_follows_its_call.sql` lets a callback exist without a contact. `crm_tasks.customer_id` may be null only for a Call task that names its call (`crm_tasks_contact_or_callback`); such a task's number is the originating call's, read through `app.call_return_number` (the other party's number when it is a real E.164 number; null for a withheld, malformed or carrier stand-in number such as `+266696687`), never stored on the task. The reference to the call no longer clears itself: a call a callback follows cannot be removed from under it. Two partial unique indexes replace the old rule: `crm_tasks_one_open_call_per_contact` (same name, now only Call tasks that are not callbacks: the list's duplicate protection, unchanged for every add) and `crm_tasks_one_open_callback_per_call`. `add_call_list_entries` still skips a contact with any open Call task. `schedule_callback` (new signature: reason, owner, notes, the entry to move, and whether a closed callback may be followed by another) locks the call first, returns the call's open callback unchanged (`existing`), refuses a closed one unless told otherwise, moves the contact's ordinary entry only when it is named and still open and unchanged (`moved`, otherwise `40001`), and otherwise opens a callback with the reason given (`scheduled`). `callback_context` is the dialog's one read of what exists: the caller as the call records them, the call's callback (open, else the latest closed), the contact's ordinary entry and the number of attempts. `crm_tasks.cancel_reason` records why a callback was cancelled (`remove_from_call_list` requires it for a callback). `calls.call_task_id` records the Call task an outbound call was placed for (`record_call_attempt`: the caller's own outbound call, to that task's return or contact number, once), and `calls.follow_up_dismissed_at`/`_by` a missed inbound call nobody needs to return (`dismiss_call_follow_up`); neither changes a call's status or outcome. `link_call_customer` carries the call's open callbacks to the contact. `call_list_page` gains the origin's return number, start, direction and status, searches the return number, and joins contacts rather than requiring one; its calling-session read (`p_callable_only`) still needs a contact's number, so a callback nobody has identified is chosen by hand. `crm_dashboard_summary` and `listTasks` leave contactless callbacks out (they are telephone work until linked). The received-caller branch of `app.outbound_destination_allowed` now matches only a real return number. The members' column grant on `calls` adds the three new columns.

`20261216130000_callback_attempts_and_contacts_from_calls.sql` gives `open_call` an optional `p_call_task_id`: the attempt is recorded by `record_call_attempt` in the same transaction as the call, so a refused entry places no call (the five-argument `open_call` is dropped and replaced). `create_contact_for_call` creates a contact and links a call to it in one transaction, refusing a call already linked (`55000`). `call_list_page`'s calling-session read (`p_callable_only`) also leaves out callbacks that are not yet due.

`20261216140000_callbacks_need_the_dialer.sql` adds `app.feature_available` (one catalogue Feature by the resolver's rule: implemented; entitled by the current Plan and Add-ons, or without a Plan by the legacy wanted-and-paid module it maps to; not switched off) and `app.dialer_available` (any of the Dialer area's calling Features), both definer rights and granted to no signed-in role; the `callback_requires_dialer` trigger on `crm_tasks`, which refuses a signed-in caller's insert or update of a callback in a business without the Dialer; and the same check in `record_call_attempt` (for a callback) and `dismiss_call_follow_up`. `app.module_entitled` is not used because the Dialer's module also carries Tasks and Pipeline. Nothing is backfilled or removed.

`20261217100000_number_usage_policies.sql` adds three things to `phone_numbers`. First, `outbound_uses` (a subset of `callback`, `service`, `sales`; not null). Second, `outbound_uses_reviewed` (default false). Third, the pause: `outbound_restriction_reason` (1–200 characters), `outbound_restricted_at` and `outbound_restricted_by`, set together or not at all. Every existing number was backfilled with its purpose's recommended uses (`app.default_outbound_uses`: a sales number all three, every other purpose `callback` and `service`) and left unreviewed. A number inserted without uses takes the same recommendation (`phone_numbers_default_uses` trigger). No number was switched off, paused or reassigned. The only change in what an existing number does is that a general number stops placing sales calls until the business decides. `calls` gains `outbound_use` and `requested_phone_number_id` (null for Automatic; same-organization foreign key). Members lose the insert privilege on `calls.conference_name`. `app.outbound_call_use` derives the kind of call. The resolver functions are recreated with the use: `app.outbound_number_candidates(org, use, original)`, `resolve_outbound_number(org, phone_number_id, to_number, call_task_id)`, which returns `outbound_use` as well, and `outbound_number_options(org, to_number, call_task_id)`, which returns `purpose`, `eligible`, `refusal`, `restriction_reason` and `outbound_use` as well. Old callers that send only the organization and number keep working. `open_call` gains `p_requested_phone_number_id` and runs with definer rights, checking the number it calls from. `configure_phone_number` gains `p_outbound_uses`: left out, the uses stay as they are, or take the new purpose's recommendation when the purpose changes. Two functions are added: `set_phone_number_outbound_restriction` and `call_leg_permitted`. Uses, pauses and their lifting are recorded as `phone_number.configured`, `phone_number.outbound_restricted` and `phone_number.outbound_restriction_lifted` events.

`20261113000002_contact_read_and_removal.sql` adds `customer.read` and `customer.delete`. Every existing role receives `customer.read` (membership alone showed contacts before) and only unrestricted administrators (roles holding every permission that existed before the release (each business's founding administrator role and copies of it)) receive `customer.delete`; a role holding `organization.manage` but otherwise deliberately restricted does not. Industry template roles gain `customer.read`, and so do the roles of setups not yet applied (drafts, and failed setups whose retry copies them), each change logged as `configuration_proposal.roles_updated` under the data migration account; a setup being applied is locked and left as it is. Contacts, `contact_people`, `contact_companies`, `contact_affiliations`, `customer_locations` and contact events (`entity_type = 'customer'`) are readable only with `customer.read`, through `app.tenant_ids_with`, which a policy evaluates once per statement. `conversation_customer_candidates`, `form_submission_customer_candidates`, Marketing's contact search, audience member names and linked inquiry names, and form response contact names follow it too. `call_list_contacts` is the Dialer's narrow disclosure (`security.md`); it also says whether a listed contact is archived, so their open call stays visible and marked. Contacts gain `archived_at`/`archived_by`, set only by `archive_contact` and `restore_contact`; `contact_directory` exposes `archived_at`, and the directory, pickers, the call list, Marketing audiences, the CRM dashboard counts and the not-contacted list leave archived contacts out. `delete_contact` deletes only when `app.contact_retained_records` finds nothing the business must keep (every foreign key to contacts except three it handles itself); it locks the contact and, in the same transaction, removes the contact's person/company details, its location links and each linked place nothing else refers to (checked against every foreign key to locations, so no cascade reaches another record), and calls `app.release_contact_import_provenance` (`20261113000003`). It records `customer.deleted` with the name and the counts of links and places removed and import links kept, and turns any foreign key refusal into the same message. Company affiliations still keep a person or company (archive only). `contact_removal_check` returns only the kinds of record that keep a contact. Both role backfills set aside `roles_capabilities_update_guard` inside one statement (a session-only helper that switches it off, grants, switches it back on and checks it is on), because the guard refuses any change in a business that already has nobody holding `role.manage`; additive grants cannot cause that. A failure injected after the guard is off, with no surrounding transaction, leaves the guard on and nothing granted.

`20261113000003_import_review_matching.sql` adds `review` to staging statuses and actions, and `match_reason`, `candidate_customer_ids` (at most ten) and `decided_by`/`decided_at` to `import_staging_rows`. Matching reuses `app.normalize_email`, `app.normalize_phone` and `app.contact_matches`. `external_record_links.contact_deleted_at` marks a source link whose contact was deleted: `app.release_contact_import_provenance` sets it, clears `raw` and `normalized` from that contact's finished import rows (their outcome, run and source key stay), holds again any waiting row that would have updated the contact (`source_deleted`) and removes the contact from candidate lists. Staging holds a later row with a marked link as `source_deleted` (Skip, or Create to bring the person back deliberately, which clears the mark). A file's source keys are scoped by its name, so a row whose whole content, or whose source ID together with the same name or email, is linked from another file of the same source is held as `source_other_file`; a bare source ID from another file is not, because unrelated files number rows the same way. `decide_import_row` (which also needs `customer.read`) and `skip_undecided_import_rows` record a person's decision; `apply_import_run` refuses while any row needs review, serializes all contact imports of one business, and fails rather than creates an undecided new row whose email, or phone without emails, now matches a contact.

`20261119180000_a_business_imports_its_price_book.sql` lets a mapping and a source link target `price_book_item`, adds `import_staging_rows.matched_price_item_id` (to `price_book_items`, cleared if the item goes) and the match reasons `name` and `name_in_file`, and sets pipeline version 4. `stage_import_rows`, `decide_import_row` and `apply_import_run` keep their names and arguments but now route a run by its snapshotted `target_entity`: contact runs go to `stage_contact_import_rows`, `decide_contact_import_row` and `apply_contact_import_run` (the previous bodies, renamed and no longer granted to members), and price book runs to `stage_price_book_import_rows`, `decide_price_book_import_row` and `apply_price_book_import_run`, which require `price.manage` as well as `integration.manage` and write through `create_price_book_item`/`update_price_book_item`. A later change to contact staging, decisions or applying replaces the `*_contact_*` function, never the routing function.

`20261115000001_outbound_identity_and_the_calls_own_contact.sql` adds `phone_numbers.outbound_shared` (default false), written only by `set_phone_number_outbound_sharing` (`organization.manage`, recorded as a `phone_number.sharing_changed` event). `app.outbound_number_candidates` is the one set of numbers a member may call from; `resolve_outbound_number` (unchanged signature) and the new `outbound_number_options` both read it, in the order preference, member default, member assignment, business default, shared. A preference now counts only while the member may still use the number. `call_list_contacts` and `dialer_contact_candidates` are replaced with versions that also return `archived`, `contact_type`, `company_id`, `company_name` and `title` from `app.dialer_contact_cards`; `call_contact` returns the same for the contact a call is linked to. No existing row is rewritten, and `calls.duration_seconds` keeps its meaning.

`supabase/preflight/20261113_contacts_and_call_list.sql` is the read-only preflight for these three migrations (`deployment.md`).

`crm_follow_ups` stores future/actionable CRM work. Organization-leading foreign keys enforce Customer and owner scope; `(organization_id, customer_id, opportunity_id)` also enforces the Opportunity's Customer. RLS requires tenant membership and `follow_up.manage` for writes. Column grants protect identity, creator and completion evidence. An invoker trigger stamps completion and records created/updated/completed/cancelled Events in the existing log atomically. Completed/cancelled records cannot be edited or deleted. Customer activity uses snapshotted Customer attribution.

The security-invoker `opportunity_worklist` derives the earliest open Follow-up and future-open existence. `crm_pipeline_preview` partitions records by stage, including null/Unstaged, and returns at most ten per stage for the board; `opportunity_stage_summary` supplies exact counts and currency-safe totals. `crm_dashboard_summary` computes exact operating counts, grouped text minor-unit totals, and selected-month closure metrics under caller RLS. These are projections, not parallel persistence.

### CRM Opportunity persistence

CRM Opportunities use `opportunities` and `opportunity_stages` as canonical storage. Composite Organization-leading foreign keys bind Customer, stage and owner Membership to the same tenant. Value and currency are jointly nullable; each stored value is a non-negative, JavaScript-safe integer in minor units. Aggregate sums return decimal integer text and remain separate per currency. Expected close is a calendar `date`, not a timestamp.

Opportunity writes and their existing-log events commit together through an invoker trigger. Event snapshots preserve title, stage name/classification, value, currency, owner and expected close. Used stage classifications cannot change, including after Opportunities move away. Opportunity/stage deletion is not offered. The security-invoker `opportunity_stage_summary` SQL projection retains empty configured stages and counts unstaged records separately; it is not another persistence model.

Different kinds of truth live in different places.

### Domain meaning

Canonical meaning belongs in `docs/domain-model.md`.

The schema should implement that meaning.

---

### Schema truth

The authoritative database structure is the current PostgreSQL schema produced by forward migrations.

Applied migrations are historical evidence.

Do not rewrite them.

---

### Current business state

Current entity state belongs in canonical domain tables/records.

Examples:

- Customer current stage;
- Work Item current status;
- Connection current lifecycle;
- Subscription current provider-backed state.

---

### Historical facts

Historical facts belong in immutable or append-oriented structures where later configuration must not rewrite their meaning.

Examples:

- Events;
- Usage Events;
- payment records/corrections;
- invoice lines;
- historical rates;
- provider cost components;
- accepted commercial terms.

---

### Derived/read state

Derived state may exist for:

- reporting;
- performance;
- enforcement;
- search;
- UI composition.

It is not automatically authoritative.

Every derived representation needs a known upstream source and refresh/synchronization rule.

---

## Finance operating reads

An invoice's `source` is `work_item`, `direct` or `proposal`. A Work invoice names its Work item; a proposal invoice names its accepted proposal without Work; a direct invoice names neither and carries an issuance key and request fingerprint. `invoices_source_reference` enforces those combinations. `issue_invoice`, `issue_direct_invoice` and `issue_invoice_from_proposal` are the only invoice writers and `record_payment`/`record_provider_payment` the only payment writers; `authenticated` holds no insert, update or delete on `invoices`, `invoice_lines` or `payments`. All issuers take numbers from `app.allocate_invoice_number`, which serializes per organization. `issue_direct_invoice` accepts catalog item ids and whole quantities only, copies each item's name, unit, price and currency, requires the organization's trading currency, `invoice.issue` and the `invoices` Feature, and returns the existing invoice when an issuance key is retried with the same request. Payment events name the invoice when it has no Work item. `invoiced_and_incurred` counts direct invoices under their issued customer; they have no location or resource.

`20261222120000_invoicing_follows_the_feature_a_business_holds.sql` adds `app.require_feature(organization, feature_key)`, the refusing form of `app.feature_available` (definer rights, granted to no signed-in role): it raises `42501` with detail `feature_unavailable` when the Feature is not available to the business, and `22023` for a key the catalogue does not hold. `issue_invoice`, `record_payment`, `issue_direct_invoice`, `issue_invoice_from_proposal` and `issue_subscription_invoice` are redefined from their latest definitions with one change each: after their own membership and capability checks, each requires the `invoices` Feature. The first two previously asked nothing commercial; the last three asked the legacy wanted-and-paid Billing module (`usable_modules`), which ignores Plans. Grants, prerequisites, idempotency and transactions are unchanged, as are `record_provider_payment`, `apply_platform_invoice_event` and every read. Nothing is backfilled. Every business is founded with an open-ended Billing term (`app.grant_founding_terms`), so a business with no current base Plan keeps invoicing while that term is current; a business whose current Plan does not grant `invoices` loses issuing and manual payment recording, and keeps reading what it issued.

`20261222160000_finance_commands_follow_their_features.sql` replaces the remaining legacy Billing checks with each command's own Feature. Each function was redefined from its live definition in a fully migrated database, with only its purchase check changed; security mode, settings, grants and every other guard are as they were. `build_catalog_proposal` requires `quote_creation`; `set_catalog_delivery_type` `price_book`; `app.require_subscription_manager` `subscriptions`; `record_item_price`, `set_item_addon`, `record_item_usage_price`, `create_plan_item` and `create_recurring_price_book_item` `recurring_items`, after their `price.manage` check. `app.may_email_invoices` and `app.expenses_allowed` now ask `app.feature_available` for `invoices` and `expenses` in place of the Billing module (and, for expenses, a private copy of the Plan rule). A new helper, `app.price_book_change_allowed(organization, pricing_model)` (definer rights, granted to `authenticated`), answers whether the caller's business may change a one-off (`price_book`) or recurring (`recurring_items`) item; the `price_book_items` insert and update policies add it to their existing checks, and the caller-rights `create_price_book_item` and `update_price_book_item` raise the same `feature_unavailable` refusal before writing. Card settlement, invoice issuing and every read other than expenses are unchanged. Nothing is backfilled.

`20261222170000_finance_operations_follow_their_features.sql` completes the Finance operations (ADR-072), each redefined from its live definition in a fully migrated disposable database with only the commercial check added. `issue_subscription_invoice` also requires `subscriptions`, so issuing by hand needs both Features. A new helper, `app.quoting_allowed(organization)` (definer rights, granted to `authenticated`), answers whether the business holds `quote_creation`; the `work_item_priced_lines` insert policy and the `customer_commercial_proposals` update policy (draft → sent) add it to their checks. `add_work_item_priced_line` was left to the next migration, because booking wrote priced lines through it. The `price_book_item_expected_costs` insert and update policies add `app.price_book_change_allowed` for the item's pricing model; `record_item_provider_price` asks the same rule, and `record_agreement_provider_price` requires `subscriptions` for the platform seller. Accepting a proposal, Stripe settlement, provider refunds and every read are unchanged. Nothing is backfilled.

`20261222190000_pricing_scenarios.sql` adds saved Product pricing scenarios (ADR-073): `pricing_scenarios` (name, priced unit, lifecycle, current revision, decision note; listed through `pricing_scenarios_listing` on organization, lifecycle, last change and identifier) and `pricing_scenario_revisions`, keyed and referenced by organization. A revision holds the scenario's name and decision note at that save, the priced unit, the currency and its decimal places (`currency_digits`, 0 to 4, set by the server), the inputs in minor units and thousandths of an hour, three margins in basis points, the selected strategy, the zero-cost explanation, catalog evidence, a reserved exchange rate and source date (unused by calculation version 1), the rationale, the computed results and the calculation version. A trigger refuses every update to a revision. Signed-in people may only read, through row policies that ask `app.pricing_scenarios_readable` (an active membership with `cost.read` and a pricing Feature); every write goes through `save_pricing_scenario`, `restore_pricing_scenario_revision`, `duplicate_pricing_scenario`, `rename_pricing_scenario` and `set_pricing_scenario_archived`, each of which needs `price.manage` and `cost.read` and records an event. `app.pricing_scenario_results` computes the figures with integer arithmetic matching `calculatePricingScenario`; `save_pricing_scenario` refuses a save whose computed figures differ from the reviewed figures the client sends (`pricing_scenario_figures_changed`), and carries a revision's catalog evidence forward unchanged when asked (`p_catalog_from_revision`). No existing table, function or grant changes. The migration has not been applied to a hosted database.

`20261223100000_pricing_offerings.sql` adds planned offerings (ADR-074): `pricing_offerings` (name, current revision; listed through `pricing_offerings_listing` on organization, last change and identifier) and `pricing_offering_revisions`, keyed and referenced by organization. A revision holds the offering's name at that save, the currency and its decimal places, its components as entered (each with source, inclusion, quantity, amounts in minor units, usage prices and costs in millionths of a minor unit, and the catalog or pricing scenario evidence read at save), the rationale, the computed results and the calculation version. A trigger refuses every update. Signed-in people may only read, through row policies that ask `app.pricing_scenarios_readable`; the one write, `save_pricing_offering`, needs `price.manage` and `cost.read` (`app.require_pricing_scenario_manager`), validates each component (`app.pricing_offering_component`), computes the figures with `app.pricing_offering_results` (integer arithmetic matching `calculateOffering`), refuses figures that differ from those reviewed (`pricing_offering_figures_changed`), a stale revision (`pricing_offering_conflict`), a catalog item or scenario revision from another business and a scenario in another currency, and records an event. No existing table, function or grant changes. The migration has not been applied to a hosted database.

`20261223110000_pricing_offering_allowances_and_scenario_prices.sql` replaces `app.pricing_offering_component`, `app.pricing_offering_results` and `save_pricing_offering` with the same signatures and privileges. A usage component's `allowance_basis` is `shared` (the default) or `per_unit` (included units × quantity). A scenario reference's `use` is `cost` (the default) or `cost_and_price`, in which case the revision's selected strategy and suggested price are kept with it as evidence; the one-time price saved is the one sent. Revisions saved before it read as shared and cost only, unchanged. The migration has not been applied to a hosted database.

`20261227130000_a_forecast_follows_one_set_of_assumptions.sql` adds forecasts (ADR-077): `pricing_forecasts` and `pricing_forecast_revisions`, shaped as offerings are. A revision holds the assumptions as entered (amounts in minor units, shares in basis points, hours in hundredths), the offering revision they came from with its figures, and the results computed by `app.pricing_forecast_results` (integer arithmetic matching `calculateForecast`; customers in ten-thousandths). A trigger refuses every update. The one write, `save_pricing_forecast`, refuses figures that differ from those reviewed (`pricing_forecast_figures_changed`) and a stale revision (`pricing_forecast_conflict`), and records an event. No existing table, function or grant changes. The migration has not been applied to a hosted database.

`20261227140000_automations_run_on_what_a_business_holds.sql` makes what a business holds decide execution (ADR-078). It adds `app.service_access_permitted`, `app.feature_operational` and `app.automation_permitted`; `automation_rules.held_for_review_at`; the `withheld` state on `message_deliveries` and `integration_action_queue`; and the shared Work operations and event writer behind the signed-in commands and `app.run_automation`. The `events` insert policy refuses the Work events rules listen for. It switches off, and marks, each enabled rule whose business had no `organization_modules` row for Automations. No event, run or delivery is rewritten; readers of stage changes accept both payload keys. `app.assert_module_enabled` is dropped, having no caller left.

`20261228100000_portals_payments_and_agents_follow_what_a_business_holds.sql` (ADR-079) adds `platform_settings.billing_environment` (`live` by default) and `platform_billing_environment()`; `app.service_access_permitted` counts only a subscription in that environment. Portal, card payment and unattended agent functions ask `app.feature_operational` or `app.module_operational`. It corrects the catalogue state of five Features, maps older paid modules to the Features they came with, and drops `app.portal_feature_available` and `app.module_enabled`. No portal, invitation, payment or account is changed.

`20261228110000_a_run_says_what_started_it_and_what_each_step_did.sql` (ADR-080) adds `automation_rules.revision`, `automation_run_steps`, `scheduled_task_health`, and on `automation_runs` the cause, revision, attempt, retry and parent run, with the outcomes `skipped` and `withheld`. `message_deliveries` and `integration_action_queue` carry `run_id`. `app.run_automation` returns its outcome. Earlier runs keep nulls: their cause and steps were never recorded and are not guessed. `20261228120000_an_opportunity_may_name_its_lead.sql` lets a member write `opportunities.source_inquiry_id`, which `20261227110000` added without the permission: until it is applied, creating any opportunity is refused. None of these migrations has been applied to a hosted database.

`20261226110000_the_first_price_list_goes_and_retired_items_are_not_sold.sql` removes the first price list from databases that still have it: the retired plans `platform`, `sales_os_founding`, `sales_os`, `operations_os` and `business_managed`, and the nine add-ons seeded with them, each with its catalog item, prices, grants and allowances. The owner chose removal over keeping them retired, since none was ever sold; one that a business, subscription, quote, checkout or provider price uses is kept whole. It adds `app.require_items_on_sale(organization, item_ids)` (definer rights, granted to no signed-in role), which raises `GD055` for an `archived` item. `create_subscription`, `change_subscription_item`, `add_subscription_addon`, `build_catalog_proposal`, `issue_direct_invoice` and `add_work_item_priced_line` call it; `unlisted` items are still sold by agreement, and accepted quotes, running subscriptions and existing booking prices are unaffected. `bootstrap_gold_internal_workspace` raises `23505` with detail `role_conflict` when the named role exists with other permissions, and no longer creates a `GildOps Admin` role. Signatures are unchanged, so generated types are too.

`20261224120000_visual_document_demonstrations_and_cracks.sql` redefines `app.visual_layout_problem` so a seam may carry `"style": "crack"` (and no other style), and a glint may not name a crack, and `app.visual_content_ok` (from `20261224110000`) so a fragment's content may be a `demo`: a view (`call`, `board`, `steps` or `agenda`), a title of 1–60 characters and 1–6 items, each with words of 1–60 characters, a detail of up to 40, an optional symbol from the closed set and an optional boolean mark, and no other field. A document without either is read exactly as before. Nothing is backfilled.

`20261225120000_a_page_chooses_how_it_moves.sql` lets a website page hold `presentation` (`flow`, `entrance`) and an ordinary section `motion` (`entrance`), both optional and closed, checked by `app.public_site_content_problem` and `app.public_section_problem` as `schema.ts` checks them; `public-site-publishing.test.ts` holds the two to the same verdicts. No stored revision changes. `published_gold_homepage` and `published_gold_page` return `presentation` only when the page has one, so an application that does not know the key keeps reading every other page.

`20261225160000_what_is_missing_and_the_whole_page.sql` lets a composition's piece hold `gap` (`title`, `body`), its behaviour `from` (`side`) and a demonstration four more views (`talk`, `facts`, `wave`, `chart`), and a page's `presentation` hold `overview` (`heading`, `body`), as `visual-document.ts` and `schema.ts` do. All are optional and nothing is backfilled. Apply it before using the starting homepage; until then a draft that has one of these is refused.

`20261226230000_how_a_pages_stone_is_broken.sql` lets a page's presentation hold `stone` (`cut`, `fractures`, at most 400 `cracks`), a composition's scroll hold `hold`, its behaviour come `from` `below` and in a repair, a demonstration be a `keypad`, and a live section hold `gap`, as `schema.ts` and `visual-document.ts` do. All are optional and nothing is backfilled. Apply it before saving any of them; until then such a version is refused.

`20261226220000_client_websites_and_private_links.sql` adds `public_sites.customer_id` and `identity`, and replaces the one-website-per-organization constraint with two partial unique indexes: one website with no customer, and one for each customer. A client's website can have no published revision (`public_sites_client_is_not_public`). `public_site_shares` holds private links, forced RLS and no grants; it is reached only through `create_public_site_share`, `point_public_site_share`, `revoke_public_site_share` and, for anyone with a token, `shared_public_site` and `answer_public_site_share`. `client_websites`, `save_client_website_details` and `hand_over_client_website` are new. `public_site_editor_state` gains `p_site_id` and `create_public_site` gains `p_customer_id`, both optional; `home_studio_summary` also returns clients' unanswered change requests.

`20261226210000_a_website_keeps_every_version.sql` adds the revision status `saved`, `public_site_revisions.name` and the capability `website.edit`, given to every role, industry template and open configuration proposal that has `organization.manage`. `update_public_site_draft` now returns the version holding the content, and `create_public_site_draft` no longer refuses while a draft is open. A draft that is still an exact copy of an earlier version becomes `saved`. Apply both migrations before the application that uses them: an earlier application cannot read a history that holds a `saved` version, so Studio's website editor (not the public website) is unavailable between the two.

`20261226190000_gildops_homepage_is_one_mended_surface.sql` publishes GildOps' mended homepage as a new revision (`created_source` `migration`) when the published one is still a migration's, archives that one, and brings a draft that had not changed from it up to date. It adds no table, column or function.

`20261225150000_the_site_has_a_look.sql` lets a frame hold `look` (`mended` or `plain`; absent, the built-in look) in `app.public_site_frame_problem`, and a composition's piece hold `place` (`x`, `y`) in `app.visual_document_problem`, as `schema.ts` and `visual-document.ts` do. Both are optional and nothing is backfilled. Apply it before choosing a look or placing content; until then such a draft is refused.

`20261225140000_every_gildops_page_is_authored.sql` lets every page of GildOps' website be authored. A page may be `complete`, which `published_gold_page` requires for every path but `dialer` and returns only when present, so nothing already stored starts being served. `app.public_section_problem` gains `faq`, `details`, `offerings` and `live`, the hero's `panel` layout, `anchor` on any ordinary section, `pageActions` on a hero or closing action, and no longer requires their first link; `app.public_site_content_problem` keeps a link name to one section of a page; `app.guard_public_site_revision` keeps `offerings`, `live`, `pageActions` and `complete` to GildOps' own site; `app.public_site_frame_problem` accepts the closing band's colour. `schema.ts` states the same rules and `public-site-compositions.test.ts` holds the two to the same verdicts. Nothing is backfilled; until it is applied every route draws its built-in page.

`20261225130000_the_marketing_frame_is_authored.sql` adds `public_site_revisions.frame`, nullable: the header, footer and colours of GildOps' own site that differ from the built-in ones. `app.public_site_frame_problem(jsonb)` checks it as `SiteFrameSchema` does, `app.guard_public_site_revision` refuses one on any other site and keeps it immutable once published, and a draft copies its source's. `update_public_site_draft` gains `p_frame`: left out, the stored frame stays; `{}` clears it. `published_gold_homepage`, `published_gold_page` and the snapshot return `frame` only when there is one, so either the application or the migration may be deployed first. Nothing is backfilled. A later migration that writes a GildOps revision from another must carry `frame` with it.

`20261225110000_connected_sections.sql` adds `app.connected_document_problem(jsonb)` and `app.connected_anchor_ok(jsonb, jsonb)`, which check a `gildops.connected-sections` version 1 document with the same rules as `connected-sections.ts`: its fields and limits, unique ids, components within twelve columns and never the page's main heading, content through `app.visual_content_ok`, every line's points (an anchor the component has, a section that exists, a branch from a point of another line drawn at the same widths and not itself a branch, no two neighbouring points that both take their place from a neighbour), the gold and the scroll window. `app.public_section_problem` is redefined from `20261224100000` with the kind `connected` (`{ id, kind, document }`), and `app.guard_public_site_revision` from `20261224110000` refuses connected sections on any site but GildOps' own (23514). Nothing is backfilled.

`20261225100000_visual_document_connections.sql` redefines `app.visual_document_problem` so a document's motion may be a connection: the behaviour may be `connect` beside `assembly` and `repair`, and it may carry `origin`, null or the id of one of its pieces. A connection needs its origin and has no animation tracks. `origin` is optional; a document without it is read exactly as before. Nothing is backfilled.

`20261224110000_gildops_pages_and_one_main_heading.sql` lets a composition's intro carry `pageActions` (a boolean or absent) in `app.visual_content_ok`. `app.guard_public_site_revision` is redefined from `20261224100000` with one more check per page: a page with a composition whose intro is a level-one heading holds no other such composition and no hero (`a page has more than one main heading`, 23514). `public.published_gold_page(p_slug)` returns the same projection as `published_gold_homepage` for one non-home page of GildOps' published revision, only for a slug in its list (then `dialer`; `SERVED_PATHS` since `20261225140000`), and null otherwise; it is executable by `anon` and `authenticated` and reads no other site. Nothing is backfilled.

`20261224100000_visual_composition_documents.sql` admits website sections of kind `composition` and adds composition templates. `app.visual_document_problem(document)` checks a visual document as `lib/domain/public-site/visual-document.ts` does (format and version, ids, bounded numbers and counts, hex colours, plain text, internal links, grid areas and points inside the grid, seams naming two fragments, at most 262,144 characters of `jsonb` text) and `app.public_section_problem` calls it for the new kind. `app.guard_public_site_revision` is redefined to refuse composition sections unless the site's experience is `gildops_marketing`, and a template reference unless it names a version of a template the same organization owns. `public_composition_templates` (keyed `organization_id, id`; name, latest version, creator) and `public_composition_template_versions` (keyed `organization_id, template_id, version`; the document) force row-level security with no privileges for signed-in roles; a trigger validates each version and refuses any change to a saved one. Access is only through three functions, each for website managers: `save_composition_template` (a new template or the next version, at most 200 templates per organization, recording `public_composition_template.version_saved`), `list_composition_templates` and `composition_template_document`.

`20261222180000_priced_lines_come_only_from_their_source.sql` closes the remaining ways to write a priced line, each redefined from its live definition. A priced line is a copy of a catalog price, so `authenticated` no longer holds INSERT on `work_item_priced_lines` (its insert policy is kept, and grants nothing while the privilege is withheld). The copy itself is `app.copy_catalog_price_to_work(organization, work_item, item, quantity, actor)` (definer rights, executable by its owner only): it reads the item within the organization, refuses a recurring one, copies its amount and currency and records `work_item.line_added`. `add_work_item_priced_line` now runs with definer rights: it requires a signed-in member of the Work's organization with `work_item.price`, then `quote_creation` (`feature_unavailable` otherwise), and calls the copy. `create_booking` calls the copy for the booked type's price instead of the manual command, so a valid booking is priced without Quoting and once per booking; `create_work_from_service` keeps its invoker rights and prices through `add_work_item_priced_line`, so it follows the same Quoting rule and leaves no Work behind when refused; accepted proposals deliver through `create_work_from_proposal` and its trigger, unchanged. Prices already on Work are never rewritten. Nothing is backfilled.

A commercial proposal's `basis` is `platform_plan` or `catalog` (`20261031000005`). A Platform Plan proposal names its plan and copied plan and add-on prices; a catalog proposal names no plan and has one-off terms, no discount, and copied `customer_commercial_proposal_lines` (item id kept as provenance with no foreign key, name, unit, currency, whole quantity, unit price and amount) whose sum is `catalog_total_minor`. A table check holds each shape. `build_catalog_proposal` (`20261031000006`) is the only writer: it requires membership, `price.manage` and usable Billing, copies prices from `price_book_items`, and writes the row, lines and event in one transaction under a per-customer lock so concurrent builds take consecutive versions. Signed-in members keep only the status update that marks a draft sent. `hand_off_accepted_proposal` refuses any basis but `platform_plan`.

A trigger (`20261031000007`) holds every proposal update to draft → sent and, inside the customer's own accept and decline functions only, sent → accepted or declined; no update may change a proposal's terms. An invoice's `source` is `work_item`, `direct` or `proposal`; a proposal invoice names its `proposal_id` (restrict on delete) and no Work, carries an issuance key, and `invoices_org_proposal_unique` allows one invoice per proposal. `issue_invoice_from_proposal` (`20261031000008`) is its only writer: it takes the proposal, optional dates and the key, requires membership, `invoice.issue` and the `invoices` Feature (`20261222120000`; usable Billing before), accepts only an accepted one-off catalog proposal whose lines add up to its stored total, copies those lines, and numbers through `app.allocate_invoice_number`.

An issued invoice's presentation is `invoice_presentations` (`20261102000001`), one row per invoice written by an after-insert trigger on `invoices` in the issuing transaction, for every source: seller identity from `organization_identity` and the organization name, bill-to name and email, brand colours and fonts from `brand_settings`, the retained logo path, layout and version, and timezone. It holds no amount, price, payment or status, and nobody updates it. Retained logos and invoice PDFs live in the private `finance-documents` bucket. Since `20261102000003`/`20261102000004`, only the `invoice_document_writer` machine role (apps/api) stores there, under names it chooses. It may remove only objects it stored that nothing records, and nobody updates an object. `invoice_retained_logos` records the writer's copy of each brand logo with its SHA-256. A presentation names a retained logo only when the brand logo current at issue has a recorded copy, so a logo changed before issue falls back to the business name. `invoice_documents` records one canonical PDF per invoice (path, SHA-256, size, renderer). `record_invoice_document` and `record_retained_logo` are executable only by the writer and record once. They require the requesting person's `invoice.issue` (or, for a logo, `organization.manage`) in the invoice's own business, and accept only an object the writer itself stored at exactly that size. Paths are unique within their organization. The PDF states the invoice as issued and no payment status. Emailing an issued invoice (`20261102000005`) goes only through `queue_invoice_email`. It requires `invoice.issue`, `message.send` and usable Billing, and uses the business's default sender from `app.organization_email_sender`, with no fallback. The recipient is the email on the invoice customer's contact record, refused when it is suppressed or does not match what the request repeats. The message is queued through `queue_outbound_email` as a transactional email. The recorded PDF is attached in place: a `message_attachments` row with `storage_bucket = 'finance-documents'` and its `sha256`, which the tenant-email runtime checks against the bytes it reads before sending. `invoice_emails` records each send (message, sender and recipient as they were, document path and checksum, any earlier send it follows), is never updated, and is removed only with its business. Delivery state stays on the message. Members read their business's rows and files; a portal customer reads only their own invoices' rows and PDFs, never retained logos. Invoices issued before `20261102000001` have no presentation and are not backfilled.

Finance operating reads use `finance_invoice_records`, `finance_quote_records` and `finance_payment_records` as security-invoker projections over canonical records. They persist no alternative financial state. Invoice standing projects immutable line totals less signed payments; quote values project snapshotted Work pricing. Collection filters, exact counts and pagination run in PostgreSQL. `finance_dashboard_summary` additionally enforces tenant membership and `report.read`, groups money by stored currency, and applies Organization timezone to selected-period payment boundaries. Receivables aging uses actual due instants and retains a separate no-due-date bucket. No FX conversions, payment-method inference or historical rewrites occur. Aggregate amounts cross the JSON boundary as integer strings; supported-display-range checks refuse unsafe JavaScript integers. Canonical invoiced/incurred report reads retrieve every ordered result page before calculating per-currency totals. Preview limits never define dashboard aggregates.

`20261120000001_finance_permissions_for_subscriptions_and_costs.sql` adds `subscription.manage`, `cost.read` and `cost.manage` (backfilled to unrestricted administrators only), the seller helpers `app.platform_seller_id()`, `app.platform_seller_member()` and `app.platform_seller_has(text)` (definer rights, executable by `authenticated`, no platform staff input), and catalogue features for the new Finance destinations, all `planned` until their pages ship: `recurring_items` and `subscriptions` in a new Gild Finance module `subscriptions`, and `supplier_costs`, `cost_to_serve` and `package_economics` in module `cost_economics` of a new unlisted Product `operator` (kind `operator`, held to that key by `platform_catalog_products_operator_kind`), granted only to `gold_internal`. Settings → Features hides an operator feature from a business it is not included for.

`20261120000002_every_platform_tenant_is_a_gildops_customer.sql` widens `client_tenant_relationships.origin` with `migration` and adds `app.link_platform_customers()` (definer rights, no client grant, idempotent, returns relationships created). For every business other than the operating organization that has a plan assignment, a platform subscription or a billing customer but no active relationship from the operating organization, it reuses the customer of that business's most recent ended relationship or creates a company contact named after the business (lifecycle Customer, no email or phone copied, `customer.created` event with payload `origin: migration`), then records an active `migration` relationship and a `client_tenant.linked` event. Records are attributed to the business's earliest plan assigner, else its billing customer's creator, else the operating organization's earliest role manager. It does nothing while no operating organization is configured. The migration verifies that no buyer is left unlinked and that a second run creates nothing.

`20261120000003_recurring_items_in_the_price_book.sql` adds `price_book_items.pricing_model` (`unit` or `recurring`, never client-writable), `description` and `sale_status`. A recurring item carries no single amount or currency (`price_book_items_pricing_shape`); its prices are a history in `price_book_item_prices`. Clients insert one-off items only (`price_book_items_insert` checks the model); `create_recurring_price_book_item` (definer rights, `price.manage`) creates a recurring one. `app.require_one_off_items` refuses a recurring item by name in `add_work_item_priced_line`, `build_catalog_proposal`, `issue_direct_invoice` and online booking (`work_item_types_booking_price_item`), and `update_price_book_item` refuses to give one an amount.

`20261120000004_plans_are_sold_from_the_operating_price_book.sql` renames `platform_plan_prices` to `price_book_item_prices`, `platform_plan_provider_prices` to `price_book_item_provider_prices` and `platform_plan_addons` to `price_book_item_addons`, keeping every id, amount, currency, interval, effective window, provider reference and inbound foreign key (checkout sessions, provider prices). Each gains its owner (`organization_id`, plus `item_id`, or `item_id`/`addon_item_id` for add-on links, with deferrable composite foreign keys to `price_book_items`); `plan_id` and `addon_plan_id` become nullable and add-on links gain an `id` key. `platform_plans.price_book_item_id` names the recurring item of the operating organization that sells the plan (`platform_plans_catalog_item`). `app.sync_plan_catalog_items()` (definer, no client grant, idempotent) creates that item for every unlinked plan (the plan's id reused when free, label as name with ` (key)` added on a name clash, unit `subscription` or `add-on`, description and sale status copied) and moves plan-linked items, their prices, add-on links and provider prices to the operating organization when they belong to another; it runs in the migration, when the operating organization is designated (`platform_settings_sync_plan_catalog_items`) and after plans are inserted. With no operating organization, plan prices stay unowned. Transitional until every reader moves: fill triggers keep `plan_id` and the item columns in step on insert, `security_invoker` views keep the old three names, and read policies still admit any business member to plan list prices and add-on links and `platform.commercial` staff to all three. The migration verifies unchanged counts and amount totals, that every plan, price, add-on link and provider price names the operating organization's item, that checkout sessions still resolve their price, that a second sync changes nothing, and that no function reads the old names.

`20261120000005_finance_sells_recurring_items.sql` adds the Finance doors for recurring items, each requiring `price.manage` in the named organization and never platform authority: `record_item_price` (append-only, source `finance`), `set_item_addon` (attach or detach; for plan-linked items a plan carries add-ons and an add-on carries none), `record_item_provider_price` (the operating organization only) and `record_item_usage_price` (a standard `platform_retail_rates` row for the plan an operating-organization item sells). `app.mirror_item_to_plan` copies a plan-linked item's name, description and sale status to `platform_plans.label`, `description` and `sale_status`. The plan registry functions (`create_plan`, product, module and feature grants and overrides, `set_plan_quota`, `set_plan_allowance`, `remove_plan_quota`) now require `platform.catalogue`, and `update_plan_switches` edits only `billable` and `display_order`. `price_book_items_select_plan_list` lets any business member read a recurring item that sells a plan, matching the public catalogue; billing-provider references are readable by the owning organization's members only. `price_book_item_switches(organization, item)` returns what a plan item switches on to that organization's members. The `recurring_items` feature becomes available.

`20261120000006_expected_costs_of_what_is_sold.sql` adds what a business expects selling something to cost. `price_book_item_expected_costs` holds named cost lines per unit of a priced item (description, `amount_minor`, `currency`); a trigger (`app.expected_cost_matches_item`) keeps each line on a unit-priced item and in that item's currency. `work_item_status_expected_costs` holds, per stage, `expected_minutes` and `hourly_cost_minor` (with the currency it was saved in), one row per stage, removed with the stage. Both are read with `cost.read` and written with `cost.manage` in the owning organization; they are assumptions, never recorded cost, and change no quote, job, invoice or report total. `work_type_results(organization, currency, from, to)` (security invoker, `report.read`) returns per Work type the jobs moved into a finishing stage in the period (from `events`, each job once), how many were priced in the currency and their priced total (the job's own priced lines, or for quote-delivered work the quote line it delivers) and recorded-cost total, and the jobs open now (in a stage that neither finishes nor releases). Expected margins and the forecast on open work are calculated in the application and stored nowhere.

`20261121000001_finance_owns_gildops_subscriptions_and_costs.sql` completes ADR-057 without changing any recorded amount, identifier or billing-provider reference. It adds `subscription.read` (to unrestricted administrators and every role with `subscription.manage`) and `app.require_platform_seller(permission)`, rewrites every function, policy and the `platform_tenants` view that checked `platform.commercial` to check a Finance permission in the operating Organization (each rewritten from its live definition with only the check changed), lets `platform.organizations` read plan assignments and billing-provider subscription status and lets it and `platform.catalogue` read plan definitions, adds `create_plan_item` (the only plan-creation door), carries the no-backdating rule to `record_item_usage_price`, and drops the superseded doors (`create_plan`, `record_plan_price`, `record_plan_provider_price`, `attach_plan_addon`, `detach_plan_addon`, `update_plan`, `record_retail_rate`, `record_commercial_retail_rate`, `record_product_price`, `record_plan_agreement`, `record_phone_number_month`), the `platform_product_prices` table and the old-name views `platform_plan_prices`, `platform_plan_provider_prices` and `platform_plan_addons`. `platform.commercial` is removed from staff rows, the column default and the known-permission check. The Subscriptions, Supplier costs, Cost to serve and Package economics features become available; Subscriptions joins the unlisted operator Product. Its own verification block refuses to commit while any function, policy, view, comment or default still names the retired permission. It also adds `organization_usable_modules`, which gives a business's members, platform staff with `platform.organizations` or `platform.catalogue`, and GildOps' Finance the keys of the modules a business may use, without the priced terms behind them. The sold-item price tables' uniqueness and the provider-price reference now lead with `organization_id`; the processor price reference stays unique across all businesses, because a signed processor event names it with no business in hand.

`20261122000001_one_subscription_and_usage_price_model.sql` makes subscriptions one Finance model for every business and moves GildOps' agreements, usage prices and Stripe invoices onto it, recalculating no recorded amount and keeping every billing-provider identifier. `subscriptions`, `subscription_lines` (primary or add-on, dated, one primary at a time, history except its end) and `subscription_agreed_prices` are owned by the selling business and read with `subscription.read`; the doors (`create_subscription`, `add_subscription_addon`, `change_subscription_item`, `set_subscription_price`, `end_subscription_addon`, `cancel_subscription`, `set_subscription_usage_price`) take `subscription.manage` and the business's billing module, and `subscription_line_prices` gives each line's price by the one rule (agreed, else the item's list price in the subscription's currency and interval). `organization_plan_assignments.subscription_line_id` links an entitlement to the GildOps line it carries out; triggers on lines and on client–tenant links provision a plan line onto the linked business and follow its dates. Existing GildOps plan assignments became subscriptions of linked GildOps customers, and every plan agreement became an agreed price on its line with the same id (the agreement provider prices keep pointing at it); `organization_plan_agreements`, `write_plan_agreement`, `record_organization_plan_agreement` and `record_plan_assignment` are dropped, and the platform's billing functions read `app.plan_agreed_prices`. `platform_retail_rates` is renamed `price_book_item_usage_prices` with `organization_id` (seller), `item_id` and `subscription_line_id`; plan rows moved onto their items, negotiated rows onto their subscription lines, and each platform-wide default was carried onto every base plan that did not price the meter, then ended — kept only as history usage names. `app.usage_price_at` (agreed line price, then add-on item, then base plan item) replaces `app.retail_rate_at`, `effective_usage_prices` replaces `effective_retail_rates`, and `resolve_commercial_retail_rate` is dropped. Invoices gain the `subscription` source with `subscription_id`, the period, the provider's environment, reference, number and page, and `voided_at`; `issue_subscription_invoice` invoices the next period once (unique per subscription and period), `apply_platform_invoice_event` (the billing webhook's role only) records a provider invoice, its payment and refunds idempotently by the provider's own ids and replaces `record_platform_billing_notice`, and `platform_invoices_for_buyer` gives a business's billing managers the invoices GildOps sent it. `finance_invoice_records` treats a void invoice as settled. Subscriptions move to Gild Finance; a customer with a subscription is kept by `app.contact_retained_records`. Designating a new operating organization now moves plan items' usage prices with them and leaves the previous seller an archived copy of each item its subscriptions sold.



Work delivery and catalog linkage (`20261119200533`) add nullable `price_book_items.delivery_type_id` with a same-Organization foreign key, `work_item_types.archived_at`, and immutable proposal provenance on delivery Work (`source_proposal_id`, `source_proposal_position`, unique per proposal line). Archive/restore retains type IDs and Work, withdraws booking and refuses new Work or booking publication for archived types. `work_type_deletable` checks foreign-key and automation dependencies, including automations that name one of the type's stages; the stages, moves, checklist and requirements removed with the type do not count (`20261226110000`). Deletion rechecks while holding the type lock. `create_work_from_service` composes ordinary Work creation and catalog snapshot pricing in one transaction. `create_work_from_proposal` accepts only an accepted catalog proposal, derives its customer and linked delivery type, fences repeat/concurrent creation and records no second priced quote. Delivery customer reassignment and duplicate pricing are refused. `finance_quote_records` remains a security-invoker projection over priced Work and existing customer proposals, with separate quote/proposal IDs; it includes latest proposals and accepted or invoiced history without changing stored terms. Declined proposals are excluded from amounts awaiting invoicing.

## Tenant ownership

Tenant-owned business data belongs to one Organization.

The normal representation is:

```text
organization_id
```

on the tenant-owned row.

This is both:

- domain ownership;
- security scope.

---

### Organization-scoped references

A relationship between two tenant-owned entities must preserve Organization consistency.

Prefer database relationships that make this invalid state impossible:

```text
organization A record
linked to
organization B record
```

Where practical, use composite foreign keys including `organization_id`.

Do not rely only on application pre-checks.

---

### Tenant-scoped uniqueness

Uniqueness that is business-local should generally include Organization scope.

Examples:

```text
(organization_id, invoice_number)
(organization_id, configured_key)
(organization_id, external_resource_identity_when_tenant_local)
```

Do not accidentally impose global uniqueness on values each business reasonably controls independently.

---

### Global identifiers

Some identifiers must be globally unique because the caller arrives without an Organization context.

Examples can include:

- public invitation token;
- public access token;
- active hostname/domain claim;
- another opaque externally presented locator.

These exceptions should be deliberate.

---

## Identifiers

Use stable opaque identifiers for durable records unless the domain requires another identity.

Avoid making:

- display name;
- mutable slug;
- provider label;
- email address;
- phone formatting;

the primary internal identity of a record.

Public slugs or human-readable identifiers may coexist with an opaque internal ID.

---

## Keys and relationships

### Primary keys

Every durable entity has one stable primary identity.

Prefer surrogate UUID-style keys unless a strong natural-key reason exists.

---

### Foreign keys

Use foreign keys for durable relationships when the referenced record exists in the same authoritative database.

Do not replace explicit relationships with free-form JSON IDs merely for convenience.

---

### Composite keys

Use composite tenant-aware references where needed to enforce cross-tenant integrity.

The database should reject mismatched tenant relations even if the caller bypasses normal application code.

---

### Polymorphic relationships

Polymorphic identifiers such as:

```text
entity_type
entity_id
```

should be used sparingly because they weaken ordinary foreign-key enforcement.

Prefer typed relationships when ownership/integrity matters.

Event/timeline infrastructure may be an intentional exception when the product needs cross-domain subjects, but the event must still carry sufficient context for correct projections.

---

## Nullability

`NULL` should mean a real domain state.

Good examples:

```text
currency = NULL
→ organization has not chosen a currency yet

last_verified_at = NULL
→ verification has never happened
```

Do not use `NULL` to mean several unrelated things.

Do not introduce a default value merely to avoid handling “unknown” or “not configured.”

Unknown is not zero.

Unconfigured is not a fake default.

---

## Enums, checks and reference tables

Choose the representation based on lifecycle.

### Check constraints / closed values

Use when:

- the vocabulary is truly application-defined;
- values change only through code/schema changes;
- invalid values must be structurally impossible.

Examples:

- narrow system lifecycle states;
- actor kinds;
- implementation states.

---

### Reference/configuration tables

Use when:

- each Organization configures its own vocabulary;
- labels/order/policy may change;
- records refer to configured definitions.

Examples:

- Work statuses;
- Work Types;
- CRM stages;
- Role definitions;
- custom field definitions.

---

### Do not use a generic status field

A generic `status` column is not automatically a domain model.

Define:

- what lifecycle it represents;
- allowed values;
- who changes it;
- whether transitions matter;
- whether provider observations differ from business state.

---

## Money

Money must not use floating-point arithmetic.

Canonical representation:

```text
amount_minor: integer/bigint
currency: explicit ISO-style currency code
```

Examples:

```text
1250 CAD
= 12.50 CAD

1250 JPY
= 1250 JPY
```

Formatting uses the currency's fraction-digit rules.

---

### Currency ownership

Organization currency is configuration.

Do not assign a silent global currency merely because the first market uses one.

When an Organization has not chosen a required currency, money-creating operations should fail clearly rather than invent one.

---

### Historical currency

A committed money record carries the currency required to interpret it later.

Do not join historical amounts to the Organization's current currency and reinterpret them.

---

### Cross-currency arithmetic

Do not sum amounts across currencies without an explicit conversion model.

Where reporting conversion exists:

- preserve source amount/currency;
- preserve selected FX evidence/rate;
- preserve reporting amount separately;
- represent missing conversion as unknown.

Missing FX is not zero.

---

## Time

Time modeling must distinguish absolute instants from recurring local business time.

---

### Absolute instants

Persist event timestamps and scheduled instants with timezone-aware types.

Use UTC/`timestamptz` semantics for absolute time.

Rendering uses the relevant Organization/user timezone.

Automations operating aggregates use `automation_operating_summary`, a security-invoker function over RLS-protected canonical rules history and message deliveries. Runs, failures, local-date trends and delivery-state counts use explicit half-open period boundaries; latest execution metadata retains lifetime scope. Current rule/configuration collections are read in ordered pages, while monitoring previews and history pages remain bounded. Rule deletion and template editing do not rewrite historical run names or resolved delivery content. Authorized condition/action edits update only configuration columns atomically; tenant, rule identity, creation attribution, action position and immutable trigger columns cannot be reassigned through that grant. Skipped and withheld entries are counted apart from runs.

---

### Organization timezone

Organizations own an IANA timezone.

The timezone controls interpretation/rendering of business-local schedules where appropriate.

Do not rely on the application server timezone.

---

### Recurring local time

Recurring concepts such as:

- operating hours;
- resource working hours;

are local-time policy.

They are not absolute timestamps until resolved for a particular date/timezone.

---

### Time ranges

Scheduling ranges should use explicit bounded semantics.

For work occupancy, half-open intervals are generally preferred:

```text
[start, end)
```

so back-to-back work can meet at one instant without overlap.

---

## Historical integrity

GildOps must distinguish current configuration from committed historical facts.

Use the appropriate strategy.

---

### Snapshot

Copy the necessary terms onto the committed record.

Use when later source edits must not rewrite history.

Examples:

- invoice line;
- priced work line;
- checklist instance;
- import mapping snapshot.

---

### Effective dating

Use when a rule/rate legitimately changes over time and historical records need to resolve the version effective at the event time.

Examples:

- retail rate;
- provider rate;
- FX rate;
- commercial term.

---

### Append-only correction

Use when an original record is evidence and should not be overwritten.

Examples:

- payment reversal/correction;
- provider cost reconciliation;
- usage adjustment where applicable;
- audit/event history.

---

### Current mutable state

Use ordinary updates where the domain concept genuinely represents present state rather than historical evidence.

Examples:

- Customer current stage;
- Work Item current status;
- Connection current status.

The lifecycle still needs event/audit evidence where required.

---

## Events

Events record that something meaningful happened.

They are useful for:

- timeline/activity;
- automation;
- reporting;
- AI context;
- audit.

An Event does not replace canonical entity state unless the architecture explicitly adopts event sourcing for that domain.

GildOps is not generally event-sourced.

---

### Event requirements

A consequential Event should carry enough information to answer:

- what happened;
- when;
- which Organization;
- which actor;
- which entity/entities;
- relevant immutable context needed by consumers.

Events should not require a future mutable join to determine basic historical meaning if that meaning needs preservation.

---

## Usage and commercial ledgers

There is one canonical tenant-facing commercial Usage Event ledger.

A Usage Event represents:

```text
what the Organization consumed
how much
when
which meter
how allowance/retail treatment applied
```

Do not create parallel usage ledgers per provider.

---

### Provider cost decomposition

A Usage Event may have multiple Provider Cost Components.

This separates:

```text
customer-facing usage concept
from
provider-billed fulfilment ingredients
```

Provider cost components preserve:

- provider;
- cost meter;
- quantity;
- effective rate/version;
- native amount/currency;
- conversion evidence where applicable;
- reconciliation/adjustment state.

---

## Provider lifecycle data

Provider-observed resources must distinguish:

- GildOps-owned local record;
- external/provider identifier;
- observed lifecycle;
- last verification/reconciliation.

A tenant must not be able to forge provider-observed resource facts by writing ordinary table rows.

---

## Integration data

Connector catalogue state and Organization Connection state are different data sets.

Canonical separation:

```text
platform connector definition
≠
organization connection
≠
external resource
≠
import run
```

See `docs/integrations.md`.

---

## Custom fields

Custom fields extend selected canonical entities.

A custom-field system should include:

- definition;
- key;
- label;
- type/kind;
- options where applicable;
- required policy;
- position/order;
- Organization scope.

Stored custom values must conform to the Organization's active field definitions.

---

### Custom-field constraints

Do not use custom fields for a concept that has become core product semantics.

If every customer/workflow begins to depend on the same field, promote it to a canonical domain field/model rather than hiding product logic in configurable JSON.

---

## JSON and JSONB

Use JSON/JSONB for:

- provider metadata;
- deliberately flexible payloads;
- event context;
- bounded configuration whose shape is validated elsewhere;
- external payload snapshots where preserving source data is useful.

Do not use JSONB to avoid modeling:

- important foreign keys;
- tenant ownership;
- monetary amounts;
- core lifecycle state;
- frequently queried canonical attributes.

JSONB still requires input validation and ownership rules.

---

## Transactions

Use a transaction when several changes form one logical operation.

Examples:

- schedule a Work Item and commit resource assignments;
- accept a proposal and create the canonical handoff state;
- write a provider result plus reconciliation evidence;
- perform a lifecycle transition plus its required event.

If partial success would create an invalid business state, the operation should be atomic.

---

## Concurrency

Do not rely on:

```text
read
if free
write
```

for race-sensitive invariants.

Examples:

- scheduling overlap;
- uniqueness;
- one-active-record constraints;
- idempotent provider processing.

Use:

- constraints;
- row/table locking where necessary;
- atomic RPCs;
- unique indexes;
- exclusion constraints;
- conflict-safe insert/update patterns.

---

## Idempotency

Operations that can be retried must define an idempotency strategy.

Common cases:

- webhooks;
- provider callbacks;
- recurring usage emission;
- imports;
- provisioning;
- billing reconciliation.

Use stable external keys or operation keys where the same real-world event can arrive more than once.

---

## Deletion, archive and retention

Deletion semantics are domain-specific.

Choose deliberately among:

- hard delete;
- soft delete;
- archive;
- revoke;
- disable;
- release;
- anonymize.

Do not add `deleted_at` universally without a lifecycle reason.

---

### Preserve referenced history

Financial, audit, usage and provider evidence often must survive the deletion of a related operational record.

Prefer lifecycle/reference rules that preserve interpretability.

Example:

Deleting/archiving a Customer relationship must not make old invoices/payments historically meaningless.

---

## Data access patterns

### Lists

Collections should support bounded retrieval.

Use:

- pagination;
- cursoring;
- bounded limits;
- indexed filters;

according to expected scale.

Do not load an unbounded organization's full history merely because the demo dataset is small.

---

### Detail reads

Detail read models may compose several canonical sources.

The composition can live in the application layer.

Do not denormalize every related fact into the entity merely to simplify one page.

---

### Reports

Reports may use:

- views;
- aggregates;
- reporting queries;
- materialized structures where justified.

Reporting data must remain traceable to canonical operational sources.

A report definition/aggregate is not permission to expose rows the user could not otherwise read unless the report has its own explicit disclosure permission.

---

## Indexes

Indexes exist for actual access patterns and integrity.

Candidates include:

- foreign-key join/filter paths;
- common Organization-scoped collection filters;
- ordering/pagination;
- uniqueness;
- exclusion constraints;
- provider external identifiers;
- event/time queries.

Do not index every column reflexively.

Indexes increase:

- write cost;
- storage;
- migration complexity.

---

## Database functions / RPCs

Use database functions when they provide a meaningful authoritative boundary, such as:

- narrow privileged write;
- atomic multi-row transition;
- data operation requiring database-side enforcement;
- scoped reporting aggregate;
- public/machine operation with deliberately restricted grants.

Functions should:

- have a clear domain name;
- take the minimum required input;
- resolve authoritative facts server/database-side where possible;
- return only necessary output;
- have deliberate volatility/security settings;
- have explicit grants.

Avoid giant “do anything” RPCs.

---

## RLS and data access

RLS is part of the data model for multi-tenancy.

Tenant tables should define policies that align with domain ownership and capabilities.

Schema review must include:

- is RLS enabled?
- is it forced where required?
- who can SELECT?
- who can INSERT?
- who can UPDATE?
- who can DELETE?
- which columns are writable?
- which functions can bypass ordinary table grants?

See `docs/security.md` for authorization rules.

---

## Column-level grants

Use column grants when the security/domain model requires callers to update only selected attributes.

This can prevent accidental or malicious mutation of immutable identity/history fields.

Example categories:

- custom-field definition attributes whose key/kind must remain stable;
- provider-observed values;
- system-managed counters/state.

---

## Read models and caches

A read model exists to improve consumption.

It must declare:

- source;
- refresh mechanism;
- staleness expectations;
- scope/security;
- whether it can be rebuilt.

A cache is disposable if the canonical source remains intact.

Do not store an opaque derived cache whose loss would destroy business truth.

---

## Search

Search indexes should point back to canonical records.

Search results are projections.

Search does not own duplicated records.

Tenant identity/scope must be encoded/enforced in search retrieval.

---

## Files and storage

File metadata and storage bytes must have explicit ownership.

A stored object should be resolvable to:

- Organization;
- artifact/document record;
- access policy.

Do not rely only on a storage path string to define authorization.

Public assets should be public intentionally, not because a bucket was made broad for convenience.

Library files (`documents`, ADR-043) are organization-owned. Records reference them through `document_links`, one target per row. An Agent-private file is owned by its person and cannot be linked. The following hold for the private `documents` bucket (migration `20261022000086`):

- Only the uploader may remove an object, and only while no `documents` row or integration resource names its path (ADR-044).
- The bucket accepts only the MIME types a Library file may have. SVG is not one of them.
- A stored file's first bytes must match its format before it is written. Text formats must be UTF-8 with no NUL byte.
- Each file records a SHA-256 checksum of the bytes as stored. A file stored before the checksum existed has none recorded, and it is not shown as an empty one.
- The storage-limit check and the row insert run under a per-organization lock, so concurrent uploads cannot both pass the same remaining allowance.

The Library's file list is read through `library_file_page` and `library_file_summary` (migration `20261022000087`). Search, type, usage, sort and paging run in PostgreSQL, so the count above a list and the rows beneath it agree. Both are security-invoker, and neither ever lists an Agent-private file.

---

## Database migrations

All schema changes happen through forward migrations.

Rules:

1. migration files are immutable after application;
2. never rewrite history to rename branding or clean comments;
3. one migration should have one coherent purpose;
4. migration names should explain the invariant/change;
5. destructive changes require explicit compatibility/migration thinking;
6. data backfills must be deterministic and bounded;
7. grants/RLS must be updated with schema changes;
8. generated database types must be refreshed after schema changes;
9. tests must prove new invariants.

### Migration version numbers

A migration file is named `YYYYMMDDHHMMSS_purpose.sql`: Supabase's standard UTC timestamp. Create every new migration with `supabase migration new <purpose>` (run through the repository CLI, `pnpm exec supabase`), which writes the current UTC time. Do not type a version by hand, do not use a future date, and do not use the last six digits as a counter.

Supabase applies files in version order and refuses a new file that sorts before one already applied. Versions must be unique, valid timestamps, later than every existing version, and no later than the time they were created. `tests/architecture/static/migration-versions.test.ts` enforces this for every file not listed as a historical exception.

Historical exceptions (keep them; do not rename applied migrations):

- Before 2026-10-22, most files used `YYYYMMDD` followed by a counter in the time field (`000001`, `000002`, …). Counters up to `000059` are still valid times (00:00:01 to 00:00:59), so these comply.
- On 2026-10-22, 104 files were renumbered in their original order with contents unchanged. 100 had future dates (up to `20261230…`) and became `20261022000002`–`20261022000101`. Four had clock times and became the next counter of their own day. Of these, `20261022000060`–`20261022000099` (40 files) have a seconds value of 60–99, so they are not valid timestamps. Supabase CLI 2.115.0 lists, orders and applies them correctly and shows the raw number instead of a time. They are recorded as exceptions in the test.
- The local ledger was updated in place, and the hosted ledger (`nuceqypuwrjavrwiloda`) was corrected with `supabase migration repair` (new versions applied, old versions reverted). Any other database still holding the old numbers needs the same repair before its next migration run. Old-to-new pairs are recoverable with `git log --follow` on a migration file.

The first migration after these exceptions only has to sort after `20261022000101`, which any `supabase migration new` timestamp from 2026-10-22T00:01:02Z onward does.

---

`20261024011839_reconcile_hosted_schema.sql` restores the committed end state where the hosted project held earlier drafts of `20261022000075` and `20260923000001`. It recreates `app.external_card_payment_availability` and the public card-payment entry points, which require the Portal to offer invoice payments and card payments to be switched on and entitled by the plan. It also restores two Portal function bodies, forces row-level security on `public_communication_rate_limits` and revokes every table privilege on it from `PUBLIC`, `anon` and `authenticated`; the table is reached only through `consume_public_communication_rate_limit`. On a database that already matches, only the rate-limit table's leftover default privileges change. It is ordered after `20261022000098`–`20261022000101`, and nothing is applied to hosted without separate approval.

### Expand / migrate / contract

For risky live changes, prefer staged evolution:

```text
expand schema
↓
write/read compatibility
↓
backfill/migrate
↓
switch callers
↓
verify
↓
remove old path
```

Avoid destructive “rename and hope every caller changed” migrations when compatibility matters.

---

## Generated database types

Generated database types are checked-in representations of the current schema for application use.

They are generated artifacts, not the source of schema truth.

After schema changes:

```text
migration
↓
database reset/apply
↓
regenerate types
↓
typecheck/tests
```

Do not hand-edit generated database types to make TypeScript pass.

---

## Seed/demo data

Demo and test seeds should exercise real domain paths where practical.

Seed data must not become hidden production defaults.

A demo's assumptions do not define the canonical domain.

---

## Environment separation

Development, test, preview and production databases are distinct operational contexts.

Do not:

- run destructive reset tooling against production;
- let local test credentials become production credentials;
- infer production schema state solely from local files without migration verification.

Operational procedures belong in `docs/deployment.md` and `docs/operations.md`.

---

## Data-quality rules

When ingesting external/imported data:

- preserve source evidence where useful;
- validate type/domain constraints;
- normalize deliberately;
- do not silently coerce ambiguous values into false certainty;
- report rejected/unmapped data;
- make retries/reconciliation explicit.

Examples:

```text
invalid phone
unknown currency
unmapped stage
ambiguous date
missing customer owner
```

should not become invented valid facts.

---

## Unknown, zero and absent

These are different states.

```text
0
= known numeric zero

NULL / unknown
= no reliable value

not applicable
= concept does not apply

not configured
= configuration absent
```

Do not convert unknown into zero for convenience.

This rule is especially important for:

- provider costs;
- FX;
- rates;
- usage economics;
- external readings.

---

## Modeling a new entity

Before creating a table, answer:

1. What domain owns the concept?
2. Is it canonical or a projection?
3. What is its stable identity?
4. Is it Organization-owned, Person-owned or Platform-owned?
5. What lifecycle does it have?
6. Which relationships are required?
7. Which invariants belong in constraints?
8. What must be historically preserved?
9. Which fields are current mutable configuration?
10. Who can read/write it?
11. Does it need event/audit evidence?
12. What queries will access it at expected scale?
13. Can it be represented by an existing canonical model instead?

If the ownership/lifecycle is unclear, the table design is premature.

---

## Data anti-patterns

Do not introduce:

- tenant-owned rows without an explicit tenant boundary;
- application-only cross-tenant integrity checks;
- money as floating point;
- timestamps without timezone for absolute instants;
- current configuration joined to reinterpret historical amounts/terms;
- provider-specific IDs used as primary business identity;
- mutable audit/history rows where append-only evidence is required;
- generic JSONB bags for canonical relationships;
- one global default currency silently assigned to every Organization;
- unbounded collection queries;
- duplicate ledgers for the same business fact;
- derived data with no known authoritative source;
- `0` used for unknown cost/rate/FX;
- hand-edited generated database types;
- schema changes performed outside forward migrations;
- soft-delete fields added automatically to every entity;
- a universal generic status model without domain lifecycle semantics.

---

## Data verification

A data-model change is complete only when the relevant invariants are proven.

Depending on the change, verify:

- migration applies from a clean database;
- schema constraints exist;
- RLS/grants are correct;
- cross-tenant write/read is refused;
- valid domain operations succeed;
- invalid state cannot be inserted directly;
- transaction rollback is atomic;
- retries are idempotent;
- historical snapshots remain stable after configuration edits;
- generated types are current;
- expected collection queries are indexed/bounded.

Where the invariant belongs to PostgreSQL, test it against real PostgreSQL.

---

## Document boundaries

This document owns:

- persistence conventions;
- tenant data modeling;
- identifiers/relationships;
- money/time representation;
- history/snapshot rules;
- events and ledgers;
- transactions/concurrency;
- indexes/query patterns;
- migrations;
- database functions;
- generated schema types;
- data-quality rules.

It does not own:

- canonical business definitions;
- UI;
- authentication journeys;
- provider API contracts;
- deployment commands;
- roadmap status.

Those belong to the respective canonical documents.

## Support persistence

Customer service reviews use `service_reviews`, composite-bound to the exact Organization/Customer/Engagement/disclosure/revision and optional approved typed deliverable. A unique nulls-not-distinct revision/target key refuses duplicate release. Requests are immutable except for one pending-to-final transition; terminal rows and target fields are protected by a database trigger. All public commands deny direct table mutation. Disclosure locks precede review locks, serializing publication, withdrawal and competing decisions; version conflicts return HTTP 409. Publication/withdrawal atomically finalize affected pending reviews. Response attribution pins the Portal user, invitation and customer-name snapshot. History is never repointed to a newer revision.

Changes requested atomically allocates a canonical Support Case number, creates a normal unassigned/unqueued Case and applies the existing active general normal-priority elapsed service-level policy. Request prose lives only in the immutable review row; a Support-capability projection supplies its original source. Private/public event payloads contain reference IDs, not customer prose. The forward migration is `20261022000077_customer_service_reviews.sql`.

Support uses `support_cases`, `support_queues`, `support_service_levels`, `support_case_counters`, `support_case_events` and `support_case_links`. Organization-leading composite foreign keys bind Customer, Membership, queue, policy and each typed canonical relation to the same tenant. An atomic per-organization counter allocates Case numbers safely under concurrent creation. One transaction validates and writes each command and its attributed immutable evidence. No authenticated direct mutation or deletion is granted.

`support_case_records` is an invoker view. `support_read` computes exact database totals and bounded independent status previews, paginated collections and history. Calendar periods and Today boundaries use the organization timezone. Resolution targets use elapsed minutes, immutable policy/deadline snapshots and current time for overdue classification. Reports use latest resolution for currently terminal Cases; reopened Cases retain historical evidence but leave resolution aggregates until resolved again. Private notes have no portal/public projection. Migration ordering follows the latest repository timestamp rather than the workstation date.

## Marketing persistence

Marketing persistence uses organization-bound composite foreign keys for Campaign, Audience, Form, submission, Customer and Membership references. Campaigns and inquiries preserve history and have no authenticated deletion grants. Dynamic audience definitions are typed version 1 filters, not materialized copies of CRM identities. Acquisition provenance snapshots only historical source names and bounded UTM context; submitted answers and immutable revision definitions remain Studio-owned. Tenant/submission uniqueness and a private request fingerprint ledger enforce acquisition idempotency; inquiry row locks enforce canonical CRM handoff idempotency. Landing page associations retain tenant-bound published Studio revision and page references. Reporting calendar boundaries use the organization timezone. Campaign/inquiry period, state and association indexes support exact database aggregates and bounded paginated collections. The Marketing migration follows the repository's latest migration sequence, whose existing timestamps extend beyond the workstation date.

## Global Home read projections

Home stores no duplicated operational records. Ordinary actor clients read exact category counts and bounded previews independently. `Counted` retains non-serialized exact-count evidence so an absent count cannot masquerade as a complete preview. Call/Inbox totals remain unavailable when the server does not answer their exact-count request. Studio tables retain their direct-read restrictions: `home_studio_summary` checks the existing tenant Studio-manager boundary and returns only exact draft counts and bounded metadata, excluding archived Forms and editor content. `home_financial_totals` is an invoker aggregation over the canonical invoiced/incurred report, retaining `report.read`, tenant RLS, organization-local date bounds and stored currencies while avoiding transfer of all Customer groups. Forward-only migrations are `20261022000063_home_studio_summary.sql` and `20261022000064_home_financial_totals.sql`; neither introduces a record table. Hosted application is a separate release step.

## Studio Portal publication

`portal_definitions` is the stable Organization-owned composition identity; `portal_revisions` contains append-only published snapshots with publisher/time. Both force RLS and grant authenticated clients SELECT only through Organization-management policies. Guarded commands serialize against the definition and compare `draft_version`; stale saves/publishes/unpublishes return HTTP 409, rather than a retryable transaction failure. A first save locks the Organization parent to prevent duplicate creators. Publication is idempotent for matching live content; a later publication or republish after withdrawal increments the revision number. Restore reads an authorized same-Organization revision and saves it as a new draft version.

Content admits exactly version, settings, defaultPageId, pages and navigation. Database and TypeScript validators agree on bounds, plain text, unique page paths/IDs, globally unique module IDs, registered configuration keys/variants and valid navigation references. Forms cannot duplicate on one page. `draft_status` and submission attribution bind review to the saved version; saving/restoring clears review. Immutable historical foundation revisions normalize on read while retaining their original stored contents. No credentials or customer records are stored in composition. Typed Portal deliverables use the existing same-tenant composite foreign key. The forward B migration removes the premature engagement visibility column and Services projection.

## Organization Knowledge articles

Forward migration `20261221100000` (ADR-069) adds `knowledge_articles` and `knowledge_article_revisions`, and the `knowledge.read`, `knowledge.edit` and `knowledge.publish` capabilities.

- `knowledge_articles` is keyed by `(organization_id, id)` (with `id` also unique). It holds `status` (`draft`, `published`, `archived`), `draft_revision_id`, `published_revision_id`, an optimistic `version`, and created, updated and archived actor and time. A check keeps the lifecycle consistent: a published article has a published revision; a draft article has a draft and no published revision; an archived article keeps whichever it had.
- `knowledge_article_revisions` holds `revision_number` (consecutive per article), `title` (1–200), `summary` (up to 500), `category` (up to 80), `body` (Markdown, up to 200,000), `change_note` (up to 500), `restored_from_revision_id`, and created, updated and published actor and time. It references its article by `(organization_id, article_id)`; the article's draft and published pointers reference revisions through deferrable foreign keys.
- A trigger refuses any change to a published revision, any change of a revision's identity, and deleting a published revision while its article exists. Revisions are never deleted by the application; a discarded draft is the only revision removed.
- Writes go only through `create_knowledge_article`, `save_knowledge_article_draft`, `publish_knowledge_article`, `discard_knowledge_article_draft`, `restore_knowledge_article_revision`, `archive_knowledge_article` and `unarchive_knowledge_article`; each takes the expected version and returns the new one. `knowledge_article_page` returns one page of the list with its total and the categories in use, under the caller's row-level security. Each change records an event with `entity_type = 'knowledge_article'`.
- The migration gave `knowledge.read` to every existing role, and `knowledge.edit` and `knowledge.publish` to roles that held `organization.manage` or every capability; industry templates and draft or failed configuration proposals follow the role presets.

Articles and every revision are ordinary organization records: they stay with the organization, are kept when a member leaves (history shows "A former member" where no name remains), and are part of any future organization export. Nothing in the schema names a particular organization.

## Tenant AI resources

`ai_assistants` remains the canonical agent resource, with editable configuration and a monotonically increasing draft number. `ai_assistant_versions` stores immutable published instructions, configuration and knowledge-site associations. `ai_assistant_deployments` pins a published version and channel configuration; it is not a separate agent model. Composite Organization foreign keys protect versions, deployments, run attribution and website-thread attribution. Tenant managers write through capability-checked commands; no direct client draft/version mutation is granted.

`agent_runs` and `agent_conversations` retain personal operator history. `communication_threads` and `communication_entries` retain website visitor and staff history, including claim ownership and staff authorship. Anonymous visitors are opaque visitor keys, not automatically created Customers. `ai_assistant_evaluations` records the caller's safe preview and human verdict, rather than fabricated automated scores. Published knowledge is bounded retrieval of current published same-Organization site revisions; the version snapshots source associations, not website content.

## Business foundation persistence

Forward migrations `20261022000089`?`20261022000095` add private inbound call snapshots/stable route cursors, a Membership-readable and owner-command-written business profile, receptionist configuration, and private provider session/event records. Profile and receptionist writes use revision checks with immediate conflict responses; raw client writes are denied. Session admission serializes each business budget, requires Reception and Assistant entitlement and a usable central voice assignment. Event deduplication and duration/token metering commit atomically. Retry fences recheck live Membership capabilities and terminal call state. Applied locally only; hosted application is a separate release action.

## Approved CRM consolidation and compatibility retirement

V1.1 requires canonical `contacts` persistence with stable existing IDs, explicit Person/Company/Unspecified type, typed identity details and organization-bound affiliations. Existing associations remain attached to the same identity through PostgreSQL dependency-preserving table renaming. Transitional customer names are adapters to that identity, never a second store. The existing CRM obligations are the suitable task authority; no shared generic task table exists. Preserve task identifiers, assignments, due dates, statuses and historical event vocabulary.

Legacy database views and command/domain adapters have one compatibility period: retain through migration rollout and one client release after all consumers have moved. Remove only after consumer inventory shows no legacy use, historical import/provider replay tests pass, and a forward migration has been reviewed. Do not remove historical event names, capability identifiers or applied SQL as a cosmetic rename. URL redirects are not kept (owner decision, 2026-12-07, before launch with no outside users): a page has one address, and a retired address is removed rather than redirected.

`20261022000100_canonical_contact_identity.sql` renames `customers` to `contacts`, `customer_stages` to `contact_relationship_stages` and `crm_follow_ups` to `crm_tasks`. A rename keeps every row ID and every inbound foreign key (opportunities, quotes, invoices, calls, conversations, work, locations, documents, service engagements, portal access, import staging, external record links), along with RLS policies and triggers. Stored functions that named the old tables are rewritten to the new names in the same transaction. `contacts.contact_type` is `person`, `company` or `unspecified`; every existing row is `unspecified` and nothing infers a type. Typed details live in `contact_people` and `contact_companies`, and `contact_affiliations` links a person to a company with title, primary flag and active/historical state. Composite `(organization_id, id, contact_type)` keys make a wrong type or a cross-organization link impossible. All three new tables are read-only to members and written only through `create_crm_contact`, `update_crm_contact` (which classifies an Unspecified record once and refuses any later change of type) and `save_contact_affiliation`, each checking `customer.create` or `customer.update`. Columns keep their existing names (`customer_id`, `matched_customer_id`), and so do event entity types and capability keys, because they are historical vocabulary.

`20261022000101_crm_contact_intake.sql` adds the `contact_directory` view (invoker RLS) that projects each contact's active primary company for sorting and grouping. It adds `opportunities.primary_person_id`, which must be a person actively affiliated with the opportunity's company. It also replaces `apply_import_run` so imports write `contacts.contact_type` from the mapping (default `unspecified`) and attach an affiliation only by an exact company contact ID, never by a similar name.

| Old name | Canonical name | Compatibility layer |
| --- | --- | --- |
| table `customers` | `contacts` | view `customers` (invoker RLS, same rows) |
| table `customer_stages` | `contact_relationship_stages` | view `customer_stages` |
| table `crm_follow_ups` | `crm_tasks` | view `crm_follow_ups` |
| `lib/domain/customers/customers.ts` | `lib/domain/contacts/contacts.ts` | re-export shim, no app callers |
| `lib/domain/follow-ups/follow-ups.ts` | `lib/domain/tasks/tasks.ts` | re-export shim, no app callers |

Local ledger verification on 2026-10-22 found all four migrations applied through `20261022000101`. They were renumbered on 2026-10-22 under the version rule in Database migrations. Hosted ledger/application is a separately authorized release step.

## Provider diagnostic evidence

`provider.account_checked` uses the existing `events` ledger, scoped to the configured operating Organization and provider account. Its payload retains request identity, human/agent trigger and a bounded sanitized structured result. The event's actor is the originating authorized person; the result records execution scope. Agent diagnostic traces retain the same trusted request identity, linking the existing Agent run to its event receipt. `record_provider_check` is a provider-runtime-only command that rechecks live authority and refuses identity collisions. A partial unique index retains one receipt per request identity. Human check forms retain a request identity across a repeated submission, while a newly rendered check gets a fresh identity. Sequential replay returns the retained result; concurrent observational carrier reads can occur before the single receipt is recorded. An interrupted attempt has no fabricated completed receipt.

Completed results carry `conclusion`: `no_problems`, `problems_found` (the check finished and found something to act on: a credential or account the carrier refused, drift from the carrier, failed provisioning or open unrecorded subaccounts) or `not_completed` (it could not finish, for example the carrier was unreachable or the account was not ready). Earlier results predate the field and are read from `outcome` alone.

`platform_machine_delegations` (ADR-061) holds one row per delegated scheduled check: operating Organization, provider account (one active delegation per account), `operations` (`verify`, `reconcile`), `interval_minutes` (15 minutes to 7 days), `enabled`, `status` (`active` or `revoked`, with who revoked it and when), `next_run_at` (claimed by advancing it), and who delegated or last changed it. It has no row policy or table privilege for people. Its commands record `provider.delegation.granted`, `.changed`, `.paused`, `.resumed` and `.revoked` on the account. Scheduled results are `provider.account_checked` events whose actor is the automation actor and whose payload adds `trigger: schedule`, `delegation_id`, `principal` (the delegation's name) and `delegated_by`; a refused run records `conclusion: refused` with its reason. `provider_operation_history` returns these with the actor's and delegator's names from operating-Organization Membership. `platform_failures` also lists scheduled checks that could not complete or were refused (kind `provider_check`, with no organization: they are platform infrastructure); findings are not failures and stay out of it. The partial unique index `platform_machine_delegations_one_active_per_account` leads with `organization_id`, as every tenant-owned uniqueness does.

`20261205090000_developer_owns_the_technical_registry.sql` (ADR-062) adds `platform.developer` to `platform_staff_capabilities_known` and the column default, gives it to every staff row that held `platform.catalogue`, and rewrites the technical registry's functions (catalogue product/module/feature updates, `update_platform_product`, `platform_meter_observations`, connector and connector-app writes, app-feature mappings, `platform_connector_usage`) and policies (`platform_connectors`, `platform_connector_app_features`, `platform_catalog_runtime_mappings`, provider services and their features, platform providers, `connector-logos` storage) to check it instead. Plan switch-list functions, plan reads, `industry_templates` and `read_business_setup` keep `platform.catalogue`. No row is moved or rewritten.

`provider_operation_history` requires current operating provider authority and returns a bounded projection of completed checks and existing subaccount/number operations. Reveal events and credential-bearing data are excluded. Findings and recommendations are observations inside that result, not new incident, task, approval or resolution tables. Reconciliation continues to update the canonical binding observation fields without changing lifecycle, ownership or resources. Migration `20261203203645_provider_operational_checks.sql` is forward-only; applying it to hosted or the owner's working stack requires separate authorization.

`20261207120000_a_form_has_one_public_address.sql` drops `published_form(text, text)`, the reader that resolved a published form by its business's slug and its own slug. A published form has one public address, `/forms/{public key}`, read through `published_form_by_key`; `published_hostname_form` still serves a form at a business's own hostname. No row is moved or rewritten.
