import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import type { Database, Db } from '../../lib/db/types';
import { provisionOrganization } from '../../lib/domain/platform/provision';
import { setModuleEnabled } from '../../lib/domain/tenancy/modules';
import { grantPlanProduct } from '../../lib/domain/catalogue/plans';
import { createCustomer } from '../../lib/domain/customers/customers';
import { createFollowUp } from '../../lib/domain/follow-ups/follow-ups';
import { assignPhoneNumber } from '../../lib/domain/reception/numbers';
import { currentMembershipId } from '../../lib/domain/reception/inbox';
import { createWorkItemType } from '../../lib/domain/work-items/types';
import { createWorkItemStatus } from '../../lib/domain/work-items/statuses';
import { createWorkItem } from '../../lib/domain/work-items/work-items';
import { createPriceBookItem } from '../../lib/domain/pricing/price-book';
import { addPricedLine } from '../../lib/domain/pricing/prices';
import { issueInvoice } from '../../lib/domain/billing/invoices';
import { createRole } from '../../lib/domain/tenancy/roles';
import { addMember } from '../../lib/domain/tenancy/members';
import { assignFixturePlan, createFixturePlan, removeFixturePlans } from '../support/plans';
import { createFixtureAccount } from './fixture-account';

/**
 * Help for this page in a real browser (ADR-070), on businesses this spec founds: the header's Help
 * control over Contacts with a contact open, Invoices with an invoice selected, the Dialer in Focus
 * with a number typed, an unsaved Knowledge draft, Activity and Agent; a member who may not use the
 * Dialer reading its Help; a business without invoicing reading Invoices Help; another business; and
 * a phone. Reading Help must never change the page's address or state.
 * No call is placed: the number and calling account are local rows nothing can ring through.
 *
 * Runs in the standalone config: `--project contextual-help`.
 */
const password = `pw-${randomUUID()}`;
const run = randomUUID().slice(0, 8);
const BUSINESS = `Help browser ${run}`;
const OTHER = `Second help browser ${run}`;
let ownerEmail: string, readerEmail: string;
let org: string, otherOrg: string, contactId: string, invoiceId: string;
const plans: string[] = [];

test.describe.serial('Help for this page', () => {
  test.beforeAll(async () => {
    test.setTimeout(180_000);
    const url = process.env.SUPABASE_URL!, connection = process.env.SUPABASE_DB_URL!;
    if (![url, connection].every((value) => ['localhost', '127.0.0.1'].includes(new URL(value).hostname))) throw new Error('Disposable loopback fixtures only');
    const options = { auth: { persistSession: false, autoRefreshToken: false } };
    const admin = createClient<Database>(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, options);
    const db = createClient<Database>(url, process.env.SUPABASE_ANON_KEY!, options) as unknown as Db;
    [ownerEmail, readerEmail] = ['owner', 'reader'].map((label) => `contextual-help-${label}-${run}@example.test`);
    const owner = await createFixtureAccount(admin, { email: ownerEmail, password, email_confirm: true });
    if (owner.error) throw owner.error;
    const reader = await createFixtureAccount(admin, { email: readerEmail, password, email_confirm: true });
    if (reader.error) throw reader.error;
    const pg = new Client(connection);
    await pg.connect();
    try {
      // The owner founds both businesses and switches their modules on through the staff door the
      // other fixtures use, closed again before any browser signs in.
      await pg.query('insert into platform_staff(user_id,name) values($1,$2)', [owner.data.user.id, 'Local contextual Help fixture']);
      const login = await db.auth.signInWithPassword({ email: ownerEmail, password });
      if (login.error) throw login.error;
      org = await provisionOrganization(db, { ownerEmail, name: BUSINESS, currency: 'CAD', timezone: 'America/Toronto', displayName: 'Morgan Lee' });
      otherOrg = await provisionOrganization(db, { ownerEmail, name: OTHER, currency: 'CAD', timezone: 'America/Toronto', displayName: 'Morgan Lee' });
      // The first business holds calling, CRM and Finance, so its invoice is issued the supported way;
      // the second holds calling and CRM only, so its Invoices Help can offer no way in.
      const planId = await createFixturePlan({ key: `contextual_help_${run}`, kind: 'plan', label: 'Local contextual Help', description: 'Local browser fixture only', billable: false });
      for (const productKey of ['comms', 'sales', 'finance']) await grantPlanProduct(db, { planId, productKey });
      const otherPlanId = await createFixturePlan({ key: `contextual_help_other_${run}`, kind: 'plan', label: 'Local contextual Help without Finance', description: 'Local browser fixture only', billable: false });
      for (const productKey of ['comms', 'sales']) await grantPlanProduct(db, { planId: otherPlanId, productKey });
      plans.push(planId, otherPlanId);
      await setModuleEnabled(db, { organizationId: org, key: 'reception', enabled: true });
      await pg.query("insert into organization_commercial_terms(organization_id,product_key,period_start,period_end,quantity,price_minor,currency,recorded_by,note) values($1,'module:reception','2020-01-01','9999-12-31',1,0,'CAD',$2,'Local contextual Help fixture')", [org, owner.data.user.id]);
      await assignFixturePlan({ organizationId: org, planId, periodStart: '2020-01-01', periodEnd: '9999-12-31' });
      await assignFixturePlan({ organizationId: otherOrg, planId: otherPlanId, periodStart: '2020-01-01', periodEnd: '9999-12-31' });

      // Calling: a local number and account, and one person on the call list.
      const number = (await pg.query("insert into public.phone_numbers (organization_id,e164,label,origin,lifecycle,purpose,voice_outbound_enabled,sms_outbound_enabled,voice_inbound_enabled,sms_inbound_enabled) values ($1,'+14385550100','Main line','external','active','main',true,false,false,false) returning id", [org])).rows[0].id;
      await assignPhoneNumber(db, { organizationId: org, phoneNumberId: number, memberId: (await currentMembershipId(db, { organizationId: org }))!, isDefault: true });
      await pg.query("insert into public.organization_provider_bindings (organization_id,provider_key,external_account_id,status) values ($1,'twilio',$2,'active')", [org, `AC${randomUUID().replace(/-/g, '')}`]);
      contactId = await createCustomer(db, { organizationId: org, name: 'Sarah Mitchell', phone: '+14385550194', email: 'sarah@northshore.example.test' });
      await createFollowUp(db, { organizationId: org, customerId: contactId, title: 'Quote follow-up', kind: 'call', dueAt: new Date(Date.now() - 600_000).toISOString() });

      // Finance: one issued invoice.
      const item = await createPriceBookItem(db, { organizationId: org, name: 'Service visit', unit: 'visit', unitAmountMinor: 14500 });
      const typeId = await createWorkItemType(db, { organizationId: org, name: 'Service', schedulable: false });
      const statusId = await createWorkItemStatus(db, { organizationId: org, typeId, name: 'Open', position: 0 });
      const work = await createWorkItem(db, { organizationId: org, statusId, title: 'Boiler repair', customerId: contactId });
      await addPricedLine(db, { workItemId: work, priceBookItemId: item, quantity: 1 });
      invoiceId = await issueInvoice(db, { workItemId: work, issuedAt: new Date(Date.now() - 86_400_000).toISOString(), dueAt: new Date(Date.now() + 14 * 86_400_000).toISOString() });

      // A member who may read documentation and Knowledge, and use nothing operational.
      const readerRole = await createRole(db, { organizationId: org, name: 'Documentation reader', capabilities: ['knowledge.read'] });
      await addMember(db, { organizationId: org, email: readerEmail, displayName: 'Riley Chen', roleId: readerRole });
    } finally {
      await pg.query('delete from platform_staff where user_id=$1', [owner.data.user.id]).catch(() => undefined);
      await pg.end();
    }
  });

  test.afterAll(async () => {
    await removeFixturePlans(plans);
  });

  const contexts: BrowserContext[] = [];
  test.afterEach(async () => {
    await Promise.all(contexts.splice(0).map((context) => context.close()));
  });

  async function signIn(browser: Browser, email: string, next: string, viewport = { width: 1440, height: 1000 }): Promise<Page> {
    const context = await browser.newContext({ viewport });
    contexts.push(context);
    const page = await context.newPage();
    await page.goto(`/login?next=${encodeURIComponent(next)}`);
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await page.waitForURL((address) => address.pathname === next.split('?')[0]);
    return page;
  }
  const helpControl = (page: Page) => page.getByRole('button', { name: 'Help for this page', exact: true });
  const helpPanel = (page: Page) => page.getByRole('dialog', { name: 'Help', exact: true });
  const pagePanel = (page: Page) => page.locator('aside[aria-label="Page panel"]');
  async function openHelp(page: Page, heading: string) {
    await helpControl(page).click();
    const panel = helpPanel(page);
    await expect(panel.getByRole('heading', { level: 2, name: heading })).toBeVisible();
    await expect(panel.getByRole('status')).toHaveCount(0);
    return panel;
  }
  const articles = (panel: ReturnType<typeof helpPanel>) => panel.getByRole('list').first().getByRole('button');

  test('Contacts: an open contact, Activity and Agent keep their place while Help is read', async ({ browser }) => {
    const page = await signIn(browser, ownerEmail, `/organizations/${org}/crm/contacts?contact=${contactId}`);
    await expect(pagePanel(page)).toContainText('Sarah Mitchell');
    const address = page.url();

    const panel = await openHelp(page, 'Help for Contacts');
    await expect(articles(panel).first()).toContainText('Import and review contacts');
    await expect(panel.getByRole('heading', { level: 3, name: 'More in CRM' })).toBeVisible();
    await expect(helpControl(page)).toHaveAttribute('aria-expanded', 'true');
    // The contact shares the footprint: hidden while Help shows, never closed.
    await expect(pagePanel(page)).toBeHidden();
    await articles(panel).first().click();
    await expect(panel.getByRole('heading', { level: 2, name: 'Import and review contacts' })).toBeVisible();
    expect(page.url()).toBe(address);

    // Activity replaces Help in the same place, and Help comes back where it was.
    await page.getByRole('button', { name: 'Organization activity' }).click();
    await expect(page.getByRole('dialog', { name: 'Organization activity' })).toBeVisible();
    await expect(panel).toBeHidden();
    await helpControl(page).click();
    await expect(panel.getByRole('heading', { level: 2, name: 'Import and review contacts' })).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Organization activity' })).toBeHidden();

    // Agent keeps its own panel: the last one opened shows, and neither is rebuilt.
    await page.getByRole('button', { name: 'Agent', exact: true }).click();
    const agent = page.getByRole('complementary', { name: 'Agent' });
    await expect(agent).toBeVisible();
    await agent.evaluate((element) => { element.setAttribute('data-kept', 'yes'); });
    await helpControl(page).click();
    await expect(panel.getByRole('heading', { level: 2, name: 'Import and review contacts' })).toBeVisible();
    await page.getByRole('button', { name: 'Agent', exact: true }).click();
    await expect(agent).toHaveAttribute('data-kept', 'yes');
    // Closing Agent uncovers Help, still on the article being read.
    await agent.getByRole('button', { name: 'Close Agent' }).click();
    await expect(panel.getByRole('heading', { level: 2, name: 'Import and review contacts' })).toBeVisible();
    await panel.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(panel).toBeHidden();
    await expect(helpControl(page)).toBeFocused();
    await expect(pagePanel(page)).toContainText('Sarah Mitchell');
    expect(page.url()).toBe(address);
  });

  test('Invoices: the selected invoice stays selected, and search stays in the panel', async ({ browser }) => {
    const page = await signIn(browser, ownerEmail, `/organizations/${org}/finance/invoices?invoice=${invoiceId}`);
    await expect(pagePanel(page)).toContainText('Sarah Mitchell');
    const address = page.url();
    const panel = await openHelp(page, 'Help for Invoices');
    await expect(articles(panel).first()).toContainText('Create and manage invoices');
    await articles(panel).first().click();
    await expect(panel.getByRole('link', { name: 'Open Invoices' })).toHaveAttribute('href', `/organizations/${org}/finance/invoices`);
    await panel.getByRole('button', { name: 'Back to help results' }).click();
    const search = panel.getByRole('searchbox', { name: 'Search help' });
    await search.fill('callback');
    await expect(panel.getByRole('region', { name: 'Search results' })).toContainText('Schedule and work callbacks');
    await search.fill(`qwxyz${run}`);
    await expect(panel.getByRole('status')).toHaveText(new RegExp(`Nothing in Help matches “qwxyz${run}”`));
    expect(page.url()).toBe(address);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(helpControl(page)).toBeFocused();
    await expect(pagePanel(page)).toContainText('Sarah Mitchell');
    expect(page.url()).toBe(address);
  });

  test('Dialer: Focus and a typed number stay as they were, and Open goes to the Dialer', async ({ browser }) => {
    const page = await signIn(browser, ownerEmail, `/organizations/${org}/calls`);
    // A number typed and not yet called, in Focus: nothing is placed, and nothing may be lost.
    const calling = page.getByRole('region', { name: 'Calling console' });
    await expect(calling).toContainText('(438)555-0194');
    await calling.getByRole('button', { name: 'Dial a number', exact: true }).click();
    await expect(calling).toHaveAttribute('data-state', 'manual');
    const dial = page.getByRole('textbox', { name: 'Number to call' });
    await dial.fill('+14385550177');
    await page.getByRole('button', { name: 'Focus', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Focus', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(dial).toHaveValue('(438)555-0177');
    const address = page.url();

    const panel = await openHelp(page, 'Help for Dialer');
    await expect(articles(panel)).toHaveText([/Schedule and work callbacks/, /The Dialer and the call list/]);
    await articles(panel).nth(1).click();
    await expect(panel.getByRole('link', { name: 'Open Dialer' })).toHaveAttribute('href', `/organizations/${org}/calls`);
    await panel.getByRole('button', { name: 'Back to help results' }).click();
    await expect(articles(panel).nth(1)).toBeFocused();
    await page.keyboard.press('Escape');

    await expect(page.getByRole('button', { name: 'Focus', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(dial).toHaveValue('(438)555-0177');
    expect(page.url()).toBe(address);
  });

  test('Knowledge: an unsaved draft is kept and never asked about until the page is left', async ({ browser }) => {
    const page = await signIn(browser, ownerEmail, `/organizations/${org}/library/knowledge/new`);
    const asked: string[] = [];
    page.on('dialog', (dialog) => { asked.push(dialog.message()); void dialog.dismiss(); });
    const title = `Draft kept ${run}`;
    await page.getByRole('textbox', { name: 'Title' }).fill(title);
    await page.getByRole('textbox', { name: /Body/ }).fill('A paragraph nobody has saved.');

    const panel = await openHelp(page, 'Help for Knowledge');
    await expect(articles(panel)).toHaveText([/Knowledge articles/, /Knowledge sources for AI agents/]);
    await articles(panel).first().click();
    await expect(panel.getByRole('link', { name: 'Open Knowledge' })).toHaveAttribute('href', `/organizations/${org}/library/knowledge`);
    await panel.getByRole('region', { name: 'Related articles' }).getByRole('button', { name: /Knowledge sources for AI agents/ }).click();
    await expect(panel.getByRole('heading', { level: 2, name: 'Knowledge sources for AI agents' })).toBeVisible();
    await panel.getByRole('button', { name: 'Back to Knowledge articles' }).click();
    expect(asked).toEqual([]);

    // Leaving for the full article is an ordinary link: the editor's own guard asks, and staying keeps everything.
    await panel.getByRole('link', { name: 'Open full page' }).click();
    await expect.poll(() => asked.length).toBe(1);
    expect(asked[0]).toContain('unsaved changes');
    await page.keyboard.press('Escape');
    expect(new URL(page.url()).pathname).toBe(`/organizations/${org}/library/knowledge/new`);
    await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue(title);
    await expect(page.getByRole('textbox', { name: /Body/ })).toHaveValue('A paragraph nobody has saved.');
  });

  test('a member who cannot use the Dialer reads its Help with no way in', async ({ browser }) => {
    const page = await signIn(browser, readerEmail, `/organizations/${org}/library/knowledge`);
    const panel = await openHelp(page, 'Help for Knowledge');
    await panel.getByRole('searchbox', { name: 'Search help' }).fill('callbacks');
    await panel.getByRole('region', { name: 'Search results' }).getByRole('button', { name: /Schedule and work callbacks/ }).click();
    await expect(panel.getByRole('heading', { level: 2, name: 'Schedule and work callbacks' })).toBeVisible();
    await expect(panel.getByRole('link', { name: 'Open full page' })).toBeVisible();
    await expect(panel.getByRole('link', { name: 'Open Dialer' })).toHaveCount(0);
  });

  test('a business without invoicing reads its Help with no way in', async ({ browser }) => {
    const page = await signIn(browser, ownerEmail, `/organizations/${otherOrg}/library/knowledge`);
    const panel = await openHelp(page, 'Help for Knowledge');
    await panel.getByRole('searchbox', { name: 'Search help' }).fill('invoices');
    await panel.getByRole('region', { name: 'Search results' }).getByRole('button', { name: /Create and manage invoices/ }).click();
    await expect(panel.getByRole('heading', { level: 2, name: 'Create and manage invoices' })).toBeVisible();
    await expect(panel.getByRole('link', { name: 'Open full page' })).toBeVisible();
    await expect(panel.getByRole('link', { name: 'Open Invoices' })).toHaveCount(0);
  });

  test('another business starts Help again', async ({ browser }) => {
    const page = await signIn(browser, ownerEmail, `/organizations/${org}/crm/contacts`);
    const panel = await openHelp(page, 'Help for Contacts');
    await articles(panel).first().click();
    await expect(panel.getByRole('heading', { level: 2, name: 'Import and review contacts' })).toBeVisible();
    await page.getByRole('button', { name: BUSINESS, exact: true }).click();
    await page.getByRole('menuitem', { name: new RegExp(OTHER) }).click();
    await page.waitForURL((address) => address.pathname.startsWith(`/organizations/${otherOrg}/`));
    await expect(helpPanel(page)).toBeHidden();
    await helpControl(page).click();
    await expect(helpPanel(page).getByRole('heading', { level: 2, name: 'Import and review contacts' })).toHaveCount(0);
    await expect(helpPanel(page).getByRole('searchbox', { name: 'Search help' })).toBeVisible();
  });

  test('Help fits every width, light and dark, over the pages it serves', async ({ browser }, testInfo) => {
    test.setTimeout(240_000);
    const page = await signIn(browser, ownerEmail, `/organizations/${org}/crm/contacts?contact=${contactId}`);
    const shot = async (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
    // Either side of each layout change: phone below 768, overlay below 1280, docked below 1720.
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      for (const width of [390, 767, 768, 820, 1279, 1280, 1440, 1719, 1720, 1920]) {
        await page.setViewportSize({ width, height: width < 768 ? 844 : 1000 });
        await page.goto(`/organizations/${org}/crm/contacts?contact=${contactId}`);
        const panel = await openHelp(page, 'Help for Contacts');
        await expect(panel).toHaveAttribute('data-presentation', width < 768 ? 'fullscreen' : 'overlay');
        const box = (await panel.boundingBox())!;
        const header = (await page.getByRole('button', { name: 'Help for this page', exact: true }).boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
        expect(box.y).toBeGreaterThanOrEqual(header.y + header.height);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        await shot(`contacts-${width}-${colorScheme}`);
      }
    }
    await page.emulateMedia({ colorScheme: 'light' });
    await page.setViewportSize({ width: 1440, height: 1000 });
    for (const [name, path, heading] of [
      ['dialer', `/organizations/${org}/calls`, 'Help for Dialer'],
      ['invoices', `/organizations/${org}/finance/invoices?invoice=${invoiceId}`, 'Help for Invoices'],
      ['knowledge-editor', `/organizations/${org}/library/knowledge/new`, 'Help for Knowledge'],
    ] as const) {
      await page.goto(path);
      await openHelp(page, heading);
      await shot(name);
    }
    const panel = helpPanel(page);
    await panel.getByRole('searchbox', { name: 'Search help' }).fill('invoice');
    await expect(panel.getByRole('region', { name: 'Search results' })).toBeVisible();
    await shot('search');
    await panel.getByRole('region', { name: 'Search results' }).getByRole('button').first().click();
    await expect(panel.getByRole('link', { name: 'Open full page' })).toBeVisible();
    await shot('reading');
    await page.setViewportSize({ width: 390, height: 844 });
    await shot('reading-phone');
  });

  test('phone: fullscreen beneath the header, with Back, Close and search in reach', async ({ browser }) => {
    const page = await signIn(browser, ownerEmail, `/organizations/${org}/crm/contacts`, { width: 390, height: 844 });
    await expect(page.getByRole('button', { name: 'Organization activity' })).toBeVisible();
    const panel = await openHelp(page, 'Help for Contacts');
    await expect(panel).toHaveAttribute('data-presentation', 'fullscreen');
    await expect(panel.getByRole('searchbox', { name: 'Search help' })).toBeInViewport();
    await articles(panel).first().click();
    await expect(panel.getByRole('button', { name: 'Back to help results' })).toBeInViewport();
    await expect(panel.getByRole('button', { name: 'Close', exact: true })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const box = (await panel.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  });
});
