# GildOps Testing & Verification

## Which local database a check may use

The `infra` stack (`pnpm db:start`, ports 54321/54322) is the working development database. Its accounts and demo data are what a person signs in with, so verification must not wipe it.

- `pnpm db:reset` rebuilds `infra` **and reseeds it with the demo** (`apps/web/scripts/demo/run.ts`). Run it only when a person asks for their local data to be rebuilt, never as a verification step.
- Automated database-backed tests (database integration, database architecture and the browser suites) never use `infra`. They run only on a stack the run declares disposable (`GOLD_TEST_STACK=disposable`), with its own project ID and ports: normally `gold_test_db` or `gold_test_browser` through `pnpm env:run` (see "Test environments" below). `pnpm demo` remains a development command and may seed `infra` when a person asks.
- The target is resolved once per run by `apps/web/tests/support/test-stack.ts`, before any connection. Vitest's setup asks it for every file the manifest classifies as `requires: database` (and for any file the manifest does not list); other files get no stack at all. The browser guard asks it when the Playwright config loads. It accepts the whole stack from the run's own environment, or from a `.env.test` that itself says `GOLD_TEST_STACK=disposable`. It refuses a run that names nothing, a local stack not declared disposable, a partly named stack, a `DATABASE_URL` or `NEXT_PUBLIC_SUPABASE_URL` that disagrees with the target, a hosted address, and the working stack's API, database or mail port from `supabase/config.toml`, even when declared. CI is the one exception to the last rule (`CI=true`): its runner starts that project fresh and writes a `.env.test` declaring it disposable. Shared test helpers take the target from `stackValue` and have no default address. A plain `.env.test` written for `infra` is therefore refused, and `pnpm test` or `pnpm check` with no disposable stack named fails its database files without connecting.
- A run aimed at `gold_test_db` or `gold_test_browser` must also hold it: the environment's lock names a token, `pnpm env:run` gives the run that token (`GOLD_TEST_ENV_LOCK`), and the guard refuses any other run, naming who holds it. Two sessions therefore never share a test database during a run.

## Test environments

Three local stacks, each with one job:

| Stack | API / database ports | Use |
| --- | --- | --- |
| `infra` | 54321 / 54322 | The owner's working database. No test uses it, and nothing below starts, migrates or stops it. |
| `gold_test_db` | 54421 / 54422 | Database tests. |
| `gold_test_browser` | 54521 / 54522, test server 3320 | Browser tests and their test server. |

`scripts/test-env.mjs` owns the two test environments (`pnpm env:*`):

- **Configuration.** Each one's project is written under `.artifacts/test-env/<name>/` from `supabase/config.toml`, with its own project ID and ports; a copy that would share a port with `infra` is refused. Studio, analytics and its log collector, Realtime and the edge runtime are off, and Postgres-meta and the image proxy are not started: the app subscribes to no Realtime channel and has no edge functions, and no test reads Studio or the logs. Auth, the REST API, storage and mail stay on.
- **Migrations.** Applied only by the Supabase CLI: `supabase start` on a new volume, `supabase migration up` afterwards and `supabase db reset` for a rebuild. The tool records each applied file's hash and the history the database recorded. Before every use it compares them with the checkout. Newer migrations are applied. A changed applied file, a migration only another branch has, one older than the newest applied, or a history changed outside the tool is refused, with `pnpm env:rebuild <name>` as the way out. Nothing is recorded as applied that the CLI did not apply.
- **Locks.** One holder at a time (`lock.json` names the process, what it runs and since when). `pnpm env:run` holds the environment for the length of its command. A lock whose process has ended is recovered, and the recovery is reported. `--wait <seconds>` waits for a busy environment instead of failing.
- **Test server.** `gold_test_browser`'s server starts once and is reused while it still answers for its token with this stack and no provider secrets. It is a dev server on port 3320 with `GOLD_NEXT_DIST_DIR=build/next-test-browser`, the stack's own URLs and keys, every provider secret named in `apps/web/.env.local` set empty, unanswered local addresses for the API and assistant, and a fresh `E2E_INSTANCE_TOKEN`. Its log is `.artifacts/test-env/gold_test_browser/server.log`.
- **Starting state.** `tests/support/billing-environment.ts` runs once before the database files and before a browser run: it declares that the database bills in the sandbox (ADR-079). Before the database files it also names an operating organization when there is none. A suite about either sets it aside itself.
- **Fixtures.** Browser run folders are kept per environment (`E2E_FIXTURE_ROOT`), so an abandoned run is only ever cleaned against the stack it used. `pnpm env:rebuild` clears them with the database.

```bash
pnpm env:status                      # both environments: running, migrations, holder, test server
pnpm env:up db                       # start (or create) and bring migrations up to date
pnpm env:run db -- <command>         # hold, sync and run, e.g. pnpm env:run db -- pnpm test:db
pnpm env:run browser -- <command>    # the same, and start or reuse the test server
pnpm env:sync db                     # apply new migrations only
pnpm env:rebuild db                  # rebuild from every migration (milestones, refused drift)
pnpm env:types                       # regenerate lib/db/database.types.ts from gold_test_db
pnpm env:server stop                 # stop the browser test server
pnpm env:down db                     # stop, keeping the data
```

When the environment a session needs is busy, wait for it (`--wait`) rather than create another. A temporary additional stack is only for a run that cannot share either, such as a base-revision comparison while the current branch is still under test. Make it by hand as "For a clean database run" describes, with its own project ID and ports, and stop it afterwards.

## Verification levels

**Routine development**, for each edit-and-check loop:

- typecheck and lint for the package touched (`pnpm --filter @gold/web typecheck`, `pnpm --filter @gold/web lint`);
- the unit and component files for the code touched, named directly (`pnpm --filter @gold/web exec vitest run <files>`);
- when tables, functions, policies or migrations are touched, their database files: `pnpm env:run db -- pnpm --filter @gold/web exec vitest run <files>`;
- when screens or journeys are touched, their browser specs: `pnpm env:run browser -- pnpm --filter @gold/web exec playwright test --config tests/browser/configs/isolated.config.ts <specs>`;
- `/ui-review` (Claude Code), or the same rules by hand, for a changed interface.

A routine loop does not rerun whole tiers for an unrelated edit.

**Milestone and release**, before a commit that completes a work order, when a migration lands, and before a release:

- the broad suites: `pnpm env:run db -- pnpm check` (typecheck, lint, every Vitest file, production build, API tests) and `pnpm env:run db -- pnpm test:local`;
- for a migration: `pnpm env:rebuild db` and the base-versus-change comparison of the whole local tier (see "A migration is compared against its base" below);
- the production build and wider browser coverage: the browser configurations for every affected area, on `gold_test_browser`;
- governance: `node scripts/contract-guard.mjs`, the UI copy check, a registered manifest, and the CHANGELOG and decision records the change needs.

Security, migration and contract verification that a change requires is never put off to save time: a migration, a policy, a grant or a security boundary gets its database tests at the routine level and its full comparison at the milestone.

## Purpose

`tests/browser/drawer-refinement.spec.ts` uses the isolated configuration and manifest-owned disposable business. It captures Contact and Invoice inspectors at 320, 390, 768, 1280, 1440, 1720 and 1920px, records actual sidebar/canvas/drawer widths and rows versus cards, and checks phone fullscreen, covered-canvas isolation, footer access after rotation, resize/reset, expansion, Agent coexistence, contextual Activity, Insights, Configure and dark appearance. Captures and `geometry.json` are ignored artifacts under `.artifacts/drawer-refinement/after`. For a pre-change capture against the corresponding pre-change source, `DRAWER_REFINEMENT_PHASE=before` writes a separate `before` set and checks the prior Activity presentation. Browser emulation does not establish real-device or virtual-keyboard acceptance.

### Expense lifecycle acceptance

`tests/integration/database/finance-expenses.test.ts` exercises real expense/category persistence, idempotent submissions, changed-payload retry refusal for postings and reversals, read-only/cross-organization/platform refusal, direct-write denial, corrections and reclassification, complete filtered classification totals, deterministic pagination and feature revocation. It reconciles postings to the unchanged recorded-profitability calculations. `tests/unit/expense-entry.test.ts` covers currency precision and URL validation; `expense-actions.test.ts` checks application permission/confirmation boundaries; `tests/component/expense-dialog.test.tsx` checks review-before-save, refusal/retry and validation. Run TypeScript tests with Vitest and their manifest category rather than forwarding a TypeScript file filter to pytest.

`tests/integration/database/finance-expense-attributions.test.ts` (disposable stack) links each supported kind, refuses duplicates under concurrency, keeps classification totals identical however many records an expense is linked to, leaves Work costs and `invoiced_and_incurred` unchanged, keeps links through reclassification, records removal, retains an attributed contact, refuses another business's records and expenses, applies each target's read permission (including a manager without `customer.read` or `marketing.read`), and refuses direct writes, two targets, no target and a cross-business target. `tests/unit/expense-attributions.test.ts` checks kinds, destinations and read rules; `tests/component/expense-attributions.test.tsx` checks the Related records section and Link record dialog.

`tests/browser/finance-expenses.spec.ts`, under `configs/standalone.config.ts --project expenses`, provisions synthetic organizations/accounts in the declared disposable stack and records them in ignored `.artifacts/finance-expenses/fixtures.json`. It proves desktop and phone entry, inspector/history, correction/reclassification, category create/rename/archive, read-only controls and operator-cost refusal, URL filtering/sorting/paging and inspector return, dirty-close/focus return, and 1440/768/390px light/dark geometry. Dedicated-server identity and loopback guards apply. Captures remain in that ignored directory. This is local application/database evidence, not hosted migration or provider acceptance.

### Administration acceptance

`tests/browser/configs/standalone.config.ts --project administration` uses the verified loopback server and a disposable database
with a configured operating organization. The spec creates and removes its own operator, roles,
membership, provider accounts, Vault values, target organization and disclosure events. It checks
masked-on-load Reveal/Hide, audited and non-cacheable API/RPC disclosure, live permission revocation,
shared disable confirmation, explicit Twilio parent selection, supported generic account settings,
independent organization-provider views, full-access versus provider-only navigation ownership,
nested acquisition tab selection, direct URLs, browser back navigation and reduced-role Dashboards
at 1440, 768 and 390px. It also
compares Administration and CRM sidebar icon alignment, Dashboard icons and row heights in both
expanded and collapsed states, and renders a saved dark/Expressive/compact preference. An account
row's Edit account opens that account's settings drawer, whose Full settings link is the full page. Screenshots stay under ignored
`.artifacts/provider-credential/`. It does not verify live carriers, vendor credentials or Appearance
preference editing. Provider-account authorization and machine-reader grants are separately tested
against PostgreSQL; vendor behavior in the provisioning suites is simulated.

Platform machine delegation (ADR-061) is proved in three places. `provider-machine-delegation.test.ts`
holds the authority to real PostgreSQL: only a current provider operator in the operating organization
delegates; only observational operations; no table or runtime grant to people, anonymous callers or
the scheduler's role; one claim per run; and refusal at claim, execution and recording once the
delegation is revoked or its delegator loses `platform.providers` or operating Membership.
`test_provider_schedules.py` runs scheduled and Run now checks through the same operation with
simulated carrier answers, keeps unavailable apart from problems found, and shows a refused run never
reaching the carrier. `provider-labels.test.ts` keeps stored codes off the screen.

### Shared visual system acceptance

`pnpm --filter @gold/web exec playwright test visual-system.spec.ts --config tests/browser/configs/isolated.config.ts`
uses the verified loopback server and manifest-owned disposable fixtures described below. It
checks Appearance, Home, Contacts, Studio, Website and Branding at desktop/tablet/phone widths
in both schemes, canvas coverage during scrolling, presets, keyboard/pressed states, scoped
overlays, preview accessibility, preference persistence and public isolation. Screenshots stay
under ignored `.artifacts/visual-system/`; `VISUAL_SYSTEM_PHASE=before` captures the baseline.

### Disposable V1.1 browser acceptance

`tests/browser/configs/stabilization.config.ts` runs Contacts identity/affiliations/classification, reviewed CSV duplicates and repeat imports, simulated worksheet removal, existing contact history, legacy CRM redirects, workspace Dashboard navigation, breadcrumbs and responsive shell checks. It uses the manifest-owned isolated setup/teardown, not shared demo organizations. Platform staff journeys require a separate operating-organization fixture and are excluded explicitly.

For a clean database run, `pnpm env:rebuild db` (or `browser`) rebuilds that test environment from every migration (`supabase db reset --workdir`). An additional temporary stack is made by hand: copy `supabase/config.toml`, `supabase/migrations` and `supabase/templates` into an ignored disposable project directory. Choose a unique project ID and unused API/database/mail/shadow ports; do not copy the linked-project metadata. There is no SQL seed and the copied `config.toml` already has `db.seed` turned off. Run `supabase start --workdir <disposable-directory>` to apply the complete migration chain to new volumes; to start over, `supabase db reset --workdir <disposable-directory>` resets only that copy. Never run `pnpm db:reset`, `demo:fresh` or `supabase db reset` without `--workdir` for this verification: those act on the `infra` development database.

`pnpm env:run` does the rest of this paragraph for the two test environments; by hand, for an additional stack: read the disposable project's `supabase status --workdir <disposable-directory> --output json` privately. Set `SUPABASE_URL`, `SUPABASE_DB_URL`, `DATABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_MAIL_URL` from that project's API, database, keys and mail URL, and `GOLD_TEST_STACK=disposable`. Every database-backed Vitest file and every Playwright run resolves its target once (`apps/web/tests/support/test-stack.ts`, described under "Which local database a check may use"), before any connection, and refuses anything but a declared disposable stack named whole. `createFixtureAccount` also checks that its database connection holds the account it just created through the API before it writes anything. Set the web process's `NEXT_PUBLIC_SUPABASE_URL` and public key to the same project. Start a separate app port with `GOLD_NEXT_DIST_DIR` set to a separate build directory under `apps/web/build/` (for example `build/next-<work>`), and set `E2E_BASE_URL` to that app. Then run `pnpm --filter @gold/web exec playwright test --config tests/browser/configs/stabilization.config.ts`. The harness refuses to start (`apps/web/tests/browser/environment-guard.ts`) if any Supabase, database or app URL is not on this machine or a live provider secret is set. Checking the runner is not enough, because a server started normally reads `apps/web/.env.local`, which may point at a hosted project. So start the test server with a random `E2E_INSTANCE_TOKEN` (32+ characters) and give the runner the same value; the harness then calls `/api/e2e/instance` on the target and refuses unless that server answers for the token, reports this run's local `SUPABASE_URL`, and holds no provider secrets. Any other server, including one started normally, answers 404 and is refused. The route never answers in a production build. Keep generated credentials, authentication states and screenshots in ignored artifacts. Database regression tests should use a separate disposable project so global fixture changes cannot affect the browser run.

The ordinary demo setup is not a substitute: its empty-database guard and plan/configuration requirements must both succeed before the default complete browser suite is usable. Some other browser specs obtain `supabase status` from the root project or hard-code mail ports; inspect those targets before running them against a separate stack. A selected-suite pass does not establish complete-suite or live-provider acceptance. Worksheet snapshots in the CRM acceptance test simulate the provider through the authorized local machine functions; they do not exercise Google/Microsoft OAuth or automatic CRM scheduling.

### Studio stabilization acceptance

`tests/browser/studio-website-revisions.spec.ts` runs with `tests/browser/configs/studio.config.ts`: the isolated setup's business is made GildOps' public site for the run and given GildOps' production website history (`tests/browser/studio-fixture.ts`: a migration-published homepage, a legacy Studio draft opened from it, and two newer migration publications); teardown restores platform settings and removes the site rows. Follow the clean database run below, and start the test server with an empty data cache (delete `<GOLD_NEXT_DIST_DIR>/dev/cache`), because GildOps' homepage projection is cached for up to an hour and every run founds a new business. `STUDIO_S1_PHASE=before` captures the baseline under ignored `.artifacts/studio-s1/`. The default checks that live `/`, the revision preview and the Dashboard thumbnail draw the same markup and layout at 1440/768/390, history opens from the Dashboard, the workbench resizes, collapses, maximizes and remembers its layout, nothing overflows, template previews change page and width and close back to the collection, reading creates no revision, and the stale draft cannot be published without confirming before it is discarded and restored. Draft lifecycle rules run in `public-site-drafts.test.ts` on a disposable database.

`tests/browser/studio-website-visual-compositions.spec.ts` runs after it in the same configuration and the same business, serially, with nothing changed in the source between steps. On the homepage, an assembly takes the hero's place and is published (A), changed in shape and motion and published (B); A is restored as a draft while `/` still draws B, its preview draws A, and once published `/` draws A again, compared as authored markup at 1920px. The Dialer page is added as its own page, edited and published alone: `/dialer` draws it with the Dialer's own catalogue actions first, one main heading and no overflow at 390px, and the homepage's compositions are unchanged. Templates: one is saved from the Dialer composition, three pages use version 1, one overrides a material, a second version reaches none of them, Update keeps the override, a detached copy is offered no update and never changes, and a later version leaves the published revision as it was. An export imports as a separate composition with the same document, markup and pixels (the page's own actions set aside), and invalid, unsafe and oversized imports add nothing. The editor is captured at 1440, 1024 and 390 under ignored `.artifacts/studio-compositions/`, with nothing outside the viewport and nothing in Inspector scrolling sideways. The viewport check in the revisions spec waits for each preview frame to attach its content, its fonts and two frames, not for the network to go quiet: on a first visit with an empty cache Chromium never reported the network idle although no request was open, while the preview frame was detached and attached again during hydration.

### Structural UI stabilization acceptance

`tests/browser/studio-home-and-work-types.spec.ts` runs with `tests/browser/configs/isolated.config.ts` on the run's disposable business, following the clean database run below. `UI_STAB_PHASE=before` captures the baseline under ignored `.artifacts/ui-stabilization/before/`. The default captures Studio Home (empty and with a website draft; a draft only, because the teardown may not remove a published revision), Work types (no selection, a type, Booking), Work items with its Configure rail, and the Work and CRM dashboards at 1440, 768 and 390 with no horizontal overflow. It checks Studio Home's single website entry point and absent explanatory sentences, walks Studio → Booking through all four states (switching the booking module on for the disposable business and restoring its address and booking settings), the Work types trail, tabs kept in the address across reload, the phone list-to-type flow, and the rail without a second type switcher.

### UX drift and guided configuration acceptance

`tests/browser/guided-configuration.spec.ts` runs through the existing isolated setup/teardown and verified loopback server. `UX_GUIDED_PHASE=before` captures Schedule, zero-stage Work type settings, New quote without Work, the CRM Add stage dialog and empty relationship stages at 390, 768, 1024 and 1440px. The default verifies those screens, shared calendar focus/date URLs, explicit stage and Work creation, quote continuation to Financials, search/catalog/permission distinctions, CRM discard/focus/ordering/rename/removal, Setup editor/save/return readiness, Live review and reduced roles. A disposable operating-Organization designation proves unchanged tenant Setup and independently permission-gated Platform access; it and temporary staff rows are restored in `finally`. Platform API calls stay on a dedicated loopback endpoint; unreachable readiness is not live provider evidence. Screenshots and recovery checkpoints are ignored artifacts under `.artifacts/ux-guided/`. Existing lifecycle database tests prove that a zero-stage Work type remains an optional gap until an explicit stage is saved, without weakening launch blockers.

### Finance Planning acceptance

`tests/browser/finance-planning.spec.ts` (Playwright acceptance, disposable stack) covers Finance → Planning → Product pricing: the design brief's synthetic example (labor 1,000, suppliers 150, other 100, a documented zero for materials) priced at 30%, 50% and 65% (CA$1,785.72, CA$2,500.00, CA$3,571.43) at 390, 820, 1280, 1440 and 1920 pixels in light and at 390 and 1440 in dark; unknown, zero and invalid input kept explicit; the leave-page dialog; a reduced role and the views `planningViews` offers it; a business with the price book and quoting disabled getting not-found; the retired `/finance/economics/packages` address getting not-found; a non-member refused; and an empty business at a phone width. It also checks the first view: at 1440×900 the whole Strategy comparison, at 1280×800 Price build-up and the suggested price, and Clear level with the toolbar's controls; and the currency and Clear dialogs (Keep editing changes nothing). Nothing is persisted. Screenshots go to the ignored `.artifacts/finance-scenarios/final/planning/` (the 2.1.5 captures in `.artifacts/finance-planning/final/` are kept as they were). `tests/component/product-pricing.test.tsx` covers the acceptance example, the comparison sentence, one selection shared by the bars, the rows, arrow keys and the formula, a target edited or focused leaving the selection alone, unknown versus zero, per-margin validation, same-currency catalog comparison and both confirmation dialogs.

`tests/browser/finance-scenarios.spec.ts` (Playwright acceptance, isolated config) covers saved pricing scenarios (ADR-073) on the run's business:
- acceptance example 2 (Receptionist setup at Balanced, labor CA$100 an hour and CA$250 other) saved at 10 hours and again at 12, then Compare stating +CA$200.00 cost, +CA$400.00 price, +CA$200.00 profit and 0 pp under Revision 1 and Revision 2 headings, and a reload opening the saved revision;
- History opening an older revision only after confirming that unsaved changes are discarded, Revert changes, and browser Back asking first;
- restore copying revision 1 forward as revision 3, a stale save in a second window refused with Open revision 4, and archive with the Archived list;
- more than twenty scenarios (synthetic rows written for the run) found by page and by search, and three revisions of different scenarios, one with a 120-character name and one at CA$319,000,000.00, compared at 1440 and at 390 wide, where the table scrolls inside the dialog and the page does not;
- a `cost.read` member reading without any change control, and a member with `price.manage` and `report.read` but no `cost.read` getting the unsaved calculator, a not-found page for a shared scenario address and no scenario name in the page.

A digest of the catalog, quotes, proposals, invoices, subscriptions and priced lines is unchanged by saving. Screenshots go to the ignored `.artifacts/finance-scenarios/acceptance/scenarios/`.

`tests/support/pricing-calculation-fixtures.ts` holds one set of calculation cases (the CA$1,250 acceptance example, fractional hours, half-up rounding boundaries, JPY and BHD precision, the smallest and largest safe amounts, documented zero costs, and refused input: missing costs, 100% and negative margins, excess precision and unsafe ranges), with figures checked independently. `tests/unit/pricing-scenarios.test.ts` runs them through the TypeScript calculation and `tests/integration/database/pricing-scenarios.test.ts` through `app.pricing_scenario_results` and `save_pricing_scenario`, so the two cannot drift. The database test also holds every right (price and cost, cost only, price only, `report.read`, a bystander, a revoked capability, a suspended member, another organization, a business without a pricing Feature, anonymous), with no rows and no counts for a refused member; saving with figures that were not reviewed or have changed; catalog evidence carried forward after a repricing, rename or archive, and refused from an archived item; and paging over 46 scenarios with equal change times and 520 revisions. `tests/component/pricing-scenarios.test.tsx` covers the workspace: the calculator alone without `cost.read`, Save and Save revision, a failed save keeping the inputs, a conflict, Revert changes, New scenario, History paging and guarded opening, the Compare picker, archive and bring back, the read-only menu and focus returning to Scenario actions after a dialog closes.

`tests/support/offering-calculation-fixtures.ts` holds the offering calculation cases (ADR-074): the Digital Receptionist (US$1,500 one-time, US$222 recurring base and US$80 estimated usage: US$302 projected a month) and with voice added, included usage per unit purchased and shared, a single channel alone, annual prices rounded half up, missing against confirmed-zero costs, optional components, included units per component and half-up usage rounding, and one-time-only offerings, with figures worked out by hand. `tests/unit/pricing-offerings.test.ts` runs them through `calculateOffering` (with voice added and removed, typed input, scenario references and the saved-revision round trip) and `tests/integration/database/pricing-offerings.test.ts` through `app.pricing_offering_results`, with component validation, reviewed-figure, conflict, repeat and immutability checks, catalog and scenario evidence across businesses and currencies, a suggested price imported and then changed, revisions saved before the allowance basis read as shared, and every right. `tests/component/pricing-offerings.test.tsx` covers the workspace with its server actions replaced. `tests/browser/finance-offerings.spec.ts` (isolated config) builds the Digital Receptionist from two catalog items and typed components, adds and removes voice, saves, revises and reopens it from its address and History, and checks phone width; screenshots go to the ignored `.artifacts/finance-offerings/`.

`tests/support/forecast-calculation-fixtures.ts` holds the twelve-month forecast cases (ADR-077), worked out by hand. `tests/unit/pricing-forecasts.test.ts` runs them through `calculateForecast` and `tests/integration/database/pricing-forecasts.test.ts` through `app.pricing_forecast_results`, with every right; the database test needs only Postgres. `tests/component/pricing-forecasts.test.tsx` covers the workspace with its server actions replaced. No browser test covers it yet.

Browser sign-in (`signInWithForm` in `tests/browser/helpers.ts`, used by the isolated setup and the Finance specs) waits for the sign-in answer and its session cookie, not for the next page: on a dev server that page may still be compiling for the first time, which once outlasted the fixed 20-second wait and failed the run before any test. A spec that opens a route nothing has compiled yet asks for it once first and waits for the full answer, so the page's own navigation is not cut off by the compile (`net::ERR_ABORTED`).

`tests/browser/finance-access.spec.ts` (Playwright acceptance, isolated config) gives each disposable business exactly one set of Finance Features through a fixture plan: Expenses, Invoices, Subscriptions, Product pricing (price book) or Package simulator only, both Planning views (the business stands in as the operating organization while it is checked, then the designation is restored), no Finance Feature, and retained invoice history (populated, then left with Invoice history alone). For each, the sidebar's Finance rows, every Finance address, Finance search, Help's Open actions and the Dashboard (with a saved layout naming every widget) agree, and the database answers the same (expense categories need Expenses; issuing needs Invoices). In a populated business a manager and a member without `report.read` are refused exactly the pages their role lacks while the owner opens them, and `finance_dashboard_summary` refuses the member. A Feature refusal and a permission refusal both draw the not-found page, so they are told apart by who is refused and by the database's reason; status codes are not asserted (a streamed not-found page is sent as 200). Screenshots go to `.artifacts/finance-scenarios/final/access/`. No expense is posted: a posted expense is immutable and would stop the run's teardown. `tests/unit/finance-calculations.test.ts` covers the shared primitives: annual normalization with uneven amounts (CA$1,000.01 a year is CA$83.33 a month with CA$0.05 left over; CA$1,000.07 is CA$83.34 with −CA$0.01), cash schedules, one-time fees, rounding directions, margin, conversion and the three strategies. `tests/unit/finance-dashboard-access.test.ts` covers the Dashboard access matrix, the recurring revenue summary and which Planning views a member is offered.

### Home H1 acceptance

`tests/browser/home-cross-workspace.spec.ts` uses `tests/browser/configs/isolated.config.ts`, the verified loopback server and manifest-owned disposable businesses. `H1_PHASE=before` captures the baseline. Empty, CRM-focused, Work-focused, Finance-focused, mixed, reduced-role and partial-source-failure states are captured at 390, 768, 1024, 1440 and 2000 pixels. The source-failure capture temporarily makes the disposable Finance summary RPC fail for one synthetic organization and restores its original definition in `finally`; it changes no persistent or hosted database and adds no schema object. The workflow checks exact Work-to-Dispatch counts/links, Finance inspection, obligation/reporting URL history and reload, signed payment chart labels, Quick actions, Agent/container fit, and browser-local Customize persistence/refusal and refresh. H1 database reconciliation runs on a separate disposable stack and compares Home to the Work operations, CRM tasks/contacts and Finance invoice/summary reads, including exceptions beyond the first five schedule records, the seventh/eighth date boundary, all-day/cross-midnight placement, source prerequisite/activity failures, tenant isolation and reduced roles. Unit checks cover presentation precedence, record identity deduplication and both DST transitions.

### Work W3 Dispatch acceptance

`tests/browser/work-dispatch-and-assignment.spec.ts` runs with `tests/browser/configs/isolated.config.ts`, the dedicated loopback server identity and manifest-owned disposable businesses. `W3_PHASE=before` captures the baseline; the default captures the resulting queue, availability, Map fallback, requirement gaps, real time-off conflict, Schedule Day/Week and focused forms at 390, 768, 1024, 1440 and 2000 pixels. It verifies URL filters, paging/selection/reload/history, the Dashboard Upcoming link/count, unscheduled staffing, advisory checks without writes, refused conflicts retaining input, assignment, schedule/reschedule/clear reflected in Schedule, and permission revocation while a dialog is open. Unit checks cover seven local dates across both DST transitions. Database regressions run on a separate disposable stack. Configured Map tiles and provider delivery require separate evidence.

### Sidebar pointer geometry

`tests/browser/design/sidebar-geometry.spec.ts` runs in the `playwright-design` category against the development-only fixture `/dev/sidebar` (`features/dev/sidebar-fixture.tsx`): the real organization shell over a sample business, with no sign-in, database or provider. `?layout=`, `?density=` and `?scheme=` choose what it draws. For the last row before every workspace break it samples `elementFromPoint` across the row (top, centre, 8/4/2px above the bottom, icon, label, empty space) and records the receiving element, cursor and stack; sweeps a real mouse into the row from above and below, slow and fast; and clicks at a coordinate 2px above its bottom edge. It does this expanded and on the rail at 1280, 1440 and 1720, on the tablet rail and overlay at 768, in the phone Menu at 390, in compact and comfortable density and both schemes, after scrolling the sidebar, while a wide drawer holds the rail collapsed and after it closes (checking the saved sidebar state was not written). It also checks heading names and spacing, the rail's separators, that hover and selection never move a row, keyboard order across groups, the account menu without layout choices, and the other two layouts' rows on the rail. Captures and `hit-tests.json` go to ignored `.artifacts/sidebar-geometry/`. Start the dev server with database and provider variables pointed nowhere (it needs none) and run `pnpm --filter @gold/web exec playwright test sidebar-geometry --config tests/browser/configs/design.config.ts --project desktop`.

### Imported connector checks

`node-contract` runs `apps/api/library/runtime.test.mjs` in the fast tier and is included by `pnpm test:contract`. The API package's `check` runs metadata drift checks and these runtime tests. They verify signed request integrity, expiry, reviewed reads, connector matching, input refusal and secret redaction without contacting a vendor.

`test_resource_sync.py` checks provider paging, deletion markers, stable keys and Graph cursor egress offline. `integration-library-sync.test.ts` checks live local Postgres tenant isolation, machine-only admission, synchronization leases and snapshot reconciliation. These checks do not prove a live OAuth flow, source synchronization, accounting connection or deployment configuration. Authorized vendor sandbox accounts are required for that acceptance evidence.

### Google Calendar write-back acceptance

Local evidence (ADR-065):

- `test_calendar_write_back.py` (offline contract) covers Google's side of every write: the requested scopes, the event id sent on creation, 409 turned into an update, `If-Match` and 412, 404/410, cancellation, which failures are retried, request and response mapping, and credentials kept out of messages.
- `calendar-sync-and-permissions.test.ts` (database integration, disposable stack) covers the permissions and the synchronization rules against real RLS. It checks a limited custom role, revoked permissions, another business, the assistant as acting principal, each mode and conflict policy, echo detection, a repeated page, deletion in Google, retry and backoff, the lease, and that signed-in users cannot reach the machine-only functions.

None of this is live evidence.

Live acceptance needs, and has not yet had:

- a Google OAuth client allowed to request `calendar.events`;
- a Google account with a dedicated test calendar;
- an isolated test business;
- an API running with the OAuth, state and JWT settings in `docs/deployment.md`.

Record each step below as `real provider`, `not tested` or `blocked`:

1. Connect Google in the test business. Confirm that the test calendar appears with its access level, and that nothing synchronizes before a mode is chosen.
2. **Import only.** Make an event in Google, run synchronization, and see it read-only on Calendar under Connected calendars.
3. **Publish only.** Create, move, cancel and make all-day an event in GildOps, and see each change in Google. Edit it in Google and see GildOps' version restored on the next run. Delete it in Google and see it marked deleted in Google.
4. **Two-way.** Edit and cancel in both directions. Change the same event in both places under each conflict policy. Run synchronization twice and confirm that nothing changes the second time.
5. **Failures.** Revoke the app's access in Google and confirm that sends stop with an error. Then reconnect and use Send again. Block the network to Google and confirm retries with increasing delays.
6. **Permissions.** With a second account holding only `calendar.read`, confirm that Calendar is read-only for that person. Confirm that a person with create but not assign cannot assign, and that a person without `calendar.configure` cannot change a calendar's mode.

This document defines the **canonical testing and verification strategy for GildOps**.

It answers:

- Which kinds of tests exist?
- What does each test type prove?
- Which runner and environment does each category use?
- How are tests classified and invoked?
- What belongs in CI?
- When is browser or visual verification required?
- How should security, database, provider and AI behavior be verified?
- What evidence is required before work is called complete?

Testing asks:

> Does this behavior satisfy an expected condition?

Verification asks the broader question:

> Do we have sufficient evidence that the implemented change satisfies the requirement in the real system?

Passing tests are evidence.

They are not automatically proof of correctness.

---

## Source of truth

The machine-readable classification source is:

```text
test-manifest.json
```

It owns:

- test categories;
- runner;
- required environment;
- gate status;
- tier membership;
- classification of each test file.

The test launcher is:

```text
scripts/test.mjs
```

It reads the manifest and invokes the correct runner.

Do not maintain a second hard-coded list of test files in another script.

When a test file is added, moved or reclassified, update `test-manifest.json`.

---

## Testing principles

### Platform authorization regression coverage

`platform-permissions.test.ts` calls privileged functions directly through local PostgREST with
each single-capability staff account, an empty-capability staff account and a non-staff account.
It checks cross-capability refusal, live revocation, null/unknown helper inputs, self-only staff
reads, provider-record isolation, connector-logo RLS, tenant reads, organization-only provisioning
and support, commercial-only package grants, and exact health counts without raw rate access.
`proposal-handoff.test.ts` uses organization-only staff for accepted terms and rejects a direct
handoff without seller Customer authority. `function-surface.test.ts` checks effective PostgreSQL
grants, search paths, internal-core isolation and the absence of membership-only privileged
command/policy checks. The existing `allowances.test.ts` contract retains organization-only support reads while refusing
commercial mutations. Existing provider, webhook, billing and tenant suites remain required.

Before adding the P0 migrations, the inspected local ledger contained all 246 repository versions
through `20261022000078`, with no extra/missing versions; stored SQL matched repository files after
comment/format normalization. The P0 migrations deliberately follow that dependency baseline,
rather than using a wall-clock timestamp that would sort before existing migrations (a historical exception; new migrations follow `docs/data.md`, Migration version numbers).
Local upgrade/test evidence does not establish a hosted baseline or authorize a hosted rollout.

### Provider-sandbox acceptance preparation (Batch F)

The reviewed source baseline is `bbf4f1c`; repeat local checks rather than copying Batch E totals.
Start from a disposable stack (see "For a clean database run"), not `pnpm db:reset` on the `infra` development database. Confirm the Docker database identity and loopback test URLs, then run
`pnpm check` and the isolated Batch A–E Playwright configurations against the local production
build. Database tests and simulated delivery callbacks are local evidence only. Manifest categories
already register the notification database, component, API and browser suites.

Isolated browser runs (`tests/browser/configs/isolated.config.ts`) remove exactly what their manifest records through `tests/browser/isolated-cleanup.ts`: rows whose foreign key does not cascade from the business are found from the catalogue and deleted children-first in one transaction, triggers and foreign keys are never disabled, a record that cannot lawfully be removed (a published website revision) fails the run with the reason, and a final check proves none of the run's businesses, accounts or plans remain. A run killed before its teardown is cleaned by the next run's setup, only once the process that wrote it has exited, and only by a run on the same stack (the manifest records its `supabaseUrl`). A spec that names one of the run's businesses GildOps' operating organization does it through `designateOperatingOrganization` (`tests/support/operating-organization.ts`). Naming it moves every Platform plan's price book item, prices and add-on links into that business, and clearing the designation moves nothing back. So the helper first records the designation and those links in the run's folder, and its restore puts them back exactly, including rows such as usage prices that move with an item. The cleanup restores from that record if the run was killed first. With no record it clears a designation still held by one of the run's businesses and unlinks Platform-plan rows from plan items made inside them. If items moved in from another business carry rows that would be removed with the business, it refuses and removes nothing. `operating-organization-restore.test.ts` (database integration) proves each path. `tests/support/founding.ts` creates a Platform staff account per process that it never removes; isolated specs provision through the run's own owner instead.

| Prepared case | Deterministic authority / remaining provider evidence |
| --- | --- |
| Verified opted-in / unverified | `service-notifications.test.ts`: ordinary local Portal RPC consent versus no consent. A real controlled mailbox is still required for provider acceptance. |
| Consent withdrawal | Database pre-send authorization refusal and Batch E browser journey; final authorization can still race an already in-flight provider call. |
| Sender not ready | Notification database suite refuses dispatch after disabling the identity; provider domain readiness must also be checked externally. |
| Provider unavailable | `test_customer_notifications.py` retry result, tenant-email adapter transport/429/5xx tests, bounded SQL retry. |
| Duplicate invocation | Database claim contention/wrong token and same canonical message retry; provider adapter asserts the Idempotency-Key. This does not itself prove a real provider deduplicated sends. |
| Expired lease | Separate rollback-only local probe must expire a claimed lease, call authorization and finish before reclamation, then reclaim and refuse the old token. Batch E originally tests a wrong token only. Record any mismatch as a release blocker. |
| Superseded review | Notification database suite and browser journey suppress obsolete queued requests. |
| Delivered / bounced | Local canonical event projection and suppression tests; signed ingress/adapter fixtures; actual signed provider events remain gated. |
| Invalid signature | Existing API handler/signature tests reject missing, invalid and stale Svix signatures before database mutation. |
| Unknown provider ID | Existing tenant-email and notification database tests ignore unknown IDs and preserve tenant correlation. Also inspect callback-before-acceptance ordering as an independent gap. |
| Wrong Customer / tenant | Notification database and browser fixtures refuse foreign Portal/engagement identifiers and direct worker access. |

For real-provider acceptance, use the canonical sequence in `docs/deployment.md`, webhook and
evidence contract in `docs/operations.md`, and one approved sandbox tenant. Never install fabricated
delivery-success rows in hosted acceptance. Local tests may simulate provider observations, clearly
labelled. Test results use `real provider`, `simulated provider`, `not tested` or `blocked`.

No sandbox test is enabled by default in the local gate. `pnpm test:provider` with an empty provider
category reports NOT CONFIGURED and must not be counted as provider acceptance. An inaccessible
environment or unapproved mailbox remains an explicit gate, not a reason to use production.

Batch F local evidence (2026-10-15): reset the inspected `supabase_db_infra` Docker database on
loopback port 54322; generated types matched the tracked file. A fresh `pnpm check` exited 0:
317 web files / 3,956 tests, 931 API tests, four Node contracts, typecheck, lint and production build.
Lint retained three existing unused-variable warnings. Targeted notification database/preferences
suites passed 15 tests; targeted notification/tenant-email/handler API suites passed 224 tests.
Rollback-only probes confirmed the notification-specific execution hold, the three worker RPCs,
replacement-token fencing, and the unreclaimed-expiry / early-callback gaps recorded in
`docs/operations.md`. The read-only diagnostics snippet executed locally. These results do not
establish hosted schedule, credentials, domain readiness or delivery. The provider tier reported
NOT CONFIGURED.

The five batch specs (service engagements, Portal composition, disclosures, reviews and
notifications) then each passed one journey against the local production build
and loopback HTTPS fixture: CRM relationships, Portal, disclosures, reviews/Support and
notifications. The notification journey included desktop/tablet/phone controls, consent,
withdrawal and simulated provider evidence. No real email or hosted mutation occurred.

### Managed-service acceptance

Batch E uses `service-notifications.test.ts` for real local consent/RLS, atomic intent, message
idempotency, leased claims, pre-send cancellation, suppression and provider-event ordering.
`test_customer_notifications.py` covers claimed server content, tenant account selection, missing
credentials and last-moment authorization refusal offline. Existing tenant-email webhook/signature
and invitation suites remain the provider regression authority. Simulated callbacks prove local
correlation, never live delivery.

`tests/browser/service-notifications.spec.ts` runs its fixtures with the existing local HTTPS Portal proxy. It exercises mailbox confirmation, unchecked consent, optional
review delivery, provider-fixture acceptance/delivery, retry, withdrawal, another Customer and
1440/768/390px layouts. Tracing is off for this journey so confirmation codes and bearer links
are not recorded in traces. Screenshots remain in ignored test output. Run each batch spec on its own
(`pnpm --filter @gold/web exec playwright test tests/browser/<spec>.spec.ts`) for service/Portal/form/payment/hostname compatibility.

`apps/web/tests/browser/service-engagements.spec.ts` creates its own local accounts and tenant fixtures. It refuses non-loopback database/API URLs. Run `pnpm --filter @gold/web exec playwright test tests/browser/service-engagements.spec.ts` against the local web server; `E2E_BASE_URL` selects its address. The journey covers verified tenant-manager linking, accepted-proposal handoff/retry, Website/AI/Automation references, foreign artifact refusal, historical lifecycle and desktop/tablet/phone keyboard/touch behavior. Configuration status is not evidence of a live AI/provider deployment.

Baseline reconciliation keeps the assertions authoritative: capability mapping includes native adapters and reviewed imported-library metadata; machine grants name the existing sync/library functions explicitly; planned-connector refusal uses a genuinely planned fixture. Provider and Connector may share a vendor key while their foreign keys remain attached to their separate canonical authorities. Palette checks cover grouped public/root selectors and forced appearance scopes without changing theme colors.

### 1. Test behavior, not implementation trivia

Prefer assertions about observable behavior and durable contracts.

Good:

```text
unauthorized member cannot update billing
```

Weak:

```text
helper X was called exactly once
```

unless that call itself is the contract being tested.

---

### 2. Use the lowest reliable test level

Use the cheapest test that can actually prove the requirement.

Examples:

```text
pure calculation
→ unit test

React interaction
→ component test

RLS isolation
→ real database integration test

route/navigation/browser behavior
→ Playwright

provider protocol translation
→ offline contract test

actual provider sandbox behavior
→ provider-contract test
```

Do not use a browser test to prove a pure function.

Do not use a mock to prove real database authorization.

---

### 3. Do not mock the thing being proven

If the requirement is:

> PostgreSQL prevents tenant leakage.

then a mocked database test does not prove it.

If the requirement is:

> Twilio signature verification rejects tampered requests.

then replacing the signature verifier with a stub does not prove it.

Mocks are appropriate around dependencies outside the behavior under test.

---

### 4. Test negative behavior

Security and integrity are not proven by successful paths alone.

For protected behavior, test relevant refusal cases such as:

- wrong Organization;
- missing Membership;
- insufficient capability;
- missing entitlement;
- anonymous actor;
- malformed input;
- duplicate request;
- stale/revoked credential;
- invalid lifecycle transition;
- provider signature failure.

A system is not secure because the intended user can use it.

It is secure only if unintended actors cannot.

---

### 5. Test the invariant directly

If the invariant is:

> One Work Item cannot reserve the same Resource in overlapping time.

test the database/scheduling invariant directly.

Do not only test that the UI hides an unavailable time.

---

### 6. Verification depth follows risk

Increase verification depth with:

- security impact;
- data impact;
- money;
- shared infrastructure;
- migration risk;
- cross-runtime behavior;
- provider interaction;
- blast radius;
- difficulty of rollback.

A label change and a billing migration do not require the same evidence.

---

### 7. Tests should be deterministic

Control unnecessary nondeterminism.

Avoid failures caused by:

- uncontrolled time;
- randomness;
- test ordering;
- arbitrary sleeps;
- live provider latency in ordinary tests;
- shared mutable fixtures.

Where time or randomness matters, inject or control it.

---

### 8. A green build is not UI verification

Type checking, linting and unit tests do not prove:

- visual hierarchy;
- spacing;
- responsive behavior;
- focus;
- browser APIs;
- drawer/sheet geometry;
- clipping/overflow.

User-visible work requires rendered verification appropriate to its risk.

---

## Test taxonomy

### Unit

Category:

```text
unit
python-unit
```

Purpose:

> Verify deterministic behavior in isolation.

Good candidates:

- calculations;
- parsers;
- normalization;
- state transitions;
- domain helpers;
- permission projection;
- scheduling calculations;
- format validation.

Runners:

- Vitest for TypeScript;
- pytest for Python.

External database/provider dependencies should not be required.

---

### Component

Category:

```text
component
python-component
```

Purpose:

> Verify one coherent component/handler/use-case with outer boundaries controlled.

Frontend examples:

- forms;
- keyboard behavior;
- builder interactions;
- view switching;
- validation presentation.

Python examples:

- handler sequencing;
- command behavior;
- provider-operation orchestration with the network/database boundary replaced.

A component test is not a database integration test merely because the product concept is called an “integration.”

---

### Static architecture

Category:

```text
architecture-static
```

Purpose:

> Enforce source, dependency and structural contracts without a database.

Examples:

- forbidden import direction;
- provider SDK absent from domain code;
- one canonical registry;
- public route does not import operator shell;
- source-control boundary;
- AI runtime boundary.

Architecture tests are appropriate for rules that otherwise regress silently during refactors.

Do not encode arbitrary style preferences as architecture tests.

The UI copy check (`scripts/check-ui-copy.mjs`, run by `tests/architecture/static/ui-copy.test.ts`, and on its own as `pnpm check:ui-copy`) is a content-discipline gate approved by the UI copy discipline work order, not a style preference. It enforces the Core rules in `docs/ui-system.md` on operator surfaces: no eyebrow above a heading, no default subtitle (including one written inside an expression), no CardDescription, no info icon on every row, no sentence standing in for a missing value (`{value ?? 'Sentence…'}`, except the default wording of a reason, error or emptiness) and no muted sentence closing a titled panel after its content. Public surfaces are excluded by path; a justified exception carries `ui-copy-allow: <reason>` on the line above it.

---

### Database architecture

Category:

```text
architecture-db
```

Purpose:

> Ask the real local PostgreSQL schema whether structural/security guarantees exist.

Examples:

- required functions exist;
- grants are narrow;
- privileged functions are not executable by `PUBLIC`;
- RLS/role shape;
- schema conformance.

Requires a real local Supabase/Postgres stack.

---

### Database integration

Category:

```text
database-integration
```

Purpose:

> Verify domain/application behavior against real Supabase Auth, PostgreSQL and RLS.

Use this category for requirements involving:

- tenant isolation;
- roles/capabilities;
- transactions;
- constraints;
- scheduling concurrency;
- authoritative domain functions;
- commercial ledgers;
- public/anonymous database doors.

Do not mock RLS when RLS is what you need to prove.

---

### Offline contract

Categories:

```text
offline-contract
python-contract
```

Purpose:

> Verify the protocol shape GildOps depends on without making a live vendor call.

Examples:

- HTTP request shape;
- webhook signature algorithm;
- provider response parsing;
- RPC contract;
- OAuth payload shape;
- adapter error normalization.

The external transport is controlled/replaced.

The translation logic under test is real.

---

### Browser acceptance / E2E

Category:

```text
playwright-acceptance
```

Purpose:

> Verify integrated user journeys in an actual browser against a running app and seeded local stack.

Examples:

```text
sign in
↓
navigate
↓
perform task
↓
database-backed result appears
```

Use E2E strategically for behavior that depends on:

- routing;
- browser rendering;
- authentication continuity;
- responsive shell;
- cross-page journeys;
- real server/database composition.

Do not reproduce every unit or database test in Playwright.

Selection fields are styled controls, not native `<select>` elements, so Playwright's `selectOption` and `option` locators do not apply. Specs use `tests/browser/select-field.ts`: `chooseOption(trigger, choice)` opens the trigger (role `combobox`) and picks the option by its submitted value, its exact label, `{ label }`, `{ value }` or `{ index }`. `selectFieldValue(trigger)` is the hidden input that carries the submitted value, for `toHaveValue`. `optionTexts`, `optionValues` and `selectedLabel` read what is offered and what is shown. An open Select hides the rest of the page from role queries, so find the trigger before opening it. Component tests use the same contract from `tests/support/select-field.ts` (`chooseOption`, `fieldValue`, `fieldInput`, `optionLabels`, `optionValues`).

---

### Smoke

Category:

```text
playwright-smoke
```

Purpose:

> Verify that a running deployment is alive enough to serve real users.

Current smoke proves:

1. the application answers;
2. the login surface renders;
3. a real session can be established;
4. the authenticated shell loads.

Smoke is intentionally broad and shallow.

It is not acceptance coverage.

---

### Visual regression

Category:

```text
playwright-visual
```

Purpose:

> Detect unintended visual change in a deliberately small set of representative canonical surfaces.

The intended set is one representative of each pattern (Workspace Home, collection/board, Organization Settings, authenticated state/not-found, record/detail, Platform control plane) at 1440×900, 1024×800 and 390×844.

**Current state: the committed baselines provide no protection.** Five of the six images under `apps/web/tests/browser/visual/*-snapshots/` are the same capture of the Log in page, all are single Windows captures, and `tests/browser/configs/visual.config.ts` reads baselines from `__screenshots__/`, not from those folders. Until the set is recaptured from a signed-in session and reviewed against the approved design, a visual run is not evidence of anything.

Visual regression is **not** a default correctness gate.

A changed baseline requires human review because design intent may legitimately change.

Do not snapshot every current page and thereby canonize every inconsistency.

---

### Provider contract

Category:

```text
provider-contract
```

Purpose:

> Verify behavior against a real provider sandbox or test account.

Requires sandbox credentials.

This tier is not part of ordinary CI.

As of the current repository contract, the tier exists but no vendor-sandbox tests are classified under it.

Running:

```bash
pnpm test:provider
```

therefore reports that no provider was verified.

Do not treat an empty provider tier as provider verification.

---

## Test tiers

The canonical tiers are:

```text
fast
local
e2e
smoke
visual
provider
```

---

### Fast tier

Command:

```bash
pnpm test:fast
```

Includes:

- TypeScript unit;
- TypeScript component;
- static architecture;
- offline TypeScript contracts;
- Python unit;
- Python component;
- Python contracts.

Requires no local database.

Vitest runs the files the manifest classifies as needing nothing several at a time (a quarter of the processors, no more than free memory allows at 0.75 GiB a worker after keeping 1 GiB back, at most six; `GOLD_TEST_WORKERS` sets the number). Database files, and any file the manifest does not list, then run one at a time (`apps/web/vitest.config.mts`).

The broader fast repository gate is:

```bash
pnpm check:fast
```

which currently performs:

```text
web typecheck
↓
web lint
↓
fast test tier
↓
web production build
```

---

### Local tier

Command:

```bash
pnpm test:local
```

Includes:

- database architecture;
- database integration.

Requires local Supabase/PostgreSQL.

The local stack provides real:

- Auth;
- Postgres;
- RLS;
- RPCs;
- constraints.

---

### Full default repository check

Command:

```bash
pnpm check
```

This runs package checks plus the API test check.

Run it without `GOLD_NEXT_DIST_DIR`, as CI does: the web typecheck validates the route types of the
default `.next` directory. `apps/web/build/` holds separate acceptance builds whose generated route
types are snapshots of an older route tree, so the web TypeScript program excludes it. When an
acceptance server starts there, Next.js adds that directory's type paths to `apps/web/tsconfig.json`;
they have no effect. The browser test environment's fixed directory (`build/next-test-browser`) is listed
there already, so its server leaves the file alone; any other directory's entries are not committed.

Use it before completion when the change has meaningful repository-wide blast radius.

Do not assume `pnpm check` includes Playwright E2E, smoke, visual or live provider testing.

It does not.

---

### E2E tier

Command:

```bash
pnpm test:e2e
```

Requires:

- local Supabase running;
- migrations/seed/demo prepared;
- web app running;
- Playwright Chromium installed.

The standard local setup is described in `docs/development.md`.

---

### Smoke tier

Command:

```bash
pnpm test:smoke
```

Against localhost, the suite may use the demo account.

For local verification with an existing hosted account, fill `SMOKE_EMAIL` and
`SMOKE_PASSWORD` in the ignored `apps/web/.env.local`. The smoke configuration
loads that file quietly without overriding existing process variables. These
credentials are optional verification inputs, never browser-public variables or
deployment configuration. Smoke traces are disabled to avoid capturing real
credentials during sign-in. Do not print credential values or save authenticated
browser state as a repository artifact.

Keep each credential variable exactly once in the file: a later blank duplicate
overrides an earlier populated value when the file is parsed.

Against a deployment, provide:

```text
SMOKE_BASE_URL
SMOKE_EMAIL
SMOKE_PASSWORD
```

A deployment smoke URL must be HTTPS and must not be localhost.

Smoke should remain non-destructive.

---

### Visual tier

Command:

```bash
pnpm test:visual
```

Requires the same local running-app/demo prerequisites as acceptance tests.

Use visual tests to review canonical patterns, not to replace direct visual inspection.

---

### Provider tier

Command:

```bash
pnpm test:provider
```

Requires provider-specific sandbox credentials for any test that actually exists.

Never run provider tests with live production customer credentials as part of ordinary development.

---

## Runner commands

Useful focused commands:

```bash
pnpm test:unit
pnpm test:component
pnpm test:architecture
pnpm test:architecture:db
pnpm test:db
pnpm test:contract
pnpm test:api
```

Web package commands:

```bash
pnpm --filter @gold/web typecheck
pnpm --filter @gold/web lint
pnpm --filter @gold/web build
pnpm --filter @gold/web test
```

Python API tests:

```bash
python -m pytest apps/api/tests -q
```

The exact scripts in `package.json`, `apps/web/package.json`, and `scripts/test.mjs` remain executable authority.

This document explains how to choose them.

---

## CI contract

Current CI separates verification by dependency cost.

### Pull request / push to `main`

Runs:

#### `fast`

- install;
- Python test dependencies;
- typecheck;
- lint;
- fast test tier;
- production web build.

#### `local`

- start local Supabase;
- expose local test environment;
- run real database architecture/integration tier.

#### `contract`

- runs `scripts/contract-guard.mjs` over the pull request (rationale read from its description) or over each pushed commit (rationale read from its message);
- lists every changed path matched by `.github/CODEOWNERS`, the protected contract paths;
- fails when those paths change without a `Contract-Change:` line, when it cites an ADR that does not exist or is not in force, or when tests are removed, skipped or a feature/component is newly mocked without a `Coverage-Change:` line.

The check proves that a rationale was written, not that the change was authorized or correct. Authorization is a person's review.

These jobs are the ordinary merge gate only where GitHub branch protection requires them. Without branch protection every job, including `contract`, reports a failure but blocks nothing; on a direct push to `main` it reports after the commit has landed.

---

### Scheduled / manual E2E

The E2E workflow:

- starts local Supabase;
- seeds/demo-prepares it;
- starts the web app;
- installs Playwright Chromium;
- runs acceptance;
- runs smoke;
- uploads traces/logs on failure.

E2E is slower and therefore not part of the ordinary fast PR gate.

---

### Manual deployment smoke

Manual smoke accepts an explicit deployment URL and smoke account.

It starts no local application and verifies the actual deployment.

---

### Provider sandbox

No provider-sandbox CI job should be enabled until:

- at least one real provider-contract test exists;
- sandbox credentials are safely configured;
- the test has a clear non-production contract.

---

## Test data

Test data is part of the verification.

Fixtures should exercise relevant:

- nullability;
- relationships;
- tenant isolation;
- role differences;
- lifecycle states;
- edge values;
- cross-domain composition.

Do not use only the easiest “owner with everything configured” fixture for authorization work.

---

## Demo data

The demo dataset supports browser journeys and manual exploration.

It is not the canonical domain specification.

A feature that only works for the current demo shape is incomplete.

E2E global setup may add small browser-specific fixtures beyond the core demo where the acceptance suite needs them.

Do not silently grow demo setup into hidden production configuration.

---

## Security verification

Security tests require both positive and negative evidence.

For a protected capability, consider:

```text
authorized actor succeeds
unauthorized actor fails
other tenant fails
anonymous actor fails
state remains unchanged after refusal
```

When the security property is database-enforced, use real database tests.

---

## Database verification

For schema/migration work, verify as applicable:

1. fresh local migration/reset succeeds;
2. schema matches intended structure;
3. generated database types are current;
4. RLS/grants are correct;
5. invalid direct database state is refused;
6. intended domain operation succeeds;
7. cross-tenant access is refused;
8. historical behavior remains stable.

Do not declare a database invariant verified based only on TypeScript mocks.

This is a milestone check. A migration is compared against its base with the whole local tier (`pnpm test:local`: database architecture and database integration), run once on a disposable stack built from the base revision and once with the change, and the two complete lists of failures compared. `pnpm test:db` alone is not that comparison: it leaves out database architecture, where index, grant and capability-enforcement rules live. Rerunning only the files that already failed is not a baseline either: it cannot see a new failure in a file that used to pass, or in a category that was never run. Say which categories a comparison covered, and claim no regression beyond them.

---

## Provider verification

Provider behavior has three distinct levels.

### Offline contract

Proves the contract GildOps believes the provider uses.

No network.

### Sandbox/live-provider contract

Proves the real test provider currently behaves that way.

Network + sandbox credentials.

### Production smoke/observation

Proves the deployed production path is operating.

Use narrow non-destructive checks.

Do not confuse these levels.

---

## Knowledge and Help verification

`knowledge-articles.test.ts` (database integration) runs the Knowledge lifecycle under real row-level security: draft, publish, edit with readers kept on the published revision (including search and the list function), publish again, restore an earlier revision as a draft and publish it as a new revision with history intact, discard, archive and restore; immutable published revisions even for the database owner; stale writes refused for every command, including two saves at the same moment; read-only, permissionless, suspended and removed members refused; isolation from another organization by address and by id; no access for platform staff, signed-out visitors (no grants) or AI agents (no reference from agent tables); and no organization id in any function. `help-catalog.test.ts` and `markdown-document.test.ts` (unit) validate every Help file's header, links and related articles, search ranking and the safe Markdown subset; `help-and-knowledge.test.tsx` (component) covers the Help index and search, the renderer, and the article editor's preview, dirty state, stale-save recovery and Publish visibility. `tests/browser/knowledge-articles.spec.ts` (standalone config, `--project knowledge`) founds its own businesses and runs in a real browser: Help search with its single empty state, an article's trail and the Open action shown only for a feature the business has; an article created, saved and published; draft changes that no response to a read-only member ever carries (checked on every response, with a word the reader never types), and edit, history and new refused to that member; a second published revision, revision one restored and published as revision three; a stale save refused with the typed text kept and Publish refused after it; another business refused by address and by id; and archive and restore.

Contextual Help (ADR-070) is covered in four places. `help-context.test.ts` (unit) checks an article's `pages` header, the keys a page answers to from its resolved location, the fixed order (exact destination, listed pages, workspace, then getting-started only when nothing matched), that only a path inside the business reaches Help, that every page key names a real location, and that each of the fourteen audited destinations has its own article first. `help-panel.test.tsx` (component, server actions mocked) checks lazy loading, the page's groups, search with one empty state, in-panel reading and Back to the same results, the Open action only when granted, Help and Activity replacing each other, focus on Escape and Close, following the page without replacing an article being read, retry, phone fullscreen and a reset for another business. `workspace-shell.test.ts` checks the header order, the one shell supplier and that no page registers Help. `contextual-help.spec.ts` (standalone config, `--project contextual-help`, disposable stack) checks the panel over real pages: Contacts with an inspector, Invoices with a selected invoice and its Open Invoices action (the business holds Finance through a fixture Plan, and its invoice is issued through the ordinary command), the Dialer in Focus with a typed number, an unsaved Knowledge draft, Activity and Agent, a member who reads the Dialer's Help with no way into it, a business whose Plan leaves Finance out reading Invoices Help with no Open action, another business, a phone, and every layout either side of 768, 1280 and 1720px in light and dark. Its number and calling account are local rows; no call is placed.

Commercial entitlement is tested by building each commercial state for real and asking both statements of the rule. `invoice-entitlement.test.ts` (database integration) founds a business per state, makes its records while it holds its founding Billing term, then moves it through `tests/support/plans.ts` (`createFixturePlanGranting` for a Plan that grants named Features, `endFixtureTerm` for a lapsed legacy term, `removeFixturePlans` to leave no Plan behind) or the business's own Settings > Features command: a Plan granting invoicing, a Plan without it, no Plan with Billing paid, no Plan with Billing unpaid, invoicing switched off, and a Plan without invoicing beside an old paid term. It runs the five invoicing commands as a member holding only `invoice.issue` and `payment.record`, never the owner; a refusal must leave invoices, lines, payments, the amount paid and events unchanged. In every state it compares `invoicingAvailable` and the whole Feature set of `organizationResolvedFeatureStates` with `app.feature_available`. A change to how Plans, Add-ons, legacy terms or activation resolve must change both statements together and keep these comparisons (and `callback-dialer-entitlement.test.ts`'s) passing; a disagreement is a defect in one of them, never a reason to compare less.

`finance-feature-entitlement.test.ts` (database integration) does the same for the rest of Finance. It reads every changed function's live body (each must ask its own Feature and none may ask the Billing module), checks the catalog item policies and that settlement is untouched, then runs twelve operations — quoting, delivery type, one-off item insert, update and direct table write, recurring item and price, subscription create, invoice email, expense record and read — as a member holding only the permissions they need. Across a Plan granting everything with lapsed Billing, a Plan granting nothing, no Plan, lapsed Billing alone and a Plan granting nothing beside paid Billing, each operation succeeds or is refused with nothing written; switching each Feature off refuses its operations alone; a reader, a suspended member and another business are refused; and the application path reports each refusal's own message.

`automation-commercial-access.test.ts` (database integration) covers what runs for a business (ADR-078) by looking at the job, message or booking that results. It founds a business per state (Plan only, GildOps Internal, add-on, legacy term paid and ended, no entitlement, Feature or trigger switched off, subscription lapsed and restored) and never writes an `organization_modules` row to make one work; the cases about legacy businesses are the only ones that hold one. It runs all four triggers, withholds queued messages and tool calls, refuses a hand-written event for every trigger, compares the database's service-access answer with the application's in every state, and runs the migration's own hold statement and the preflight's own query over seeded rules. Messages stop at the queue; nothing is sent.

`priced-line-sources.test.ts` (database integration) holds every way a priced line is written to its source: the internal copy function is executable by no API role and no API role may insert a line; pricing by hand copies the catalog amount, and is refused without Quoting (`feature_unavailable`, and `prices.unavailable` from the application), without `work_item.price`, for another business's Work or item, and below a quantity of one, each with nothing written; Work from a catalog item is priced once with Quoting and leaves nothing without it; a booking in a business without Quoting is priced once at the price in force when it was booked, and its guest cannot add another line. `recurring-price-book.test.ts` checks the one-off-items rule on the copy function every priced line goes through, and that adding a recurring item to Work by hand is refused with nothing written. `inbox.test.ts`, `sms-lifecycle.test.ts` and `provider-bindings.test.ts` draw their numbers through `tests/support/phone-numbers.ts`, which keeps drawing until the application's validator accepts the number. Phone assertions in `public-intake.test.ts` and `public-profile.test.ts` expect the canonical E.164 form under the Canada default.

`package-economics-calculation.test.ts` (unit) holds the package simulator's arithmetic on a hand-built context: Expected against Max allowance (350 and 500 minutes at CAD 0.15 are CAD 52.50 and CAD 75.00), recorded and default profile shares, custom quantities, zero allowances, hard limits and blocked overage, standing counts, a storage cost converted from USD (USD 3.00 at 1.40 is CAD 4.20 in the row and the total), a missing or ended exchange rate or supplier rate making the result incomplete, a missing price kept apart from a free one, the margin bands, usage-price precedence, add-ons counted once, hard limits combined as `app.allowance_states` combines them, and the typed-input rules (`299,`, blanks, zero, negatives, precision, unsupported currency, counts). `package-economics.spec.ts` (browser) keeps the three sources distinct, saves a draft with four candidate prices, keeps the chosen price across a usage change and refuses `299,` and `299,abc,499` against their fields with the typed text kept. `package-economics-layout.spec.ts` (browser) checks that assumptions sit beside the results from 1280 pixels and above them below, with no sideways scroll at 390, 820, 1280, 1440 and 1920 in light and dark, and that a business without Package economics gets Planning without the simulator (no switcher, no supplier figures) while the retired `/finance/economics/packages` is not-found; it captures the overview, custom quantities, candidate comparison, usage sensitivity, cost breakdown, calculation, an incomplete scenario, refused input and the phone drawer into the ignored `.artifacts/finance-scenarios/final/packages/`. A published plan has one candidate, so no Candidate prices table is drawn until a second price is chosen. One test removes and restores the Scale plan's own rates to read each cost state the same way in every component: the storage rate missing (CA$54.00 known · 1 missing rate, contribution and margin not stated, a link to record it, no bars), every rate missing, every rate set to zero (Confirmed zero, margin stated) and a price below cost (a loss, with the comparison drawn). A synthetic annual price for the Scale plan (CA$19,990.00, written and removed by the run) checks the annual basis: CA$1,665.83 a month, CA$0.04 left by rounding, all cash in month 1, kept across a reload; another test checks that switching to the simulator and back keeps Product pricing input. It first installs synthetic supplier, storage and margin figures for the Scale plan (`tests/browser/synthetic-supplier-rates.ts`: local stacks only, every row's `source` names it a test figure, and the suite deletes exactly those rows afterwards), so it also states a fully costed result: CA$1,999.00 revenue, CA$59.00 direct costs, CA$1,940.00 contribution, at or above target, and direct costs by usage of CA$29.50, CA$59.00, CA$94.40 and CA$118.00 with CA$1,881.00 contribution at Max allowance. A draft priced in JPY, with no exchange rate, keeps the incomplete case covered. `package-economics.test.ts` (database integration) counts an add-on's allowance and price once for a Plan default, a draft scenario and a business's agreement.

A browser test that depends on the navigation layout sets it for the signed-in account with `useNavigationLayout` (`tests/browser/navigation-layout.ts`, the same per-account override cookie *This browser* writes) and asserts that layout's heading: in *All destinations* a workspace landing is headed with the workspace's name (`Dashboard › Finance`), in *One workspace at a time* it is headed Dashboard (ADR-064 point 11, ADR-049). A control that changes form at hydration is a defect, not a test timing problem: `CurrencyField` and `TimeZoneField` draw the same select before and after hydration, disabled until it can be used, so a test's ordinary wait for an enabled control is the readiness condition (`tests/component/locale-fields.test.tsx`).

## AI verification

The tenant AI workspace has database integration coverage in `ai-workspace.test.ts` for command authorization, cross-Organization denial, immutable versions, stale draft conflicts, deployment version/site validation, unsupported runtime activation, personal evaluations, public knowledge and anonymous-to-staff website handoff. Python loop tests verify request-local tool allowlists; RPC contract checks cover both the source payloads and local Postgres grants/parameters. `tests/browser/ai-workspace.spec.ts` exercises draft creation, publishing, editing, recovery after reload/back navigation, channel configuration, destinations, empty states and responsive UI with the seeded local demo context. A separate journey uses a real published tenant website, temporary local entitlement/domain fixtures and Communications claim/reply/resolve to verify visitor-visible staff follow-up. Fixture mutations refuse non-loopback databases and restore platform domain/temporary entitlement on completion. Inspected screenshots and the scoped visual comparison are in `docs/design/ai/design-qa.md`. Browser evidence does not establish live model, carrier or external-message operation; those require configured sandbox runtime credentials and a controlled channel test. Never record human-reviewed preview verdicts as automated quality scores.

Probabilistic systems require several kinds of evidence.

Use deterministic tests for:

- tool schema;
- authorization;
- structured-output validation;
- provider selection;
- intended-action workflow;
- usage accounting.

Use evaluation sets for model-dependent qualities such as:

- extraction accuracy;
- classification;
- response relevance;
- tool-selection behavior.

AI outputs must still pass deterministic domain/security boundaries.

A “good-looking answer” is not sufficient verification of a tool-enabled action.

---

## UI verification

For meaningful UI work, verify rendered behavior.

At minimum, inspect relevant:

- desktop layout;
- phone layout;
- intermediate/tablet layout when composition changes;
- loading;
- empty;
- error;
- permission/locked state;
- drawer/sheet/dialog behavior;
- focus/keyboard behavior.

See `docs/ui-system.md`.

---

## Accessibility verification

Automated accessibility checks help detect:

- missing labels;
- invalid semantics;
- certain contrast/ARIA problems.

They do not prove:

- sensible keyboard order;
- understandable focus movement;
- meaningful screen-reader content;
- task usability.

Interactive surfaces require manual/browser inspection where those behaviors matter.

---

## Regression tests

When fixing a defect with meaningful recurrence risk:

```text
reproduce
↓
add failing regression test at the correct layer
↓
fix
↓
prove test passes
```

Do not preserve tests for behavior that the product has intentionally removed, where the removal is an approved contract change (`docs/decisions/README.md` → *Contract-change protocol*). An implementation that no longer satisfies a test is not, by itself, that approval.

---

## Test-change discipline

Existing regression expectations are presumed protective. A failing test starts an investigation of the code and the contract before anyone edits the expectation.

- **Removing or weakening an assertion** requires naming the behavior it protected and the approved change that retired it. A material change to established behavior needs an explicitly approved contract change; a passing suite after the edit is not that approval.
- **Equivalence:** a source-string assertion (`toContain` on a file's text) is not equivalent coverage for rendered or behavioral checks. Do not replace one with the other.
- **Mocks:** mocking a newly introduced component must not hide it from a page-level composition test. If a page's composition contract is under test, the new part is rendered or the contract is explicitly updated.
- **Snapshots:** a changed visual baseline is accepted only after comparing it with the approved design, never because the run produced a new image.
- **Shared components:** a change to a shared component is checked against representative consumers of each archetype it serves, not only the page that motivated it.

Two families of tests serve different purposes and are not substitutes:

- **Architectural enforcement** (`architecture-static`, `architecture-db`): dependency direction, registries, ownership boundaries, guards. These keep useful structure; many read source text by design.
- **User-visible behavior** (`component`, `playwright-acceptance`, `playwright-visual`): what a person sees and can do. Only these establish UI behavior.

`scripts/contract-guard.mjs` (CI job `contract`) requires a written `Coverage-Change:` rationale when a change removes or skips test cases or newly mocks a `@/features/` or `@/components/` module, and a `Contract-Change:` rationale when protected paths change. It counts declarations; it cannot judge whether the rationale is true.

---

## Flakiness

A flaky test damages confidence in the whole suite.

Do not normalize flaky reruns as success.

Investigate:

- timing;
- shared state;
- unbounded polling;
- provider/network dependency;
- ordering;
- animation;
- race conditions;
- environment contamination.

Retries may be useful in provider/production contexts, but they must not hide deterministic defects.

---

## Coverage

Code coverage is a signal, not a correctness score.

Do not optimize for percentage alone.

Prioritize coverage of:

- domain invariants;
- security boundaries;
- money;
- scheduling;
- migrations;
- provider translations;
- known failure modes;
- high-fan-out shared UI/architecture.

---

## Performance testing

Performance verification should be introduced where user/system risk justifies it.

Examples:

- large collections;
- scheduling queries;
- heavy report aggregates;
- provider fan-out;
- AI throughput;
- import volume;
- public traffic.

Possible methods:

- benchmark;
- load;
- stress;
- soak;
- query-plan analysis.

Do not manufacture arbitrary performance targets without product/operational requirements.

---

## Verification by change type

### Pure domain helper

Typical evidence:

```text
unit test
+
relevant typecheck
```

### Shared React component

Typical evidence:

```text
component test
+
browser inspection
+
broader visual/navigation regression if high fan-out
```

### Database/RLS change

Typical evidence:

```text
fresh migration/reset
+
database architecture/integration tests
+
generated types
+
negative tenant/security cases
```

### API/provider adapter

Typical evidence:

```text
unit/component
+
offline contract
+
provider sandbox when the real vendor contract itself changed
```

### Auth/security change

Typical evidence:

```text
unit/component
+
real DB/RLS where relevant
+
browser journey
+
negative cases
```

### UI layout/navigation change

Typical evidence:

```text
component/static tests where useful
+
Playwright/browser behavior
+
rendered desktop/tablet/phone inspection
+
visual regression when canonical pattern changes
```

### Deployment/infrastructure change

Typical evidence:

```text
CI
+
deployment
+
smoke
+
runtime observation
+
rollback/rollforward plan
```

---

## Completion evidence

A completion report must separate:

### Implemented

What changed.

### Verified

Exactly what commands or runtime checks were performed.

### Not verified

Anything that could not be executed or inspected.

### Remaining risk

Known limitations relevant to the change.

Do not write:

> Everything verified.

unless every relevant claim actually has evidence.

---

## Verification matrix

For substantial work, map requirements to evidence.

Example:

| Requirement | Evidence |
| --- | --- |
| Member can create customer | domain/database + browser journey |
| Other tenant cannot read customer | database integration negative case |
| Phone layout does not clip controls | rendered phone browser inspection |
| Webhook rejects tampered signature | offline contract test |
| Deployment can sign in | deployed smoke test |

This exposes gaps before completion.

---

## Test-maintenance rules

- test names describe behavior;
- helpers remove mechanical setup, not scenario meaning;
- fixtures remain understandable;
- one behavior may be asserted at several layers only when each layer proves something different;
- do not snapshot huge unstable objects without a reason;
- do not test private implementation details that may change safely;
- keep test environment isolated from production;
- remove stale tests only when the requirement is gone by an approved change (*Test-change discipline*);
- keep `test-manifest.json` synchronized.

---

## Testing anti-patterns

Do not:

- mock the database to prove RLS;
- use browser tests for every pure function;
- claim a build proves runtime behavior;
- treat hidden UI as authorization;
- call a test “integration” because the product feature is an integration;
- run live vendor calls in the default gate;
- update visual snapshots blindly;
- use sleeps instead of observable conditions;
- let test order determine success;
- skip negative security cases;
- treat provider-tier success with zero tests as vendor verification;
- claim UI correctness without rendered inspection.

---

## Definition of verified

A change is **verified** when:

1. its requirements are explicit;
2. each material requirement has appropriate evidence;
3. security/integrity negative cases are tested where relevant;
4. real dependencies are exercised where mocks cannot prove the contract;
5. user-visible behavior is rendered/inspected where appropriate;
6. broader regression is proportional to blast radius;
7. unverified areas are stated plainly.

The goal is not maximum test count.

The goal is **credible evidence**.

Configuration coverage includes real-database tests for a proposal forged into another organization
owned by the same actor, concurrent Apply claims, frozen applying documents, malformed nested shape
data, unavailable feature preflight, feature enablement without an existing override, and Plan-only
booking readiness across disable/re-enable/direct RPC launch. Existing identity, invitation, role,
last-manager, provider, plan and Sales handoff suites exercise the retained owners.

`tests/browser/configuration-onboarding.spec.ts` uses staff provisioning and the signed-in demo owner's session
against loopback Supabase only. Its explicitly labeled local review fixture is edited, saved, applied
and launched through the browser; canonical Work and Organization records verify the result. The
suite captures Settings, setup, proposal and role drawer surfaces at 1440, 768 and 390 pixels and
checks reduced-role controls, search and horizontal containment. Screenshots require rendered visual
inspection in addition to test assertions. Real external OAuth/payment/AI calls remain outside this suite.
Account captures use the personal Settings routes, explicitly reject 404s, and assert profile/password
fields; the invitation capture waits for the newly created invitation to render.

## Global Home verification

The development design gallery has a separate no-fixture browser tier: start the web dev
server and run `pnpm test:design` (optional `E2E_BASE_URL`). `tests/browser/configs/design.config.ts` runs
the manifest-classified `tests/browser/design` tests at 1440, 768 and 390 pixels. It checks all six
preset/scheme scopes, selection, disabled/loading/errors, keyboard tabs, modal focus
restoration, filter/menu portals, the computed keyboard focus outline (2px, no offset, no ring,
the scope's own text colour) on a button, a field and a selection trigger, the styled Select
(portal inside its scope, matching corners, chosen and disabled options, Escape returning
focus, empty choice) and the searchable Combobox (search, Enter, submitted value),
real-browser axe including contrast, overflow and reduced motion. Captures go to ignored Playwright test results and require visual inspection. These
tests are excluded from the seeded acceptance config and cannot run against a production
gallery, which is unavailable. Unit/component checks cover closed token admission, precedence,
legacy defaults and label/error relationships. No database integration is required for these
typed, non-persisted contracts; Slice B must add it with preference storage and publication.

Global Home verification combines `home-projection.test.ts` for local date/DST, normalization, exact-count evidence and deterministic identity/priority semantics; `home-dashboard.test.ts` for canonical local records, exact counts beyond previews, scheduling exceptions, currency separation, actor scope, private Agent approval/failure metadata, restricted RPC access and real source-failure isolation; and `global-home.spec.ts` for owning creation workflows, filters, persistent browser preferences, Agent rail, narrow-container containment and the 16 requested captures. Fixtures require loopback Supabase, use canonical provisioning and domain commands, and simulate carrier ingress only in the local database. Screenshot inspection is required in addition to passing browser assertions. Hosted migrations and live voice, payment and AI providers are outside these local checks.

### Batch C managed-service verification

`service-disclosures.test.ts` exercises real PostgreSQL ownership/RLS, default privacy, closed
draft/Portal validators, attributable immutable releases, stale and concurrent edits/publication,
independent tenant artifact authority, wrong-customer/organization refusal, ended relationships,
unchanged lifecycle copy, module publication/removal, activation/entitlement, session expiry and
invitation revocation. `service-disclosure-editor.test.tsx` covers draft/published preview, explicit confirmation,
read-only controls, lifecycle review and shared List/Cards/Summary presentations with safe text.

`tests/browser/service-disclosures.spec.ts` runs against loopback Supabase and an explicitly
loopback-configured app. Run
`pnpm --filter @gold/web exec playwright test tests/browser/service-disclosures.spec.ts` with
`E2E_BASE_URL` selecting the app. Separate browser contexts exercise seller approval, different
customer and tenant Portal identities, draft isolation, withdrawal, direct RPC denial and Portal
module removal. It captures engagement and Portal surfaces at 1440, 1024 and 390 pixels and checks
keyboard focus return, phone touch gestures and overflow. Inspect screenshots separately; assertions alone are not visual
evidence. Batch A/B and existing publication/payment/hostname regressions remain required. No hosted
migration, provider DNS/TLS, private tenant operation or production delivery is proved by local tests.

Batch C hostname acceptance uses the same loopback TLS fixture described below, with
`E2E_PORTAL_TLS_URL` selecting its listener. Seller and receiving-tenant Portal hostnames, invitations
and browser cookie stores remain independent; a seller context is refused on the tenant hostname.
Run the hostname acceptance against a locally configured production build to verify Secure cookies.

### Customer service review verification

`service-reviews.test.ts` exercises real local PostgreSQL revision/target ownership, operator authority, Portal customer isolation, forced RLS/direct-write denial, immutable decisions/attribution, duplicate release/response refusal, conflicting concurrent finals, supersession/withdrawal, ended relationships, activation/entitlement/module removal and expired/revoked invitations. Change-request tests verify one unassigned normal-priority canonical Support Case, protected original-source reads, no prose duplication in events, independent Support resolution and no tenant artifact/Membership mutation. `service-review-response.test.tsx` covers explicit confirmation, cancellation focus, bounded text, failed submissions and terminal/unavailable states.

`tests/browser/service-reviews.spec.ts` runs using loopback Supabase and the local TLS fixture. It exercises operator review release, Portal approval and change request, CRM/Support follow-up, superseded stale response, customer isolation and revocation, with 1440/1024/390 pixel screenshots, keyboard and touch checks. Fresh local verification uses a disposable stack ("For a clean database run"; not `pnpm db:reset` on the `infra` development database, which now reseeds demo data), generated types and `pnpm check`; browser evidence requires inspecting captures, and does not establish hosted migration or provider readiness.

### Batch B Portal verification

Custom-host browser verification uses a disposable loopback HTTPS reverse proxy so production
`Secure` Portal cookies remain enabled. Start a loopback-configured app, then run
`node apps/web/tests/browser/portal-tls-fixture.mjs` in a second terminal with OpenSSL available.
`E2E_BASE_URL` selects the upstream (default `http://localhost:3140`),
`E2E_PORTAL_TLS_URL` selects the local TLS listener (default `https://localhost:3141`).
`E2E_OPENSSL` and `E2E_OPENSSL_CONFIG` may identify a Windows executable/configuration.
The helper generates a two-day test certificate under ignored `.artifacts/portal-tls`, binds
only loopback, and forwards the actual Host and HTTPS protocol. The isolated Playwright config
maps `*.example.test` to loopback and accepts that test certificate. This is application-origin
evidence, not provider DNS/TLS provisioning. Never use a hosted database for this fixture.

`portal-composition.test.ts` exercises private drafts, immutable attributed releases, review and current entitlement requirements, stale/concurrent saves, restore/unpublish/default compatibility, hidden Form/payment command refusal, managed and provider-verified custom Portal origin binding, revocation and typed deliverable tenant authority. Unit tests validate bounded pages/modules/navigation, template independence and historical normalization; component tests verify review readiness, safe text, page paths/navigation, permitted duplication and truthful availability.

Run `tests/browser/portal-composition.spec.ts` with `pnpm --filter @gold/web exec playwright test tests/browser/portal-composition.spec.ts` against a loopback-configured local app. Its `*.example.test` hostnames need a Chromium host-resolver mapping, which the removed `playwright.batch-b.config.ts` supplied; re-add it before expecting this journey to pass (`E2E_BASE_URL` selects its port). Canonically provisioned local accounts exercise legacy/default transition, review/publication, Work/invoices, exact customer/Form revision attribution, refusal of shape-compatible stale Form revisions, same-context operator/Portal/proposal/public Form sessions, draft isolation, unpublish/restore, custom-origin root/exchange/action/reload, copied-cookie hostname rejection and release/revocation. Browser DNS mapping and local provider-record fixtures prove application behavior, not real DNS/TLS/provider readiness. Inspect 1440×900, 1024×900 and 390×844 screenshots and overflow/focus assertions. Component/database checks additionally preserve full legacy record lists and history paging beyond 50 revisions. Release gate: a fresh disposable stack ("For a clean database run"; never `pnpm db:reset` on the `infra` development database, which now reseeds demo data), `pnpm db:types`, `pnpm check`, followed by selected existing Website/Form/distribution/hostname/proposal/navigation regressions.


Administrative diagnostic coverage: `test_provider_checks.py` exercises the shared human/Agent service, published grants, failures, sanitized results and replay; the original observational comparison cases move there with their API owner. `provider-operational-checks.test.ts` verifies real PostgreSQL operating scope, anonymous/cross-scope refusal, machine-only evidence, identity collisions, revocation and tool-grant configuration with transaction-owned fixtures. `provider-accounts.test.ts` retains canonical binding observation/lifecycle invariants; its web-source secret scan excludes test fixtures, including browser fixtures. Browser acceptance must identify the dedicated loopback instance and use only disposable records. Browser acceptance holds the existing provider-table fixture lock to avoid collisions with database suites. A simulated carrier establishes local workflow behavior, never live provider readiness; external mutations and purchases are excluded.
