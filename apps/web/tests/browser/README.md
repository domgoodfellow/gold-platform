# Browser acceptance harness

`apps/web/tests/browser` contains the small real-browser acceptance suite for product behavior that source/unit/database tests cannot prove.

Its job is:

> Prove that a real user can reach and operate selected durable journeys in a real browser.

It is not a second copy of every Vitest/database assertion.

## Prerequisites

Browser tests run on the `gold_test_browser` test environment, never on `infra` (`docs/testing.md`, "Test environments"). From the repository root:

```bash
pnpm env:run browser -- pnpm --filter @gold/web exec playwright test --config tests/browser/configs/isolated.config.ts <specs>
```

`pnpm env:run browser` starts the environment if needed, applies new migrations, holds it for the run, and starts or reuses its own test server (port 3320, with an instance token and no provider secrets). The Playwright configurations themselves start no web server.

Install Chromium if needed:

```bash
pnpm --filter @gold/web exec playwright install chromium
```

The default configuration (`playwright.config.ts`) expects the seeded demo businesses, which the test environments do not have; the configurations in `configs/` provision their own businesses.

## Run configurations

`apps/web/playwright.config.ts` is the default: the seeded demo with `global-setup.ts`. Runs that need their own setup live in `configs/` and are passed with `--config` from `apps/web`:

| Config | Setup | Runs |
| --- | --- | --- |
| `configs/standalone.config.ts` | none; each spec provisions its own businesses | one named group per run: `--project administration`, `booking`, `contextual-help`, `dialer`, `email`, `expenses`, `invitations`, `knowledge`, `location` or `navigation` |
| `configs/isolated.config.ts` | `isolated-setup.ts` / `isolated-teardown.ts` | Settings, navigation, CRM, Finance, Work and Home specs on one disposable business |
| `configs/composition.config.ts` | isolated setup | `work-composition.spec.ts` |
| `configs/stabilization.config.ts` | isolated setup | CRM acceptance, navigation, breadcrumbs, responsive shell |
| `configs/studio.config.ts` | `studio-setup.ts` / `studio-teardown.ts` | `studio-website-revisions.spec.ts` |
| `configs/appearance.config.ts` | its own account fixtures | `appearance.spec.ts` at three widths |
| `configs/smoke.config.ts`, `configs/visual.config.ts`, `configs/design.config.ts` | see below | `smoke/`, `visual/`, `design/` |

A new account is due the first-run personal setup (ADR-063), which opens over the first business page it reaches. Suites create accounts with `createFixtureAccount` (`fixture-account.ts`), which behaves exactly like `auth.admin.createUser` and settles that setup as skipped, so a suite keeps its own subject. `personal-setup.spec.ts` (isolated config) creates its accounts directly and covers the setup itself: opening over a deep-linked page and keeping its address, *Use defaults* ending it across sessions, *Done* saving only the chosen layout, the visible layout's workspace headings, and the phone.

## Global setup

Personal Appearance has a focused local harness using the same acceptance test category:
`pnpm test:e2e -- --config tests/browser/configs/appearance.config.ts appearance.spec.ts`.
It needs the local database, `.env.test` and a running app, and provisions its own confirmed
account, two organizations and a published test form through the existing fixture/domain paths. Account fixtures are
deleted afterward. Service credentials are used only for test identity setup and cleanup;
appearance reads/writes use the account JWT. The harness checks desktop (1440), tablet (768)
and phone (390), saves/discards/resets, persistence, account/organization boundaries, opposite-OS
themes, scoped feedback, accessibility and Studio/public separation. Screenshots and traces
stay in ignored `.next/appearance-test-results`. Use `E2E_BASE_URL` for a separate built-app port.

`tests/browser/global-setup.ts` prepares the small amount of browser-specific demo state that the general demo does not create.

It uses the real domain/application paths rather than a service-role database shortcut.

Generated browser-auth/context files remain local and gitignored.

The setup refuses non-local targets.

## What belongs in browser acceptance

Use this suite for behavior that depends on:

- route discoverability;
- browser navigation/history;
- real authentication continuity;
- sheets/dialogs/drawers;
- keyboard/focus behavior;
- responsive shell behavior;
- cross-page journeys;
- integrated server/database composition.

Use lower test levels for pure logic, RLS and deterministic domain invariants.

## Smoke and visual are separate

Smoke:

```bash
pnpm test:smoke
```

Visual regression:

```bash
pnpm test:visual
```

These have separate Playwright configurations and purposes.

See `docs/testing.md`.

## Test data

Browser tests use repeatable demo data plus the explicit fixtures required by their journeys.

Do not hard-code production/customer identifiers.

Do not use the acceptance harness against Production as a destructive test suite.

## Maintenance

`communications-operating.spec.ts` provisions a fresh local tenant and captures empty/populated desktop, 768/390px, Inbox split/mobile, Calls, Numbers and configuration. It verifies exact bounded counts, real search/date controls, persisted read/assignment and call wrap-up, and routing preview/save without losing primary/fallback members. Both Supabase and PostgreSQL targets must be loopback. Telephony/message records are local fixtures; the test never places carrier calls or sends external messages. Run the existing local API and set `GOLD_API_URL` on the web process for wrap-up and routing preview. Screenshots are in the Playwright result directory; the full-page capture temporarily expands the fixed shell only for the screenshot.

`finance-operating.spec.ts` covers price creation/editing, canonical Work quoting, invoice issuance, invalid and partial/final payment entry, currency changes without historical repricing, collection pagination/filter persistence, search, and reduced-role controls. It provisions a fresh local tenant and never charges a live payment method. The journey captures empty/populated Finance, collection, pricing, invoice/payment drawer, and lower-dashboard screenshots at 1440, 768 and 390 pixels in its Playwright result directory. Database tests separately verify signed corrections, timezone boundaries, mixed currencies and tenant/report permissions.

`dialer-popout.spec.ts` covers the separate dialer window, keypad draft, persistence through workspace navigation, phone-width layout, and return when the browser window is closed. It uses the demo owner's session and never places a carrier call.

When a user-visible flow changes intentionally:

1. update the relevant acceptance test if the durable contract changed;
2. do not preserve a stale test merely to keep historical behavior;
3. keep setup mechanical and scenario meaning in the spec;
4. verify failures produce useful Playwright traces/logs.

The source of truth for test classification is `test-manifest.json`.

`support-workspace.spec.ts` provisions a local-only tenant and verifies queue/policy setup, shared Case creation, assignment, priority, escalation, private notes, related Work navigation, resolution, close/reopen and an Inbox-origin Case with its own queue, member and resolution target. Resolving the Case leaves the Conversation open. It checks read-only controls and exact overdue drilldowns, captures empty/populated/detail/drawer/list/board/workbench/configuration/report states at 1440, 768 and 390 pixels, and includes lower-panel captures under `test-results/support/`. Database tests independently prove tenant isolation, typed relationships, direct-write denial, immutable history, individual command authorities, concurrent Case numbers, bounded board previews and SLA snapshot retention. Call-origin availability is checked; live carrier delivery is not exercised.

`work-operating.spec.ts` provisions a local-only tenant, configures types/workflow/resources/opening hours through the UI, creates Work in its drawer, assigns and schedules in Dispatch, checks feasibility and day/week/month consistency, reschedules, rejects an overlap, moves a configured status and checks Resource assignments. It captures empty/populated Work and responsive Dispatch and verifies reduced/read-only roles and tenant boundaries.

## Running against a production build, with the API (reliable, no dev-server compile)

The dev server compiles each route on first visit, which turns the first navigation of a long journey into a timeout. For a trustworthy run:

```bash
pnpm --filter @gold/web build
# the Python runtime, with only the local Supabase keys (no provider credentials)
set -a; . <(grep -E "^(SUPABASE_URL|SUPABASE_ANON_KEY)=" .env.test); set +a
export SUPABASE_PUBLISHABLE_KEY="$SUPABASE_ANON_KEY"; python apps/api/dev.py &
GOLD_API_URL=http://127.0.0.1:8787 pnpm --filter @gold/web exec next start -p 3100 &
E2E_BASE_URL=http://localhost:3100 pnpm --filter @gold/web exec playwright test
```

Journeys that call `apps/api` (call wrap-up, Ask, drafting) need `GOLD_API_URL` and the API process; without them they fail with a server-action error, not a UI one. A run can still hit a transient `fetch failed` / "invalid response from the upstream server" when local Supabase resets a connection under load; rerun the single spec before treating it as a regression.
