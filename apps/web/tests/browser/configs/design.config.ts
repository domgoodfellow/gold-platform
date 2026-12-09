import path from 'node:path';
import { defineConfig } from '@playwright/test';

/** Development gallery only; no login, fixtures, database writes or pixel baselines. */
export default defineConfig({
  testDir: path.join(__dirname, '..', 'design'),
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 30_000,
  use: { baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000', trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 1000 } } },
    { name: 'tablet', use: { viewport: { width: 768, height: 1024 } } },
    { name: 'phone', use: { viewport: { width: 390, height: 844 } } },
  ],
});
