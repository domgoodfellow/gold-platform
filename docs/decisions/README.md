# Architecture Decisions

## Purpose

This directory records **material architectural and product decisions whose rationale must survive the implementation that introduced them**.

Use this model:

```text
Canonical document
= what is true now

ADR
= why a durable choice was made, its tradeoffs, and what it displaced

CHANGELOG
= what shipped and when

Git
= exact implementation history
```

ADRs do not replace current canonical documentation.

A current rule must still appear in the document that owns the concern.

---

## Authority model

Each kind of rule has one owner. Another document may link to it, but must not restate it in its own words.

| Owner | Defines | Does not define |
| --- | --- | --- |
| `docs/product.md` | Approved product behavior and information architecture: scopes, workspaces, which destinations exist and how they are grouped | Presentation details, module layout |
| `docs/ui-system.md` | System-wide presentation, interaction and composition contracts: Core rules, archetypes, page identity, surfaces, responsive behavior, accessibility | Which destinations exist or how they are grouped |
| `docs/surfaces/` | Workspace and feature surface specifications that apply the system-wide contracts | System-wide UI rules |
| `docs/architecture.md` | Layers, dependency direction, module ownership, including which projection modules own navigation data | Product behavior, presentation |
| Other canonical docs (see `AGENTS.md`) | Their named concern | Concerns owned above |
| ADRs (this directory) | Why a durable choice was made, its tradeoffs and what it displaced; supersession history | Current detail beyond the decision itself |
| `AGENTS.md` (imported by `CLAUDE.md`) | How agents interpret, implement and change these contracts | Product, UI or architecture rules |
| Tests (`test-manifest.json`) | Executable checks derived from approved contracts | New contracts. A test that passes after its expectation was edited proves nothing about authorization |

Accepted product decisions define intended behavior. Current canonical specifications express those decisions. ADRs explain decisions and historical changes. Tests enforce current behavior. Existing code is evidence of implementation, not justification for redefining requirements.

When a conflict appears, reconcile the current specification against the accepted decision before modifying tests or implementation. An explicitly approved work order supplies authorization for its stated decisions; unresolved product decisions still follow the protocol below.

---

## Contract-change protocol

**Ordinary implementation** preserves approved contracts:

1. identify the applicable contract and its owner (table above);
2. inspect current callers and the regression tests that protect the behavior;
3. implement within the contract;
4. add coverage for new behavior;
5. verify that existing protected behavior still holds.

An implementation that differs from a contract is not a reason to change the contract.

**Regression correction:** when code violates an approved contract, correct the code. Do not rewrite the contract to describe the defect.

**Intentional change:** when a proposed implementation conflicts with an approved contract or Accepted ADR:

1. identify and explain the conflict;
2. stop the conflicting implementation;
3. present the proposed decision, alternatives and consequences;
4. obtain explicit owner authorization for the changed behavior;
5. record it: a superseding ADR when the decision is material (see *When to create an ADR*), otherwise the owning canonical document;
6. update implementation and tests against the newly approved contract;
7. provide evidence of the changed behavior (rendered evidence for user-visible change).

A contradiction between documents is not permission to follow the most convenient one. Canonical documentation changes only to correct a factual inaccuracy or to record an explicitly approved change.

Commits and pull requests that touch protected contract paths (listed in `.github/CODEOWNERS`) carry a `Contract-Change:` line; removed or skipped tests and newly mocked features carry a `Coverage-Change:` line. `scripts/contract-guard.mjs` checks for them. See `docs/testing.md` → *Test-change discipline* and *CI contract*.

---

## When to create an ADR

Create an ADR when a decision:

- changes system or domain ownership;
- establishes a cross-domain pattern;
- changes tenant/platform/security boundaries;
- introduces a long-lived runtime/infrastructure dependency;
- changes a canonical persistence strategy;
- deliberately refuses an attractive competing architecture;
- is likely to be reopened incorrectly without preserved rationale.

Do not create an ADR for ordinary implementation choices, local refactors, one-off bug fixes or styling.

---

## Status

Use one status:

- **Proposed**
- **Accepted**
- **Deprecated**
- **Superseded**
- **Rejected**

When one ADR replaces another, both records name the relationship explicitly.

---

## Metadata

Future ADRs use:

```markdown
# ADR-NNN — Title

**Date:** YYYY-MM-DD
**Status:** Proposed | Accepted | Deprecated | Superseded | Rejected
**Supersedes:** ADR-NNN | None
**Superseded by:** ADR-NNN | None
```

The baseline ADRs below were formalized during the 2026-10-07 documentation reset after their architecture already existed. They therefore use **Recorded** plus an explicit historical-origin statement rather than inventing a false original decision date.

---

## Required sections

Every ADR contains:

1. Context
2. Decision
3. Consequences
4. Rejected alternatives, when relevant
5. Enforcement / current owners

A useful ADR records the tradeoff.

It is not a duplicate specification.

---

## Accepted baseline

| ID | Decision | File |
| --- | --- | --- |
| ADR-001 | Person, Organization and Platform Administration are separate scopes | [`ADR-001-scopes.md`](ADR-001-scopes.md) |
| ADR-002 | Organization is the tenant boundary and GildOps dogfoods normally | [`ADR-002-organization-tenant-dogfood.md`](ADR-002-organization-tenant-dogfood.md) |
| ADR-003 | Platform authority is explicit and independent | [`ADR-003-platform-authority.md`](ADR-003-platform-authority.md) |
| ADR-004 | Canonical operator workspaces | [`ADR-004-operator-workspaces.md`](ADR-004-operator-workspaces.md) |
| ADR-005 | Workspace taxonomy is independent of the commercial catalogue | [`ADR-005-workspace-catalogue-separation.md`](ADR-005-workspace-catalogue-separation.md) |
| ADR-006 | Workspace visibility requires a real surface and Home is the parent. **Superseded by ADR-046** | [`ADR-006-workspace-visibility-home.md`](ADR-006-workspace-visibility-home.md) |
| ADR-007 | Insights, Library and Settings are shared surfaces, not operator workspaces | [`ADR-007-shared-surfaces.md`](ADR-007-shared-surfaces.md) |
| ADR-008 | One canonical owner per business fact | [`ADR-008-canonical-ownership.md`](ADR-008-canonical-ownership.md) |
| ADR-009 | CRM, Communications and Support own different lifecycles | [`ADR-009-crm-communications-support.md`](ADR-009-crm-communications-support.md) |
| ADR-010 | Work and Scheduling are separate authorities | [`ADR-010-work-scheduling.md`](ADR-010-work-scheduling.md) |
| ADR-043 | A Library file is organization-owned; records reference it | [`ADR-043-library-files-and-references.md`](ADR-043-library-files-and-references.md) |
| ADR-044 | Stored bytes are removed only by their uploader, and only while nothing names them | [`ADR-044-storage-bytes-removal.md`](ADR-044-storage-bytes-removal.md) |
| ADR-011 | Resource and Asset are role-based concepts | [`ADR-011-resource-asset.md`](ADR-011-resource-asset.md) |
| ADR-012 | Settings has five independent scopes | [`ADR-012-settings-scopes.md`](ADR-012-settings-scopes.md) |
| ADR-013 | Entitlement and authorization are independent | [`ADR-013-entitlement-authorization.md`](ADR-013-entitlement-authorization.md) |
| ADR-014 | Tenant Finance and Platform commercial control are separate. **Superseded by ADR-051** (GildOps' own selling records) **and ADR-057** (Platform commercial ownership) | [`ADR-014-finance-planes.md`](ADR-014-finance-planes.md) |
| ADR-015 | Providers sit behind capability adapters | [`ADR-015-provider-adapters.md`](ADR-015-provider-adapters.md) |
| ADR-016 | Platform Provider infrastructure and tenant Connections are different axes | [`ADR-016-provider-vs-connections.md`](ADR-016-provider-vs-connections.md) |
| ADR-017 | Files are artifacts and import sources, not Connections | [`ADR-017-files-not-connections.md`](ADR-017-files-not-connections.md) |
| ADR-018 | AI acts only through authorized domain tools | [`ADR-018-ai-domain-tools.md`](ADR-018-ai-domain-tools.md) |
| ADR-019 | Automations owns durable orchestration | [`ADR-019-automations-orchestration.md`](ADR-019-automations-orchestration.md) |
| ADR-020 | One commercial Usage Event ledger supports multiple provider cost components | [`ADR-020-usage-cost-ledger.md`](ADR-020-usage-cost-ledger.md) |
| ADR-021 | Historical committed terms are preserved | [`ADR-021-historical-terms.md`](ADR-021-historical-terms.md) |
| ADR-022 | Compatibility does not define target architecture | [`ADR-022-compatibility-target-architecture.md`](ADR-022-compatibility-target-architecture.md) |
| ADR-023 | GildOps naming migrates forward without rewriting history | [`ADR-023-naming-migration.md`](ADR-023-naming-migration.md) |
| ADR-024 | Discovery produces durable handoff evidence | [`ADR-024-discovery-handoff.md`](ADR-024-discovery-handoff.md) |
| ADR-025 | Accepted proposals provision through the normal Organization path | [`ADR-025-proposal-provisioning.md`](ADR-025-proposal-provisioning.md) |
| ADR-026 | Shared-schema multi-tenancy is enforced with RLS | [`ADR-026-rls-multitenancy.md`](ADR-026-rls-multitenancy.md) |
| ADR-027 | Web and Python are two serverless runtimes with one domain model | [`ADR-027-web-python-runtimes.md`](ADR-027-web-python-runtimes.md) |
| ADR-028 | Schema evolves through forward SQL migrations with generated types | [`ADR-028-sql-migrations-generated-types.md`](ADR-028-sql-migrations-generated-types.md) |
| ADR-029 | Public external actors use narrow sessions rather than Membership | [`ADR-029-external-actor-sessions.md`](ADR-029-external-actor-sessions.md) |
| ADR-030 | Communications is multi-channel with one conversation ownership model | [`ADR-030-communications-multichannel.md`](ADR-030-communications-multichannel.md) |
| ADR-031 | A Call is one business fact over provider legs | [`ADR-031-call-provider-legs.md`](ADR-031-call-provider-legs.md) |
| ADR-032 | Studio publishes a whole site revision. **Extended by ADR-058** (draft base, discard, stale-publish guard, experience rendering) and **ADR-075** (versions, links, client websites) | [`ADR-032-site-revision-publishing.md`](ADR-032-site-revision-publishing.md) |
| ADR-033 | AI runtime selection, entitlement and metering are centralized | [`ADR-033-ai-runtime-entitlement-metering.md`](ADR-033-ai-runtime-entitlement-metering.md) |
| ADR-034 | Organization Secret References are write-only and machine-resolved | [`ADR-034-secret-references.md`](ADR-034-secret-references.md) |
| ADR-035 | Connector readiness is derived by the runtime that can know it | [`ADR-035-connector-readiness.md`](ADR-035-connector-readiness.md) |
| ADR-036 | Travel is derived per Resource as scheduling feasibility | [`ADR-036-travel-feasibility.md`](ADR-036-travel-feasibility.md) |
| ADR-037 | Tenant payment processing keeps customer money out of GildOps | [`ADR-037-tenant-payment-settlement.md`](ADR-037-tenant-payment-settlement.md) |
| ADR-038 | Platform provider credentials are private control-plane state | [`ADR-038-provider-credentials.md`](ADR-038-provider-credentials.md) |
| ADR-039 | Setup is a lifecycle over canonical configuration | [`ADR-039-setup-lifecycle.md`](ADR-039-setup-lifecycle.md) |
| ADR-040 | Opportunities close independently of Customer relationships | [`ADR-040-independent-opportunities.md`](ADR-040-independent-opportunities.md) |
| ADR-041 | Import open-source connector packages | [`ADR-041-imported-open-source-connectors.md`](ADR-041-imported-open-source-connectors.md) |
| ADR-042 | Studio customer Portal publication and host delivery | [`ADR-042-studio-customer-portal-publication.md`](ADR-042-studio-customer-portal-publication.md) |
| ADR-045 | Foundational scope, terminology and voice options. **Part B flat-sidebar rendering superseded by ADR-046; Part A standalone /platform reversed by ADR-057** | [`ADR-045-foundational-options.md`](ADR-045-foundational-options.md) |
| ADR-046 | Entered workspaces use contextual navigation over one canonical projection. **Point 3 (Overview) superseded by ADR-047; point 6 (header presentation) by ADR-048** | [`ADR-046-contextual-workspace-navigation.md`](ADR-046-contextual-workspace-navigation.md) |
| ADR-047 | One page location and identity contract | [`ADR-047-page-location-and-identity.md`](ADR-047-page-location-and-identity.md) |
| ADR-048 | The sidebar owns workspace navigation; the header owns page identity and actions. **Point 4 (header Calendar shortcut) superseded by ADR-050** | [`ADR-048-sidebar-owns-workspace-navigation.md`](ADR-048-sidebar-owns-workspace-navigation.md) |
| ADR-049 | Explicit workspace Dashboard; supersedes ADR-047 point 1 | [`ADR-049-explicit-workspace-dashboard.md`](ADR-049-explicit-workspace-dashboard.md) |
| ADR-050 | The organization header carries no workspace Calendar shortcut; supersedes ADR-048 point 4 | [`ADR-050-no-calendar-in-organization-header.md`](ADR-050-no-calendar-in-organization-header.md) |
| ADR-051 | Organization Finance owns reusable commercial capabilities; GildOps sells through its own Finance; supersedes ADR-014 in part. **Points 6 and 7 superseded by ADR-057** | [`ADR-051-reusable-commercial-capabilities.md`](ADR-051-reusable-commercial-capabilities.md) |
| ADR-052 | Calendar is a shared organization destination; retains contextual previews and Work scheduling ownership | [`ADR-052-shared-organization-calendar.md`](ADR-052-shared-organization-calendar.md) |
| ADR-053 | Organization Activity is an independently authorized global history utility, separate from page support and notifications. **Extended by ADR-070** (Help shares its footprint) | [`ADR-053-organization-activity-utility.md`](ADR-053-organization-activity-utility.md) |
| ADR-054 | Imports translate sources into Businesses and People inside the existing pipeline | [`ADR-054-translated-imports.md`](ADR-054-translated-imports.md) |
| ADR-055 | The workflow workbench draws stored rules; GildOps' own automated work is listed apart. **Superseded in part by ADR-080** | [`ADR-055-workflow-workbench-projection.md`](ADR-055-workflow-workbench-projection.md) |
| ADR-056 | Operations share one sidebar, Studio gathers creation, Administration stays apart; delivered first as a staff preview. **Point 4 superseded by ADR-057** (Administration drawn by the organization shell); **point 6, and the gathering of AI and Automations into Studio, superseded by ADR-063** | [`ADR-056-unified-operations-navigation.md`](ADR-056-unified-operations-navigation.md) |
| ADR-057 | GildOps' commercial administration is its operating Organization's Finance; Administration is a context of its organization's shell; `platform.commercial` retired. Supersedes ADR-051 points 6–7, the rest of ADR-014 and ADR-056 point 4 | [`ADR-057-gildops-sells-through-its-own-finance.md`](ADR-057-gildops-sells-through-its-own-finance.md) |
| ADR-058 | Website drafts record their base, can be discarded and cannot silently replace newer content; every private surface draws a site through its experience; content revision, source revision and deployment are separate facts. Extends ADR-032 | [`ADR-058-website-drafts-and-experience-rendering.md`](ADR-058-website-drafts-and-experience-rendering.md) |
| ADR-060 | Shared authorized administrative checks, retained event evidence and explicit platform automation blocker. **Automation boundary extended by ADR-061** | [`ADR-060-shared-administrative-checks.md`](ADR-060-shared-administrative-checks.md) |
| ADR-059 | Provider-account credentials may be explicitly revealed by authorized platform operators; masked initially, audited and never included in metadata reads. Supersedes ADR-038's operator readback prohibition | [`ADR-059-explicit-provider-credential-disclosure.md`](ADR-059-explicit-provider-credential-disclosure.md) |
| ADR-061 | A scheduled provider check runs under an explicit, revocable platform machine delegation: one account, observational operations only, the delegator's live authority required at every use. Extends ADR-060's automation boundary | [`ADR-061-platform-machine-delegation.md`](ADR-061-platform-machine-delegation.md) |
| ADR-062 | Developer engineers the platform; Administration operates it. The product, meter and connector registries are Administration's Developer section under a separate `platform.developer` permission; starting templates and plan switch lists stay with `platform.catalogue`; Developer inspection is read-only by default and exposed through bounded application operations. Extends ADR-057 point 8 | [`ADR-062-developer-owns-the-technical-registry.md`](ADR-062-developer-owns-the-technical-registry.md) |
| ADR-063 | The navigation layout (focus on one workspace, or keep workspaces visible) is every operator's own choice: browser override, account default, application default. The focused layout's heading switches workspace directly; a first-run personal setup offers both layouts and appearance; density changes spacing only. Both layouts offer the same workspaces, names and Dashboards; AI and Automations are workspaces of their own in both. Supersedes ADR-056 point 6, ADR-056's gathering of AI and Automations into Studio, and ADR-049's plain heading | [`ADR-063-personal-navigation-layout.md`](ADR-063-personal-navigation-layout.md) |
| ADR-064 | **Proposed (preview).** A third, continuous navigation layout draws every authorized destination under plain workspace headings; in it Home is the organization Dashboard with one card per workspace, Administration's landing is named Overview and Contacts offers a preview panel. Preview default only; the other layouts are unchanged | [`ADR-064-continuous-navigation-and-organization-dashboard.md`](ADR-064-continuous-navigation-and-organization-dashboard.md) |
| ADR-065 | Calendar has five permissions (see, add, change anyone's, assign, configure) granted without removing existing access; every event records creator, assignee, acting principal and origin, and changes only through commands. Each Google calendar is Import only (default), Publish only or Two-way; conflicts are flagged by default, with origin-wins or latest-wins per calendar. Writes are idempotent by event id and guarded by Google's version. Supersedes the native event rights in `docs/security.md` | [`ADR-065-calendar-permissions-and-google-calendar-two-way.md`](ADR-065-calendar-permissions-and-google-calendar-two-way.md) |
| ADR-066 | A callback is a Call task that names its originating call and needs no contact; its number is the call's, never stored. One open ordinary entry per contact and one open callback per call replace one Call task per contact; scheduling moves an entry only when it is named, never duplicates or reopens a callback by itself, and identity is linked only by a member. The call list comes with the Dialer. Supersedes the one-open-Call-task-per-contact rule | [`ADR-066-a-callback-follows-its-call.md`](ADR-066-a-callback-follows-its-call.md) |
| ADR-067 | Each number has permitted outbound uses (return calls, calls to customers, sales calls) apart from its purpose, channels, readiness and a pause with a reason; the server decides what kind of call it is from the records, never from the browser. The one resolver filters, then ranks, and prefers the number a returned call reached; `open_call` checks the number called from as well as the number called, and a leg is rung only from the call's own number. Existing general numbers stop placing sales calls until the business decides | [`ADR-067-number-usage-policies.md`](ADR-067-number-usage-policies.md) |
| ADR-068 | Settings › Appearance › Sidebar navigation alone chooses the sidebar's layout (*Default navigation*, *This browser*); the account menu opens Settings and holds no layout choice. Layouts are named One workspace at a time, Keep workspaces visible and All destinations, with stored values unchanged; the application default can be chosen as the default by storing none. A sidebar row's box is its hit area: no hidden heading, separator or decoration overlaps it, and a drawer's temporary collapse never writes the sidebar preference. Supersedes the account-menu parts of ADR-063 points 5 and 9 and ADR-064 point 2's browser-only offer | [`ADR-068-sidebar-navigation-in-personal-settings.md`](ADR-068-sidebar-navigation-in-personal-settings.md) |
| ADR-069 | Engineering documentation stays in the repository; product Help is GildOps-authored Markdown in `apps/web/content/help/` with a validated header; organization Knowledge is Library → Knowledge, with native articles whose published revisions are immutable, drafts that never show to readers, conflict-checked saves and three permissions (read, edit, publish). Published means internal: no public, signed-out, cross-organization or AI access in Phase 1. GildOps' handbook is Knowledge in its operating organization, not an Administration destination (ADR-057). **Contextual Help boundary superseded by ADR-070** | [`ADR-069-documentation-help-and-organization-knowledge.md`](ADR-069-documentation-help-and-organization-knowledge.md) |
| ADR-070 | Contextual Help is one header control, *Help for this page*, after Activity and before Agent at every width; Activity and Help are one secondary utility, so opening one replaces the other. Each article names the pages it is for (`destination`, then `pages`, in registered area, settings and Library keys) and the page's resolved location finds them: exact destination, listed pages, owning workspace, then getting-started. Read in place; leaving is an ordinary link. Supersedes ADR-069's *Contextual Help* future boundary | [`ADR-070-contextual-help-header-utility.md`](ADR-070-contextual-help-header-utility.md) |
| ADR-071 | Financial attribution is a typed, same-business reference from a financial fact to an operational record, never a copy or a share: one owner per fact, no amount on an attribution so totals count each posting once, allocation a separate later record, and each new target its own column, permission rule and tests | [`ADR-071-financial-attribution-references-not-copies.md`](ADR-071-financial-attribution-references-not-copies.md) |
| ADR-072 | Each Finance operation follows its commercial responsibility (subscription invoices need Subscriptions and Invoices; Work pricing and proposals need Quoting; expected costs the price book); the Dashboard reads only what features and permissions let it show; annual prices are compared as monthly equivalents with contract, cash and one-time fees kept apart; calculators share primitives, not engines; estimates live in Finance → Planning (Product pricing, and GildOps' Package simulator) | [`ADR-072-finance-planning-and-feature-led-finance.md`](ADR-072-finance-planning-and-feature-led-finance.md) |
| ADR-073 | A Product pricing scenario is the organization's planning record, never a commercial fact: each save is an immutable revision whose figures the database computes from the inputs; saves name the expected revision (a stale one is a conflict) and a request identifier (a repeat saves once); restore and duplicate copy forward; a save whose figures differ from those reviewed is refused; catalog evidence changes only by an explicit refresh; reading needs `cost.read` and every change `price.manage` as well, both with a pricing Feature; every scenario and revision is reachable by paging and search; Compare never mixes currencies or units | [`ADR-073-saved-pricing-scenarios.md`](ADR-073-saved-pricing-scenarios.md) |
| ADR-074 | An offering in Finance → Planning is planning, never a commercial fact: independent components (catalog or custom) each with quantity, one-time, monthly or annual price, usage with included units (shared or per unit purchased) and a per-unit price, and its own direct costs, included or optional; one calculation in the editor and the database, one-time apart from monthly, a blank cost unknown and never zero; saves are immutable revisions checked against the reviewed figures, with conflicts and repeats as for scenarios; a pricing scenario revision may supply a one-time cost, and optionally a suggested price that stays editable; the view follows Product pricing, saved offerings follow the saved-scenario rights | [`ADR-074-planned-offerings.md`](ADR-074-planned-offerings.md) |
| ADR-075 | Every website save is a version and any version can be opened again; publishing and reviewing follow permission (`website.edit`); a private link shows one version to somebody without an account and takes their answer; a client's website is a website with a customer on it, never public from the builder's account and handed over as a version. Extends ADR-032 and ADR-058, and replaces ADR-058's rule that restoring waits for a discard | [`ADR-075-website-versions-links-and-client-websites.md`](ADR-075-website-versions-links-and-client-websites.md) |
| ADR-076 | Every enquiry form makes leads, worked in CRM; an opportunity, job or subscription names what it came from, for the same contact and never changed. | [`ADR-076-a-lead-is-followed-to-the-sale.md`](ADR-076-a-lead-is-followed-to-the-sale.md) |
| ADR-077 | A forecast in Finance → Planning follows one set of typed assumptions for twelve months, with a panel for each workspace it touches; planning, never a commercial fact, one calculation in the editor and the database, unknown costs never zero, GildOps first. | [`ADR-077-a-forecast-follows-one-set-of-assumptions.md`](ADR-077-a-forecast-follows-one-set-of-assumptions.md) |
| ADR-078 | What a business holds (Plan, add-on or paid term, not switched off, account in standing) decides whether its rules run, its queued messages leave and its booking page is open; losing access suspends without replay, rules that would start by surprise are held, and only a real change to Work starts a rule. | [`ADR-078-what-a-business-holds-decides-what-runs-for-it.md`](ADR-078-what-a-business-holds-decides-what-runs-for-it.md) |
| ADR-079 | Portals, starting a card payment and agents that answer unattended follow what a business holds; callbacks, refunds and records never do; each deployment declares its billing environment and a sandbox subscription never counts in live. | [`ADR-079-portals-payments-and-agents-follow-what-a-business-holds.md`](ADR-079-portals-payments-and-agents-follow-what-a-business-holds.md) |
| ADR-080 | Built-in workflows are described once in code and drawn read-only, seen through the workspace that owns the work; system workflows stay in Administration; a run names its cause, revision and steps, and only passing failures are tried again. Supersedes part of ADR-055. | [`ADR-080-built-in-workflows-are-described-once-and-a-run-says-what-it-did.md`](ADR-080-built-in-workflows-are-described-once-and-a-run-says-what-it-did.md) |
| ADR-081 | Studio › App & brand owns a business's look, words and public profile; Settings keeps facts, access and money. One look per business; a person keeps theme, density, motion and their sidebar in Settings › Display. Words rename and never reorder. Email, password and booking address change in dialogs. In All destinations a workspace's heading opens its Dashboard, and a closed sidebar may be hidden completely. Supersedes parts of ADR-063, ADR-064 and ADR-068 | [`ADR-081-studio-owns-how-a-business-looks.md`](ADR-081-studio-owns-how-a-business-looks.md) |

## Adding a new decision

1. allocate the next unused number;
2. write the ADR before or with the architecture-changing implementation;
3. update the canonical document that owns the new current truth;
4. mark any displaced ADR as Superseded/Deprecated;
5. add a changelog entry when user/operator-visible behavior actually ships.

Do not renumber existing ADRs.

---

## Legacy `docs/constraints.md`

The retired `docs/constraints.md` mixed:

- current architecture;
- superseded architecture;
- implementation diaries;
- milestones;
- test evidence;
- unresolved proposals.

Its durable current decisions have been folded into canonical docs and the ADRs in this directory.

During the **code-comment/reference sweep**, references such as `D68`, `D71`, and `D83` must be replaced by either:

- the applicable canonical document;
- the corresponding ADR; or
- no comment at all when the code already explains the rule.

Do not keep the old constraints document as a permanent lookup table solely to support stale comments.

Git preserves the original decision text and chronology.

---

## Review rule

When requested work conflicts with an Accepted ADR, follow the *Contract-change protocol* above. The goal is explicit evolution, not frozen architecture.
