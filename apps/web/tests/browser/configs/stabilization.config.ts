import path from 'node:path';
import { defineConfig } from '@playwright/test';
import base, { BROWSER_TESTS, REPO_ROOT } from '../../../playwright.config';

// `pnpm env:run browser` keeps each test environment's run folders apart (E2E_FIXTURE_ROOT).
process.env.E2E_FIXTURE_DIR ??= path.join(process.env.E2E_FIXTURE_ROOT ?? path.join(REPO_ROOT, '.artifacts'), 'v11-browser-fixtures', String(process.pid));
export default defineConfig({
  ...base,
  use: { ...base.use, actionTimeout: 15_000 },
  globalSetup: path.join(BROWSER_TESTS, 'isolated-setup.ts'),
  globalTeardown: path.join(BROWSER_TESTS, 'isolated-teardown.ts'),
  testMatch: [
    '**/crm-acceptance.spec.ts', '**/workspace-navigation.spec.ts',
    '**/breadcrumbs.spec.ts', '**/responsive-shell.spec.ts',
  ],
  testIgnore: ['**/smoke/**', '**/design/**', '**/visual/**'],
  timeout: 90_000,
  grepInvert: /GildOps platform staff|Administration breadcrumbs|mobile Platform page location/,
  outputDir: path.join(REPO_ROOT, '.artifacts', 'v11-browser-results'),
});
