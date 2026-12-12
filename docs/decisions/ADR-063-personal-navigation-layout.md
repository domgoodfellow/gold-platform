# ADR-063 — Navigation layout is a personal choice; the workspace heading switches workspace

**Date:** 2026-12-11
**Status:** Accepted (owner work order "Flexible workspace navigation and first sign-in preferences", 2026-12-11)
**Supersedes:** ADR-056 point 6 (the unified layout as a staff-only, permission-gated preview); ADR-056 points 1 and 3, only where they gathered AI's and Automations' tools inside Studio's context (point 8 below); ADR-049, only "the workspace heading is contextual identity, without a link": the heading is now also the workspace switcher; ADR-046 point 2 is no longer the only rendering, as ADR-056 anticipated
**Superseded by:** None

## Context

Moving from CRM to Finance in the default (contextual) layout took Home → Finance: two clicks on desktop and four taps on a phone, with the sidebar changing shape twice (audit 2026-12-10, journey J1, finding NAV-01). ADR-056's unified layout removes that cost, but it was reachable only by GildOps staff, through a cookie the shell honoured only with a platform permission, and a header chip that said a preview was on. Operators work across several workspaces at a desk and on a phone and differ in which arrangement suits them. A new account also had no moment at which to make these choices, and choosing only a density switched on the preset layer's corners and shadows (J10, VIS-01).

## Decision

1. **Two presentations of one projection, chosen by the person.** *Focus on one workspace* (`contextual`) and *Keep workspaces visible* (`unified`, ADR-056 points 1–5) both draw `projectShell`'s authorized sections with the same addresses, labels, order and selected state. Neither widens what anybody may open, so the choice needs no permission.
2. **Resolution order.** This account's override in the current browser → this account's saved default → the application default. The application default is `contextual`, the established layout, for existing and new accounts alike. Responsive rendering applies to whichever wins. The shell resolves it on the server, so the first paint already has it.
3. **Storage.** The account default is `account_appearance_preferences.navigation_layout` (nullable; null is the application default), so it follows the person across organizations while each organization supplies its own permitted workspaces. The browser override is an httpOnly cookie per account (its name carries a digest of the account id), so two people sharing a browser never read each other's; an unknown or stale value counts as absent. Resetting appearance clears only appearance columns.
4. **Direct switching in the focused layout.** The entered context's heading is a menu button naming the context; its menu lists the same workspaces the Home directory lists, and choosing one opens that workspace's Dashboard (ordinary navigation and history). The collapsed rail draws the same control as its glyph with the same accessible name. The phone's page-location menu adds a Workspaces group, separate from the current workspace's pages, inside a workspace. Home, the organization switcher and Settings keep their jobs. The heading is still never a selected page.
5. **One effective setting.** Settings › Appearance › Navigation sets *My default layout* and *Layout in this browser* (with *Use my default*). The account menu in an organization carries the same *Layout in this browser* choice, so the layout can change in place without leaving the open page or record. Studio → Interface design → Navigation keeps its comparison for staff and sets the same browser override; the staff-only cookie, its permission check and the header preview control are removed.
6. **First-run personal setup.** `account_profiles.personal_setup` is `due` only for accounts created after this change (the column defaults to `due` once it exists; existing profiles stay null). While due, a short dialog opens over the page the person arrived at (so a deep link or invitation destination is kept, including one opened before sign-in: docs/security.md, Return after sign-in), never over recovery, the business's own Setup or Administration. It shows both layouts drawn from the person's own projection and the existing appearance controls. *Use defaults* saves nothing and records `skipped`; *Done* saves only what changed and records `completed`; either ends it in every session. Closing it puts it off for the tab. A failed save keeps it open with the selections. Settings reopens it; cancelling keeps every saved choice.
7. **Density is spacing only.** Density changes control height and spacing; only a preset or shape switches on the governed layer (corners, depth, type size). Saving navigation, finishing setup with defaults or changing density alone leaves the effective style unchanged.
8. **One workspace identity in both layouts.** For the same person in the same business, both layouts and the workspace switcher offer the same permitted workspaces, by the same names, in the same order, each opening its own Dashboard; each workspace's pages sit under that workspace and no other. In *Keep workspaces visible*, Automations and AI are groups of their own beneath the six operating groups, before Studio's entry; Studio's context holds Studio's own Overview, Experiences, Interface design (staff) and Settings, and its heading switches to AI or Automations like any other workspace. AI's agent tools stay under AI's Settings, where the focused layout already put them. The layout samples in setup, Settings and Studio's comparison draw this same arrangement.
9. **Who owns what** (owner closeout order, 2026-12-11). Personal Settings (Settings › Appearance) owns the persistent personal preferences: appearance and the navigation default. The account menu makes immediate adjustments for this browser only (*Layout in this browser*). Studio designs and previews; its Apply writes that same browser setting through the same action (`saveNavigationAction`), never a setting of its own. The shell resolves and renders the effective preferences (`readNavigationPreference`, the appearance resolver and VisualScope). The navigation registry and `projectShell` own the workspace hierarchy, destinations and order. Authorization alone decides availability. A presentation change never reorganizes the application. A layout sample is drawn by the real sidebar renderer, inert and non-prefetching (`NavigationSampleScope`), never by a second navigation.

## Consequences

- ADR-046 point 2 and ADR-049's Dashboard child remain the contract of the focused layout; ADR-056 points 1–5, as amended by point 8, remain the contract of the visible layout.
- Existing accounts see no change until they choose: same layout, now with the heading switcher. The old staff cookie `gildops_navigation_layout` is ignored and expires on its own.
- The Studio comparison is still staff-only and guarded; only its Apply action changed owner.
- `platform.developer` no longer decides which navigation anybody sees.

## Rejected alternatives

- **Making the unified layout the default for everybody.** A visible change for every existing operator, and the focused layout suits single-workspace work; both stay supported.
- **A third, separate workspace switcher in the header.** A competing control beside the organization switcher and the location menu.
- **Storing the browser override in localStorage.** The server could not read it, so the sidebar would change shape after load.
- **Inferring a new account from a missing appearance row.** Every existing account without a saved appearance would have been sent through setup after rollout.

## Enforcement / current owners

- `docs/product.md` → Workspace navigation; `docs/ui-system.md` → Navigation model; `docs/surfaces/shell.md` → Navigation layouts; `docs/data.md`; `docs/journeys.md`.
- `lib/navigation/layout-preference.ts`, `lib/route/navigation-layout.ts`, `lib/navigation/workspace-switcher.ts`, `lib/domain/identity/appearance.ts`, `lib/domain/identity/personal-setup.ts`, `features/account/navigation-actions.ts`.
- `apps/web/tests/unit/navigation-preference.test.ts`, `apps/web/tests/unit/unified-navigation.test.ts` (one workspace identity in both layouts), `apps/web/tests/unit/personal-setup.test.ts`, `apps/web/tests/unit/appearance.test.ts`, `apps/web/tests/component/workspace-switcher.test.tsx`, `apps/web/tests/component/personal-setup.test.tsx`, `apps/web/tests/component/navigation-experiment.test.tsx`, `apps/web/tests/architecture/static/navigation.test.ts`, `apps/web/tests/integration/database/personal-navigation.test.ts`.

Executable schema, tests and source remain authoritative for implementation details. If a later accepted ADR changes this decision, update the canonical document and mark this record superseded.
