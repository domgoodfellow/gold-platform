# ADR-068 — Sidebar navigation is chosen in Personal Settings; sidebar rows are their own hit area

**Date:** 2026-12-20
**Status:** Accepted (owner work order "Sidebar navigation, pointer interaction and account-menu cleanup", 2026-12-20)
**Supersedes:** ADR-063 point 5, only "the account menu in an organization carries the same *Layout in this browser* choice"; ADR-063 point 9, only "the account menu makes immediate adjustments for this browser only"; ADR-064 point 2, only "the continuous layout is offered as *Layout in this browser* only"
**Superseded by:** ADR-081, in part

## Context

The account menu carried a radio group for the sidebar's layout (*Layout in this browser*, *Use my default* and each layout) above Settings, beside the same choice in Settings › Appearance. Two places for one preference made the person's menu a settings surface. The layout names also described the implementation's arrangements rather than what a person sees.

Separately, on the collapsed icon rail the last row above each workspace break was only partly clickable: approaching it from below, most of the row showed a text cursor and ignored clicks. The cause was the workspace heading. On the rail `SidebarGroupLabel` was hidden only by `opacity-0` and pulled up by `-mt-8`; the continuous layout's heading is shorter than that margin (`h-auto min-h-6`), so the transparent `h2` sat over the bottom 24px of the 36px row above it, in a later, positioned group that paints on top.

## Decision

1. **Personal Settings owns the sidebar's navigation.** Settings › Appearance › *Sidebar navigation* holds *Default navigation* (the account's default, every browser and business) and *This browser* (*Use account default*, or a layout for this browser only). The account menu holds no navigation preference: it opens Settings, as it did. Nothing replaces the removed choice in the sidebar, the context switcher or the header. Administration's Navigation design keeps its Use in this browser.
2. **What the layouts are called.** `contextual` is *One workspace at a time*, `continuous` is *All destinations*, and `unified` keeps *Keep workspaces visible*. Stored values are unchanged.
3. **The default shows what an account draws.** *Default navigation* offers the layouts an account may store and the application default. An account with no stored default shows the application default as chosen (on the preview branch, *All destinations*); choosing it stores no layout (the stored default is cleared), so no stored value and no migration are needed. Resolution order is unchanged: this browser, then the account default, then the application default.
4. **A row's box is its hit area.** Every navigation row is one continuous rectangle that it alone receives: hover, cursor and click agree with what is drawn, with no dead or overlapped band at its top or bottom, in every layout, width, density, scheme and rail state. Hover and the selected style never change a row's geometry. A hidden or decorative element never takes the pointer over a row: on the rail a group's label is visually hidden (`sr-only`, no box) yet still names its group, and a rule with equal space on each side separates the continuous layout's workspaces.
5. **A temporary collapse is not a preference.** Collapsing the sidebar for a wide drawer never writes the sidebar's saved state; closing the last drawer restores the person's own state.

## Consequences

- `features/account/layout-menu.tsx` and `AccountMenu`'s `personal` slot are removed; the account menu keeps identity, Settings (Plan & usage while locked), Help & documentation, Contact GildOps Support and Sign out.
- The first-run personal setup keeps its two storable layouts; the guided setup reopened from Settings is unchanged.
- If ADR-064 is rejected and the application default returns to `contextual`, *Default navigation* offers only the two storable layouts again, with no change of stored data.

## Rejected alternatives

- **Keeping the menu's choice beside Settings.** Two owners for one preference, and the person's menu becomes a settings surface.
- **A new stored value for *All destinations* as an account default.** Needs a migration for what clearing the stored default already gives while it is the application default.
- **Fixing the hit area with `pointer-events: none` or a higher z-index on the rows.** The hidden heading would still occupy and overlap the rows' space; the geometry is corrected at its source instead.

## Enforcement / current owners

- `docs/surfaces/shell.md` → *Navigation layouts*; `docs/ui-system.md` → *Navigation model*; `docs/product.md` → *Workspace navigation*.
- `components/ui/sidebar.tsx` (`SidebarGroupLabel`), `features/shell/org-shell.tsx` (`ContinuousGroupSection`, `OrgSidebar`), `components/navigation/account-menu.tsx`, `features/account/navigation-settings.tsx`, `lib/navigation/layout-preference.ts` (`NAVIGATION_LAYOUT_LABELS`, `DEFAULT_CHOICE_LAYOUTS`, `accountDefaultToSave`).
- `apps/web/tests/browser/design/sidebar-geometry.spec.ts` (pointer hit tests on `/dev/sidebar`), `apps/web/tests/component/navigation-settings.test.tsx`, `apps/web/tests/unit/navigation-preference.test.ts`, `apps/web/tests/component/shell-navigation.test.tsx`, `apps/web/tests/architecture/static/workspace-shell.test.ts`.

Executable schema, tests and source remain authoritative for implementation details. If a later accepted ADR changes this decision, update the canonical document and mark this record superseded.
