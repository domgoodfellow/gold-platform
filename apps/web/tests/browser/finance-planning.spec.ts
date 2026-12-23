import path from 'node:path';
import { Client } from 'pg';
import { test, expect, type Page } from '@playwright/test';
import { OWNER_STORAGE_STATE, COLLEAGUE_STORAGE_STATE, loadDemoContext } from './helpers';
import { signInOwner, populateFinanceBusiness, provisionFinanceBusiness } from './finance-fixtures';
import { setModuleEnabled } from '../../lib/domain/tenancy/modules';
import { recordCost } from '../../lib/domain/work-items/consumption';
import { availableFeatureKeys, organizationResolvedFeatureStates, disableOrganizationFeature, enableOrganizationFeature, currentPlanAssignment } from '../../lib/domain/catalogue/organization-plans';
import { planningViews } from '../../lib/application/finance/planning';
import { guardedShot } from './visual-guard';
import { chooseOption } from './select-field';
import { seedPlanAssignment } from '../support/plans';
import { BUSINESSES } from '../../scripts/demo/businesses';

/**
 * Finance → Planning → Product pricing in the browser: the design brief's synthetic example priced at
 * three margins, at every width the brief names, with nothing persisted; unknown, zero and invalid
 * input stay explicit; the page follows its Features and permissions on direct navigation; and an
 * edit is protected when leaving. Screenshots go to `.artifacts/finance-planning/final/`, outside Git.
 */
// The 2.1.5 captures under finance-planning/final are kept as they are; this run writes beside them.
const OUT = path.join(__dirname, '../../../../.artifacts/finance-scenarios/final/planning');
const WIDTHS = [390, 820, 1280, 1440, 1920];
const planningUrl = (organizationId: string) => `/organizations/${organizationId}/finance/planning`;
const EXAMPLE: [string, string][] = [
  ['Labor hours', '10'], ['Cost per hour', '100'], ['Materials', '0'], ['Suppliers', '150'], ['Other direct costs', '100'],
  ['Why is a cost zero?', 'No materials needed for remote setup.'], ['Conservative target margin (%)', '30'], ['Balanced target margin (%)', '50'], ['Premium target margin (%)', '65'],
];
const main = (page: Page) => page.getByRole('main');
// Offerings stays mounted, hidden, beside Product pricing with a Currency of its own: only the shown one counts.
const currencyField = (page: Page) => main(page).getByLabel('Currency', { exact: true }).filter({ visible: true });
async function fillExample(page: Page) {
  for (const [label, value] of EXAMPLE) await main(page).getByLabel(label, { exact: true }).fill(value);
}
const comparisonRow = (page: Page, label: string) => main(page).getByRole('region', { name: 'Strategy comparison' }).getByRole('row', { name: new RegExp(`^${label}`) });
/** Whether an element lies wholly inside the first viewport, without scrolling. */
const inFirstViewport = (page: Page, name: string) => main(page).getByRole('region', { name }).evaluate((node) => {
  const box = node.getBoundingClientRect();
  return box.top >= 0 && box.bottom <= innerHeight;
});

test.describe.serial('Finance planning: product pricing', () => {
  test.beforeAll(async () => {
    test.setTimeout(180_000);
    const { db } = await signInOwner();
    await setModuleEnabled(db, { organizationId: loadDemoContext().organizationId, key: 'billing', enabled: true });
  });
  test.use({ storageState: OWNER_STORAGE_STATE });

  test('prices the example at three margins at every width, light and dark, and saves nothing', async ({ page }) => {
    test.setTimeout(300_000);
    const clientErrors: string[] = [];
    page.on('pageerror', (error) => clientErrors.push(error.message));
    const { organizationId } = loadDemoContext();
    const { db } = await signInOwner();
    const fx = await populateFinanceBusiness(db, organizationId);
    await recordCost(db, { workItemId: fx.work.overdueA, description: 'Recorded supplier receipt', amountMinor: 8500 });
    const snapshot = async () => Promise.all(['price_book_items', 'work_item_types', 'work_items', 'work_item_priced_lines', 'work_item_costs', 'invoices', 'invoice_lines', 'payments', 'customer_commercial_proposals'].map(async (table) => {
      const { data, error } = await db.from(table).select('*').eq('organization_id', organizationId).order('id');
      if (error) throw error;
      return data;
    }));
    const before = await snapshot();
    const url = planningUrl(organizationId);
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const width of scheme === 'light' ? WIDTHS : [390, 1440]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.goto(url);
        await expect(page.getByRole('heading', { name: 'Planning', level: 1 })).toBeVisible();
        // The first interaction after load: typing straight away is kept (hydration never swaps a field).
        await chooseOption(currencyField(page), 'CAD');
        await fillExample(page);
        await expect(main(page).getByTestId('suggested-price')).toHaveText('CA$2,500.00');
        await expect(comparisonRow(page, 'Conservative')).toContainText('CA$1,785.72');
        await expect(comparisonRow(page, 'Conservative')).toContainText('CA$535.72');
        await expect(comparisonRow(page, 'Premium')).toContainText('CA$3,571.43');
        await expect(comparisonRow(page, 'Premium')).toContainText('CA$2,321.43');
        await expect(main(page).getByTestId('strategy-insight')).toHaveText('Balanced earns CA$714.28 more gross profit per unit than Conservative.');
        if (scheme === 'light' && (width === 1280 || width === 1440)) {
          // The first viewport, recorded apart from the full page: at 1440×900 all three strategies;
          // at 1280×800 the selected price and the comparison.
          await page.setViewportSize({ width, height: width === 1440 ? 900 : 800 });
          await page.evaluate(() => window.scrollTo(0, 0));
          if (width === 1440) expect(await inFirstViewport(page, 'Strategy comparison')).toBe(true);
          else expect(await inFirstViewport(page, 'Price build-up')).toBe(true);
          await expect(main(page).getByTestId('suggested-price')).toBeInViewport();
          // The toolbar's controls share one line; hints sit beneath them, not beside.
          const currency = await currencyField(page).boundingBox();
          const saveButton = await main(page).getByRole('button', { name: 'Save', exact: true }).boundingBox();
          expect(Math.abs(currency!.y + currency!.height / 2 - (saveButton!.y + saveButton!.height / 2)), 'Save level with Currency').toBeLessThan(4);
          await page.screenshot({ path: path.join(OUT, `pricing-first-viewport-${width}x${width === 1440 ? 900 : 800}.png`) });
        }
        await expect(main(page).getByText('Not saved', { exact: true }).filter({ visible: true })).toBeVisible();
        // A comparison table scrolls inside itself; the page never scrolls sideways.
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
        const height = await page.locator('main').evaluate((node) => node.scrollHeight);
        await page.setViewportSize({ width, height: Math.max(1000, height + 100) });
        await guardedShot(page, { url, content: main(page).getByRole('heading', { name: 'Strategy comparison', exact: true }) },
          { path: path.join(OUT, `pricing-populated-${width}-${scheme}.png`), fullPage: true });
        if (width === 1440 && scheme === 'light') {
          await main(page).getByRole('button', { name: 'Premium', exact: true }).click();
          await expect(main(page).getByRole('button', { name: /^Premium: price/ })).toHaveAttribute('aria-pressed', 'true');
          await expect(main(page).getByTestId('suggested-price')).toHaveText('CA$3,571.43');
          await main(page).getByText('How this is calculated').filter({ visible: true }).click();
          await expect(main(page).getByText(/Cost ÷ \(1 − 65%\)/)).toBeVisible();
          await guardedShot(page, { url, content: main(page).getByRole('heading', { name: 'Strategy comparison', exact: true }) },
            { path: path.join(OUT, 'pricing-three-strategies-1440.png'), fullPage: true });
          await main(page).getByRole('region', { name: 'Price build-up' }).screenshot({ path: path.join(OUT, 'pricing-chart-1440.png') });
          // With the sidebar collapsed the same layout keeps assumptions beside the results.
          const sidebar = page.locator('[data-slot="sidebar"][data-state]').filter({ visible: true });
          const toggle = page.locator('header').getByRole('button', { name: 'Toggle Sidebar', exact: true });
          await toggle.click();
          await expect(sidebar).toHaveAttribute('data-state', 'collapsed');
          await guardedShot(page, { url, content: main(page).getByRole('heading', { name: 'Strategy comparison', exact: true }) },
            { path: path.join(OUT, 'pricing-sidebar-collapsed-1440.png'), fullPage: true });
          await toggle.click();
          await expect(sidebar).toHaveAttribute('data-state', 'expanded');
        }
      }
    }
    await page.emulateMedia({ colorScheme: 'light' });
    expect(await snapshot()).toEqual(before);
    page.once('dialog', (dialog) => dialog.accept());
    await page.reload();
    await expect(main(page).getByLabel('Labor hours', { exact: true })).toHaveValue('');
    expect(clientErrors).toEqual([]);
  });

  test('asks before leaving with an unsaved estimate, and not when there is none', async ({ page }) => {
    const url = planningUrl(loadDemoContext().organizationId);
    await page.goto(url);
    await main(page).getByLabel('Labor hours', { exact: true }).fill('3');
    let asked = 0;
    page.on('dialog', (dialog) => { asked += 1; void dialog.dismiss(); });
    await page.getByRole('link', { name: 'Finance', exact: true }).first().click();
    await expect(page).toHaveURL(/\/finance\/planning/);
    await expect(main(page).getByLabel('Labor hours', { exact: true })).toHaveValue('3');
    expect(asked).toBe(1);
    // New scenario discards the unsaved estimate, after asking.
    await main(page).getByRole('button', { name: 'Scenario actions' }).click();
    await page.getByRole('menuitem', { name: 'New scenario', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Discard and start new' }).click();
    await expect(main(page).getByLabel('Labor hours', { exact: true })).toHaveValue('');
    await page.getByRole('link', { name: 'Finance', exact: true }).first().click();
    await expect(page).not.toHaveURL(/\/finance\/planning/);
    expect(asked).toBe(1);
  });

  test('unknown, documented zero, invalid input and foreign currency stay explicit', async ({ page }) => {
    await page.goto(planningUrl(loadDemoContext().organizationId));
    await chooseOption(currencyField(page), 'CAD');
    await expect(main(page).getByTestId('suggested-price')).toHaveText('Unknown');
    await expect(main(page).getByText('Unknown until every cost is entered.')).toBeVisible();
    for (const label of ['Labor hours', 'Cost per hour', 'Materials', 'Suppliers', 'Other direct costs']) await main(page).getByLabel(label, { exact: true }).fill('0');
    await main(page).getByLabel('Balanced target margin (%)', { exact: true }).fill('25');
    await expect(main(page)).toContainText('Explain each zero-cost assumption');
    await main(page).getByLabel('Why is a cost zero?', { exact: true }).fill('Volunteer work; no purchased inputs.');
    await expect(main(page).getByTestId('suggested-price')).toHaveText('CA$0.00');
    await expect(main(page).locator('[data-slot="metric-tile"]').filter({ hasText: 'Gross margin', visible: true })).toContainText('Not defined');
    await main(page).getByLabel('Materials', { exact: true }).fill('-1');
    await expect(main(page).getByTestId('suggested-price')).toHaveText('Unknown');
    await main(page).getByLabel('Materials', { exact: true }).fill('20');
    await main(page).getByLabel('Premium target margin (%)', { exact: true }).fill('100');
    await expect(main(page).getByLabel('Premium target margin (%)', { exact: true })).toHaveAttribute('aria-invalid', 'true');
    await expect(main(page).getByLabel('Balanced target margin (%)', { exact: true })).not.toHaveAttribute('aria-invalid');
    await chooseOption(main(page).getByLabel('Compare with catalog item'), { label: 'Cross-border consultation · hour · USD' });
    await expect(main(page)).toContainText('Different currencies');
    await chooseOption(currencyField(page), 'JPY');
    // A currency change names the amounts it clears; cancelled, nothing changes.
    await expect(page.getByRole('dialog')).toContainText('will be cleared');
    await page.getByRole('dialog').getByRole('button', { name: 'Keep editing' }).click();
    await expect(main(page).getByLabel('Materials', { exact: true })).toHaveValue('20');
    await chooseOption(currencyField(page), 'JPY');
    await page.getByRole('dialog').getByRole('button', { name: 'Change currency' }).click();
    await expect(main(page).getByLabel('Materials', { exact: true })).toHaveValue('');
  });

  test('a reduced role is offered Planning only as its permissions allow', async ({ browser }) => {
    const { organizationId } = loadDemoContext();
    const pg = new Client(process.env.SUPABASE_DB_URL!);
    await pg.connect();
    let capabilities: string[];
    try {
      const { rows } = await pg.query<{ capabilities: string[] }>(
        `select r.capabilities from public.memberships m join public.roles r on r.id = m.role_id join auth.users u on u.id = m.user_id
          where m.organization_id = $1 and u.email = $2`, [organizationId, BUSINESSES[0].member.email]);
      capabilities = rows[0]?.capabilities ?? [];
    } finally {
      await pg.end();
    }
    const { db } = await signInOwner();
    const features = availableFeatureKeys(await organizationResolvedFeatureStates(db, { organizationId }));
    const offered = planningViews({ featureAvailability: features, capabilities: new Set(capabilities) });
    const context = await browser.newContext({ storageState: COLLEAGUE_STORAGE_STATE });
    const page = await context.newPage();
    await page.goto(planningUrl(organizationId));
    if (offered.length === 0) {
      await expect(page.getByRole('heading', { name: /^This page does not exist/ })).toBeVisible();
      await expect(page.getByLabel('Labor hours', { exact: true })).toHaveCount(0);
    } else {
      await expect(page.getByRole('heading', { name: 'Planning', level: 1 })).toBeVisible();
      await guardedShot(page, { url: planningUrl(organizationId), content: page.getByRole('heading', { name: 'Planning', level: 1 }) }, { path: path.join(OUT, 'landing-limited-role-1440.png'), fullPage: true });
    }
    await context.close();
  });

  test('without the price book and Quoting, or without membership, Planning refuses direct navigation', async ({ page, browser }) => {
    const { db, userId, ownerEmail } = await signInOwner();
    const { organizationId } = loadDemoContext();
    const states = await organizationResolvedFeatureStates(db, { organizationId });
    const held = availableFeatureKeys(states);
    const features = states.filter((f) => ['price_book', 'quote_creation'].includes(f.featureKey) && held.has(f.featureKey));
    for (const feature of features) await disableOrganizationFeature(db, { organizationId, featureId: feature.featureId });
    try {
      await page.goto(planningUrl(organizationId));
      await expect(page.getByRole('heading', { name: /^This page does not exist/ })).toBeVisible();
      await expect(page.getByLabel('Labor hours', { exact: true })).toHaveCount(0);
    } finally {
      for (const feature of features) await enableOrganizationFeature(db, { organizationId, featureId: feature.featureId });
    }
    // The old Package simulator address is removed, not redirected. The address is asked for once
    // before the page opens it: on a dev server its first answer compiles the route, and a page
    // navigating meanwhile can be cut off by that compile (net::ERR_ABORTED); a complete answer is
    // the readiness signal.
    const removed = `/organizations/${organizationId}/finance/economics/packages`;
    await (await page.request.get(removed)).body();
    await page.goto(removed);
    await expect(page.getByRole('heading', { name: /^This page does not exist/ })).toBeVisible();
    const foreign = await provisionFinanceBusiness({ db, userId, ownerEmail }, `Private planning ${Date.now()}`);
    const context = await browser.newContext({ storageState: COLLEAGUE_STORAGE_STATE });
    const denied = await context.newPage();
    await denied.goto(planningUrl(foreign));
    await expect(denied.getByRole('heading', { name: 'This business is not available', exact: true })).toBeVisible();
    await expect(denied.getByLabel('Labor hours', { exact: true })).toHaveCount(0);
    await context.close();
  });

  test('a business with no catalog or Work can plan, and Financial reports no longer carries a planner', async ({ page }) => {
    test.setTimeout(120_000);
    const owner = await signInOwner();
    const organizationId = await provisionFinanceBusiness(owner, `Empty planning ${Date.now()}`);
    const plan = await currentPlanAssignment(owner.db, { organizationId: loadDemoContext().organizationId });
    if (!plan) throw new Error('Missing isolated fixture Plan.');
    const pg = new Client(process.env.SUPABASE_DB_URL!);
    await pg.connect();
    try {
      await seedPlanAssignment(pg, { organizationId, planId: plan.planId, periodStart: '2020-01-01', periodEnd: '9999-12-31', actorId: owner.userId });
    } finally {
      await pg.end();
    }
    await page.setViewportSize({ width: 390, height: 1000 });
    await page.goto(planningUrl(organizationId));
    await expect(main(page).getByLabel('Compare with catalog item')).toContainText('No catalog items');
    await fillExample(page);
    await expect(main(page).getByTestId('suggested-price')).toHaveText('CA$2,500.00');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.setViewportSize({ width: 390, height: Math.max(1000, await page.locator('main').evaluate((node) => node.scrollHeight) + 100) });
    await guardedShot(page, { url: planningUrl(organizationId), content: main(page).getByRole('heading', { name: 'Strategy comparison', exact: true }) },
      { path: path.join(OUT, 'pricing-mobile-no-catalog-390.png'), fullPage: true });
    page.once('dialog', (dialog) => dialog.accept());
    await page.goto(`/organizations/${organizationId}/finance/reports`);
    await expect(page.getByLabel('Labor hours', { exact: true })).toHaveCount(0);
    for (const table of ['price_book_items', 'work_item_types', 'work_items', 'work_item_costs', 'invoices', 'payments']) {
      const { count, error } = await owner.db.from(table).select('id', { head: true, count: 'exact' }).eq('organization_id', organizationId);
      if (error) throw error;
      expect(count).toBe(0);
    }
  });
});
