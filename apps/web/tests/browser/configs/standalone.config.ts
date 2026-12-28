import { defineConfig, devices } from '@playwright/test';
import base from '../../../playwright.config';

/**
 * Specs that provision their own disposable businesses, so they skip the demo global setup.
 * One named group per run; choose one with `--project`, for example `--project dialer`.
 *
 * - booking: a business taking bookings through an embed on another site and a booking domain.
 * - automation-access: a business entitled only by its Plan: workflows, one held for review, a message
 *   not sent, and a customer's booking after the business loses access (ADR-078).
 * - administration: its own temporary operator and records in a disposable, configured operating
 *   organization. The base config verifies the loopback server identity before any fixture writes.
 * - email: the real Web → API path; the spec starts the local API with local-only settings and a
 *   fake Resend on a loopback port.
 * - invitations: team invitations and Email sending settings, with a stand-in for apps/api's
 *   invitation email on the local `GOLD_API_URL` and the local mail catcher.
 * - knowledge: Help search and navigation, and a Knowledge article's lifecycle, reader isolation,
 *   stale saves, another business and archive, on businesses the spec founds (ADR-069).
 * - contextual-help: Help for this page over Contacts, Invoices, the Dialer and a Knowledge draft,
 *   with Activity and Agent, a member without the Dialer, another business and a phone (ADR-070).
 * - landing: where a sign-in lands with a stale plan cookie, the welcome, an invitation, and Pricing
 *   recording nothing, on accounts and businesses the spec makes.
 */
const chrome = devices['Desktop Chrome'];

export default defineConfig({
  ...base,
  globalSetup: undefined,
  globalTeardown: undefined,
  projects: [
    { name: 'expenses', use: chrome, testMatch: ['**/finance-expenses.spec.ts'] },
    { name: 'booking', use: chrome, testMatch: ['**/booking-embed.spec.ts'] },
    { name: 'automation-access', use: chrome, testMatch: ['**/automation-access.spec.ts'] },
    { name: 'administration', use: chrome, testMatch: ['**/administration-workspace.spec.ts'] },
    { name: 'dialer', use: chrome, testMatch: ['**/dialer-workspace.spec.ts', '**/dialer-console.spec.ts', '**/contact-access.spec.ts'] },
    { name: 'email', use: chrome, testMatch: ['**/email-production.spec.ts'] },
    { name: 'invitations', use: chrome, testMatch: ['**/team-invitations.spec.ts'] },
    { name: 'knowledge', use: chrome, testMatch: ['**/knowledge-articles.spec.ts'] },
    { name: 'contextual-help', use: chrome, testMatch: ['**/contextual-help.spec.ts'] },
    { name: 'location', use: chrome, testMatch: ['**/page-location.spec.ts'] },
    { name: 'navigation', use: chrome, testMatch: ['**/workspace-navigation.spec.ts'] },
    { name: 'landing', use: chrome, testMatch: ['**/sign-in-landing.spec.ts'] },
  ],
});
