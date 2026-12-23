import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { populateFinanceBusiness, provisionFinanceBusiness, signInOwner } from './finance-fixtures';
import { createFixtureAccount } from './fixture-account';
import { assignFixturePlan, createFixturePlanGranting } from '../support/plans';
import { createRole } from '../../lib/domain/tenancy/roles';
import { addMember } from '../../lib/domain/tenancy/members';
import { initializeCategories } from '../../lib/domain/finance/expenses';
import { saveDashboardLayout } from '../../lib/domain/preferences/dashboard-layouts';
import { FINANCE_WIDGETS } from '../../lib/application/finance/dashboard-widgets';
import { defaultLayout } from '../../lib/dashboard-layout';
import { issueInvoice } from '../../lib/domain/billing/invoices';
import { DEMO_PASSWORD } from '../../scripts/demo/businesses';

/**
 * Limited Finance access in a real browser, against disposable businesses that each hold exactly one
 * set of Finance Features (a fixture plan granting only those), and against one populated business
 * with a manager and a member without `report.read`. For each, the sidebar, the Finance Dashboard
 * (with a saved layout naming every widget), direct links, Help's Open actions and the database
 * agree. A Feature a business does not hold refuses everyone, the owner included; a permission a
 * member lacks refuses that member while the owner opens the same page. Both refusals are the
 * not-found page (docs/security.md), so they are told apart by who is refused and by the
 * database's own reason. Screenshots go to `.artifacts/finance-scenarios/final/access/`.
 */
const OUT = path.join(__dirname, '../../../../.artifacts/finance-scenarios/final/access');
const ROWS = ['Catalog & Pricing', 'Subscriptions', 'Quotes', 'Invoices', 'Payments', 'Expenses', 'Costs', 'Economics', 'Financial reports', 'Planning'] as const;
type Row = (typeof ROWS)[number];
const ROUTE: Record<Row, string> = {
  'Catalog & Pricing': 'finance/catalog', Subscriptions: 'finance/subscriptions', Quotes: 'finance/quotes', Invoices: 'finance/invoices', Payments: 'finance/payments',
  Expenses: 'finance/expenses', Costs: 'finance/costs', Economics: 'finance/economics', 'Financial reports': 'finance/reports', Planning: 'finance/planning',
};
/** Help articles with an Open action into Finance, and the row each opens. */
const HELP: [string, string, Row | 'Finance'][] = [
  ['invoices', 'Open Invoices', 'Invoices'], ['monthly-and-annual-prices', 'Open Subscriptions', 'Subscriptions'], ['quote-to-delivery', 'Open Quotes', 'Quotes'],
  ['price-a-service', 'Open Planning', 'Planning'], ['package-economics', 'Open Planning', 'Planning'],
];
const STANDARD = ['price_book', 'quote_creation', 'quote_to_invoice', 'invoices', 'invoice_history', 'card_payments', 'expenses', 'recurring_items', 'subscriptions'];

type Fixture = {
  name: string; features: string[];
  /** Rows the owner (every permission) is offered, in sidebar order. */
  rows: Row[];
  /** Planning's views, when Planning is offered. */
  views?: ('Product pricing' | 'Package simulator')[];
  /** The Package simulator reads GildOps' own supplier rates: the business stands in as the operating organization while it is checked. */
  operator?: boolean;
  dashboard: { shown: string[]; hidden: string[] } | 'off';
};
const FIXTURES: Fixture[] = [
  { name: 'Expenses only', features: ['expenses'], rows: ['Expenses'], dashboard: { shown: ['Financial overview'], hidden: ['Needs attention', 'Invoices by status', 'Payments received'] } },
  { name: 'Invoices only', features: ['invoices'], rows: ['Invoices', 'Payments', 'Financial reports'], dashboard: { shown: ['Financial overview', 'Needs attention'], hidden: ['Expenses by classification'] } },
  { name: 'Subscriptions only', features: ['subscriptions'], rows: ['Subscriptions'], dashboard: { shown: ['Financial overview'], hidden: ['Needs attention', 'Invoices by status', 'Expenses by classification'] } },
  { name: 'Product pricing only', features: ['price_book'], rows: ['Catalog & Pricing', 'Planning'], views: ['Product pricing'], dashboard: { shown: ['Financial overview'], hidden: ['Needs attention', 'Expenses by classification'] } },
  { name: 'Package simulator only', features: ['package_economics'], rows: ['Planning'], views: ['Package simulator'], operator: true, dashboard: 'off' },
  { name: 'Both Planning views', features: ['price_book', 'package_economics'], rows: ['Catalog & Pricing', 'Planning'], views: ['Product pricing', 'Package simulator'], operator: true, dashboard: { shown: ['Financial overview'], hidden: ['Needs attention'] } },
  { name: 'No Finance access', features: ['contacts'], rows: [], dashboard: 'off' },
];

const base = (organizationId: string) => `/organizations/${organizationId}`;
const sidebar = (page: Page) => page.locator('[data-slot="sidebar-container"]').getByRole('navigation', { name: 'This business' });
const notFound = (page: Page) => page.getByRole('heading', { name: /^This page does not exist/ });
/** A Dashboard widget by its heading; Needs attention with nothing in it is a one-line status instead. */
const widget = (page: Page, label: string) => page.getByRole('main').getByRole('heading', { name: label, exact: true })
  .or(page.getByRole('main').getByRole('status').filter({ hasText: `${label}:` }));

/** Records what this spec creates in the run's manifest, so the isolated teardown removes it even after a failure. */
function record(entry: { userId?: string; planKey?: string }) {
  const file = path.join(process.env.E2E_FIXTURE_DIR!, 'fixtures.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8')) as { organizationIds: string[]; userIds: string[]; planKeys?: string[] };
  if (entry.userId) manifest.userIds.push(entry.userId);
  if (entry.planKey) manifest.planKeys = [...(manifest.planKeys ?? []), entry.planKey];
  writeFileSync(file, JSON.stringify(manifest, null, 2));
}

async function holdOnly(organizationId: string, features: string[], label: string) {
  const key = `finance_access_${randomUUID().slice(0, 8)}`;
  const planId = await createFixturePlanGranting({ key, label: `Finance access ${label}`, billable: false, featureKeys: features });
  record({ planKey: key });
  await assignFixturePlan({ organizationId, planId, periodStart: '2020-01-01', periodEnd: '9999-12-31' });
}

/** Makes the business the operating organization for `work`, then restores the designation that was there. */
async function asOperator<T>(organizationId: string, work: () => Promise<T>): Promise<T> {
  const pg = new Client(process.env.SUPABASE_DB_URL!);
  await pg.connect();
  const previous = (await pg.query<{ id: string | null }>('select operating_organization_id as id from public.platform_settings where singleton')).rows[0]?.id ?? null;
  try {
    // The designation is cleared before it changes; it is never moved from one business straight to another.
    await pg.query('update public.platform_settings set operating_organization_id = null where singleton');
    await pg.query('update public.platform_settings set operating_organization_id = $1 where singleton', [organizationId]);
    return await work();
  } finally {
    await pg.query('update public.platform_settings set operating_organization_id = null where singleton');
    await pg.query('update public.platform_settings set operating_organization_id = $1 where singleton', [previous]);
    await pg.end();
  }
}

/** Every Finance row the sidebar offers, in order. */
async function offeredRows(page: Page): Promise<Row[]> {
  const labels = await sidebar(page).getByRole('link').allInnerTexts();
  return labels.map((label) => label.trim()).filter((label): label is Row => (ROWS as readonly string[]).includes(label));
}

/** The sidebar, every Finance address and every Help Open action agree with `rows`. */
async function expectAgreement(page: Page, organizationId: string, rows: Row[], label: string) {
  await page.goto(`${base(organizationId)}/help`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect(await offeredRows(page), `${label}: sidebar`).toEqual(rows);
  for (const row of ROWS) {
    // The page decides on the server: a refused one is drawn as not found, with none of its content sent.
    // (Its status is not asserted: once a response streams, Next sends a not-found page as 200.)
    await page.goto(`${base(organizationId)}/${ROUTE[row]}`);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    if (rows.includes(row)) await expect(notFound(page), `${label}: ${row} opens`).toHaveCount(0);
    else await expect(notFound(page), `${label}: ${row} refused`).toBeVisible();
  }
  // Finance search searches only the collections offered, and is refused when there are none.
  await page.goto(`${base(organizationId)}/finance/search`);
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  const searched = (['Invoices', 'Quotes', 'Payments'] as const).filter((row) => rows.includes(row));
  if (searched.length === 0) await expect(notFound(page), `${label}: Finance search refused`).toBeVisible();
  for (const row of ['Invoices', 'Quotes', 'Payments'] as const) {
    const section = page.getByRole('main').getByRole('heading', { name: new RegExp(`^${row} \\(\\d+\\)$`) });
    if (searched.includes(row)) await expect(section, `${label}: search shows ${row}`).toBeVisible();
    else await expect(section, `${label}: search leaves out ${row}`).toHaveCount(0);
  }
  for (const [slug, action, row] of HELP) {
    await page.goto(`${base(organizationId)}/help/${slug}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const open = page.getByRole('main').getByRole('link', { name: action, exact: true });
    if (row !== 'Finance' && rows.includes(row)) {
      await expect(open, `${label}: Help ${slug} offers ${action}`).toBeVisible();
      await open.click();
      await expect(notFound(page), `${label}: Help ${slug} opens a page`).toHaveCount(0);
    } else {
      await expect(open, `${label}: Help ${slug} offers nothing`).toHaveCount(0);
    }
  }
}

async function signIn(browser: Browser, email: string, password: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.waitForURL(/\/organizations/, { timeout: 20_000 });
  return { context, page };
}

let owner: { db: SupabaseClient; userId: string; ownerEmail: string };

test.describe.serial('Finance limited access', () => {
  test.beforeAll(async () => {
    mkdirSync(OUT, { recursive: true });
    owner = await signInOwner();
  });

  for (const fixture of FIXTURES) {
    test(`${fixture.name}: sidebar, Dashboard, saved layout, direct links and Help agree`, async ({ browser }) => {
      test.setTimeout(240_000);
      const run = Date.now().toString(36);
      const organizationId = await provisionFinanceBusiness(owner, `Access ${fixture.name} ${run}`);
      await holdOnly(organizationId, fixture.features, fixture.name);
      // A saved layout naming every widget, as one saved before the business held less: it never brings a widget back.
      await saveDashboardLayout(owner.db, { organizationId, workspace: 'finance', registry: FINANCE_WIDGETS, layout: { ...defaultLayout(FINANCE_WIDGETS), widgets: defaultLayout(FINANCE_WIDGETS).widgets.map((placement) => ({ ...placement, span: placement.id === 'aging' || placement.id === 'expenses' ? 12 : placement.span })) }, expectedRevision: 0 });
      // The database answers the same: setting up expense categories needs the Expenses Feature. (No expense is
      // posted: a posted expense is immutable, so the run's teardown could not remove the business.)
      const categories = await initializeCategories(owner.db, organizationId).then((rows) => rows.length, (error: Error) => error.message);
      if (fixture.features.includes('expenses')) expect(categories, 'Expenses sets up its categories').toBeGreaterThan(0);
      else expect(typeof categories, 'without Expenses the database refuses').toBe('string');

      const check = async () => {
        const { context, page } = await signIn(browser, owner.ownerEmail, DEMO_PASSWORD);
        try {
          await page.setViewportSize({ width: 1440, height: 900 });
          await expectAgreement(page, organizationId, fixture.rows, fixture.name);
          await page.goto(`${base(organizationId)}/finance`);
          if (fixture.dashboard === 'off') {
            await expect(page.getByText('No Finance feature is on for this business.')).toBeVisible();
            for (const definition of FINANCE_WIDGETS) await expect(widget(page, definition.label)).toHaveCount(0);
          } else {
            for (const label of fixture.dashboard.shown) await expect(widget(page, label), `${fixture.name}: ${label}`).toBeVisible();
            for (const label of fixture.dashboard.hidden) await expect(widget(page, label), `${fixture.name}: no ${label}`).toHaveCount(0);
          }
          await page.screenshot({ path: path.join(OUT, `${fixture.name.toLowerCase().replaceAll(' ', '-')}-dashboard-1440.png`), fullPage: true });
          if (fixture.views) {
            await page.goto(`${base(organizationId)}/finance/planning`);
            const switcher = page.getByRole('main').getByRole('link', { name: /^(Product pricing|Package simulator)$/ });
            if (fixture.views.length > 1) await expect(switcher).toHaveCount(2);
            else await expect(switcher).toHaveCount(0);
            await expect(page.getByRole('main').getByLabel(fixture.views[0] === 'Product pricing' ? 'Labor hours' : 'Simulate', { exact: true })).toBeVisible();
            // A view the business does not hold is not opened by naming it.
            for (const [view, field] of [['pricing', 'Labor hours'], ['packages', 'Simulate']] as const) {
              const held = fixture.views.includes(view === 'pricing' ? 'Product pricing' : 'Package simulator');
              await page.goto(`${base(organizationId)}/finance/planning?view=${view}`);
              if (!held) await expect(page.getByRole('main').getByLabel(field, { exact: true })).toHaveCount(0);
            }
            await page.screenshot({ path: path.join(OUT, `${fixture.name.toLowerCase().replaceAll(' ', '-')}-planning-1440.png`), fullPage: true });
          }
        } finally {
          await context.close();
        }
      };
      if (fixture.operator) await asOperator(organizationId, check);
      else await check();
    });
  }

  test('Retained invoice history: issued invoices stay readable without issuing', async ({ browser }) => {
    test.setTimeout(240_000);
    const organizationId = await provisionFinanceBusiness(owner, `Access history ${Date.now().toString(36)}`);
    const fx = await populateFinanceBusiness(owner.db, organizationId);
    await holdOnly(organizationId, ['invoice_history'], 'invoice history');
    const { context, page } = await signIn(browser, owner.ownerEmail, DEMO_PASSWORD);
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await expectAgreement(page, organizationId, ['Invoices', 'Financial reports'], 'invoice history');
      await page.goto(`${base(organizationId)}/finance/invoices`);
      await expect(page.getByRole('main').getByRole('row', { name: /Vertex HVAC/ })).toBeVisible();
      await expect(page.getByRole('main').getByText('6 invoices', { exact: true })).toBeVisible();
      await expect(page.getByRole('main').getByRole('button', { name: /^(New invoice|Record payment)$/ })).toHaveCount(0);
      await page.goto(`${base(organizationId)}/finance`);
      await expect(widget(page, 'Needs attention')).toBeVisible();
      await expect(widget(page, 'Invoices by status')).toBeVisible();
      await page.screenshot({ path: path.join(OUT, 'invoice-history-dashboard-1440.png'), fullPage: true });
      // Issuing needs Invoices: the database refuses it with the Feature as the reason.
      await expect(issueInvoice(owner.db, { workItemId: fx.work.quoted })).rejects.toMatchObject({ code: 'invoices.unavailable' });
    } finally {
      await context.close();
    }
  });

  test('a manager and a member without report.read: permission refusal is the member\'s alone', async ({ browser }) => {
    test.setTimeout(300_000);
    const organizationId = await provisionFinanceBusiness(owner, `Access roles ${Date.now().toString(36)}`);
    await populateFinanceBusiness(owner.db, organizationId);
    await holdOnly(organizationId, STANDARD, 'standard');
    const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
    const people = {
      manager: { capabilities: ['report.read', 'price.manage', 'financial_record.read', 'subscription.read', 'work_item.price', 'customer.read'], rows: ['Catalog & Pricing', 'Subscriptions', 'Quotes', 'Invoices', 'Payments', 'Expenses', 'Financial reports', 'Planning'] as Row[] },
      member: { capabilities: ['financial_record.read', 'customer.read'], rows: ['Quotes', 'Invoices', 'Payments', 'Expenses'] as Row[] },
    };
    const owners: Row[] = ['Catalog & Pricing', 'Subscriptions', 'Quotes', 'Invoices', 'Payments', 'Expenses', 'Financial reports', 'Planning'];
    const { context: ownerContext, page: ownerPage } = await signIn(browser, owner.ownerEmail, DEMO_PASSWORD);
    await ownerPage.setViewportSize({ width: 1440, height: 900 });
    await expectAgreement(ownerPage, organizationId, owners, 'owner');
    for (const [name, person] of Object.entries(people)) {
      const email = `finance-${name}-${randomUUID().slice(0, 8)}@example.test`;
      const password = randomUUID();
      const made = await createFixtureAccount(admin, { email, password });
      if (made.error) throw made.error;
      record({ userId: made.data.user.id });
      const roleId = await createRole(owner.db, { organizationId, name: `Finance ${name} ${randomUUID().slice(0, 4)}`, capabilities: person.capabilities });
      await addMember(owner.db, { organizationId, email, roleId, displayName: `Finance ${name}` });
      const memberDb = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
      const login = await memberDb.auth.signInWithPassword({ email, password });
      if (login.error) throw login.error;
      // A saved layout naming every widget never brings back one the role may not read.
      await saveDashboardLayout(memberDb, { organizationId, workspace: 'finance', registry: FINANCE_WIDGETS, layout: defaultLayout(FINANCE_WIDGETS), expectedRevision: 0 }).catch(() => undefined);
      const { context, page } = await signIn(browser, email, password);
      try {
        await page.setViewportSize({ width: 1440, height: 900 });
        await expectAgreement(page, organizationId, person.rows, name);
        await page.goto(`${base(organizationId)}/finance`);
        const reads = person.capabilities.includes('report.read');
        for (const label of ['Payments received', 'Receivables aging', 'Invoiced and recorded costs']) {
          if (reads) await expect(widget(page, label), `${name}: ${label}`).toBeVisible();
          else await expect(widget(page, label), `${name}: no ${label}`).toHaveCount(0);
        }
        await expect(widget(page, 'Expenses by classification')).toBeVisible();
        await page.screenshot({ path: path.join(OUT, `${name}-dashboard-1440.png`), fullPage: true });
        // The database gives report figures only with report.read: the same rule, not a hidden widget.
        const summary = await memberDb.rpc('finance_dashboard_summary', { p_organization_id: organizationId, p_from: '2020-01-01', p_to: '2100-01-01' });
        if (reads) expect(summary.error, `${name}: report figures`).toBeNull();
        else expect(summary.error?.code, `${name}: report figures refused`).toBe('42501');
        // Permission refusal is this member's: the owner opens the very pages refused to them.
        for (const row of owners.filter((row) => !person.rows.includes(row))) {
          await ownerPage.goto(`${base(organizationId)}/${ROUTE[row]}`);
          await expect(ownerPage.getByRole('heading', { level: 1 }).first()).toBeVisible();
          await expect(notFound(ownerPage), `owner opens ${row}, refused to ${name}`).toHaveCount(0);
        }
      } finally {
        await context.close();
      }
    }
    await ownerContext.close();
  });
});
