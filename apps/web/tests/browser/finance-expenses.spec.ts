import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import type { Db } from '../../lib/db/types';
import { createFixtureAccount } from './fixture-account';
import { foundBusiness } from '../support/founding';
import { grantHomeVerificationPlan } from '../support/home-fixture';
import { setModuleEnabled } from '../../lib/domain/tenancy/modules';
import { createRole } from '../../lib/domain/tenancy/roles';
import { addMember } from '../../lib/domain/tenancy/members';
import { createContact } from '../../lib/domain/contacts/contacts';
import { createWorkItemType } from '../../lib/domain/work-items/types';
import { listWorkItemStatuses } from '../../lib/domain/work-items/statuses';
import { createWorkItem } from '../../lib/domain/work-items/work-items';
import { chooseOption } from './select-field';
import { guardedShot } from './visual-guard';

let org: string, db: Db, email: string, password: string, readerEmail: string;
const out = path.resolve(__dirname, '../../../../.artifacts/finance-expenses');
test.describe.serial('Finance expense lifecycle', () => {
  test.beforeAll(async () => {
    test.setTimeout(120000); mkdirSync(out, { recursive: true });
    const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
    email = `expense-browser-${randomUUID()}@example.test`; password = `pw-${randomUUID()}`; readerEmail = `expense-reader-${randomUUID()}@example.test`;
    for (const address of [email, readerEmail]) { const created = await createFixtureAccount(admin, { email: address, password }); if (created.error) throw created.error; }
    db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } }) as Db;
    const login = await db.auth.signInWithPassword({ email, password }); if (login.error) throw login.error;
    org = await foundBusiness({ ownerEmail: email, name: 'Expense browser verification', currency: 'CAD', timezone: 'America/Toronto' });
    writeFileSync(path.join(out, 'fixtures.json'), JSON.stringify({ disposable: true, organizationIds: [org], accountEmails: [email, readerEmail] }));
    await grantHomeVerificationPlan(org); await setModuleEnabled(db, { organizationId: org, key: 'billing', enabled: true });
    const roleId = await createRole(db, { organizationId: org, name: 'Expense browser reader', capabilities: ['financial_record.read'] });
    await addMember(db, { organizationId: org, email: readerEmail, displayName: 'Expense reader', roleId });
  });
  async function login(page: Page, address = email) {
    await page.goto(`/login?next=${encodeURIComponent(`/organizations/${org}/finance/expenses`)}`);
    await page.getByLabel('Email', { exact: true }).fill(address); await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await page.waitForURL(value => value.pathname.includes('/finance/expenses'));
    await expect(page.getByRole('heading', { name: 'Expenses', exact: true })).toBeVisible();
  }
  test('records, inspects, corrects, reclassifies and manages categories at desktop and phone widths', async ({ page }) => {
    test.setTimeout(240000); await page.setViewportSize({ width: 1440, height: 1000 }); await login(page);
    await expect(page.getByText('No expenses recorded.', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Record expense', exact: true }).click();
    let dialog = page.getByRole('dialog');
    await dialog.getByLabel('Supplier / payee', { exact: true }).fill('Delivery supplier');
    await dialog.getByLabel('Description', { exact: true }).fill('Browser materials receipt');
    await dialog.getByLabel('Amount', { exact: true }).fill('3000.00');
    await dialog.getByLabel('Incurred date', { exact: true }).fill('2026-12-15');
    await chooseOption(dialog.getByLabel('Classification', { exact: true }), 'cogs');
    await chooseOption(dialog.getByLabel('Category', { exact: true }), { label: 'Materials and inventory' });
    await dialog.getByLabel('External source reference', { exact: false }).fill('External receipt 789');
    await dialog.getByLabel('Notes', { exact: false }).fill('Synthetic browser acceptance receipt');
    await dialog.getByRole('button', { name: 'Review expense' }).click();
    await expect(dialog.getByText('Confirm expense', { exact: true })).toBeVisible();
    await guardedShot(page, { url: new RegExp(`/finance/expenses`), content: dialog.getByText('Confirm expense', { exact: true }) }, { path: path.join(out, 'desktop-review.png') });
    await dialog.getByRole('button', { name: 'Confirm and save' }).click();
    await expect(page.getByRole('heading', { name: 'Expense', exact: true })).toBeVisible();
    await expect(page.getByText('External receipt 789', { exact: true })).toBeVisible();
    const { data: saved } = await db.from('expenses').select('*').eq('organization_id', org).eq('description', 'Browser materials receipt');
    expect(saved).toHaveLength(1); expect(saved![0]).toMatchObject({ amount_minor: 300000, classification: 'cogs', currency: 'CAD' });
    await page.getByRole('button', { name: 'Reclassify expense', exact: true }).click(); dialog = page.getByRole('dialog').last();
    await chooseOption(dialog.getByLabel('Classification', { exact: true }), 'opex'); await dialog.getByLabel('Correction reason').fill('Administration expense');
    await dialog.getByRole('button', { name: 'Review expense' }).click(); await dialog.getByRole('button', { name: 'Confirm and save' }).click();
    await expect(page.getByText('Administration expense', { exact: true }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Correct expense', exact: true }).click(); dialog = page.getByRole('dialog').last();
    await dialog.getByLabel('Amount', { exact: true }).fill('2000.00'); await chooseOption(dialog.getByLabel('Classification', { exact: true }), 'capex'); await dialog.getByLabel('Correction reason').fill('Corrected receipt amount');
    await dialog.getByRole('button', { name: 'Review expense' }).click(); await dialog.getByRole('button', { name: 'Confirm and save' }).click();
    await expect(page.getByText('Corrected receipt amount', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm and save' })).toHaveCount(0);
    await expect.poll(async () => (await db.from('expenses').select('id').eq('organization_id', org)).data?.length).toBe(5);
    const totals = await db.rpc('expense_collection', { p_organization_id: org }); expect(totals.error).toBeNull();
    expect((totals.data as unknown as { totals: unknown[] }).totals).toEqual(expect.arrayContaining([{ currency: 'CAD', classification: 'cogs', amount_minor: '0' }, { currency: 'CAD', classification: 'opex', amount_minor: '0' }, { currency: 'CAD', classification: 'capex', amount_minor: '200000' }]));
    await page.goto(`/organizations/${org}/finance/expenses`);
    await page.getByRole('button', { name: 'Manage categories' }).click(); dialog = page.getByRole('dialog');
    await dialog.getByLabel('Category name').fill('Browser category'); await dialog.getByRole('button', { name: 'Create category' }).click();
    await dialog.getByRole('button', { name: 'Edit Browser category', exact: true }).click(); await dialog.getByLabel('Category name').fill('Browser renamed'); await dialog.getByRole('button', { name: 'Save category' }).click();
    await dialog.getByRole('button', { name: 'Edit Browser renamed', exact: true }).click(); await dialog.getByRole('button', { name: 'Archive category' }).click();
    await expect(dialog.getByText('Archived', { exact: true }).filter({ visible: true })).toBeVisible(); await dialog.getByRole('button', { name: 'Done' }).click();
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme }); await page.evaluate(value => { document.documentElement.dataset.scheme = value; document.documentElement.classList.toggle('dark', value === 'dark'); }, scheme);
        await guardedShot(page, { url: `/organizations/${org}/finance/expenses`, content: page.getByRole('heading', { name: 'Expenses', exact: true }) }, { path: path.join(out, `${width}-${scheme}.png`), fullPage: true });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      }
    }
    await page.getByRole('button', { name: 'Record expense', exact: true }).click(); dialog = page.getByRole('dialog');
    await dialog.getByLabel('Description', { exact: true }).fill('Unsaved draft'); await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByText('Discard unsaved changes?', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Record expense', exact: true })).toBeFocused();
    await page.getByRole('button', { name: 'Record expense', exact: true }).click(); dialog = page.getByRole('dialog');
    await dialog.getByLabel('Supplier / payee', { exact: true }).fill('Phone supplier');
    await dialog.getByLabel('Description', { exact: true }).fill('Phone receipt'); await dialog.getByLabel('Amount', { exact: true }).fill('1.00');
    await chooseOption(dialog.getByLabel('Category', { exact: true }), { label: 'Office expenses' });
    await dialog.getByRole('button', { name: 'Review expense' }).click();
    await guardedShot(page, { url: new RegExp('/finance/expenses'), content: dialog.getByText('Confirm expense', { exact: true }) }, { path: path.join(out, 'phone-review.png') });
    await dialog.getByRole('button', { name: 'Confirm and save' }).click();
    await expect(page.getByRole('button', { name: 'Confirm and save' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Expense', exact: true })).toBeVisible();
    await expect.poll(async () => (await db.from('expenses').select('id').eq('organization_id', org).eq('description', 'Phone receipt')).data?.length).toBe(1);
    await guardedShot(page, { url: new RegExp('/finance/expenses'), content: page.getByRole('heading', { name: 'Expense', exact: true }) }, { path: path.join(out, 'phone-inspector.png') });
  });
  test('links related records from the inspector, opens them and counts the expense once', async ({ page }) => {
    test.setTimeout(180000);
    const type = await createWorkItemType(db, { organizationId: org, name: 'Browser roofing', schedulable: false, withStarterStages: true });
    const status = (await listWorkItemStatuses(db, { organizationId: org, typeId: type }))[0].id;
    const job = await createWorkItem(db, { organizationId: org, title: 'Browser roof repair', statusId: status });
    await createContact(db, { organizationId: org, name: 'Browser related contact' });
    const before = (await db.rpc('expense_collection', { p_organization_id: org })).data as unknown as { totals: unknown[] };
    await page.setViewportSize({ width: 1440, height: 1000 }); await login(page);
    await page.locator('[data-inspect-expense]:visible').first().click();
    const drawer = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Expense', exact: true }) });
    await expect(drawer.getByText('Related records', { exact: true })).toBeVisible();
    await drawer.getByRole('button', { name: 'Link record', exact: true }).click();
    let dialog = page.getByRole('dialog').last();
    await dialog.getByRole('radio', { name: 'Work item', exact: true }).check();
    await dialog.getByRole('searchbox', { name: 'Search Work items' }).fill('roof');
    await dialog.getByText('Browser roof repair', { exact: true }).click();
    await expect(dialog.getByText('Costs already recorded on the Work item stay Work costs.', { exact: false })).toBeVisible();
    await dialog.getByRole('button', { name: 'Link record', exact: true }).click();
    await expect(page.getByText('Record linked.', { exact: true })).toBeVisible();
    await drawer.getByRole('button', { name: 'Link record', exact: true }).click(); dialog = page.getByRole('dialog').last();
    await dialog.getByRole('radio', { name: 'Contact', exact: true }).check();
    await dialog.getByRole('searchbox', { name: 'Search contacts' }).fill('Browser related');
    await dialog.getByText('Browser related contact', { exact: true }).click();
    await dialog.getByRole('button', { name: 'Link record', exact: true }).click();
    await expect(drawer.getByRole('link', { name: 'Browser related contact', exact: true })).toBeVisible();
    expect(((await db.rpc('expense_collection', { p_organization_id: org })).data as unknown as { totals: unknown[] }).totals).toEqual(before.totals);
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await guardedShot(page, { url: new RegExp('/finance/expenses'), content: drawer.getByText('Related records', { exact: true }) }, { path: path.join(out, `${width}-related-records.png`) });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await drawer.getByRole('button', { name: 'Remove link to Browser related contact', exact: true }).click();
    await expect(drawer.getByRole('link', { name: 'Browser related contact', exact: true })).toHaveCount(0);
    await drawer.getByRole('link', { name: 'Browser roof repair', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/work/${job}`));
    await expect(page.getByRole('heading', { name: 'Browser roof repair' }).first()).toBeVisible();
  });
  test('read-only role can inspect but has no write controls or operator costs', async ({ page }) => {
    await login(page, readerEmail); await expect(page.getByRole('button', { name: 'Record expense', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Manage categories' })).toHaveCount(0);
    await page.locator('[data-inspect-expense]:visible').last().click(); await expect(page.getByRole('heading', { name: 'Expense', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Correct expense' })).toHaveCount(0);
    await expect(page.getByText('Related records', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Link record' })).toHaveCount(0);
    await page.goto(`/organizations/${org}/finance/costs`); await expect(page.getByRole('heading', { name: 'This page does not exist', exact: true })).toBeVisible();
  });
  test('filters, sorts and pages on the server while the inspector preserves the address', async ({ page }) => {
    test.setTimeout(120000); await login(page);
    const categories = await db.from('expense_categories').select('id').eq('organization_id', org).is('archived_at', null).limit(1);
    for (let i = 0; i < 28; i++) {
      const result = await db.rpc('record_expense', { p_organization_id: org, p_request_id: randomUUID(), p_confirmed: true, p_entry: { supplier: 'Paging supplier', description: `Paging receipt ${String(i).padStart(2, '0')}`, amount_minor: 100, currency: 'CAD', incurred_on: '2026-12-15', classification: 'opex', category_id: categories.data![0].id } });
      if (result.error) throw result.error;
    }
    await page.reload(); await page.getByRole('searchbox', { name: 'Search expenses' }).fill('Paging');
    await page.getByRole('search').getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(page).toHaveURL(/q=Paging/); await expect(page.locator('[data-inspect-expense]:visible')).toHaveCount(25);
    await chooseOption(page.getByRole('combobox', { name: 'Sort expenses' }), 'description');
    await page.getByRole('search').getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(page.locator('[data-inspect-expense]:visible').first()).toHaveText('Paging receipt 00');
    await expect(page.getByRole('region', { name: 'Classification totals' })).toContainText('28.00');
    await page.getByRole('link', { name: 'Next', exact: true }).click(); await expect(page).toHaveURL(/page=2/);
    await expect(page.locator('[data-inspect-expense]:visible')).toHaveCount(3);
    const selected = page.locator('[data-inspect-expense]:visible').first(); await selected.click();
    await expect(page.getByRole('heading', { name: 'Expense', exact: true })).toBeVisible(); await expect(page).toHaveURL(/q=Paging.*page=2.*expense=/);
    await page.keyboard.press('Escape'); await expect(page).not.toHaveURL(/expense=/); await expect(page).toHaveURL(/page=2/);
    await page.getByText('Filters', { exact: true }).click();
    await chooseOption(page.getByLabel('Classification', { exact: true }), 'capex');
    await page.getByLabel('Incurred from', { exact: true }).fill('2026-12-15'); await page.getByLabel('Incurred through', { exact: true }).fill('2026-12-15'); await page.getByLabel('Currency', { exact: true }).fill('CAD');
    await page.getByRole('button', { name: 'Apply filters' }).click();
    await expect(page.getByText('No expenses match these filters.', { exact: true }).filter({ visible: true })).toBeVisible(); await page.getByRole('link', { name: 'Reset', exact: true }).click();
    await expect(page).not.toHaveURL(/q=|classification=/);
  });
});
