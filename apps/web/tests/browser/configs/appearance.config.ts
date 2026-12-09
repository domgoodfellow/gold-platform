import path from 'node:path';
import { defineConfig } from '@playwright/test';
import { assertLocalE2eEnvironment } from '../environment-guard';

assertLocalE2eEnvironment();

const WEB = path.join(__dirname, '..', '..', '..');

/** Local account fixtures, independent of the larger demo bootstrap. */
export default defineConfig({
  testDir: path.join(WEB, 'tests', 'browser'), testMatch: 'appearance.spec.ts', tsconfig: path.join(WEB, 'tsconfig.json'), workers: 1, retries: 0,
  outputDir: path.join(WEB, '.next', 'appearance-test-results'),
  timeout: 120_000, forbidOnly: !!process.env.CI,
  use: { baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000', trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 1000 } } },
    { name: 'tablet', use: { viewport: { width: 768, height: 1024 } } },
    { name: 'phone', use: { viewport: { width: 390, height: 844 } } },
  ],
});
