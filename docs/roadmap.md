# GildOps Roadmap

This document is the current sequence of work. Shipped changes belong in `CHANGELOG.md`, decisions in `docs/decisions/`, and detailed tasks in work orders.

## Objective

GildOps operates its own business through GildOps, can demonstrate one complete product, and takes its first paying customer.

## How the work is ordered

The owner-approved Administration workstream (2026-12-01) is the current implementation order,
ahead of the product slices below. It does not authorize hosted changes or live provider operations.

| Order | Priority | Workstream | Status |
| --- | --- | --- | --- |
| 00 | P0 | Credential security and exposure | DONE locally — explicit masked Reveal, scoped authorization and credential redaction; no hosted migration/provider acceptance claimed |
| 01 | P1 | Existing platform inventory | DONE — current source inventory is recorded in `docs/surfaces/shell.md` |
| 02 | P1 | Administration workspace structure | DONE locally — common Dashboard, permission-filtered navigation and responsive reduced-role acceptance |
| 03 | P1 | Vendors, providers, integrations and connectors | DONE locally — Providers labels and canonical account/service/binding/resource versus Connector/Connection ownership |
| 04 | P1 | Shared page composition | DONE locally — shared frames, record navigation, sections, metrics and account-settings layout |
| 05 | P1 | Interaction and configuration patterns | DONE locally — shared account-disable confirmation and explicit container choices |
| 06 | P1 | Twilio operational workbench | DONE locally — explicit parent context, no silent fallback, scoped reconciliation/provisioning and operational feedback; carrier acceptance remains separate |
| 07 | P1 | Organization administration | DONE locally — independently guarded record views and explicit support versus business-operation entry; reduced-role responsive acceptance passed |
| 08 | P2 | Commercial architecture and catalogs | DONE locally — canonical ownership reconciled with ADR-057; historical items labelled Legacy line items; existing records preserved |
| 09 | P2 | Appearance, layout and Studio | DONE locally — shared presentation ownership clarified; saved Appearance applied to Administration at all three widths |
| 10 | P2 | Remaining provider workbenches | DONE locally — shared accounts/settings for supported adapters; unsupported adapters stay unavailable; responsive acceptance passed |
| 11 | P2 | Consolidation and regression prevention | DONE locally — the 364 generated-route errors came from stale route types in local acceptance build folders (`apps/web/build/`), which the web TypeScript check now excludes; the three failures hidden behind them were corrected, and the gate's remaining steps passed on a disposable database |

The 2026-12-03 refinement follows that consolidation: operational Dashboard, Twilio Dashboard/Resources, guarded account creation, shared configuration, authorized human/Agent diagnostics and retained event evidence (ADR-060). The 2026-12-04 closure adds platform machine delegation and one scheduled, observational Twilio check (ADR-061). ElevenLabs followed on 2026-12-26: its account, verification and voice agent testing are built and locally verified against made-up provider answers. Next is answering telephone calls with a published voice agent (`docs/integrations.md`, "ElevenLabs voice agents").

| Administration work | Local implementation | Local verification | Hosted acceptance | Real provider acceptance |
| --- | --- | --- | --- | --- |
| Credential Reveal and Administration unification (`df625bd`) | Done | Done | Not started — needs the migrations in `docs/deployment.md` → *Administration and scheduled provider check acceptance* | Not started |
| Shared human and Agent checks, operational evidence (`c5076f3`) | Done | Done | Not started | Not started — a live verification and reconciliation on the parent account |
| Platform machine delegation and scheduled Twilio check (ADR-061) | Done | Done — simulated carrier, disposable database, local clock | Not started — needs the production clock and API provider settings | Not started — a hosted scheduled run, a refused run and an unavailable result |
| Developer boundary and registry relocation (ADR-062) | Done | Done — disposable database, static, unit and component suites | Not started — needs `20261205090000_developer_owns_the_technical_registry.sql` | Not applicable |

Local results do not establish hosted migration, the hosted clock or live carrier readiness.

Work is done in slices. A slice ends in an outcome a person can check in the hosted application, from the first step to the last. A slice is not finished because a screen, a table or a test exists.

Only one slice is active at a time. Work that does not move the active slice forward waits, however useful it is.

Status words: **ACTIVE**, **NEXT**, **PLANNED**, **DONE**, **LATER**.

## Platform is infrastructure only

Platform administration holds what only GildOps as the operator can do: carrier and other provider accounts and keys, creating a business's calling account, the list of features the application can switch on and enforcing what a business has bought. What providers charge GildOps belongs to GildOps' Finance (ADR-057).

Everything GildOps does as a business happens in its own organization's workspaces, the same ones a customer uses: what it sells and for how much in Finance, its customers and deals in CRM, its subscriptions and invoices in Finance, its website in Studio (ADR-051).

When a slice needs a selling capability that the workspaces lack, the capability is built in the workspace. It is not added to Platform.

## First product: the Dialer

The Dialer is the first product: business calls made and taken in the browser, a call list, call outcomes, history and recordings. Canada is the first market.

It is sold as its own plan. A business that buys only the Dialer sees only what the Dialer needs.

NextFund (`examples/Next-Fund`) is the reference customer. It is a working calling portal built for one business. It shows what a calling team needs day to day. It is a source of requirements, never of code, and nothing specific to NextFund becomes platform behaviour.

## Slice 1: One real call

Status: **PLANNED** — hosted/provider acceptance remains outstanding; the Administration sequence above is active.

GildOps' own organization makes and receives real calls on a Canadian number through the hosted application.

Done when all of these are true in the hosted application:

1. A GildOps telephony account is saved and verified in Platform.
2. GildOps' own organization has its own calling account, created from Platform with no manual steps in the carrier's console other than buying the number.
3. One Canadian number is registered to the organization.
4. A member places a call from the Dialer to a mobile phone, and the two people hear each other.
5. A call to the number rings in the browser and can be answered.
6. Hold, mute, transfer and ending a call work on a real call.
7. A recorded call can be played back by a person allowed to.
8. The call record shows the right status and length after the call ends.
9. The call appears in usage with its minutes and what the carrier charged GildOps.
10. An unanswered call follows the organization's chosen fallback.

Whatever fails is fixed inside this slice. The measured cost per minute and per number is written down for slice 3.

## Slice 2: Platform reads as infrastructure

Status: **NEXT**

Platform administration looks and behaves like the rest of the application, and shows only infrastructure.

Done when:

1. Platform uses the same workspace layout, navigation and shared components as the application workspaces.
2. Each thing has one name. The menu, the breadcrumbs and the address agree (for example Providers, not Vendors in one place and Providers in another).
3. The menu lists only platform administration. Developer → Connectors owns connector registrations (ADR-062); provider infrastructure and tenant Connections remain separately authorized concepts (`docs/integrations.md`).
4. Every Platform screen meets the UI rules in `AGENTS.md`: no small uppercase labels above headings, no descriptions under headings, no database words such as `api_key` shown to the operator.
5. A failure says what is wrong and what to do. A missing setting is named, not reported as "not found".
6. Administration has no financial destinations. Plans, prices, subscriptions, supplier costs and economics use the existing Finance owners (ADR-057).

## Slice 3: The Dialer as a defined product

Status: **PLANNED**

One definition of the Dialer that the catalogue, the plan, the price and the website all read.

Done when:

1. The catalogue marks each Dialer feature as it really is after slice 1.
2. The Dialer plan is an item GildOps sells from its own organization's Finance: its name, what it includes (calling users, numbers, minutes) and its monthly price in Canadian dollars. Platform holds only which features that item switches on.
3. The price is set from the costs measured in slice 1. What the carrier charges GildOps stays in GildOps' Finance.
4. A business on only the Dialer plan sees the Dialer, contacts, call history and its settings, and nothing it has not bought.
5. The website's Dialer availability and price come from the catalogue and the plan, not from a separate file.
6. Plans that have not been proven the same way are taken off sale. They are kept, not deleted.

## Slice 4: Sell and deliver without engineering

Status: **PLANNED**

A second business goes from enquiry to making calls with no code changes, no database edits and no work in the carrier's console.

Done when:

1. A consultation request becomes a contact in GildOps' CRM, and a business that chooses a plan on Pricing becomes one when it is founded.
2. An accepted deal creates the customer's business with the Dialer plan from one action.
3. The business gets its calling account and a number from inside GildOps, including searching for and buying the number.
4. The owner is invited, signs in and lands in the Dialer.
5. The business pays GildOps monthly through a subscription that GildOps holds in its own organization's Finance, beside its other customers and invoices. Finance gains recurring subscriptions in this slice, for every business to use. The buying business sees its plan and usage under Settings.
6. The whole path is rehearsed with a test business, then used for NextFund.

## Slice 5: GildOps runs on GildOps

Status: **PLANNED**

GildOps' own organization is set up as a real business: brand, price book, leads and pipeline, invoices, its business number on the Dialer, and support requests.

The public website is reworked in this slice, once there is a real product to present. Its colours come from the organization's brand, and its product facts from the catalogue.

## Slice 6: Ready for paying customers

Status: **PLANNED**

Before the first customer depends on GildOps:

1. Changes are tried against a separate test database, not the live one.
2. A backup has been restored once to prove it works.
3. Failed calls and failed carrier callbacks raise an alert.
4. There is a written way to roll a release back.

## Developer backlog (ADR-062)

Developer engineers the platform; it is a section of Administration, behind `platform.developer`.
The order below is the sequence for later Developer slices. Each item is an application operation
first, so a person, an Agent tool and an automation call the same thing, and a page second. Every
item is read-only unless it says otherwise; a mutating item needs its own permission, the
environment it may change, validation and an audit record. No item gives the browser or an Agent a
database connection, machine credential, environment secret, shell or repository write.

| Order | Capability | What exists today | What is needed |
| --- | --- | --- | --- |
| 1 | Technical product and capability registry | **Done (ADR-062).** Products, Modules, Features, runtime mappings, Legacy line items and Meters under Developer; edits checked in the database | Runtime mappings are read-only and maintained in migrations; feature dependencies and new Products, Modules or Features have no operation and are added by migration |
| 2 | Connector and adapter registry | **Done (ADR-062).** Connectors, apps, app features, logos; adapter and OAuth client readiness read from the API | A read operation listing each adapter the API implements with its contract version, so the registry stops inferring it per connector |
| 3 | Bounded read tools for Agents | ADR-060's tool registry and dispatch (`app/ai/platform_operations.py`) already run provider checks under the caller's own authority | Register the registry reads (1, 2) as Agent tools behind `platform.developer`, with the same admission at execution |
| 4 | Application services and dependencies | Module ownership is documented (`docs/architecture.md`); the workflow registry lists scheduled work and callbacks on Reliability → Workflows, and a test fails when a served route is missing | A generated, read-only inventory of application services, their callers and the providers each reaches, built at deploy time rather than read from source at run time |
| 5 | Database schema, relationships and migrations | Generated types (`lib/db/database.types.ts`) and the migration files; no runtime view | A read-only operation returning table, column, relationship, policy and applied-migration metadata from the catalog through a dedicated low-privilege role; never row data, never a connection string |
| 6 | API endpoints and contracts | Routes exist in `apps/api` and `apps/web/app`; no catalogue | A generated contract listing (path, method, authority required) published with each build |
| 7 | Runtime and deployment information | Deployment is documented (`docs/deployment.md`); no in-product view | Read-only build and deployment facts (version, commit, migration head, configured providers by name only), with no secret values |
| 8 | Logs and execution traces | Operational failures, provider check evidence (`provider.account_checked`) and Agent tool traces are stored | One read operation over existing failure, event and trace records with redaction and time bounds; raw platform logs stay in the hosting provider |
| 9 | Testing and verification | `test-manifest.json` and `scripts/test.mjs`; results exist only in CI and local runs | Read-only display of the latest recorded CI results per category; running suites stays in CI |
| 10 | Agent tools, execution contracts and evaluations | AI workspace Tools, Interactions and Evaluations exist per organization; platform tools are registered in code | A Developer view of every registered tool, its contract and its required authority, and evaluation results for platform tools |

Not in scope for any item above without a separate decision: a database row editor, a browser IDE, a
deployment manager, shell access, or a developer console that runs arbitrary code.

## Documentation and Knowledge (ADR-069)

Phase 1 is built and verified locally: Help articles as validated files with categories, search and permission-gated Open actions, and organization Knowledge articles with drafts, immutable published revisions, history, restore, archive, search and three permissions. It ships with migration `20261221100000` and needs hosted migration and acceptance. It does not change the slice order above. Help linked from the pages it describes (2.1) is built locally. The later phases are sequenced in Phase 2 below; localized articles, file ingestion and organization export are not yet sequenced.

## Phase 2: Finance commercial reliability, then Knowledge and the Agent

Owner-approved order (2026-12-22). Finance's commercial enforcement and pricing come first, then the Library and the Agent. Each item is its own work order, and nothing in it is available until it is built. A critical privacy or commercial defect may be fixed ahead of its place in this order.

| Order | Work | Status |
| --- | --- | --- |
| 2.1.3 | Plan-aware invoicing and manual payment availability | DONE locally — needs hosted migration and acceptance |
| 2.1.4 | Remaining Finance commercial enforcement and pricing calculation reliability | DONE locally — needs hosted migration and acceptance |
| 2.1.5 | Finance presentation, commercial access, dashboard consistency and financial planning UI | DONE locally — needs hosted migration and acceptance |
| 2.1.6A | Saved Product pricing scenarios with immutable revisions (ADR-073) | DONE locally — needs hosted migration and acceptance |
| 2.1.6B | Offering Builder: catalog items and planning components priced together, with usage, optional components and saved revisions (ADR-074) | DONE locally — needs hosted migration and acceptance |
| 2.1.6C | Supplier costs, rate coverage and alternatives | DONE — `20261227090000` is applied; needs hosted acceptance |
| 2.1.6D | Commercial positioning, market assumptions and niche comparison | Taken into 2.1.7, step 2 |
| 2.1.7 | Forecast: one set of assumptions followed for twelve months (ADR-077). Step 1, typed assumptions with saved revisions; step 2, research that suggests assumptions with sources, and two forecasts side by side (takes in 2.1.6D); step 3, recorded figures beside each assumption (takes in 2.1.10's actual versus forecast); step 4, starting work from a forecast | Step 1 DONE locally — needs hosted migration `20261227130000` and acceptance; the rest PLANNED |
| 2.1.8 | Commercial enforcement across Booking, Portals, Automations and related operations. Automations and public Booking (Phase W2, ADR-078); portals, the card payments they take, unattended agents and the billing environment (Phase W3, ADR-079); built-in workflows and run evidence (ADR-080). The open Finance and Work items stay in `docs/journeys.md` | DONE locally — `20261227140000`, `20261228100000` and `20261228110000` need hosted migration, their preflights, a declared billing environment and acceptance |
| 2.1.9 | Commercial catalogue alignment, subscription lifecycle, cancellation and service continuity | PLANNED |
| 2.1.10 | Market segmentation, commercial positioning, acquisition economics and actual versus forecast | PLANNED — actual versus forecast is 2.1.7, step 3 |
| 2.2 | Library access boundaries, spaces and privacy | PLANNED |
| 2.3 | Unified Agent context and product Help discovery | PLANNED |
| 2.4 | Authorized record-reading Agent tools | PLANNED |
| 2.5 | Cross-workspace relationships. Slice 1, a lead followed to the sale (ADR-076), was moved ahead of 2.1.7 by the owner | Slice 1 DONE — `20261227110000` is applied; needs hosted acceptance; the rest PLANNED |
| 2.6 | Approved Knowledge retrieval and citations | PLANNED |
| 2.7 | Studio documentation editing and publication | PLANNED |
| 2.8 | Public documentation and customer Help centers | PLANNED |

How forecasting builds on 2.1.5 (ADR-072): Planning holds single-unit estimates and the Package simulator one month at a plan's usage; neither projects time. 2.1.6A keeps Product pricing estimates as saved scenarios with immutable revisions (ADR-073); 2.1.6B adds offerings as their own records (ADR-074), one month at expected usage with one-time amounts apart, each component independent. 2.1.7 follows typed assumptions for twelve months, read as monthly equivalents (ADR-077), so it is useful before there is history; its third step sets recorded figures beside each assumption. Estimates, forecasts and recorded results stay distinguishable on every surface.

## Later

These wait until the slices above are done, and each starts as its own slice:

- AI receptionist. It builds on the Dialer's numbers and routing.
- Billing for usage above a plan's allowance.
- Voicemail and SMS.
- An audit of every screen against `docs/ui-system.md`.
- Deeper Marketing and Support workspaces.
- A desktop application.

## Obligations that still stand

These were identified earlier and are not cancelled by the new order. Each must be met before the capability it concerns is sold.

- An automation that changes business records calls the same operation a person would, not a private copy. Met for creating, moving and scheduling Work (ADR-078); every new action owes the same.
- AI tools and actions are declared in one list that agrees on what is allowed, what is included in the plan and what needs approval.
- An approved AI action leaves a link from the request to the change it made.
- Public booking never sends a visitor another customer's address or schedule to work out a free time.
- GildOps' own organization gets no exemption from plans, permissions or usage.
- No customer shares another customer's carrier account.

## What does not belong here

Individual tasks, routes, migrations, bugs and histories of finished work.
