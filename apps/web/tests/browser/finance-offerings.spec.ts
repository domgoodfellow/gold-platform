import path from 'node:path';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { OWNER_STORAGE_STATE, loadDemoContext } from './helpers';
import { signInOwner } from './finance-fixtures';
import { setModuleEnabled } from '../../lib/domain/tenancy/modules';
import { createRecurringItem, recordItemPrice } from '../../lib/domain/pricing/recurring-items';
import { guardedShot } from './visual-guard';
import { chooseOption } from './select-field';

/**
 * Finance → Planning → Offerings in the browser (ADR-074): the Digital Receptionist built from two
 * catalog items and typed planning components comes to US$1,500 one-time, then US$222 recurring base
 * and US$80 estimated usage: US$302 projected a month at 2,000 SMS segments; voice
 * added and removed changes only its own lines; the offering is saved, revised, reopened from its
 * address and from History; and the workspace fits a phone. Screenshots go to
 * `.artifacts/finance-offerings/`, outside Git. Nothing in the catalog changes.
 */
const OUT = path.join(__dirname, '../../../../.artifacts/finance-offerings');
const suffix = Date.now().toString(36);
const NAME = `Digital Receptionist ${suffix}`;
const planningUrl = (organizationId: string) => `/organizations/${organizationId}/finance/planning?view=offerings`;
const main = (page: Page) => page.getByRole('main');
/** Product pricing stays mounted, hidden, beside Offerings: only what is shown is ours. */
const shown = (locator: Locator) => locator.filter({ visible: true });
const drawer = (page: Page) => page.locator('[data-drawer-body]').filter({ hasText: 'Start from' });
const metric = (page: Page, id: string) => shown(main(page).getByTestId(id));

async function addTyped(page: Page, fields: [string, string][], usage?: [string, string][]) {
  await main(page).getByRole('button', { name: 'Add component' }).click();
  for (const [label, value] of fields) await drawer(page).getByLabel(label, { exact: true }).fill(value);
  if (usage) {
    await drawer(page).getByRole('checkbox', { name: 'Usage-based price' }).click();
    for (const [label, value] of usage) await drawer(page).getByLabel(label, { exact: true }).fill(value);
  }
  await page.getByRole('button', { name: 'Add component' }).last().click();
  await expect(drawer(page)).toHaveCount(0);
}
async function addFromCatalog(page: Page, name: string) {
  await main(page).getByRole('button', { name: 'Add component' }).click();
  await chooseOption(drawer(page).getByLabel('Start from', { exact: true }), { label: new RegExp(`^${name}`) });
  await page.getByRole('button', { name: 'Add component' }).last().click();
  await expect(drawer(page)).toHaveCount(0);
}

test.describe.serial('Finance planning: offerings', () => {
  test.use({ storageState: OWNER_STORAGE_STATE });
  test.beforeAll(async () => {
    test.setTimeout(180_000);
    const { db } = await signInOwner();
    const { organizationId } = loadDemoContext();
    await setModuleEnabled(db, { organizationId, key: 'billing', enabled: true });
    const effectiveFrom = new Date(Date.now() - 60_000).toISOString();
    for (const [name, amountMinor] of [[`AI assistant ${suffix}`, 14_900], [`CRM ${suffix}`, 4_900]] as const) {
      const itemId = await createRecurringItem(db, { organizationId, name, unit: 'month' });
      await recordItemPrice(db, { organizationId, itemId, currency: 'USD', amountMinor, billingInterval: 'month', effectiveFrom });
    }
  });

  test('builds the Digital Receptionist, adds and removes voice, saves, revises and reopens it', async ({ page }) => {
    test.setTimeout(300_000);
    const clientErrors: string[] = [];
    page.on('pageerror', (error) => clientErrors.push(error.message));
    const { organizationId } = loadDemoContext();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(planningUrl(organizationId));
    await expect(page.getByRole('link', { name: 'Offerings', exact: true })).toHaveAttribute('aria-current', 'page');
    await chooseOption(shown(main(page).getByLabel('Currency', { exact: true })), { value: 'USD' });

    await addTyped(page, [['Name', 'Setup'], ['One-time price', '1500'], ['One-time cost', '400']]);
    await addFromCatalog(page, `AI assistant ${suffix}`);
    await addFromCatalog(page, `CRM ${suffix}`);
    await addTyped(page, [['Name', 'Email'], ['Recurring price', '19'], ['Monthly cost', '2']]);
    await addTyped(page, [['Name', 'SMS sender'], ['Recurring price', '5'], ['Monthly cost', '0']],
      [['Unit', 'segment'], ['Price per unit', '0.04'], ['Included a month', '0'], ['Expected a month', '2000'], ['Cost per usage unit', '0.015']]);

    await expect(metric(page, 'one-time-revenue')).toHaveText('US$1,500.00');
    await expect(metric(page, 'recurring-base')).toHaveText('US$222.00');
    await expect(metric(page, 'usage-revenue')).toHaveText('US$80.00');
    await expect(metric(page, 'monthly-revenue')).toHaveText('US$302.00');
    // The catalog items carry no expected cost here, so their monthly cost is unknown, not zero.
    await expect(metric(page, 'monthly-cost')).toHaveText('Unknown');
    await expect(metric(page, 'gross-margin')).toHaveText('Unknown');
    await expect(shown(main(page).getByText('US$32.00 known · 2 missing'))).toBeVisible();
    await expect(shown(main(page).getByRole('row', { name: /^Setup/ })).getByRole('cell').nth(6)).toHaveText('—');
    await main(page).evaluate((node) => { node.closest('[data-scroll-root]')?.scrollTo(0, 0); window.scrollTo(0, 0); });
    await guardedShot(page, { url: new RegExp(`/organizations/${organizationId}/finance/planning`), content: metric(page, 'monthly-revenue') },
      { path: path.join(OUT, 'digital-receptionist-top-1440.png') });
    await page.getByRole('button', { name: 'How this is calculated' }).click();
    await guardedShot(page, { url: new RegExp(`/organizations/${organizationId}/finance/planning`), content: shown(main(page).getByRole('table', { name: 'Components' })) },
      { path: path.join(OUT, 'digital-receptionist-1440.png'), fullPage: true });

    // Voice, added and removed on its own: no other line moves.
    await addTyped(page, [['Name', 'Voice number'], ['Recurring price', '3'], ['Monthly cost', '1']]);
    await expect(metric(page, 'monthly-revenue')).toHaveText('US$305.00');
    await addTyped(page, [['Name', 'Voice minutes']], [['Unit', 'minute'], ['Price per unit', '0.09'], ['Expected a month', '500'], ['Cost per usage unit', '0.03']]);
    await expect(metric(page, 'monthly-revenue')).toHaveText('US$350.00');
    await guardedShot(page, { url: new RegExp(`/organizations/${organizationId}/finance/planning`), content: shown(main(page).getByRole('table', { name: 'Components' })) },
      { path: path.join(OUT, 'with-voice-1440.png'), fullPage: true });
    await main(page).getByRole('button', { name: 'Remove Voice minutes' }).click();
    await expect(metric(page, 'monthly-revenue')).toHaveText('US$305.00');
    await main(page).getByRole('button', { name: 'Remove Voice number' }).click();
    await expect(metric(page, 'monthly-revenue')).toHaveText('US$302.00');
    await expect(metric(page, 'one-time-revenue')).toHaveText('US$1,500.00');

    // Save, then reopen from the address.
    await main(page).getByRole('button', { name: 'Save', exact: true }).click();
    const save = page.getByRole('dialog', { name: 'Save offering' });
    await save.getByLabel('Name').fill(NAME);
    await save.getByRole('button', { name: 'Save offering' }).click();
    await expect(page.getByText(`Saved ${NAME}`)).toBeVisible();
    await expect(shown(main(page).getByText('Saved', { exact: true }))).toBeVisible();
    await expect(page).toHaveURL(/offering=/);
    await page.reload();
    await expect(shown(main(page).getByTestId('offering-name'))).toHaveText(NAME);
    await expect(metric(page, 'monthly-revenue')).toHaveText('US$302.00');
    await expect(shown(main(page).getByText('Saved', { exact: true }))).toBeVisible();

    // Revision 2 with voice; History opens revision 1 again.
    await addTyped(page, [['Name', 'Voice number'], ['Recurring price', '3'], ['Monthly cost', '1']]);
    await expect(shown(main(page).getByText('Not saved'))).toBeVisible();
    await main(page).getByRole('button', { name: 'Save', exact: true }).click();
    const revise = page.getByRole('dialog', { name: 'Save revision 2' });
    await revise.getByLabel('What changed').fill('Voice number added');
    await revise.getByRole('button', { name: 'Save revision' }).click();
    await expect(page.getByText('Saved revision 2')).toBeVisible();
    await shown(main(page).getByRole('button', { name: 'Offering actions' })).click();
    await page.getByRole('menuitem', { name: 'History…' }).click();
    const history = page.getByRole('dialog', { name: `History of ${NAME}` });
    await expect(history.getByRole('row')).toHaveCount(3);
    await expect(history.getByText('Voice number added')).toBeVisible();
    await guardedShot(page, { url: new RegExp(`/organizations/${organizationId}/finance/planning`), content: history }, { path: path.join(OUT, 'history-1440.png') });
    await history.getByRole('button', { name: 'Open revision 1' }).click();
    await expect(metric(page, 'monthly-revenue')).toHaveText('US$302.00');
    await expect(shown(main(page).getByText('Revision 2 is current'))).toBeVisible();
    await expect(page).toHaveURL(/offeringRevision=1/);

    // A phone: the same offering, nothing wider than the screen.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(page.url());
    await expect(metric(page, 'monthly-revenue')).toHaveText('US$302.00');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await guardedShot(page, { url: new RegExp(`/organizations/${organizationId}/finance/planning`), content: metric(page, 'monthly-revenue') },
      { path: path.join(OUT, 'digital-receptionist-390.png'), fullPage: true });
    await main(page).getByRole('button', { name: 'Add component' }).click();
    await expect(drawer(page)).toBeVisible();
    await guardedShot(page, { url: new RegExp(`/organizations/${organizationId}/finance/planning`), content: drawer(page) }, { path: path.join(OUT, 'add-component-390.png') });
    expect(clientErrors).toEqual([]);
  });
});
