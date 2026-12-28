import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { DemoContext } from './global-setup';
import { createClient } from '@supabase/supabase-js';
import { provisionOrganization } from '../../lib/domain/platform/provision';
import { DEMO_PASSWORD } from '../../scripts/demo/businesses';
import { chooseOption } from './select-field';
import type { Page } from '@playwright/test';

/**
 * Where the context and signed-in browser states live. The demo setup writes them beside this file;
 * the isolated setup (`isolated-setup.ts`) writes its own, for disposable businesses, into
 * `E2E_FIXTURE_DIR` so a run never reads or overwrites the shared demo ones.
 */
const FIXTURE_DIR = process.env.E2E_FIXTURE_DIR ?? __dirname;

/** What `global-setup.ts` (or `isolated-setup.ts`) wrote, for a spec to read without re-deriving it via the UI. */
export function loadDemoContext(): DemoContext {
  const file = path.join(FIXTURE_DIR, '.demo-context.json');
  return JSON.parse(readFileSync(file, 'utf8')) as DemoContext;
}

/** A canonical Administration address: a context of GildOps' own organization (ADR-057). */
export function platformUrl(subpath = ''): string {
  return `/organizations/${loadDemoContext().goldOrganizationId}/administration${subpath ? `/${subpath}` : ''}`;
}

/** GildOps' own Finance workspace — ordinary Finance, like any business's, where GildOps' plans, subscriptions, costs and economics live. */
export function financeUrl(subpath = ''): string {
  return `/organizations/${loadDemoContext().goldOrganizationId}/finance${subpath ? `/${subpath}` : ''}`;
}

export const OWNER_STORAGE_STATE = path.join(FIXTURE_DIR, '.auth', 'owner.json');
export const STAFF_STORAGE_STATE = path.join(FIXTURE_DIR, '.auth', 'staff.json');
/** The demo's own reduced-role colleague (`business.member` in `scripts/demo/businesses.ts`) — signed in with no `role.manage` and no `customer.create`. */
export const COLLEAGUE_STORAGE_STATE = path.join(FIXTURE_DIR, '.auth', 'colleague.json');

/** Local acceptance tenants use the same staff provisioning door as real organizations. */
export async function provisionBrowserOrganization(name: string) {
  const url = process.env.SUPABASE_URL ?? '';
  if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Browser fixtures are local only.');
  const fresh = () => createClient(url, process.env.SUPABASE_ANON_KEY ?? '', { auth: { persistSession: false, autoRefreshToken: false } });
  const staff = fresh();
  const owner = fresh();
  const { ownerEmail } = loadDemoContext();
  const staffLogin = await staff.auth.signInWithPassword({ email: 'staff@gold.test', password: DEMO_PASSWORD });
  const ownerLogin = await owner.auth.signInWithPassword({ email: ownerEmail, password: DEMO_PASSWORD });
  if (staffLogin.error) throw staffLogin.error;
  if (ownerLogin.error) throw ownerLogin.error;
  const organizationId = await provisionOrganization(staff, { ownerEmail, name, currency: 'EUR', timezone: 'Europe/Amsterdam', displayName: 'Owner' });
  return { organizationId, owner };
}

/**
 * Adds one contact through CRM's Add contacts intake: choose Create manually, pick Person or
 * Company, fill the essentials (and, for a person, an existing company), save, and close the
 * confirmation. `details` runs on the Additional information stage before saving, when given.
 */
export async function addContactManually(
  page: import('@playwright/test').Page,
  input: { type: 'person' | 'company'; name: string; email?: string; company?: string; details?: (dialog: import('@playwright/test').Locator) => Promise<void> },
) {
  await page.getByRole('button', { name: 'Add contacts', exact: true }).filter({ visible: true }).first().click();
  await page.getByRole('dialog', { name: 'Add contacts' }).getByRole('button', { name: /Create manually/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a contact' });
  await dialog.getByText(input.type === 'person' ? 'Person' : 'Company', { exact: true }).click();
  await dialog.getByLabel(input.type === 'person' ? 'Name' : 'Company name', { exact: true }).fill(input.name);
  if (input.email) await dialog.getByRole('textbox', { name: /email/i }).fill(input.email);
  if (input.company) await chooseOption(dialog.getByRole('combobox', { name: /^Company/ }), { label: input.company });
  if (input.details) { await dialog.getByRole('button', { name: 'Add more details' }).click(); await input.details(dialog); }
  await dialog.getByRole('button', { name: 'Save contact' }).click();
  const done = page.getByRole('dialog', { name: 'Contact added' });
  await done.waitFor();
  await done.getByRole('button', { name: 'Close', exact: true }).first().click();
  await done.waitFor({ state: 'detached' });
}

/**
 * Signs in through the login form and returns once the session exists, which is what a saved
 * browser state needs. It waits for the sign-in answer itself (the form's POST to /login) and its
 * session cookie, not for the page the sign-in leads to: on a dev server that page may still be
 * compiling for the first time after an edit, which is no part of signing in and took longer than
 * any fixed wait for it could promise. A refused sign-in fails here, saying so.
 */
export async function signInWithForm(page: Page, account: { email: string; password: string }, timeout = 120_000): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(account.email);
  await page.getByLabel('Password', { exact: true }).fill(account.password);
  const answered = page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/login', { timeout });
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await (await answered).finished();
  const cookies = await page.context().cookies();
  if (!cookies.some((cookie) => /^sb-.+-auth-token/.test(cookie.name))) throw new Error(`Sign-in for ${account.email} was refused: no session after the login answer.`);
}

/** Opens Activity or Help for this page from the account menu, through the Menu sheet on a phone. */
export async function openAccountPanel(page: Page, row: 'Activity' | 'Help for this page'): Promise<void> {
  const menu = page.locator('header').getByRole('button', { name: 'Menu', exact: true });
  if (await menu.isVisible()) await menu.click();
  await page.locator('[data-account-menu]:visible').click();
  await page.getByRole('menuitem', { name: row, exact: true }).click();
}

/** Where focus returns when such a panel closes: the account menu, or a phone's Menu. */
export async function accountPanelOpener(page: Page) {
  const menu = page.locator('header').getByRole('button', { name: 'Menu', exact: true });
  return await menu.isVisible() ? menu : page.locator('[data-account-menu]:visible');
}
