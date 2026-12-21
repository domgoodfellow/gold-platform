import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { expect, test, type Page } from '@playwright/test';
import { addMember, listMembers } from '../../lib/domain/tenancy/members';
import { DEMO_PASSWORD } from '../../scripts/demo/businesses';
import { loadDemoContext } from './helpers';
import type { RunManifest } from './isolated-cleanup';

/**
 * The first-run personal setup (ADR-063) for a genuinely new account. Every other suite's accounts
 * start with the setup settled (`fixture-account.ts`); these are created directly, so the setup is
 * due exactly as it is for a person who has just signed up. Each test joins a fresh account to the
 * run's disposable business, signs in, opens a deep link and checks the setup over that page, then the
 * layout it chose. Accounts are recorded in the run's manifest, so the isolated teardown removes them.
 */
test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial' });

const url = process.env.SUPABASE_URL!;
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, options);
let pg: Client;

test.beforeAll(async () => {
  for (const value of [url, process.env.SUPABASE_DB_URL!, process.env.E2E_BASE_URL ?? 'http://localhost:3000']) {
    if (!['localhost', '127.0.0.1'].includes(new URL(value).hostname)) throw new Error('Personal setup fixtures are local-only.');
  }
  pg = new Client(process.env.SUPABASE_DB_URL); await pg.connect();
});
test.afterAll(async () => { await pg?.end(); });

/** A new account, as sign-up leaves it, made a member of the run's business. */
async function newMember(label: string) {
  const { organizationId, ownerEmail } = loadDemoContext();
  const email = `first-run-${label}-${randomUUID().slice(0, 8)}@example.test`, password = randomUUID();
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  const manifestFile = path.join(process.env.E2E_FIXTURE_DIR!, 'fixtures.json');
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as RunManifest;
  writeFileSync(manifestFile, JSON.stringify({ ...manifest, userIds: [...manifest.userIds, created.data.user.id] }, null, 2));
  const owner = createClient(url, process.env.SUPABASE_ANON_KEY!, options);
  const login = await owner.auth.signInWithPassword({ email: ownerEmail, password: DEMO_PASSWORD });
  if (login.error) throw login.error;
  const role = (await listMembers(owner, { organizationId })).find((member) => member.userId === login.data.user.id)!.role;
  await addMember(owner, { organizationId, email, displayName: `First run ${label}`, roleId: role.id });
  return { id: created.data.user.id, email, password, organizationId };
}

async function state(userId: string) {
  const profile = await pg.query('select personal_setup from public.account_profiles where user_id = $1', [userId]);
  const appearance = await pg.query('select navigation_layout, preset, density, shape from public.account_appearance_preferences where user_id = $1', [userId]);
  return { setup: profile.rows[0]?.personal_setup ?? null, appearance: appearance.rows[0] ?? null };
}

/** Signs in, then opens `address` directly, as a link or bookmark would. */
async function signInAt(page: Page, address: string, account: { email: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(account.email);
  await page.getByLabel('Password', { exact: true }).fill(account.password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.waitForURL((current) => !current.pathname.startsWith('/login'), { timeout: 60_000 });
  await page.goto(address);
  await expect(page).toHaveURL(new RegExp(`${address}$`));
}

const setup = (page: Page) => page.getByRole('dialog', { name: 'Personal setup' });

test('a new account meets the setup over the page it opened, and Use defaults ends it for good', async ({ page, browser }) => {
  const account = await newMember('defaults');
  expect((await state(account.id)).setup).toBe('due');
  const contacts = `/organizations/${account.organizationId}/crm/contacts`;
  await signInAt(page, contacts, account);
  await expect(setup(page)).toBeVisible();
  const layouts = setup(page).getByRole('group', { name: 'Navigation layout' });
  await expect(layouts.getByRole('radio', { name: 'One workspace at a time' })).toBeChecked();
  await expect(layouts.getByRole('radio', { name: 'Keep workspaces visible' })).not.toBeChecked();
  // Both layouts are drawn, as pictures: nothing inside them is a link or a button.
  await expect(layouts.locator('[data-layout-sample]')).toHaveCount(2);
  await expect(layouts.getByRole('link')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('first-run-navigation-1440.png') });

  await setup(page).getByRole('button', { name: 'Use defaults' }).click();
  await expect(setup(page)).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`${contacts}$`));
  expect(await state(account.id)).toEqual({ setup: 'skipped', appearance: null });
  await expect(page.getByRole('button', { name: 'CRM, switch workspace' })).toBeVisible();

  // Another session: the setup does not come back.
  const later = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const again = await later.newPage();
  await signInAt(again, contacts, account);
  await expect(again.getByRole('heading', { name: 'Contacts', level: 1 })).toBeVisible();
  await expect(setup(again)).toHaveCount(0);
  await later.close();
});

test('Done saves the chosen layout without touching appearance, and the visible layout offers every workspace', async ({ page }) => {
  const account = await newMember('done');
  const contacts = `/organizations/${account.organizationId}/crm/contacts`;
  await signInAt(page, contacts, account);
  await setup(page).getByRole('radio', { name: 'Keep workspaces visible' }).check({ force: true });
  await setup(page).getByRole('button', { name: 'Next' }).click();
  await expect(setup(page).getByRole('group', { name: 'Visual style' })).toBeVisible();
  await setup(page).getByRole('button', { name: 'Done' }).click();
  await expect(setup(page)).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`${contacts}$`));
  const saved = await state(account.id);
  expect(saved.setup).toBe('completed');
  expect(saved.appearance).toMatchObject({ navigation_layout: 'unified', preset: null, density: null, shape: null });

  // The visible layout: every workspace's heading opens its Dashboard, AI included, with no switcher heading.
  const sidebar = page.locator('[data-sidebar=sidebar]').first();
  await expect(page.getByRole('button', { name: 'CRM, switch workspace' })).toHaveCount(0);
  await expect(sidebar.getByRole('link', { name: 'AI', exact: true })).toHaveAttribute('href', `/organizations/${account.organizationId}/ai`);
  await sidebar.getByRole('link', { name: 'Finance', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/organizations/${account.organizationId}/finance$`));
  await page.screenshot({ path: test.info().outputPath('first-run-done-unified-1440.png') });
});

test('the setup fits a phone and keeps the deep link when it is put off for the tab', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const account = await newMember('phone');
  const contacts = `/organizations/${account.organizationId}/crm/contacts`;
  await signInAt(page, contacts, account);
  await expect(setup(page)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('first-run-navigation-390.png') });
  await page.keyboard.press('Escape');
  await expect(setup(page)).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`${contacts}$`));
  // Closing only puts it off: nothing is recorded.
  expect(await state(account.id)).toEqual({ setup: 'due', appearance: null });
});
