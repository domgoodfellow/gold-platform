import path from 'node:path';
import { defineConfig } from '@playwright/test';
import base, { BROWSER_TESTS, REPO_ROOT } from '../../../playwright.config';

/**
 * Studio website revisions (revision lifecycle, rendering parity, previews and the workbench)
 * against one disposable business that stands in for GildOps' own website, with its production
 * revision history (`tests/browser/studio-fixture.ts`). Run only against a disposable stack and a
 * tokened test server.
 */
// `pnpm env:run browser` keeps each test environment's run folders apart (E2E_FIXTURE_ROOT).
process.env.E2E_FIXTURE_DIR ??= path.join(process.env.E2E_FIXTURE_ROOT ?? path.join(REPO_ROOT, '.artifacts'), 'e2e-studio', String(process.pid));

export default defineConfig({
  ...base,
  globalSetup: path.join(BROWSER_TESTS, 'studio-setup.ts'),
  globalTeardown: path.join(BROWSER_TESTS, 'studio-teardown.ts'),
  // Revisions first: it expects the fixture's legacy draft, which the composition run discards.
  testMatch: ['**/studio-website-revisions.spec.ts', '**/studio-website-visual-compositions.spec.ts'],
  timeout: 90_000,
  outputDir: path.join(REPO_ROOT, '.artifacts', 'studio-s1-results'),
});
