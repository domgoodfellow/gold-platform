# ADR-075 — Website versions, private links and client websites

**Status:** Accepted
**Date:** 2026-12-26
**Extends:** ADR-032 (publish a whole site revision), ADR-058 (draft base, stale-publish guard, experience rendering)

## Context

Saving wrote over the last save, so history held only what had been published or discarded. Opening an earlier revision was refused until the open draft was thrown away. "Send for review" was a step everyone went through and everyone could finish: one permission edited, submitted and published. A business that builds websites for its customers had one website, its own, and no way to show unfinished work to somebody without an account.

## Decision

1. **Every save is a version.** A save adds a revision and the one before it becomes `saved`: read-only, still openable. A copy nobody saved into is written into instead, and saving what is already saved adds nothing. Opening an earlier version copies it forward as the newest; going back to the live one makes no copy, because with nothing newer the live version is what is edited. Any version can be named. This replaces ADR-058's rule that restoring waits for the open draft to be discarded. Discarding remains in the database for records that have it and is no longer offered.
2. **Review follows permission.** `website.edit` edits, saves, names, previews, shares and sends for review. Publishing stays with `organization.manage`, and takes the newest version whether or not it was sent for review. A person sees Publish or Send for review, never both. The stale-publish guard is unchanged.
3. **A private link shows one version.** Whoever holds it sees the whole website with no account and can approve it or ask for changes. It stays on its version until somebody moves it, so an approval is always about what was seen. Moving it asks again; every answer is kept. A link ends when it is turned off or after 30 days.
4. **A client's website is a website with a customer on it.** A business has one website of its own and at most one for each contact, on the same engine. A client's website carries the client's name, contact details and colour in place of the business's profile and Branding, and **cannot be published from the business's account**: a table check holds that. Everything that serves a published website therefore leaves it out without being told.
5. **It goes live from the client's own account.** Handing over puts one version there as the newest one, keeping what was being worked on. The person must be able to edit both websites. Without the client's approval of that version it asks first.

## Consequences

- History grows by one row for each save that changes something. Nothing prunes it; a list can show only named and live versions.
- Two people saving from the same version leave two versions rather than losing one.
- Form sections do not cross accounts: a version that has one is refused at handover, saying so.
- A handed-over version uses the client's own profile and Branding from then on.

## Rejected alternatives

- Building only inside the client's account: there is nothing to show before they have one, and a prospect may never.
- Publishing a client's website from the business's account: two owners of one public address.
- Giving the link to "the newest version": what somebody approved would change under them.

## Enforcement / current owners

- `docs/public-web.md` (Draft and published state, Restore, Private links, Client websites), `docs/surfaces/studio.md`
- `supabase/migrations/20261226210000_a_website_keeps_every_version.sql`, `20261226220000_client_websites_and_private_links.sql`
- `apps/web/tests/integration/database/public-site-drafts.test.ts`, `client-websites.test.ts`, `apps/web/tests/component/website-workbench.test.tsx`
