import { randomUUID } from 'node:crypto';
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
 * `.artifacts/finance-scenarios/final/packages/` (the 2.1.5 captures under finance-planning stay as they were). Assumptions sit beside the results from 1280 pixels and
 * above them below that; nothing scrolls sideways at any width, in light or dark. The Scale plan is
 * fully costed with synthetic supplier, storage and margin figures (`synthetic-supplier-rates.ts`);
 * a draft in a currency with no exchange rate stays incomplete. A synthetic annual price for the
 * same plan, written and removed by this run, shows the annual basis.
 */
const OUT = path.join(__dirname, '..', '..', '..', '..', '.artifacts', 'finance-scenarios', 'final', 'packages');
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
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
  const annualSource = `synthetic browser test annual price ${randomUUID().slice(0, 8)}`;

  test.beforeAll(async () => {
    pg = new Client({ connectionString: process.env.SUPABASE_DB_URL });
    await pg.connect();
    rates = await installSyntheticSupplierRates(pg, { planLabel: 'Scale', currency: 'CAD' });
    // CA$19,990.00 a year: twelve rounded months of CA$1,665.83 leave CA$0.04, which the simulator names.
    await pg.query(`insert into public.price_book_item_prices (plan_id, currency, amount_minor, billing_interval, effective_from, approval_state, source, note)
      select id, 'CAD', 1999000, 'year', now() - interval '1 day', 'approved', $1, 'Synthetic: browser test only' from public.platform_plans where label = 'Scale' and kind = 'plan' limit 1`, [annualSource]);
  });

  test.afterAll(async () => {
    try {
      await pg?.query('delete from public.price_book_item_prices where source = $1', [annualSource]);
      await rates?.remove();
    } finally { await pg?.end(); }
  });

  test('reads an annual price as its monthly equivalent, with the contract and the cash it brings', async ({ page }) => {
    mkdirSync(OUT, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 2600 });
    await page.goto(financeUrl('planning?view=packages'));
    await chooseOption(page.getByLabel('Plan', { exact: true }), { label: 'Scale' });
    const results = page.getByRole('region', { name: 'Results' });
    await expect(results).toHaveAttribute('aria-busy', 'false');
    const metric = (label: string) => results.locator('[data-slot="metric-tile"]').filter({ has: page.getByText(label, { exact: true }) });
    await expect(metric('Monthly revenue')).toContainText('1,999.00');
    await guardedShot(page, { url: /finance\/planning/, content: page.getByRole('heading', { name: 'Usage sensitivity', exact: true }) }, { path: path.join(OUT, 'monthly-basis-1440.png'), fullPage: true });
    await chooseOption(page.getByLabel('Price basis', { exact: true }), 'year');
    await expect(page).toHaveURL(/view=packages/);
    await expect(page).toHaveURL(/basis=year/);
    await expect(results).toHaveAttribute('aria-busy', 'false');
    await expect(metric('Monthly revenue')).toContainText('1,665.83');
    const billing = results.getByRole('region', { name: 'Billing basis' });
    await expect(billing).toContainText('19,990.00 per year');
    await expect(billing).toContainText('1,665.83');
    await expect(billing).toContainText('twelve months leave CA$0.04 by rounding');
    await expect(billing).toContainText('19,990.00 in month 1, nothing in months 2 to 12');
    await expect(page.getByLabel('Annual price', { exact: true })).toBeVisible();
    await guardedShot(page, { url: /finance\/planning/, content: page.getByRole('heading', { name: 'Billing basis', exact: true }) }, { path: path.join(OUT, 'annual-basis-1440.png'), fullPage: true });
    // A reload opens the same simulation on the same basis.
    await page.reload();
    await expect(metric('Monthly revenue')).toContainText('1,665.83');
  });

  test('keeps what is typed in Product pricing while the Package simulator is open, and follows Back', async ({ page }) => {
    await page.goto(financeUrl('planning?view=packages'));
    // Counted only once the simulator has rendered, so an unfinished page is never read as one view.
    await expect(page.getByRole('heading', { name: 'Usage sensitivity', exact: true })).toBeVisible();
    const pricing = page.getByRole('link', { name: 'Product pricing', exact: true });
    test.skip(await pricing.count() === 0, 'GildOps holds no pricing Feature in this run, so Planning offers one view.');
    await pricing.click();
    await expect(page).toHaveURL(/view=pricing/);
    await page.getByLabel('Labor hours', { exact: true }).fill('5');
    await page.getByRole('link', { name: 'Package simulator', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Usage sensitivity', exact: true })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/view=pricing/);
    await expect(page.getByLabel('Labor hours', { exact: true })).toHaveValue('5');
  });

  test('states revenue, direct costs, contribution and margin for a fully costed plan', async ({ page }) => {
    mkdirSync(OUT, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 2600 });
    await page.goto(financeUrl('planning?view=packages'));
    await chooseOption(page.getByLabel('Plan', { exact: true }), { label: 'Scale' });
    const results = page.getByRole('region', { name: 'Results' });
    await expect(results).toHaveAttribute('aria-busy', 'false');
    // Expected usage: 3,000 call minutes (CA$54.00) and 100 GB of storage (CA$5.00).
    await expect(page.getByText('Margin cannot be stated')).toHaveCount(0);
    await expect(results.getByText('At or above target', { exact: true }).first()).toBeVisible();
    const metric = (label: string) => results.locator('[data-slot="metric-tile"]').filter({ has: page.getByText(label, { exact: true }) });
    await expect(metric('Monthly revenue')).toContainText('1,999.00');
    await expect(metric('Direct costs')).toContainText('59.00');
    await expect(metric('Direct costs')).not.toContainText('Unknown');
    await expect(metric('Gross margin')).toContainText('Meets 60.0% target');
    await expect(metric('Contribution')).toContainText('1,940.00');
    await expect(metric('Gross margin')).toContainText('97');
    // One candidate: its figures are the headline, so no candidate table repeats them.
    await expect(page.getByRole('region', { name: 'Candidate prices' })).toHaveCount(0);
    // Usage sensitivity draws direct costs by usage from a shared zero and says how far they move.
    const sensitivity = page.getByRole('region', { name: 'Usage sensitivity' });
    const bars = sensitivity.getByRole('group', { name: 'Direct costs by usage' });
    for (const [profile, cost] of [['Low', '29.50'], ['Expected', '59.00'], ['Heavy', '94.40'], ['Max allowance', '118.00']]) {
      await expect(bars.getByRole('button', { name: new RegExp(`^${profile} usage: direct costs \\D*${cost.replace('.', '\\.')}$`) })).toBeVisible();
      await expect(sensitivity.getByRole('row', { name: new RegExp(`^${profile}`) })).toContainText(cost);
    }
    await expect(bars.getByRole('button', { name: /^Expected usage/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(sensitivity).toContainText('At maximum usage, contribution falls by CA$59.00 compared with expected usage.');
    await expect(sensitivity.getByRole('row', { name: /^Max allowance/ })).toContainText('1,881.00');
    await expect(sensitivity.getByText('Unknown')).toHaveCount(0);
    await guardedShot(page, { url: /finance\/planning/, content: page.getByRole('heading', { name: 'Usage sensitivity', exact: true }) }, { path: path.join(OUT, 'complete-1440.png'), fullPage: true });
    await sensitivity.screenshot({ path: path.join(OUT, 'complete-sensitivity-1440.png') });
    // Choosing a usage level in the chart simulates it.
    await bars.getByRole('button', { name: /^Heavy usage/ }).click();
    await expect(results).toHaveAttribute('aria-busy', 'false');
    await expect(sensitivity.getByRole('row', { name: /^Heavy/ })).toHaveAttribute('aria-current', 'true');
    await expect(metric('Direct costs')).toContainText('94.40');
  });

  test('reads a missing rate, two missing rates and confirmed zero rates the same way in every component', async ({ page }) => {
    mkdirSync(OUT, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 2600 });
    const scale = (await pg.query<{ id: string }>(`select id from public.platform_plans where label = 'Scale' and kind = 'plan' limit 1`)).rows[0].id;
    const keys = `(provider_key, cost_meter_key) in (select c.provider_key, c.cost_meter_key from public.platform_meter_cost_model_components c
      where c.meter_id in (select q.meter_id from public.platform_plan_quotas q where q.plan_id = '${scale}' and q.meter_id is not null))`;
    // Every rate the Scale plan's calls are costed by, and the synthetic storage cost: kept here, restored after.
    const savedRates = (await pg.query(`select to_jsonb(r) as row from public.platform_provider_rates r where ${keys}`)).rows.map((row) => row.row);
    const savedStorage = (await pg.query(`select to_jsonb(c) as row from public.platform_infrastructure_cost_components c where source = $1`, [rates.source])).rows.map((row) => row.row);
    const restore = async () => {
      await pg.query(`delete from public.platform_provider_rates where ${keys}`);
      await pg.query(`insert into public.platform_provider_rates select * from jsonb_populate_recordset(null::public.platform_provider_rates, $1)`, [JSON.stringify(savedRates)]);
      await pg.query('delete from public.platform_infrastructure_cost_components where source = $1', [rates.source]);
      await pg.query(`insert into public.platform_infrastructure_cost_components select * from jsonb_populate_recordset(null::public.platform_infrastructure_cost_components, $1)`, [JSON.stringify(savedStorage)]);
    };
    const open = async () => {
      await page.goto(financeUrl('planning?view=packages'));
      await chooseOption(page.getByLabel('Plan', { exact: true }), { label: 'Scale' });
      await expect(page.getByRole('region', { name: 'Results' })).toHaveAttribute('aria-busy', 'false');
    };
    const results = page.getByRole('region', { name: 'Results' });
    const metric = (label: string) => results.locator('[data-slot="metric-tile"]').filter({ has: page.getByText(label, { exact: true }) });
    const sensitivity = page.getByRole('region', { name: 'Usage sensitivity' });
    const breakdown = page.getByRole('region', { name: 'Cost breakdown' });
    try {
      // The storage rate missing: CA$54.00 of calls is known, the total is not, and nothing reads as free.
      await pg.query('delete from public.platform_infrastructure_cost_components where source = $1', [rates.source]);
      await open();
      await expect(metric('Direct costs')).toContainText('Unknown');
      await expect(metric('Direct costs')).toContainText('CA$54.00 known · 1 missing rate');
      await expect(metric('Monthly revenue')).toContainText('1,999.00');
      await expect(metric('Contribution')).toContainText('—');
      await expect(metric('Gross margin')).toContainText('Incomplete');
      await expect(metric('Gross margin')).not.toContainText('target');
      await expect(page.getByText('Margin cannot be stated')).toBeVisible();
      await expect(page.getByText('Organization storage: no recorded infrastructure rate')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Record infrastructure cost' })).toBeVisible();
      await expect(sensitivity).toContainText('Incomplete cost estimate. Add the missing organization storage rate to compare costs across usage.');
      await expect(sensitivity.getByRole('group', { name: 'Direct costs by usage' })).toHaveCount(0);
      await expect(sensitivity.getByRole('row', { name: /^Expected/ })).toContainText('CA$54.00 known');
      await expect(breakdown.getByRole('row', { name: /Organization storage/ })).toContainText('no recorded infrastructure rate');
      await expect(breakdown).toContainText('Direct costs');
      await expect(page.getByText('$0.00', { exact: false })).toHaveCount(0);
      await guardedShot(page, { url: /finance\/planning/, content: page.getByRole('heading', { name: 'Usage sensitivity', exact: true }) }, { path: path.join(OUT, 'incomplete-storage-1440.png'), fullPage: true });

      // Both required rates missing: nothing is known, and the margin is still never stated.
      await pg.query(`delete from public.platform_provider_rates where ${keys}`);
      await open();
      await expect(metric('Direct costs')).toContainText('Unknown');
      await expect(metric('Direct costs')).toContainText('missing rates');
      await expect(metric('Direct costs')).not.toContainText(/\d known/);
      await expect(sensitivity).toContainText('Add the missing');
      await expect(breakdown.getByRole('row', { name: /Intelligent call minutes/ })).toContainText('Unknown');
      await guardedShot(page, { url: /finance\/planning/, content: page.getByRole('heading', { name: 'Usage sensitivity', exact: true }) }, { path: path.join(OUT, 'incomplete-both-1440.png'), fullPage: true });

      // Both set explicitly to zero: a confirmed zero, with contribution and margin stated.
      await restore();
      await pg.query(`update public.platform_provider_rates set unit_amount_micros = 0 where ${keys}`);
      await pg.query('update public.platform_infrastructure_cost_components set native_cost_micros = 0 where source = $1', [rates.source]);
      await open();
      await expect(metric('Direct costs')).toContainText('CA$0.00');
      await expect(metric('Direct costs')).toContainText('Confirmed zero');
      await expect(metric('Contribution')).toContainText('1,999.00');
      await expect(page.getByText('Margin cannot be stated')).toHaveCount(0);
      await expect(sensitivity).toContainText('Direct costs are the same at expected and maximum usage.');
      await guardedShot(page, { url: /finance\/planning/, content: page.getByRole('heading', { name: 'Usage sensitivity', exact: true }) }, { path: path.join(OUT, 'confirmed-zero-1440.png'), fullPage: true });

      // A price far below cost: a loss is stated as a loss.
      await restore();
      await open();
      await chooseOption(page.getByLabel('Monthly price', { exact: true }), { value: 'custom' });
      await page.getByRole('textbox', { name: /^Monthly price in / }).fill('40');
      await page.getByRole('button', { name: 'Apply', exact: true }).click();
      await expect(results).toHaveAttribute('aria-busy', 'false');
      await expect(metric('Contribution')).toContainText('-CA$19.00');
      await expect(metric('Contribution')).toContainText('Loss per month');
      // Two candidates now: the comparison is drawn, with the typed price selected.
      await expect(page.getByRole('region', { name: 'Candidate prices' })).toBeVisible();
      await guardedShot(page, { url: /finance\/planning/, content: page.getByRole('heading', { name: 'Candidate prices', exact: true }) }, { path: path.join(OUT, 'loss-1440.png'), fullPage: true });
    } finally {
      await restore();
    }
  });

  test('places assumptions beside the results on wide screens and above them on narrow ones', async ({ page }) => {
    mkdirSync(OUT, { recursive: true });
    const url = financeUrl('planning?view=packages');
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
        await guardedShot(page, { url: new RegExp(escaped(url)), content: page.getByRole('heading', { name: 'Usage sensitivity', exact: true }) }, { path: path.join(OUT, `overview-${width}-${value}.png`), fullPage: true });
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
    const url = financeUrl('planning?view=packages');
    await page.goto(url);
    await page.setViewportSize({ width: 1440, height: 2600 });
    await chooseOption(page.getByLabel('Plan', { exact: true }), { label: 'Scale' });
    const shot = async (name: string, content = page.getByRole('heading', { name: 'Usage sensitivity', exact: true })) => {
      await guardedShot(page, { url: new RegExp(escaped(url)), content }, { path: path.join(OUT, `${name}.png`), fullPage: true });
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
    // Scoped to the drawer: Product pricing, mounted but hidden beside the simulator, has its own Currency.
    await chooseOption(drawer.getByLabel('Currency', { exact: true }), { value: 'JPY' });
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
    // An ordinary business asking for the simulator gets Planning without it: no switcher, no supplier figures.
    await page.goto(`/organizations/${loadDemoContext().organizationId}/finance/planning?view=packages`);
    await expect(page.getByRole('heading', { name: 'Planning', level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Package simulator' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Usage sensitivity', exact: true })).toHaveCount(0);
    await expect(page.getByLabel('Labor hours', { exact: true })).toBeVisible();
    await page.goto(`/organizations/${loadDemoContext().organizationId}/finance/economics/packages`);
    await expect(page.getByRole('heading', { name: 'This page does not exist' })).toBeVisible();
    await page.screenshot({ path: path.join(OUT, 'entitlement-unavailable.png') });
  });
});
