# ADR-070 — Contextual Help is a header utility, derived from the page's location

**Date:** 2026-12-21
**Status:** Accepted (owner work order "Phase 2.1 — Contextual Help", accepting the Phase 2.0 architecture audit)
**Supersedes:** ADR-069, its *Contextual Help* future boundary only (a page naming its article by id)
**Superseded by:** None
**Amended:** 2026-12-27, by the owner: the header holds only the navigation toggle, the location and Agent, because on a phone its controls left no room for the page's name. Help for this page opens from the account menu instead. Its placement below is history; the panel, its reads and its limits are unchanged.

## Context

Product Help (ADR-069) was reachable only from the account menu, as a full page that replaces the one someone was working on. The page they are on already knows where it is: the one page-location resolver (ADR-047) names each page's owner as registry keys (workspace, destination area, configuration target), and Help articles already name their destination in those same keys. ADR-069 expected pages to name their article by id, which would have meant a second list on every page, kept in step by hand.

The header already has one global utility beside Agent, organization Activity (ADR-053), sharing the secondary panel footprint with page drawers.

## Decision

1. **One header control.** The organization header offers *Help for this page* immediately after Activity and before Agent, at every width, as an icon control with that name and tooltip. No page header offers Help, and Help is not a sidebar destination. Help & documentation and Contact GildOps Support stay in the account menu. Like Activity, it is not offered in Administration or in a locked business's recovery.
2. **Derived, never listed.** An article declares where it is relevant: its `destination` (its Open action and first page) and an optional `pages` list in the same registered keys, `area:<segment>`, `settings:<target>` or, new here, `library:<section>`. The page's keys come from `resolveLocation(...).owner`; a record page or an inspector answers for the destination it belongs to, and a workspace's home area counts as the workspace. Order is fixed: exact destination, listed pages, the owning workspace, then getting-started articles only when nothing else matched. No label, title or address text is ever a relationship key, and no page keeps a list of articles.
3. **One secondary utility at a time.** Activity and Help are one value in the rail provider: opening one replaces the other in the same footprint, and both keep last-opened arbitration with Agent and their existing relationship to page drawers, inspectors and page modes. Help's panel stays mounted after its first open, so a search or an article being read survives Activity or a page drawer taking the footprint.
4. **Reading never moves the page.** The panel lists, searches and reads articles in place; article-to-article links and Back stay in the panel. Leaving (the full article, all of Help, the described feature) is an ordinary link, so the page's unsaved-changes guard and the active-call rules still apply.
5. **Server-derived and lazy.** Nothing loads until Help is first opened. The server takes only the address's path, refuses one outside the current business or in Administration, re-runs the business guard, derives the location itself and serves published product Help only. An Open action is offered only when `helpDestinationHref` and the business's own gate allow it; reading about a feature is never a way into it.
6. **Independent of AI.** Help needs no AI feature, configuration or plan, and returns no AI answers, organization Knowledge or records.

## Consequences

- Covering a page means editing an article's header, not the page. The catalog test refuses unknown, malformed, repeated and destination-repeating `pages` keys, and fails when an article's keys name no page.
- `ResolvedLocation.owner` gains `librarySection`, so Library's sections can be told apart; the Knowledge article's Open action now goes to Library → Knowledge.
- The header gains one icon. On phones, where Team and Connections are hidden, the header holds search, Activity, Help and the menu.
- A page whose destination has no article gets its workspace's articles, then getting-started; such gaps are content work, reported rather than filled with unrelated articles.

## Rejected alternatives

- **A page naming its article ids** (ADR-069's expectation): two lists to keep in step, and a page silently drifting when an article is renamed.
- **Help as a fourth page-support mode:** every page header would need its own trigger and registration, and pages without a header row would have none.
- **A Resources drawer or an overflow menu:** repeats Activity and Configure, or introduces menu grammar the system does not have.
- **Matching by page title or address text:** breaks under the business's own words and with every route change.

## Enforcement / current owners

`lib/help/context.ts` (relevance, pure), `lib/help/article.ts` (header validation), `lib/help/destination.ts` (keys and Open gate), `features/help/panel-actions.ts` (server reads), `features/help/help-panel.tsx` (panel), `components/panels/workspace-right-rail.tsx` (utility state, frame and trigger), `components/headers/workspace-header.tsx` and `features/shell/org-shell.tsx` (placement). Current contracts: `docs/product.md` (Help & documentation), `docs/ui-system.md` (Help), `docs/surfaces/shell.md` (persistent header). Tests: `tests/unit/help-context.test.ts`, `tests/component/help-panel.test.tsx`, `tests/architecture/static/workspace-shell.test.ts` (*contextual Help is one header utility*), `tests/browser/contextual-help.spec.ts`.
