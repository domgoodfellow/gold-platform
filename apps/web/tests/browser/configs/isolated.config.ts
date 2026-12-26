import path from 'node:path';
import { defineConfig } from '@playwright/test';
import base, { BROWSER_TESTS, REPO_ROOT } from '../../../playwright.config';

/**
 * The Settings and navigation specs, the CRM form-drawer contract, the responsive shell and workspace configuration discovery run against one disposable
 * business instead of the shared demo ones (`tests/browser/isolated-setup.ts`, removed again by
 * `tests/browser/isolated-teardown.ts`). The tests that
 * need Platform staff stay out: Platform needs GildOps' own operating organization, which a
 * disposable business cannot stand in for, so they remain unverified here.
 */
// `pnpm env:run browser` keeps each test environment's run folders apart (E2E_FIXTURE_ROOT).
process.env.E2E_FIXTURE_DIR ??= path.join(process.env.E2E_FIXTURE_ROOT ?? path.join(REPO_ROOT, '.artifacts'), 'e2e-isolated', String(process.pid));

export default defineConfig({
  ...base,
  globalSetup: path.join(BROWSER_TESTS, 'isolated-setup.ts'),
  globalTeardown: path.join(BROWSER_TESTS, 'isolated-teardown.ts'),
  testMatch: [
    '**/drawer-refinement.spec.ts',
    '**/quote-to-work-delivery.spec.ts', '**/shared-surfaces.spec.ts', '**/visual-system.spec.ts', '**/settings-routes.spec.ts',
    '**/conversations-context.spec.ts', '**/call-list-details.spec.ts', '**/dialer-popout.spec.ts', '**/header-connections.spec.ts',
    '**/communications-empty-states.spec.ts', '**/guided-configuration.spec.ts', '**/finance-planning.spec.ts', '**/finance-scenarios.spec.ts', '**/finance-offerings.spec.ts', '**/finance-access.spec.ts', '**/adaptive-shell.spec.ts',
    '**/breadcrumbs.spec.ts', '**/studio-navigation.spec.ts', '**/crm-form-drawers.spec.ts', '**/responsive-shell.spec.ts',
    '**/crm-configuration.spec.ts', '**/configuration-entry-points.spec.ts', '**/dialog-and-popover-surfaces.spec.ts', '**/page-composition.spec.ts',
    '**/crm-dashboard.spec.ts', '**/crm-home.spec.ts', '**/crm-intake.spec.ts', '**/crm-contact-record-and-stages.spec.ts',
    '**/crm-voice.spec.ts', '**/finance-dashboard-and-quotes.spec.ts', '**/finance-direct-invoice.spec.ts', '**/crm-catalog-proposal.spec.ts',
    '**/invoice-documents.spec.ts', '**/invoice-email.spec.ts', '**/finance-dashboard-charts.spec.ts', '**/finance-structure.spec.ts',
    '**/settings-work-finance-ux.spec.ts', '**/work-dashboard-and-items.spec.ts', '**/work-record-and-type-configuration.spec.ts', '**/work-dispatch-and-assignment.spec.ts',
    '**/home-cross-workspace.spec.ts', '**/composition-baseline.spec.ts', '**/studio-home-and-work-types.spec.ts', '**/personal-setup.spec.ts',
    '**/callback-lifecycle.spec.ts', '**/voice-agents.spec.ts',
  ],
  grepInvert: /GildOps platform staff|Administration breadcrumbs|mobile Platform page location/,
});
