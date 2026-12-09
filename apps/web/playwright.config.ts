import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { assertLocalE2eEnvironment } from './tests/browser/environment-guard';

// Every config that builds on this one refuses a hosted database or live provider keys.
assertLocalE2eEnvironment();

/** The browser tests' own folder. Absolute, so a config in tests/browser/configs can extend this one. */
export const BROWSER_TESTS = path.join(__dirname, 'tests', 'browser');
/** Repository root, where run artifacts are written (`.artifacts/`, ignored by git). */
export const REPO_ROOT = path.join(__dirname, '..', '..');

/**
 * A small, deterministic browser harness — proof for the UX journeys a unit test cannot reach,
 * not a second, parallel test suite. One browser, no CI matrix, no visual-diff snapshots.
 *
 * Prerequisites (see tests/browser/README.md): `pnpm db:start`, `pnpm demo:fresh`, and `pnpm dev`
 * already running. No `webServer` entry here on purpose — this repo's dev server takes several
 * seconds to boot and is very often already running in a developer's own terminal; managing a
 * second one address-clashes with it rather than reusing it. `globalSetup` signs in as the demo
 * owner, adds the handful of fixtures (an asset with a reading, two documents) the demo script
 * itself does not create, and saves a signed-in browser state so individual specs do not each pay
 * for their own login.
 *
 * Runs with their own setup live in tests/browser/configs/ and extend this file.
 */
export default defineConfig({
  testDir: BROWSER_TESTS,
  // Smoke (tests/browser/configs/smoke.config.ts) and design have their own configs: no seeded fixtures.
  testIgnore: ['**/smoke/**', '**/design/**'],
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  timeout: 30_000,
  globalSetup: path.join(BROWSER_TESTS, 'global-setup.ts'),
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
