import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';
import { expect, test, type Page } from '@playwright/test';
import { financeUrl, loadDemoContext, OWNER_STORAGE_STATE, STAFF_STORAGE_STATE } from './helpers';
import { chooseOption } from './select-field';
import { guardedShot } from './visual-guard';
import { installSyntheticSupplierRates, type SyntheticRates } from './synthetic-supplier-rates';

/**
 * The package simulator's layout and states, captured for review into the ignored
 * `.artifacts/finance-economics/final/`. Assumptions sit beside the results from 1280 pixels and
 * above them below that; nothing scrolls sideways at any width, in light or dark. The Scale plan is
 * fully costed with synthetic supplier, storage and margin figures (`synthetic-supplier-rates.ts`);
 * a draft in a currency with no exchange rate stays incomplete.
 */
const OUT = path.join(__dirname, '..', '..', '..', '..', '.artifacts', 'finance-economics', 'final');
const WIDTHS = [390, 820, 1280, 1440, 1920] as const;

async function scheme(page: Page, value: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: value });
  await page.evaluate((next) => { document.documentElement.dataset.scheme = next; document.documentElement.classList.toggle('dark', next === 'dark'); }, value);
}

const noSidewaysScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test.describe('package economics layout', () => {
  test.use({ storageState: STAFF_STORAGE_STATE });
  test.setTimeout(240_000);
  let pg: Client;
  let rates: SyntheticRates;

  test.beforeAll(async () => {
    pg = new Client({ connectionString: process.env.SUPABASE_DB_URL });
    await pg.connect();
    rates = await installSyntheticSupplierRates(pg, { planLabel: 'Scale', currency: 'CAD' });
  });

  test.afterAll(async () => {
    try { await rates?.remove(); } finally { await pg?.end(); }
  });

  test('states revenue, direct costs, contribution and margin for a fully costed plan', async ({ page }) => {
    mkdirSync(OUT, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 2600 });
    await page.goto(financeUrl('economics/packages'));
    await chooseOption(page.getByLabel('Plan', { exact: true }), { label: 'Scale' });
    const results = page.getByRole('region', { name: 'Results' });
    await expect(results).toHaveAttribute('aria-busy', 'false');
    // Expected usage: 3,000 call minutes (CA$54.00) and 100 GB of storage (CA$5.00).
    await expect(page.getByText('Margin cannot be stated')).toHaveCount(0);
    await expect(results.getByText('At or above target', { exact: true }).first()).toBeVisible();
    const metric = (label: string) => results.locator('[data-slot="metric-tile"]').filter({ has: page.getByText(label, { exact: true }) });
    await expect(metric('Monthly revenue')).toContainText('1,999.00');
    await expect(metric('Direct costs')).toContainText('59.00');
    await expect(metric('Direct costs')).not.toContainText('unknown');
    await expect(metric('Contribution')).toContainText('1,940.00');
    await expect(metric('Gross margin')).toContainText('97');
    // Candidate comparison and usage sensitivity are figures, not dashes, in every row.
    const comparison = page.getByRole('region', { name: 'Candidate prices' });
    await expect(comparison.getByRole('row', { name: /Direct costs/ })).toContainText('59.00');
    const sensitivity = page.getByRole('region', { name: 'Usage sensitivity' });
    await expect(sensitivity.getByRole('row', { name: /^Max allowance/ })).toContainText('118.00');
    await expect(sensitivity.getByText('+ unknown')).toHaveCount(0);
    await guardedShot(page, { url: /economics\/packages/, content: page.getByRole('heading', { name: 'Candidate prices', exact: true }) }, { path: path.join(OUT, 'complete-1440.png'), fullPage: true });
  });

  test('places assumptions beside the results on wide screens and above them on narrow ones', async ({ page }) => {
    mkdirSync(OUT, { recursive: true });
    const url = financeUrl('economics/packages');
    await page.goto(url);
    // A catalogue plan with usage allowances, so every part of the results has something to show.
    await chooseOption(page.getByLabel('Plan', { exact: true }), { label: 'Scale' });
    const assumptions = page.getByRole('region', { name: 'Assumptions' });
    const results = page.getByRole('region', { name: 'Results' });
    for (const width of WIDTHS) {
      // Tall enough to hold the whole simulator: the workspace scrolls inside its own panel.
      await page.setViewportSize({ width, height: width < 1280 ? 4200 : 2600 });
      for (const value of ['light', 'dark'] as const) {
        await scheme(page, value);
        await guardedShot(page, { url, content: page.getByRole('heading', { name: 'Candidate prices', exact: true }) }, { path: path.join(OUT, `overview-${width}-${value}.png`), fullPage: true });
        expect(await noSidewaysScroll(page), `no sideways scroll at ${width} ${value}`).toBe(true);
      }
      const [left, right] = [await assumptions.boundingBox(), await results.boundingBox()];
      if (width >= 1280) {
        expect(right!.x, `results beside assumptions at ${width}`).toBeGreaterThan(left!.x + left!.width - 1);
        expect(right!.width, `results take about two thirds at ${width}`).toBeGreaterThan(left!.width * 1.6);
      } else {
        expect(right!.y, `results below assumptions at ${width}`).toBeGreaterThan(left!.y + left!.height - 1);
      }
    }
  });

  test('captures each state of the simulator', async ({ page }) => {
    mkdirSync(OUT, { recursive: true });
    const url = financeUrl('economics/packages');
    await page.goto(url);
    await page.setViewportSize({ width: 1440, height: 2600 });
    await chooseOption(page.getByLabel('Plan', { exact: true }), { label: 'Scale' });
    const shot = async (name: string, content = page.getByRole('heading', { name: 'Candidate prices', exact: true })) => {
      await guardedShot(page, { url: new RegExp(`${url.replaceAll('/', '\\/')}`), content }, { path: path.join(OUT, `${name}.png`), fullPage: true });
      expect(await noSidewaysScroll(page), name).toBe(true);
    };

    // Custom usage: quantities typed for this simulation only.
    await chooseOption(page.getByLabel('Usage', { exact: true }), 'custom');
    await expect(page.getByRole('button', { name: 'Apply quantities' })).toBeVisible();
    await shot('assumptions-custom');
    await chooseOption(page.getByLabel('Usage', { exact: true }), 'expected');

    // A draft scenario with four candidates, compared side by side.
    const name = `Layout reference ${Date.now()}`;
    await page.getByRole('button', { name: 'New draft scenario' }).click();
    const drawer = page.locator('[data-drawer-body]');
    await page.getByLabel('Name').fill(name);
    await chooseOption(drawer.getByLabel('Plan', { exact: true }), { label: 'Scale' });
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
    await page.getByRole('region', { name: 'Candidate prices' }).getByRole('button', { name: /^\D*699\.00$/ }).click();
    await expect(page.getByRole('region', { name: 'Candidate prices' }).getByRole('button', { name: /^\D*699\.00$/ })).toHaveAttribute('aria-pressed', 'true');
    await shot('candidate-comparison');
    for (const region of ['Candidate prices', 'Usage sensitivity', 'Cost breakdown']) {
      await page.getByRole('region', { name: region }).screenshot({ path: path.join(OUT, `${region.toLowerCase().replaceAll(' ', '-')}-1440.png`) });
    }
    await page.getByRole('button', { name: 'How this is calculated' }).click();
    await page.getByRole('button', { name: 'How this is calculated' }).screenshot({ path: path.join(OUT, 'calculation-1440.png') });
    await page.locator('[data-slot="accordion-content"], [role="region"]').filter({ hasText: 'Rates' }).last().screenshot({ path: path.join(OUT, 'calculation-detail-1440.png') });

    // A scenario in a currency with no exchange rate to the supplier's: the margin cannot be stated.
    await page.getByRole('button', { name: 'New draft scenario' }).click();
    const incomplete = `Incomplete ${Date.now()}`;
    await page.getByLabel('Name').fill(incomplete);
    await chooseOption(drawer.getByLabel('Plan', { exact: true }), { label: 'Scale' });
    await chooseOption(page.getByLabel('Currency', { exact: true }), { value: 'JPY' });
    await page.getByLabel('Candidate price 1', { exact: true }).fill('50000');
    await page.getByRole('button', { name: 'Save scenario' }).click();
    await expect(page.getByText('Scenario saved.')).toBeVisible();
    // Saving closes the drawer and refreshes the page's scenarios; choose only once that has settled.
    await expect(page.getByRole('button', { name: 'Save scenario' })).toBeHidden();
    await page.waitForLoadState('networkidle');
    // The address keeps what is simulated, so a reload opens the same draft scenario.
    await page.reload();
    await expect(page.getByText('Draft · not an agreed price')).toBeVisible();
    await chooseOption(page.getByLabel('Scenario', { exact: true }), { label: incomplete });
    await expect(page.getByText('Margin cannot be stated')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Results' }).getByText('Incomplete', { exact: true }).first()).toBeVisible();
    await shot('incomplete');

    // Refused input keeps what was typed and names the field.
    await page.getByRole('button', { name: 'New draft scenario' }).click();
    const refused = page.getByLabel('Candidate price 1', { exact: true });
    await refused.fill('299,');
    await page.getByRole('button', { name: 'Save scenario' }).click();
    await expect(refused).toHaveAccessibleDescription('Enter a valid amount.');
    await page.screenshot({ path: path.join(OUT, 'invalid-input-1440.png') });
    await page.keyboard.press('Escape');

    // A phone, light and dark, with the drawer open.
    await page.setViewportSize({ width: 390, height: 844 });
    for (const value of ['light', 'dark'] as const) {
      await scheme(page, value);
      await shot(`mobile-${value}`);
    }
    await page.getByRole('button', { name: 'New draft scenario' }).click();
    await expect(page.getByRole('button', { name: 'Save scenario' })).toBeVisible();
    await page.screenshot({ path: path.join(OUT, 'mobile-draft-drawer.png') });
  });
});

test.describe('package economics availability', () => {
  test.use({ storageState: OWNER_STORAGE_STATE });

  test('is not offered to a business without the feature', async ({ page }) => {
    mkdirSync(OUT, { recursive: true });
    await page.goto(`/organizations/${loadDemoContext().organizationId}/finance/economics/packages`);
    await expect(page.getByRole('heading', { name: 'This page does not exist' })).toBeVisible();
    await page.screenshot({ path: path.join(OUT, 'entitlement-unavailable.png') });
  });
});
