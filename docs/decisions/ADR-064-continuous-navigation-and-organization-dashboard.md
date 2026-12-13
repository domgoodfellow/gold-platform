# ADR-064 — Continuous navigation layout and organization Dashboard (preview)

**Date:** 2026-12-12
**Status:** Proposed (owner work orders "Unified Dashboard and Adaptive Application Shell" and its corrections pass, 2026-12-12). Built on the preview branch `preview/unified-dashboard-shell` only; pending the owner's final visual approval.
**Supersedes:** None (while Proposed; see Consequences for what acceptance would amend)
**Superseded by:** None

## Context

ADR-063 offers two presentations of the shell's authorized projection. Both make a person enter a workspace, or open a group, before its pages are visible. The owner asked to evaluate a third presentation: every destination visible at once under plain workspace headings, with the organization's Home serving as one Dashboard that summarizes each workspace, and to evaluate it before choosing whether to keep it.

## Decision

1. **A third presentation of the same projection.** The continuous layout (`continuous`, *Show every destination*) is composed by `continuousNavigation` (`lib/navigation/continuous-layout.ts`) from `projectShell`'s authorized sections. It is not a second catalogue: every row, label, address and order comes from the projection, and it grants nothing.
2. **Preview default.** On the preview branch the application default is `continuous`. A browser override and a saved account default still win, so nobody's saved choice is overwritten. The account default can hold only `contextual` or `unified` (the database's check allows only those), so the continuous layout is offered as *Layout in this browser* only.
3. **Organization Dashboard.** In the continuous layout the organization's landing row is named Dashboard, and Home shows one card per workspace the person has, between Needs attention and the obligations. A card holds that workspace's current figures, what in it needs attention, a warning with its explanation and its most-used pages, all from the reads Home already makes. A figure a card shows is not repeated in the overview row; a figure no card shows stays there. The cards cannot be hidden, so Customize cannot remove a figure.
4. **Administration's landing is named Overview** in this layout, in the sidebar, the breadcrumb and the page heading, because the organization's own row is already Dashboard. This follows ADR-056's naming of Studio's landing.
5. **Contacts preview panel.** In the continuous layout each directory row offers Preview, which opens the contact beside the directory at `?contact=` (the directory's address plus the contact). Back, Escape or the close control return to the directory with focus on that Preview control.
6. **The other layouts are unchanged.** In *Focus on one workspace* and *Keep workspaces visible*, Home, its overview row, Administration's Dashboard and the Contacts directory stay as ADR-063 and the surface specs describe.

7. **Sidebar hierarchy and icons** (refinement work order, 2026-12-13). In the continuous layout each workspace heading is a plain, non-interactive section label in the accent text colour, and the selected row has the accent-mixed selection colour plus an inside edge, so selection never rests on colour alone. Every navigation icon comes from one map (`components/navigation/navigation-icons.ts`), and no two rows a person can see at once share an icon unless they are the same destination.
8. **AI destinations and Knowledge ownership** (refinement work order, 2026-12-13; applies to every layout). AI's navigation is Agents, Where agents answer, Tools, Evaluations and Interactions. Agents, Where agents answer and Tools keep their `organization.manage` and feature gates but are operating destinations, not a Configuration branch; `ai/configuration` is retired. Library owns the list of knowledge sources (Library → Knowledge, with the agents that use each); an agent's own Knowledge section owns assignment, and `ai/knowledge` redirects to Library. Agent activity is renamed Interactions: it is a specialized view (one person's runs, with an execution inspector), not a filter of organization Activity.
9. **Contextual Activity** (refinement work order, 2026-12-13). Organization Activity stays the one global history. A record or business area may open it narrowed to itself; a narrowing only removes rows that already pass the same checks. Agent runs and automation runs are not organization events, so they keep their own views.
10. **Navigation design is an Administration tool** (refinement work order, 2026-12-13). GildOps' layout comparison moves from Studio → Interface design to Administration → Developer → Navigation design (`administration/developer/navigation`), under the same Developer permission, and compares all three layouts at desktop, rail and phone widths; any layout not in use can be set for this browser. `studio/interface/navigation` redirects there only after the same guard. Studio holds no staff tool.

## Consequences

- With every workspace open, an owner's sidebar is about two and a half screens tall at 1440×900. It scrolls on its own and brings the selected row into view on arrival.
- `docs/product.md` and ADR-063 point 2 still name `contextual` as the application default, and ADR-049 gives every workspace a Dashboard row. If this decision is accepted it amends ADR-063 point 2 and, for this layout only, ADR-049, and those records are updated with it. If it is rejected, the preview default goes and the layout either stays as an option or is removed.
- Saving the continuous layout as an account default would need a forward migration widening `account_appearance_preferences.navigation_layout`. None is made while this record is Proposed.

## Rejected alternatives

- **A second navigation catalogue for the flat list.** It would drift from `projectShell` and could show a destination the person may not open.
- **An accordion of workspaces.** That is the unified layout's grouping again; the experiment is to show everything.
- **Hiding the overview row whenever cards are present.** A figure from a workspace with no card would disappear; only figures a card already shows are removed.

## Enforcement / current owners

- `docs/surfaces/shell.md` → *Navigation layouts*; `docs/surfaces/home.md` → *Organization Dashboard (continuous layout, preview)*.
- `lib/navigation/continuous-layout.ts`, `lib/navigation/layout-preference.ts`, `lib/application/home/business-area-summaries.ts`, `features/shell/org-shell.tsx`, `features/home/business-area-card.tsx`, `features/home/home-dashboard.tsx`, `features/administration/landing-title.tsx`, `features/crm/customers/contact-inspector.tsx`, `lib/application/crm/contact-inspector.ts`, `components/navigation/navigation-icons.ts`, `lib/navigation/workspaces.ts` (AI areas), `features/library/knowledge-sources.tsx`, `lib/domain/timeline/timeline.ts` (`parseActivityFilter`), `features/timeline/organization-activity.tsx`, `features/administration/navigation-design/navigation-experiment.tsx`, `lib/interface-design.ts`, `lib/navigation/administration.ts` (`navigation-design`).
- `apps/web/tests/unit/continuous-navigation.test.ts`, `apps/web/tests/component/continuous-navigation.test.tsx`, `apps/web/tests/unit/business-area-summaries.test.ts`, `apps/web/tests/component/business-area-card.test.tsx`, `apps/web/tests/component/home-dashboard-continuous.test.tsx`, `apps/web/tests/component/administration-landing-title.test.tsx`, `apps/web/tests/component/contact-inspector.test.tsx`, `apps/web/tests/unit/navigation-preference.test.ts`, `apps/web/tests/unit/navigation-icons.test.ts`, `apps/web/tests/unit/activity-filter.test.ts`, `apps/web/tests/component/organization-activity.test.tsx`, `apps/web/tests/component/library-knowledge.test.tsx`, `apps/web/tests/integration/database/shared-surfaces-access.test.ts`, `apps/web/tests/component/navigation-experiment.test.tsx`, `apps/web/tests/architecture/static/developer-boundary.test.ts`.

Executable schema, tests and source remain authoritative for implementation details. When the owner accepts or rejects this record, update its status, the canonical documents named above and ADR-063.
