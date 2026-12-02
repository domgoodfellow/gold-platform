import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// Uses its own temporary operator and records in a disposable, configured operating organization.
// The base config verifies the loopback server identity before any fixture writes.
export default defineConfig({
  ...base,
  globalSetup: undefined,
  globalTeardown: undefined,
  testMatch: ['**/administration-workspace.spec.ts'],
});
