import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { config } from 'dotenv';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { expect, test, type Page } from '@playwright/test';
import type { Database } from '../../lib/db/types';
import { provisionOrganization } from '../../lib/domain/platform/provision';
import { inviteMember } from '../../lib/domain/tenancy/invitations';
import { createFixtureAccount } from './fixture-account';
import { createStudioFixture, removeStudioFixture } from './studio-fixture';
import { designateOperatingOrganization } from '../support/operating-organization';

/**
 * Where a sign-in lands, in the rendered application, against the production incident: an existing
 * platform administrator with two memberships was shown the founding form with a paid plan, because
 * a prefetch of Pricing's Start link had written `gold.chosen-plan`. Every account here carries that
 * stale cookie. Nothing may be founded or subscribed by signing in, and Pricing records nothing.
 * Google sign-in cannot be driven locally; it ends in the same `resolvePostAuthDestination`, covered
 * through the real callback route by `tests/unit/sign-in-landing.test.ts`.
 *
 * The administrator's first business is made GildOps' operating organization and public site for
 * the run, so Pricing has listed, priced plans to hide and the marketing pages render; both are put
 * back afterwards. Disposable loopback accounts and businesses only, removed afterwards by this run.
 */
test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial' });

const OUT = path.join(__dirname, '../../../..', '.artifacts', 'sign-in-landing');
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
const WIDTHS = { desktop: { width: 1440, height: 900 }, tablet: { width: 768, height: 1024 }, phone: { width: 390, height: 844 } } as const;
type Account = { email: string; password: string; id: string };

let pg: Client;
let admin: SupabaseClient<Database>;
let administrator: Account; let owner: Account; let several: Account; let newcomer: Account; let invitee: Account;
let first: string; let second: string; let ownersBusiness: string; let severalA: string; let severalB: string; let inviteToken: string;
let restoreDesignation: (() => Promise<void>) | null = null;
let siteDirectory = '';
const organizations: string[] = [];
const users: string[] = [];
let baseline: Record<string, number>;

function local(value: string) {
  if (!['localhost', '127.0.0.1'].includes(new URL(value).hostname)) throw new Error(`Disposable loopback fixtures only: ${value}`);
}

async function newAccount(label: string): Promise<Account> {
  const email = `landing-${label}-${randomUUID().slice(0, 8)}@example.test`; const password = `Pw-${randomUUID()}`;
  const made = await createFixtureAccount(admin, { email, password, email_confirm: true });
  if (made.error) throw made.error;
  users.push(made.data.user.id);
  return { email, password, id: made.data.user.id };
}

/** What signing in must never create: businesses, GildOps plan subscriptions, Finance subscriptions or self-serve customer links. */
async function counts(): Promise<Record<string, number>> {
  const row = (await pg.query(`select
      (select count(*) from public.organizations)::int as organizations,
      (select count(*) from public.organization_platform_subscriptions)::int as platform_subscriptions,
      (select count(*) from public.subscriptions)::int as subscriptions,
      (select count(*) from public.client_tenant_relationships)::int as customer_links`)).rows[0];
  return row as Record<string, number>;
}

async function withStalePlan(page: Page) {
  await page.context().clearCookies();
  await page.context().addCookies([{ name: 'gold.chosen-plan', value: 'operate', url: BASE }]);
}

async function signIn(page: Page, account: Account) {
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(account.email);
  await page.getByLabel('Password', { exact: true }).fill(account.password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 120_000 });
}

async function planCookie(page: Page) {
  return (await page.context().cookies()).find((cookie) => cookie.name === 'gold.chosen-plan');
}

test.beforeAll(async () => {
  test.setTimeout(180_000);
  config({ path: path.join(__dirname, '../../../..', '.env.test'), quiet: true });
  const url = process.env.SUPABASE_URL!; const connection = process.env.SUPABASE_DB_URL!;
  for (const value of [url, connection, BASE]) local(value);
  mkdirSync(OUT, { recursive: true });
  pg = new Client(connection); await pg.connect();
  const options = { auth: { persistSession: false, autoRefreshToken: false } };
  admin = createClient<Database>(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, options);
  administrator = await newAccount('administrator'); owner = await newAccount('owner'); several = await newAccount('several');
  newcomer = await newAccount('newcomer'); invitee = await newAccount('invitee');

  // The administrator is platform staff for the whole run, as in the incident; the staff row is removed afterwards.
  await pg.query('insert into platform_staff(user_id,name) values($1,$2)', [administrator.id, 'Local sign-in landing fixture']);
  const db = createClient<Database>(url, process.env.SUPABASE_ANON_KEY!, options);
  const login = await db.auth.signInWithPassword(administrator); if (login.error) throw login.error;
  const business = (name: string, ownerEmail: string) => provisionOrganization(db, { ownerEmail, name, currency: 'CAD', timezone: 'America/Toronto', displayName: 'Jane Doe' });
  first = await business(`Landing first ${randomUUID().slice(0, 4)}`, administrator.email); organizations.push(first);
  second = await business(`Landing second ${randomUUID().slice(0, 4)}`, administrator.email); organizations.push(second);
  ownersBusiness = await business(`Landing owner ${randomUUID().slice(0, 4)}`, owner.email); organizations.push(ownersBusiness);
  severalA = await business(`Landing several A ${randomUUID().slice(0, 4)}`, several.email); organizations.push(severalA);
  severalB = await business(`Landing several B ${randomUUID().slice(0, 4)}`, several.email); organizations.push(severalB);
  // GildOps for the run: the operating organization whose price book prices the public plans, and its public site.
  restoreDesignation = await designateOperatingOrganization(pg, first);
  siteDirectory = path.join(OUT, `site-${randomUUID().slice(0, 8)}`); mkdirSync(siteDirectory, { recursive: true });
  await createStudioFixture(connection, first, administrator.id, siteDirectory);
  const priced = (await pg.query("select count(*)::int as n from public.public_plan_catalog() c where jsonb_array_length(coalesce(c.prices, '[]'::jsonb)) > 0")).rows[0].n;
  if (!priced) throw new Error('Fixture: the operating organization lists no priced plan, so Pricing would have nothing to hide.');
  const role = (await pg.query('select id from public.roles where organization_id=$1 order by created_at,id limit 1', [first])).rows[0].id as string;
  inviteToken = await inviteMember(db, { organizationId: first, email: invitee.email, roleId: role });
  baseline = await counts();
});

test.afterAll(async () => {
  if (!pg) return;
  if (siteDirectory) await removeStudioFixture(process.env.SUPABASE_DB_URL!, siteDirectory);
  if (restoreDesignation) await restoreDesignation();
  await pg.query('delete from platform_staff where user_id=any($1::uuid[])', [users]);
  await pg.query('delete from organizations where id=any($1::uuid[])', [organizations]);
  for (const id of users) await admin.auth.admin.deleteUser(id);
  await pg.end();
});

test('visiting Pricing, with its links prefetched, records no plan and shows no price', async ({ page }) => {
  const starts: string[] = [];
  page.on('request', (request) => { if (new URL(request.url()).pathname === '/start') starts.push(request.url()); });
  for (const [name, size] of Object.entries(WIDTHS)) {
    await page.setViewportSize(size);
    await page.goto('/pricing');
    await page.waitForLoadState('networkidle');
    await page.mouse.wheel(0, 4000);
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: path.join(OUT, `pricing-${name}.png`), fullPage: true });
  }
  await expect(page.locator('a[href^="/start"]')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /^Start with/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Talk to us' }).first()).toBeVisible();
  await expect(page.locator('main')).not.toContainText(/[$€£]\s?\d/);
  expect(starts).toEqual([]);
  expect(await planCookie(page)).toBeUndefined();

  // An old Start link goes back to Pricing, remembering nothing.
  await page.goto('/start?plan=operate');
  await expect(page).toHaveURL(/\/pricing$/);
  expect(await planCookie(page)).toBeUndefined();
});

test('the proxy clears a stale plan cookie and keeps the session', async ({ page }) => {
  await page.context().clearCookies();
  await signIn(page, owner);
  await page.context().addCookies([{ name: 'gold.chosen-plan', value: 'operate', url: BASE }]);
  await page.goto('/pricing');
  expect(await planCookie(page)).toBeUndefined();
  expect((await page.context().cookies()).some((cookie) => /^sb-.+-auth-token/.test(cookie.name))).toBe(true);
  await page.goto('/organizations');
  await expect(page).toHaveURL(new RegExp(`/organizations/${ownersBusiness}/`));
});

test('an administrator with two memberships and a stale plan cookie lands in GildOps, never the founding form', async ({ page }) => {
  await withStalePlan(page);
  // The business last worked in does not outrank the operating organization for its members.
  await page.context().addCookies([{ name: 'gold.last-organization', value: second, url: BASE }]);
  await signIn(page, administrator);
  await expect(page).toHaveURL(new RegExp(`/organizations/${first}/`));
  await expect(page.getByText('Set up a new business')).toHaveCount(0);
  await expect(page.getByText(/Operate|CA\$999/)).toHaveCount(0);
  expect(await planCookie(page)).toBeUndefined();

  // Opening /organizations directly, with the cookie back, still enters a business.
  await page.context().addCookies([{ name: 'gold.chosen-plan', value: 'operate', url: BASE }]);
  await page.goto('/organizations');
  await expect(page).toHaveURL(new RegExp(`/organizations/${first}/`));
});

test('several memberships land in the one last worked in', async ({ page }) => {
  await withStalePlan(page);
  await page.context().addCookies([{ name: 'gold.last-organization', value: severalB, url: BASE }]);
  await signIn(page, several);
  await expect(page).toHaveURL(new RegExp(`/organizations/${severalB}/`));
  expect(await planCookie(page)).toBeUndefined();
});

test('an existing business owner lands in their business', async ({ page }) => {
  await withStalePlan(page);
  await signIn(page, owner);
  await expect(page).toHaveURL(new RegExp(`/organizations/${ownersBusiness}/`));
  expect(await planCookie(page)).toBeUndefined();
});

test('a new account with no business lands on the welcome, with no plan anywhere', async ({ page }) => {
  await withStalePlan(page);
  await signIn(page, newcomer);
  await expect(page).toHaveURL(/\/organizations$/);
  await expect(page.getByRole('heading', { name: 'Welcome to GildOps', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Join a business' })).toBeVisible();
  await expect(page.getByText(`Ask an owner to invite ${newcomer.email}`)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Contact' })).toHaveAttribute('href', '/contact');
  await expect(page.locator('body')).not.toContainText(/Operate|\bplan\b|[$€£]\s?\d/i);
  for (const [name, size] of Object.entries(WIDTHS)) {
    await page.setViewportSize(size);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: path.join(OUT, `welcome-${name}.png`), fullPage: true });
  }

  await page.setViewportSize(WIDTHS.desktop);
  await page.getByRole('button', { name: 'Set up', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Set up a new business', level: 1 })).toBeVisible();
  await expect(page.getByLabel('What is the business called?')).toBeFocused();
  await expect(page.locator('input[name="planKey"]')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(/Change plan|[$€£]\s?\d/);
  await page.screenshot({ path: path.join(OUT, 'welcome-set-up-desktop.png'), fullPage: true });
  await page.setViewportSize(WIDTHS.phone);
  await page.screenshot({ path: path.join(OUT, 'welcome-set-up-phone.png'), fullPage: true });
  await page.setViewportSize(WIDTHS.desktop);
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome to GildOps', level: 1 })).toBeVisible();
});

test('a valid invitation still opens first and joins the business', async ({ page }) => {
  await withStalePlan(page);
  await page.goto(`/organizations/accept-invite/${inviteToken}`);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.waitForURL(/\/login/);
  await page.getByLabel('Email', { exact: true }).fill(invitee.email);
  await page.getByLabel('Password', { exact: true }).fill(invitee.password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.waitForURL(new RegExp(`/organizations/accept-invite/${inviteToken}`), { timeout: 120_000 });
  await page.getByRole('button', { name: 'Accept invitation' }).click();
  await page.waitForURL(new RegExp(`/organizations/${first}/`), { timeout: 120_000 });
  expect((await pg.query('select count(*)::int as n from public.memberships where organization_id=$1 and user_id=$2', [first, invitee.id])).rows[0].n).toBe(1);
});

test('no sign-in above created a business, a subscription or a customer link', async () => {
  expect(await counts()).toEqual(baseline);
});
