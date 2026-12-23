import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { createClient } from '@supabase/supabase-js';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { OWNER_STORAGE_STATE, loadDemoContext, signInWithForm } from './helpers';
import { signInOwner } from './finance-fixtures';
import { createFixtureAccount } from './fixture-account';
import { chooseOption } from './select-field';
import { setModuleEnabled } from '../../lib/domain/tenancy/modules';
import { createRole } from '../../lib/domain/tenancy/roles';
import { addMember } from '../../lib/domain/tenancy/members';
import { emptyPricingDraft, type PricingDraft } from '../../lib/domain/pricing/planning';
import { reviewedFigures, savePricingScenario } from '../../lib/domain/pricing/scenarios';

/**
 * Saved Product pricing scenarios in the browser (ADR-073), on the run's disposable business.
 * Acceptance example 2: "Receptionist setup" saved at Balanced, labor raised to 12 hours and saved
 * again; Compare states +CA$200 cost, +CA$400 price, +CA$200 profit and 0 pp. Also: a reload opens
 * the saved revision; History opens an older revision, asking first while changes are unsaved;
 * Revert changes goes back to the open revision without saving; restore copies forward; browser
 * Back with unsaved changes asks; a stale save is a conflict that offers the current revision;
 * archiving moves a scenario to the archived list; Compare finds any scenario by search or page and
 * compares three with long names and large amounts at phone width; a cost.read member reads with
 * no change control; a member without cost.read gets the scratch calculator and no saved scenario
 * at all; and nothing outside the scenario changes. Screenshots go to
 * `.artifacts/finance-scenarios/acceptance/scenarios/`.
 */
const OUT = path.join(__dirname, '../../../../.artifacts/finance-scenarios/acceptance/scenarios');
const planningUrl = (organizationId: string) => `/organizations/${organizationId}/finance/planning`;
const main = (page: Page) => page.getByRole('main');
const NAME = `Receptionist setup ${randomUUID().slice(0, 4)}`;
const EXAMPLE: [string, string][] = [
  ['Labor hours', '10'], ['Cost per hour', '100'], ['Materials', '0'], ['Suppliers', '0'], ['Other direct costs', '250'],
  ['Why is a cost zero?', 'Remote setup: no materials or suppliers.'],
  ['Conservative target margin (%)', '30'], ['Balanced target margin (%)', '50'], ['Premium target margin (%)', '65'],
];
// Offerings stays mounted, hidden, beside Product pricing with fields and a saved state of its own: only the shown one counts.
const field = (page: Page, label: string) => main(page).getByLabel(label, { exact: true }).filter({ visible: true });
const toolbar = {
  name: (page: Page) => main(page).getByTestId('scenario-name'),
  revision: (page: Page) => main(page).getByTestId('scenario-revision'),
  save: (page: Page) => main(page).getByRole('button', { name: 'Save', exact: true }),
  menu: (page: Page) => main(page).getByRole('button', { name: 'Scenario actions' }),
};
async function menu(page: Page, item: string) {
  await toolbar.menu(page).click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}
const compareRow = (page: Page, key: string) => page.getByRole('dialog').locator(`tr[data-row="${key}"]`);
async function revisionCount(organizationId: string) {
  const pg = new Client(process.env.SUPABASE_DB_URL!);
  await pg.connect();
  try {
    return Number((await pg.query<{ n: string }>('select count(*) as n from public.pricing_scenario_revisions where organization_id = $1', [organizationId])).rows[0].n);
  } finally {
    await pg.end();
  }
}

/** Records a fixture account in the run's manifest, so the isolated teardown removes it even after a failure. */
function record(userId: string) {
  const file = path.join(process.env.E2E_FIXTURE_DIR!, 'fixtures.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8')) as { userIds: string[] };
  manifest.userIds.push(userId);
  writeFileSync(file, JSON.stringify(manifest, null, 2));
}
async function signIn(browser: Browser, email: string, password: string) {
  // Signed out: the describe's owner session is not carried into this context.
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await signInWithForm(page, { email, password });
  return { context, page };
}
/** What saving a scenario must leave alone: the catalog, quotes, proposals, invoices, subscriptions and priced lines. */
async function commercialSnapshot(organizationId: string) {
  const pg = new Client(process.env.SUPABASE_DB_URL!);
  await pg.connect();
  try {
    const tables = ['price_book_items', 'finance_quote_records', 'customer_commercial_proposals', 'invoices', 'subscriptions', 'subscription_lines', 'work_item_priced_lines'];
    const digests: Record<string, string> = {};
    for (const table of tables) {
      const { rows } = await pg.query(`select md5(coalesce(string_agg(t::text, '|' order by t::text), '')) as digest from public.${table} t where organization_id = $1`, [organizationId]);
      digests[table] = rows[0].digest;
    }
    return digests;
  } finally {
    await pg.end();
  }
}

let scenarioUrl = '';

test.describe.serial('Finance planning: saved pricing scenarios', () => {
  test.beforeAll(async () => {
    mkdirSync(OUT, { recursive: true });
    const { db } = await signInOwner();
    await setModuleEnabled(db, { organizationId: loadDemoContext().organizationId, key: 'billing', enabled: true });
  });
  test.use({ storageState: OWNER_STORAGE_STATE });

  test('saves Receptionist setup, revises it to 12 hours and compares the two revisions', async ({ page }) => {
    test.setTimeout(240_000);
    const clientErrors: string[] = [];
    page.on('pageerror', (error) => clientErrors.push(error.message));
    const { organizationId } = loadDemoContext();
    const before = await commercialSnapshot(organizationId);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(planningUrl(organizationId));
    await expect(toolbar.name(page)).toHaveText('New scenario');
    await chooseOption(field(page, 'Currency'), 'CAD');
    for (const [label, value] of EXAMPLE) await field(page, label).fill(value);
    await expect(main(page).getByTestId('suggested-price')).toHaveText('CA$2,500.00');
    await expect(main(page).getByText('Not saved', { exact: true }).filter({ visible: true })).toBeVisible();
    await page.screenshot({ path: path.join(OUT, 'new-unsaved-1440.png') });

    await toolbar.save(page).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Save scenario' })).toBeVisible();
    await dialog.getByLabel('Name', { exact: true }).fill(NAME);
    await dialog.getByLabel('Priced unit', { exact: true }).fill('setup');
    await dialog.getByLabel('Rationale', { exact: true }).fill('Balanced for a standard receptionist setup.');
    await page.screenshot({ path: path.join(OUT, 'save-dialog-1440.png') });
    await dialog.getByRole('button', { name: 'Save scenario' }).click();
    await expect(page.getByText(`Saved ${NAME}`)).toBeVisible();
    await expect(toolbar.name(page)).toHaveText(NAME);
    await expect(toolbar.revision(page)).toHaveText('Revision 1');
    await expect(main(page).getByText('Saved', { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(toolbar.save(page)).toBeDisabled();
    await expect(page).toHaveURL(/[?&]scenario=[0-9a-f-]{36}/);
    scenarioUrl = page.url();

    await field(page, 'Labor hours').fill('12');
    await expect(main(page).getByTestId('suggested-price')).toHaveText('CA$2,900.00');
    await expect(main(page).getByText('Not saved', { exact: true }).filter({ visible: true })).toBeVisible();
    await toolbar.save(page).click();
    await expect(dialog.getByRole('heading', { name: 'Save revision 2' })).toBeVisible();
    await dialog.getByLabel('What changed', { exact: true }).fill('Labor measured at 12 hours.');
    await dialog.getByRole('button', { name: 'Save revision' }).click();
    await expect(page.getByText('Saved revision 2')).toBeVisible();
    await expect(toolbar.revision(page)).toHaveText('Revision 2');
    await page.screenshot({ path: path.join(OUT, 'revision-2-saved-1440.png') });

    // A reload opens what the address names: the scenario at its current revision.
    await page.reload();
    await expect(toolbar.name(page)).toHaveText(NAME);
    await expect(toolbar.revision(page)).toHaveText('Revision 2');
    await expect(field(page, 'Labor hours')).toHaveValue('12');
    await expect(main(page).getByTestId('suggested-price')).toHaveText('CA$2,900.00');

    await menu(page, 'Compare…');
    await expect(dialog.getByRole('heading', { name: 'Compare' })).toBeVisible();
    await expect(dialog.getByRole('list', { name: 'Revisions to compare' }).getByRole('listitem')).toHaveText([`${NAME} · Revision 1Remove`, `${NAME} · Revision 2Remove`]);
    await dialog.getByRole('button', { name: 'Compare', exact: true }).click();
    await expect(dialog.getByRole('table', { name: 'Per setup · CAD' }).getByRole('columnheader', { name: 'Revision 1', exact: true })).toBeVisible();
    await expect(compareRow(page, 'cost')).toContainText('CA$1,250.00');
    await expect(compareRow(page, 'cost')).toContainText('CA$1,450.00');
    await expect(compareRow(page, 'cost').locator('[data-change]')).toHaveText('+CA$200.00');
    await expect(compareRow(page, 'price').locator('[data-change]')).toHaveText('+CA$400.00');
    await expect(compareRow(page, 'profit')).toContainText('CA$1,450.00');
    await expect(compareRow(page, 'profit').locator('[data-change]')).toHaveText('+CA$200.00');
    await expect(compareRow(page, 'margin').locator('[data-change]')).toHaveText('0 pp');
    await expect(dialog.getByRole('table', { name: 'Inputs that differ' }).getByRole('row', { name: /^Labor hours/ })).toContainText('12 h');
    await dialog.getByRole('table', { name: 'Per setup · CAD' }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(OUT, 'compare-revisions-1440.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    await dialog.getByRole('table', { name: 'Per setup · CAD' }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(OUT, 'compare-revisions-390.png') });
    await dialog.getByRole('button', { name: 'Close', exact: true }).first().click();

    expect(await commercialSnapshot(organizationId)).toEqual(before);
    expect(clientErrors).toEqual([]);
  });

  test('opens an older revision from History, asking first while changes are unsaved, and reverts without saving', async ({ page }) => {
    const { organizationId } = loadDemoContext();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(scenarioUrl);
    await expect(toolbar.revision(page)).toHaveText('Revision 2');
    const saved = await revisionCount(organizationId);

    // Revert changes: only while something is unsaved, after asking, saving nothing.
    await toolbar.menu(page).click();
    await expect(page.getByRole('menuitem', { name: 'Revert changes' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await field(page, 'Labor hours').fill('15');
    await expect(main(page).getByText('Not saved', { exact: true }).filter({ visible: true })).toBeVisible();
    await menu(page, 'Revert changes');
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Revert to revision 2?' })).toBeVisible();
    await page.screenshot({ path: path.join(OUT, 'revert-confirm-1440.png') });
    await dialog.getByRole('button', { name: 'Revert changes' }).click();
    await expect(field(page, 'Labor hours')).toHaveValue('12');
    await expect(main(page).getByText('Saved', { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(toolbar.revision(page)).toHaveText('Revision 2');
    await expect(toolbar.menu(page)).toBeFocused();
    expect(await revisionCount(organizationId)).toBe(saved);

    // Opening an older revision with unsaved changes asks first; cancelling keeps them.
    await field(page, 'Labor hours').fill('15');
    await menu(page, 'History…');
    await expect(dialog.getByRole('table', { name: 'Revisions' }).getByRole('row')).toHaveCount(3);
    await dialog.getByRole('button', { name: 'Open revision 1' }).click();
    await expect(dialog.getByRole('heading', { name: 'Open revision 1?' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(field(page, 'Labor hours')).toHaveValue('15');
    await expect(toolbar.revision(page)).toHaveText('Revision 2');
    await menu(page, 'History…');
    await dialog.getByRole('button', { name: 'Open revision 1' }).click();
    await dialog.getByRole('button', { name: 'Discard and open revision 1' }).click();
    await expect(toolbar.revision(page)).toHaveText('Revision 1');
    await expect(main(page).getByText('Revision 2 is current', { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(field(page, 'Labor hours')).toHaveValue('10');
    await expect(page).toHaveURL(/[?&]revision=1(&|$)/);
    expect(await revisionCount(organizationId)).toBe(saved);
  });

  test('asks before browser Back discards unsaved changes', async ({ page }) => {
    const { organizationId } = loadDemoContext();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/organizations/${organizationId}/finance`);
    await page.goto(scenarioUrl);
    await field(page, 'Labor hours').fill('16');
    let asked = 0;
    page.on('dialog', (question) => { asked += 1; void question.dismiss(); });
    await page.goBack({ timeout: 5_000 }).catch(() => undefined);
    await expect(page).toHaveURL(/\/finance\/planning/);
    await expect(field(page, 'Labor hours')).toHaveValue('16');
    expect(asked).toBe(1);
  });

  test('restores revision 1 by copying it forward, and opens history', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(scenarioUrl);
    await expect(toolbar.revision(page)).toHaveText('Revision 2');
    await menu(page, 'History…');
    const dialog = page.getByRole('dialog');
    const rows = dialog.getByRole('table', { name: 'Revisions' }).getByRole('row');
    await expect(rows).toHaveCount(3);
    await expect(dialog.getByText('1–2', { exact: true })).toBeVisible();
    await page.screenshot({ path: path.join(OUT, 'history-1440.png') });
    await dialog.getByRole('button', { name: 'Restore revision 1' }).click();
    await expect(dialog.getByRole('heading', { name: 'Restore revision 1?' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Restore as revision 3' }).click();
    await expect(page.getByText('Restored revision 1 as revision 3')).toBeVisible();
    await expect(toolbar.revision(page)).toHaveText('Revision 3');
    await expect(field(page, 'Labor hours')).toHaveValue('10');
    await expect(main(page).getByTestId('suggested-price')).toHaveText('CA$2,500.00');

    // An older revision opens read as it was, marked as not current.
    await page.goto(`${scenarioUrl}&revision=2`);
    await expect(toolbar.revision(page)).toHaveText('Revision 2');
    await expect(main(page).getByText('Revision 3 is current', { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(field(page, 'Labor hours')).toHaveValue('12');
  });

  test('a stale save is a conflict that offers the current revision, and saves nothing', async ({ page, browser }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(scenarioUrl);
    const other = await browser.newContext({ storageState: OWNER_STORAGE_STATE });
    const second = await other.newPage();
    await second.setViewportSize({ width: 1440, height: 900 });
    await second.goto(scenarioUrl);
    await expect(toolbar.revision(second)).toHaveText('Revision 3');

    await field(page, 'Materials').fill('20');
    await toolbar.save(page).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Save revision' }).click();
    await expect(toolbar.revision(page)).toHaveText('Revision 4');

    await field(second, 'Materials').fill('40');
    await toolbar.save(second).click();
    const dialog = second.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Save revision' }).click();
    await expect(dialog.getByText(/revision 4/i).first()).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Open revision 4' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Save revision' })).toBeDisabled();
    await second.screenshot({ path: path.join(OUT, 'conflict-1440.png') });
    await dialog.getByRole('button', { name: 'Open revision 4' }).click();
    await expect(dialog.getByRole('heading', { name: 'Open revision 4?' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Discard and open revision 4' }).click();
    await expect(toolbar.revision(second)).toHaveText('Revision 4');
    await expect(field(second, 'Materials')).toHaveValue('20');
    await other.close();
  });

  test('archives out of the open list into the archived one, and restores', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(scenarioUrl);
    await menu(page, 'Archive…');
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(page.getByText(`${NAME} archived`)).toBeVisible();
    await expect(main(page).getByText('Archived', { exact: true })).toBeVisible();
    await expect(toolbar.save(page)).toHaveCount(0);

    await menu(page, 'Open…');
    await dialog.getByLabel('Search', { exact: true }).fill(NAME);
    await expect(dialog.getByText('No scenario matches.')).toBeVisible();
    await chooseOption(dialog.getByLabel('Show', { exact: true }), 'Archived');
    await expect(dialog.getByRole('button', { name: NAME })).toBeVisible();
    await page.screenshot({ path: path.join(OUT, 'open-archived-1440.png') });
    await page.keyboard.press('Escape');

    await menu(page, 'Restore scenario');
    await expect(page.getByText(`${NAME} restored`)).toBeVisible();
    await expect(toolbar.save(page)).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(OUT, 'scenario-390.png'), fullPage: true });
  });

  test('finds any scenario by search or page, and compares three with long names and large amounts at phone width', async ({ page }) => {
    test.setTimeout(180_000);
    const { organizationId } = loadDemoContext();
    const owner = await signInOwner();
    const tag = randomUUID().slice(0, 4);
    const LONG = `Receptionist setup for multi-location dental practices with after-hours overflow and a bilingual greeting ${tag}`;
    const LARGE = `Enterprise contact-centre rollout across every regional office ${tag}`;
    const NEEDLE = `Needle receptionist setup ${tag}`;
    const draft = (hours: string, rate: string, other: string): PricingDraft => ({
      ...emptyPricingDraft('CAD'),
      scenario: { ...emptyPricingDraft('CAD').scenario, laborQuantity: hours, laborRate: { amount: rate, currency: 'CAD' }, materials: { amount: '0', currency: 'CAD' },
        supplier: { amount: '0', currency: 'CAD' }, other: { amount: other, currency: 'CAD' }, zeroCostNote: 'Remote setup: no materials or suppliers.' },
      margins: { conservative: '30', balanced: '50', premium: '65' },
    });
    const made: Record<string, string> = {};
    for (const [name, d] of [[NEEDLE, draft('9', '100', '250')], [LARGE, draft('1200', '125000', '9500000')], [LONG, draft('14', '100', '250')]] as const) {
      made[name] = (await savePricingScenario(owner.db, { organizationId, scenarioId: null, expectedRevision: null, requestId: randomUUID(), name, pricedUnit: 'setup', draft: d, reviewed: reviewedFigures(d)! })).scenarioId;
    }
    // Twenty-four more, written directly as fixtures, so the needle is past the first page.
    const pg = new Client(process.env.SUPABASE_DB_URL!);
    await pg.connect();
    try {
      await pg.query(`update public.pricing_scenarios set updated_at = timestamptz '2020-01-01' where id = $1`, [made[NEEDLE]]);
      await pg.query(`
        with made as (
          insert into public.pricing_scenarios (organization_id, name, priced_unit, current_revision, created_by, updated_at)
          select $1, 'Bulk scenario ' || $3 || ' ' || lpad(g::text, 2, '0'), 'setup', 1, $2, timestamptz '2025-01-01' + g * interval '1 hour'
            from generate_series(1, 24) g
          returning organization_id, id, name)
        insert into public.pricing_scenario_revisions (organization_id, scenario_id, revision, scenario_name, priced_unit, currency, currency_digits,
          labor_hours_milli, labor_rate_minor, materials_minor, supplier_minor, other_minor, conservative_bp, balanced_bp, premium_bp, selected_strategy,
          results, calculation_version, request_id, created_by)
        select organization_id, id, 1, name, 'setup', 'CAD', 2, 10000, 10000, 1, 1, 1, 3000, 5000, 6500, 'balanced',
               app.pricing_scenario_results(10000, 10000, 1, 1, 1, array[3000, 5000, 6500], null), 1, gen_random_uuid(), $2
          from made`, [organizationId, owner.userId, tag]);
    } finally {
      await pg.end();
    }

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${planningUrl(organizationId)}?scenario=${made[LONG]}`);
    await expect(toolbar.name(page)).toHaveText(LONG);
    await field(page, 'Labor hours').fill('20');
    await menu(page, 'Compare…');
    const dialog = page.getByRole('dialog');
    const picked = dialog.getByRole('list', { name: 'Revisions to compare' }).getByRole('listitem');
    await expect(picked).toHaveText([`${LONG} · Revision 1Remove`]);
    // Recent first, a page at a time, out of every scenario this member may read.
    const pages = dialog.getByRole('navigation', { name: 'Scenarios to compare pages' });
    await expect(pages).toContainText(/^1–20 of \d+/);
    await expect(dialog.getByRole('button', { name: NEEDLE })).toHaveCount(0);
    await page.screenshot({ path: path.join(OUT, 'compare-picker-1440.png') });
    await pages.getByRole('button', { name: 'Next' }).click();
    await expect(pages).toContainText(/^21–/);
    await dialog.getByLabel('Search', { exact: true }).fill('enterprise contact-centre');
    await dialog.getByRole('button', { name: LARGE }).click();
    await dialog.getByRole('button', { name: 'Add revision 1' }).click();
    await dialog.getByRole('button', { name: 'All scenarios' }).click();
    await expect(dialog.getByLabel('Search', { exact: true })).toHaveValue('enterprise contact-centre');
    await dialog.getByLabel('Search', { exact: true }).fill(NEEDLE.toLowerCase());
    await dialog.getByRole('button', { name: NEEDLE }).click();
    await dialog.getByRole('button', { name: 'Add revision 1' }).click();
    await expect(picked).toHaveText([`${LONG} · Revision 1Remove`, `${LARGE} · Revision 1Remove`, `${NEEDLE} · Revision 1Remove`]);
    await dialog.getByRole('button', { name: 'Compare', exact: true }).click();
    for (const label of [LONG, LARGE, NEEDLE]) await expect(dialog.getByRole('columnheader', { name: `${label} · Revision 1` }).first()).toBeVisible();
    await expect(compareRow(page, 'cost')).toContainText('CA$159,500,000.00');
    await expect(compareRow(page, 'price')).toContainText('CA$319,000,000.00');
    await dialog.getByRole('table', { name: 'Per setup · CAD' }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(OUT, 'compare-three-1440.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    const table = dialog.getByRole('table', { name: 'Per setup · CAD' });
    await table.scrollIntoViewIfNeeded();
    // Columns are kept, not squeezed (docs/ui-system.md): at phone width the table scrolls sideways
    // inside its own container, which fits the dialog, and the page itself never scrolls sideways.
    const fit = await table.evaluate((element) => {
      const inner = element.parentElement!; // the table's own scroll container
      const scroller = inner.parentElement!; // TableScroll
      const box = scroller.getBoundingClientRect();
      const dialogBox = element.closest('[role="dialog"]')!.getBoundingClientRect();
      return { right: box.right, dialogRight: dialogBox.right, scrolls: scroller.scrollWidth > scroller.clientWidth || inner.scrollWidth > inner.clientWidth, pageWidth: document.documentElement.scrollWidth, viewport: window.innerWidth };
    });
    expect(fit.right).toBeLessThanOrEqual(fit.dialogRight + 1);
    expect(fit.pageWidth).toBeLessThanOrEqual(fit.viewport);
    expect(fit.scrolls).toBe(true);
    await page.screenshot({ path: path.join(OUT, 'compare-three-390.png') });
    // The last scenario's column is reachable by scrolling the table, its amounts on one line.
    const lastPrice = compareRow(page, 'price').getByRole('cell').last();
    await lastPrice.scrollIntoViewIfNeeded();
    await expect(lastPrice).toBeInViewport();
    // One line for the amount and one for its difference: a wrapped amount would be taller.
    expect((await compareRow(page, 'price').getByRole('cell').nth(1).boundingBox())!.height).toBeLessThan(80);
    await page.screenshot({ path: path.join(OUT, 'compare-three-390-scrolled.png') });
    await page.keyboard.press('Escape');
    // The draft on screen was never touched.
    await expect(field(page, 'Labor hours')).toHaveValue('20');
    await expect(toolbar.name(page)).toHaveText(LONG);
    await page.screenshot({ path: path.join(OUT, 'long-name-390.png') });
  });

  test('a cost.read member reads with no change control; a member without cost.read gets the scratch calculator and no saved scenario', async ({ browser }) => {
    test.setTimeout(180_000);
    const { organizationId } = loadDemoContext();
    const owner = await signInOwner();
    const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
    const person = async (label: string, capabilities: Parameters<typeof createRole>[1]['capabilities']) => {
      const email = `scenario-${label}-${randomUUID().slice(0, 8)}@example.test`;
      const password = randomUUID();
      const made = await createFixtureAccount(admin, { email, password });
      if (made.error) throw made.error;
      record(made.data.user.id);
      const roleId = await createRole(owner.db, { organizationId, name: `Scenario ${label} ${randomUUID().slice(0, 4)}`, capabilities });
      await addMember(owner.db, { organizationId, email, roleId, displayName: `Scenario ${label}` });
      return { email, password };
    };
    const costReader = await person('cost-reader', ['cost.read']);
    const reportReader = await person('report-reader', ['report.read', 'price.manage']);
    const relative = scenarioUrl.replace(/^https?:\/\/[^/]+/, '');

    const reading = await signIn(browser, costReader.email, costReader.password);
    try {
      await reading.page.setViewportSize({ width: 1440, height: 900 });
      await reading.page.goto(relative);
      await expect(toolbar.name(reading.page)).toHaveText(NAME);
      await expect(toolbar.save(reading.page)).toHaveCount(0);
      await toolbar.menu(reading.page).click();
      await expect(reading.page.getByRole('menuitem')).toHaveText(['New scenario', 'Open…', 'History…', 'Compare…']);
      await reading.page.keyboard.press('Escape');
      await reading.page.screenshot({ path: path.join(OUT, 'reader-1440.png') });
    } finally {
      await reading.context.close();
    }

    const scratch = await signIn(browser, reportReader.email, reportReader.password);
    try {
      const { page } = scratch;
      await page.setViewportSize({ width: 1440, height: 900 });
      // The workspace streams behind its loading screen, so the answer has begun (200) before the
      // page refuses; the refusal is the not-found page and the absence of every saved detail.
      await page.goto(relative);
      await expect(page.getByRole('heading', { name: /^This page does not exist/ })).toBeVisible();
      expect(await page.content()).not.toContain(NAME);
      await page.goto(planningUrl(organizationId));
      await expect(page.getByRole('heading', { name: 'Planning', level: 1 })).toBeVisible();
      await expect(toolbar.menu(page)).toHaveCount(0);
      await expect(main(page).getByTestId('scenario-name')).toHaveCount(0);
      expect(await page.content()).not.toContain(NAME);
      await chooseOption(field(page, 'Currency'), 'CAD');
      for (const [label, value] of EXAMPLE) await field(page, label).fill(value);
      await expect(main(page).getByTestId('suggested-price')).toHaveText('CA$2,500.00');
      await expect(main(page).getByRole('button', { name: 'Clear' })).toBeVisible();
      await page.screenshot({ path: path.join(OUT, 'scratch-without-cost-read-1440.png') });
    } finally {
      await scratch.context.close();
    }
  });
});
