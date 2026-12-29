# ADR-081 — Studio owns how a business looks and what it calls things; Settings keeps facts, access and money

**Date:** 2026-12-28
**Status:** Accepted (owner decisions, 2026-12-28: the settings audit and its two answers)
**Supersedes:** the location decision that placed the public profile in Settings (D3); ADR-063 and ADR-068, only that personal appearance includes a style, shape and background, and the name *Appearance* (now *Display*); ADR-064 point 7, only that a workspace heading is non-interactive, and point 11, only that the organization's Dashboard row is selected while a workspace's Dashboard is open
**Superseded by:** None

## Context

Branding had two addresses drawing one editor, one in Settings and one in Studio. Words & navigation asked for names without showing where they appear, and its order arrows did nothing for CRM. Public profile was in neither Settings' sidebar nor Studio's. Each person could restyle a business's app, so a business had no one look. Changing an email or password meant a form that was always open, with every step and code field showing at once.

## Decision

1. **The line.** What is judged by looking at it is Studio's. Facts, access and money are Settings'.
2. **Studio › App & brand** has three views: Look, Words and Public profile. Each is the only editor of what it holds. The four old addresses redirect, the only redirects in `next.config.ts`; no page file remains at them.
3. **One look per business.** Style, shape and background are the business's alone. A person keeps theme, density and motion, in Settings › Display, with the sidebar's arrangement. The personal columns for the rest are no longer read or written; dropping them is a later migration.
4. **Words rename; they never reorder.** The order of pages is the product's.
5. **Settings' groups** are You, Business, People and System. Invitations is a view of Members.
6. **Sensitive or rare changes open in a dialog** from a row showing what is set: sign-in email, password, public booking address. Ordinary fields stay on the page. A code field appears only when a code is needed.
7. **In *All destinations*, a workspace's heading opens its Dashboard** and carries the selection there. On the rail the group's first glyph does.
8. **A closed sidebar leaves nothing.** On a desktop it lies under the page, which slides over it and back; its contents do not change (owner correction, 2026-12-29: nothing is the default, not the icons). *When the sidebar is closed* is this browser's choice, in every layout: hidden, or its icons.

## Consequences

- `save_business_profile` accepts names for a fixed list of pages, and refused the whole save when an unlisted one (Leads, Pipeline) was renamed. The editor now offers only accepted pages. Widening the list takes a migration, planned with the single Contacts list.
- An account that had saved its own style now sees the business's.

## Rejected alternatives

- **Moving all of Appearance to Studio.** A member without Studio still needs a dark theme, reduced motion and their own sidebar.
- **Removing *All destinations* for lacking Dashboards.** The headings were already there to open them.

## Enforcement / current owners

`docs/product.md`, `docs/surfaces/settings.md`, `docs/surfaces/studio.md`, `docs/surfaces/shell.md`; `settings-configuration-center.test.ts`, `navigation.test.ts`, `business-location.test.ts`, `appearance-editor.test.tsx`, `account-settings.test.tsx`, `continuous-navigation.test.tsx`, `navigation-settings.test.tsx`, `business-profile.test.ts`.
