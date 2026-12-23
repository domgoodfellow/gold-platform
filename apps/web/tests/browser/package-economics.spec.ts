import { expect, test } from '@playwright/test';
import { financeUrl, STAFF_STORAGE_STATE } from './helpers';
import { chooseOption, selectFieldValue } from './select-field';

test.describe('package economics', () => {
  test.use({ storageState: STAFF_STORAGE_STATE });

  test('keeps Plan, draft scenario, and agreement simulation sources visibly distinct', async ({ page }) => {
    await page.goto(financeUrl('planning?view=packages'));
    await expect(page.getByRole('heading', { name: 'Planning', level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Package simulator' })).toHaveAttribute('aria-current', 'page');
    await expect(selectFieldValue(page.getByLabel('Simulate', { exact: true }))).toHaveValue('plan_default');
    await expect(page.getByText('Published plan price')).toBeVisible();
    for (const heading of ['Assumptions', 'Usage sensitivity', 'Cost breakdown']) {
      await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    }
    // A published plan has one price, already in the headline figures: no candidate table repeats it.
    await expect(page.getByRole('heading', { name: 'Candidate prices', exact: true })).toHaveCount(0);
    for (const metric of ['Monthly revenue', 'Direct costs', 'Contribution', 'Gross margin']) {
      // Within the simulator's results: Product pricing, mounted but hidden, has metric tiles of its own.
      await expect(page.getByRole('region', { name: 'Results' }).locator('[data-slot="metric-tile"]').filter({ hasText: metric })).toBeVisible();
    }
    await expect(page.getByRole('row', { name: /^Max allowance/ })).toBeVisible();
    await expect(page.getByText('Based on current rates')).toBeVisible();

    const name = `Reference customer ${Date.now()}`;
    await page.getByRole('button', { name: 'New draft scenario' }).click();
    await page.getByLabel('Name').fill(name);
    for (const [index, amount] of ['499', '699', '899', '999'].entries()) {
      if (index > 0) await page.getByRole('button', { name: 'Add price' }).click();
      await page.getByLabel(`Candidate price ${index + 1}`, { exact: true }).fill(amount);
    }
    await page.getByRole('button', { name: 'Save scenario' }).click();
    await expect(page.getByText('Scenario saved.')).toBeVisible();
    // Saving closes the drawer and refreshes the page's scenarios; choose only once that has settled.
    await expect(page.getByRole('button', { name: 'Save scenario' })).toBeHidden();
    await page.waitForLoadState('networkidle');

    await chooseOption(page.getByLabel('Simulate', { exact: true }), 'draft_scenario');
    await chooseOption(page.getByLabel('Scenario', { exact: true }), { label: name });
    await expect(page.getByText('Draft · not an agreed price')).toBeVisible();
    const candidates = page.getByRole('region', { name: 'Candidate prices' });
    // The draft is priced in the business's own currency; the amounts are what matter here.
    for (const amount of [/^\D*499\.00$/, /^\D*699\.00$/, /^\D*899\.00$/, /^\D*999\.00$/]) {
      await expect(candidates.getByRole('button', { name: amount })).toBeVisible();
    }

    // The chosen price is kept when the usage profile changes.
    await candidates.getByRole('button', { name: /^\D*899\.00$/ }).click();
    await expect(candidates.getByRole('button', { name: /^\D*899\.00$/ })).toHaveAttribute('aria-pressed', 'true');
    await chooseOption(page.getByLabel('Usage', { exact: true }), 'heavy');
    await expect(selectFieldValue(page.getByLabel('Usage', { exact: true }))).toHaveValue('heavy');
    await expect(page.getByRole('row', { name: /^Heavy/ })).toHaveAttribute('aria-current', 'true');
    await expect(candidates.getByRole('button', { name: /^\D*899\.00$/ })).toHaveAttribute('aria-pressed', 'true');
  });

  test('refuses a malformed price and keeps what was typed', async ({ page }) => {
    await page.goto(financeUrl('planning?view=packages'));
    await page.getByRole('button', { name: 'New draft scenario' }).click();
    await page.getByLabel('Name').fill(`Refused ${Date.now()}`);
    const price = page.getByLabel('Candidate price 1', { exact: true });
    await price.fill('299,');
    await page.getByRole('button', { name: 'Save scenario' }).click();
    await expect(price).toHaveAccessibleDescription('Enter a valid amount.');
    await expect(price).toHaveAttribute('aria-invalid', 'true');
    await expect(price).toHaveValue('299,');
    await page.keyboard.press('Escape');
    // Opening the drawer again starts a new form, without the earlier refusal.
    await page.getByRole('button', { name: 'New draft scenario' }).click();
    await expect(page.getByLabel('Candidate price 1', { exact: true })).toHaveValue('');
    await expect(page.getByText('Some fields need correcting.')).toHaveCount(0);
    await page.keyboard.press('Escape');

    await chooseOption(page.getByLabel('Monthly price', { exact: true }), { value: 'custom' });
    const custom = page.getByRole('textbox', { name: /^Monthly price in / });
    await custom.fill('299,abc,499');
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(custom).toHaveAccessibleDescription('Enter a valid amount.');
    await expect(custom).toHaveValue('299,abc,499');
  });
});
