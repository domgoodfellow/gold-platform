# ADR-062 — Developer engineers the platform; Administration operates it

**Date:** 2026-12-05
**Status:** Accepted
**Supersedes:** None
**Extends:** ADR-057 point 8 (where the feature registry is kept inside Administration)
**Superseded by:** None
**Origin:** Owner work order extension, Functional Controls, Registry Ownership & Developer Environment.

## Context

ADR-057 made Finance the only place GildOps' money is managed and left "the feature registry and
the plan switch lists" in Administration under `platform.catalogue`. In practice that one permission
and Administration's "Product Registry" and "Integration Registry" groups mixed four different jobs:

| Concern | Examples | Owner |
| --- | --- | --- |
| Operating GildOps as a business | Plans, prices, add-ons, subscriptions, supplier rates, economics | GildOps' Finance (ADR-057) |
| Operating the platform | Provisioning, organization lifecycle and entitlement, support, providers, reliability, starting templates | Administration |
| Engineering the platform | What Products, Modules and Features exist and how far each is built, runtime mappings, meters, connectors, connector apps and what they support, interface-design tools | Developer |
| Operating a customer organization | A business's own Connections, settings and work | That organization |

The registry pages were titled and grouped like ordinary operating destinations, so a person who
runs businesses saw product engineering beside provisioning, and a permission named "catalogue"
read like Finance's Catalog & Pricing.

The existing code had already anticipated a separate development permission
(`lib/interface-design.ts`: "Change this one value when a dedicated permission exists").

## Decision

1. **Developer is a section of the Administration context, not a new shell.** It is served at
   `/organizations/{goldId}/administration/developer/**`, drawn by the same organization shell,
   listed last in Administration's sidebar as the Developer group, and guarded once by its own
   layout. A separate entered context would duplicate Administration's guard, navigation registry,
   breadcrumbs and Agent context for three pages. Developer becomes its own entered context only when
   it has several real capabilities and a Dashboard of its own; the navigation registry
   (`lib/platform-navigation.ts`) is the only place that move touches.
2. **A separate permission: `platform.developer`.** It reaches the technical registries and
   GildOps' interface-design tools. It grants no organization administration, provider operation or
   Finance access, and none of those grants it. The database decides it again in every registry
   function and policy: catalogue Products, Modules and Features, legacy line-item metadata, meter
   observations, connectors, connector apps, what an app supports, connector usage counts, connector
   logos, unpublished connectors, runtime mappings, and provider services read beside the registry.
3. **`platform.catalogue` keeps what GildOps offers.** What a plan switches on (edited on the plan's
   own Finance record, with Finance's pricing permission as well, per ADR-057 point 3) and starting
   templates stay with `platform.catalogue`, now labelled "Plan switch lists and starting templates".
   Starting templates become their own Administration destination.
4. **Nobody loses access.** Every staff row that held `platform.catalogue` when the change was
   applied also holds `platform.developer`. From then on they are granted separately. A default staff
   row holds every platform permission, as before.
5. **Records stay where they are.** No table, row, plan, price, grant, entitlement, connector or
   Connection is moved, copied or rewritten. Only the pages, the permission each operation checks and
   the navigation change. The retired registry addresses (`administration/catalog/**`,
   `administration/integrations/**`) redirect to the same record under Developer; the Developer guard
   still decides who may open it.
6. **Integration ownership follows the same split.** Developer → Connectors registers connectors and
   apps (technical). Administration → Providers operates GildOps' own provider accounts (platform
   operation). Administration → Organizations → Connections is a read-only support view of one
   business's own Connections, which that business owns (ADR-016). The Connections view links a
   connector to its registry record only for an operator who also holds `platform.developer`.
7. **Developer operations are actor-independent and bounded.** Every Developer capability is an
   application operation that proves its caller's authority itself, so the same operation serves an
   authorized person, an Agent tool or an automation; none exists only as a page. Inspection is
   read-only by default. A mutating Developer operation needs its own explicit authority, the
   environment it may change, validation and an audit record, and inspection, recommendation,
   approval and execution stay separate steps (ADR-060). Seeing technical metadata never grants
   database, shell, repository, deployment or production access, and no privileged database
   connection, machine credential or environment secret reaches the browser or an Agent.

## Consequences

- Administration's sidebar reads Dashboard, Organizations, Starting templates, Infrastructure,
  Reliability, then Developer (Products, Meters, Connectors). Products, Modules and Legacy line items
  are one registry with one view strip.
- A member of staff given only `platform.catalogue` can change plan switch lists and starting
  templates but cannot edit or read the unpublished technical registry; one given only
  `platform.developer` can edit the registry but cannot change what a plan switches on.
- Every Developer server action proves `platform.developer` before writing, in addition to the
  database function's own check.
- Further Developer capabilities (schema and migration inspection, API contracts, runtime and
  deployment state, logs and traces, verification results, Agent tool contracts) are sequenced in
  `docs/roadmap.md`; none is built by this decision.

## Rejected alternatives

- **An independent Developer workspace now.** A second entered context with its own guard,
  navigation and page identity for three pages is the parallel shell the work order excludes.
- **Keeping `platform.catalogue` for everything and relabelling it.** Engineering the registry and
  deciding what plans switch on would remain one grant; the person shaping offers could still rewrite
  implementation state, and the reverse.
- **Moving the registry into Finance.** Finance owns money; implementation state, runtime mappings
  and connectors are not commercial records (ADR-057 rejected the same for plan switch lists).
- **Putting starting templates in Developer.** A template is a setup GildOps offers new owners, saved
  from a live business's record; that is operating the platform.
- **Renaming the `platform.catalogue` key.** It would rewrite every plan and template policy and
  function for no change in authority; the label carries the meaning.

## Enforcement / current owners

- `docs/security.md` (platform permissions), `docs/product.md` (Administration information
  architecture), `docs/surfaces/shell.md` (Administration inventory and navigation),
  `docs/architecture.md`, `docs/integrations.md`, `docs/roadmap.md` (Developer backlog).
- `supabase/migrations/20261205090000_developer_owns_the_technical_registry.sql`.
- Tests: `apps/web/tests/architecture/static/developer-boundary.test.ts`,
  `apps/web/tests/integration/database/platform-permissions.test.ts`,
  `apps/web/tests/unit/shell-projection.test.ts`, `apps/web/tests/architecture/static/adaptive-shell.test.ts`.
