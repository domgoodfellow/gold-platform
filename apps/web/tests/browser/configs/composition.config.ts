import path from 'node:path';
import { defineConfig } from '@playwright/test';
import base, { BROWSER_TESTS, REPO_ROOT } from '../../../playwright.config';

// `pnpm env:run browser` keeps each test environment's run folders apart (E2E_FIXTURE_ROOT).
process.env.E2E_FIXTURE_DIR ??= path.join(process.env.E2E_FIXTURE_ROOT ?? path.join(REPO_ROOT, '.artifacts'), 'e2e-composition', String(process.pid));
export default defineConfig({
  ...base,
  globalSetup: path.join(BROWSER_TESTS, 'isolated-setup.ts'),
  globalTeardown: path.join(BROWSER_TESTS, 'isolated-teardown.ts'),
  testMatch: '**/work-composition.spec.ts',
  timeout: 120_000,
  outputDir: path.join(REPO_ROOT, '.artifacts', 'composition-results'),
});
