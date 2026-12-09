import { test, expect, type Page } from '@playwright/test';
import { Client } from 'pg';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { loadDemoContext, OWNER_STORAGE_STATE } from './helpers';
import { recordFixtureTerm } from '../support/plans';
import { createClient } from '@supabase/supabase-js';
import { DEMO_PASSWORD } from '../../scripts/demo/businesses';
import { createWebsite, listSiteTemplates } from '../../lib/domain/public-site/public-site';
import type { Db } from '../../lib/db/types';

/**
 * Structural UI stabilization acceptance: Studio Home, the Studio → Booking entry point and Work
 * type management, against the run's disposable business (`tests/browser/configs/isolated.config.ts`).
 *
 * `capture` records Studio Home, Work types (no selection, a selected type, Booking), Work items with
 * its Configure rail, and two representative workspace dashboards at 1440, 768 and 390 pixels under
 * the ignored `.artifacts/ui-stabilization/<phase>/`. `UI_STAB_PHASE=before` records the baseline and
 * skips the behavior checks, which describe the corrected composition.
 */
const phase = process.env.UI_STAB_PHASE ?? 'after';
const out = path.join(__dirname, '../../../../.artifacts/ui-stabilization', phase);
const WIDTHS = [[1440, 900], [768, 1024], [390, 844]] as const;
test.use({ storageState: OWNER_STORAGE_STATE, trace: 'off' });

async function query<T>(sql: string, values: unknown[] = []): Promise<T[]> {
  const pg = new Client(process.env.SUPABASE_DB_URL);
  await pg.connect();
  try { return (await pg.query(sql, values)).rows as T[]; } finally { await pg.end(); }
}

async function overflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
  await expect(page.locator('main')).toBeVisible();
}

async function firstScheduledType(organizationId: string) {
  const [row] = await query<{ id: string; name: string }>(
    'select id, name from work_item_types where organization_id = $1 and archived_at is null and schedulable order by name limit 1', [organizationId]);
  return row;
}

test('capture Studio, Work types and representative workspaces', async ({ page }) => {
  test.setTimeout(300_000);
  mkdirSync(out, { recursive: true });
  const { organizationId } = loadDemoContext();
  const base = `/organizations/${organizationId}`;
  const type = await firstScheduledType(organizationId);
  const routes: Array<[string, string]> = [
    ['studio', `${base}/studio`],
    ['work-types', `${base}/work/configuration`],
    ['work-type-selected', `${base}/work/configuration?type=${type.id}`],
    ['work-types-booking', `${base}/work/configuration?tab=booking`],
    ['work-items', `${base}/work?type=${type.id}`],
    ['work-dashboard', `${base}/field`],
    ['crm-home', `${base}/crm`],
    ['finance-dashboard', `${base}/finance`],
    ['comms-dashboard', `${base}/comms`],
    ['support-dashboard', `${base}/support`],
  ];
  for (const [width, height] of WIDTHS) {
    await page.setViewportSize({ width, height });
    for (const [name, route] of routes) {
      await page.goto(route);
      await settle(page);
      await page.screenshot({ path: path.join(out, `${name}-${width}.png`), fullPage: true });
      expect(await overflow(page), `${name} at ${width}px overflows`).toBeLessThanOrEqual(1);
      if (phase === 'before') continue;
      // A control inside a dashboard panel keeps its own height: the panel's reserved height belongs
      // to its empty state, not to a select or popover trigger that also carries `data-state`.
      const stretched = await page.locator(':is([data-dashboard-panel], [data-slot=operational-panel]) :is(button, [role=combobox])[data-state]').evaluateAll(controls => controls
        .filter(control => control.getBoundingClientRect().height > 64).map(control => (control.getAttribute('aria-label') ?? control.textContent ?? '').trim().slice(0, 30)));
      expect(stretched, `${name} at ${width}px stretches controls`).toEqual([]);
    }
    // The Configure rail on Work items, where the screen is wide enough to keep it beside the list.
    if (width >= 1024) {
      await page.goto(`${base}/work?type=${type.id}`);
      await settle(page);
      await page.getByRole('main').getByRole('button', { name: 'Settings', exact: true }).first().click();
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(out, `work-items-configure-${width}.png`), fullPage: true });
    }
  }
});

test('capture Studio with a website draft', async ({ page }) => {
  test.setTimeout(180_000);
  mkdirSync(out, { recursive: true });
  const ctx = loadDemoContext();
  // A draft only: a published revision is a record the isolated teardown may not remove.
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
  const signed = await db.auth.signInWithPassword({ email: ctx.ownerEmail, password: DEMO_PASSWORD });
  expect(signed.error).toBeNull();
  const templates = await listSiteTemplates(db as unknown as Db);
  await createWebsite(db as unknown as Db, { organizationId: ctx.organizationId, templateKey: templates[0]?.key }).catch(() => undefined);
  for (const [width, height] of WIDTHS) {
    await page.setViewportSize({ width, height });
    await page.goto(`/organizations/${ctx.organizationId}/studio`);
    await settle(page);
    await page.screenshot({ path: path.join(out, `studio-website-${width}.png`), fullPage: true });
    expect(await overflow(page), `Studio with a website at ${width}px overflows`).toBeLessThanOrEqual(1);
    if (phase === 'before') continue;
    // The picture stays restrained beside its facts rather than filling the column.
    const picture = page.getByRole('region', { name: 'Website' }).locator('[data-slot=preview-frame]').first();
    const box = await picture.boundingBox();
    expect(box && box.width).toBeLessThanOrEqual(417);
    await expect(page.getByRole('region', { name: 'Website' }).getByText('Working draft')).toBeVisible();
  }
});

test.describe('corrected composition', () => {
  test.skip(phase === 'before', 'The baseline records the earlier composition; these checks describe the corrected one.');

  test('Studio Home prints no explanatory sentence, one Edit entry point and no duplicated website status', async ({ page }) => {
    const { organizationId } = loadDemoContext();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/organizations/${organizationId}/studio`);
    await settle(page);
    const main = page.locator('main');
    await expect(main.getByText('A private preview is available without a public domain.')).toHaveCount(0);
    await expect(main.getByText('Invite customers to their portal from their Customer page.')).toHaveCount(0);
    // The workspace bar names the page; the page prints no second visible "Studio" title.
    const printedTitles = await main.locator('h1').evaluateAll(headings => headings.filter(h => { const box = h.getBoundingClientRect(); return box.width > 1 && box.height > 1; }).length);
    expect(printedTitles).toBe(0);
    // Creating or editing the website is offered once, in the website panel.
    await expect(main.getByRole('link', { name: /^(Edit website|Open editor|Create website)$/ })).toHaveCount(1);
    await expect(main.getByRole('region', { name: 'Publishing' })).toHaveCount(0);
    // The website thumbnail stays a restrained picture beside its facts, not the whole column.
    const panel = main.getByRole('region', { name: 'Website' });
    await expect(panel).toBeVisible();
  });

  test('Studio → Booking opens booking management for every booking state, never an arbitrary type', async ({ page }) => {
    const { organizationId } = loadDemoContext();
    const base = `/organizations/${organizationId}`;
    const type = await firstScheduledType(organizationId);
    const [{ slug }] = await query<{ slug: string | null }>('select slug from organizations where id = $1', [organizationId]);
    const usable = async () => (await query<{ m: string }>('select public.usable_modules($1) as m', [organizationId])).some(r => r.m === 'booking');
    await page.setViewportSize({ width: 1440, height: 900 });
    const booking = () => page.locator('main').getByRole('link', { name: /^Booking\b/ }).first();

    try {
      // Booking off: the switch that turns it on, not Work types.
      if (!(await usable())) {
        await page.goto(`${base}/studio`);
        await settle(page);
        await expect(booking()).toContainText('Off');
        await expect(booking()).toHaveAttribute('href', `${base}/settings/features`);
        await page.screenshot({ path: path.join(out, 'journey-booking-off.png'), fullPage: true });
        const [{ owner }] = await query<{ owner: string }>('select user_id as owner from memberships where organization_id = $1 order by created_at limit 1', [organizationId]);
        await query('insert into organization_modules (organization_id, module_key, enabled_by) values ($1, $2, $3) on conflict do nothing', [organizationId, 'booking', owner]);
        await recordFixtureTerm({ organizationId, productKey: 'module:booking', periodStart: new Date().toISOString().slice(0, 10), periodEnd: '9999-12-31', priceMinor: 0, note: 'UI stabilization acceptance' });
      }
      expect(await usable()).toBe(true);

      // No bookable types: the booking context, listing the types and what each offers.
      await query('update work_item_types set booking_status_id = null, booking_duration_minutes = null, booking_cadence_minutes = null, booking_intake_form_id = null where organization_id = $1', [organizationId]);
      await page.goto(`${base}/studio`);
      await settle(page);
      await expect(booking()).toContainText('No bookable types');
      await booking().click();
      await page.waitForURL(/\/work\/configuration\?tab=booking$/);
      await settle(page);
      await expect(page.getByRole('heading', { name: 'Booking', level: 2 })).toBeVisible();
      await expect(page.getByRole('tab', { name: 'Workflow' })).toHaveCount(0);
      await expect(page.getByRole('navigation', { name: 'Booking by work type' }).getByRole('link', { name: new RegExp(type.name) })).toHaveAttribute('href', new RegExp(`type=${type.id}.*tab=booking|tab=booking.*type=${type.id}`));
      await page.screenshot({ path: path.join(out, 'journey-booking-no-types.png'), fullPage: true });

      // Bookable, but no public address: the address is the missing step.
      await query('update organizations set slug = null where id = $1', [organizationId]);
      await query('update work_item_types set booking_status_id = (select id from work_item_statuses where type_id = $1 order by position limit 1), booking_duration_minutes = 60, booking_cadence_minutes = 30 where id = $1', [type.id]);
      await page.goto(`${base}/studio`);
      await settle(page);
      await expect(booking()).toContainText('No public address');
      await booking().click();
      await page.waitForURL(/\/settings\/domains#booking-address$/);
      await page.screenshot({ path: path.join(out, 'journey-booking-no-address.png'), fullPage: true });

      // Configured: booking management, with the public page reachable.
      const testSlug = `ui-stab-${organizationId.slice(0, 8)}`;
      await query('update organizations set slug = $2 where id = $1', [organizationId, testSlug]);
      await page.goto(`${base}/studio`);
      await settle(page);
      await expect(booking()).toContainText('1 bookable type');
      await booking().click();
      await page.waitForURL(/\/work\/configuration\?tab=booking$/);
      await settle(page);
      await expect(page.getByRole('link', { name: `/book/${testSlug}` })).toBeVisible();
      await expect(page.getByRole('navigation', { name: 'Booking by work type' }).getByRole('link', { name: new RegExp(type.name) })).toContainText('Offered online');
      await page.screenshot({ path: path.join(out, 'journey-booking-configured.png'), fullPage: true });
      // The type's own Booking tab is one step further, and keeps the intent.
      await page.getByRole('navigation', { name: 'Booking by work type' }).getByRole('link', { name: new RegExp(type.name) }).click();
      await page.waitForURL(new RegExp(`type=${type.id}`));
      await expect(page.getByRole('tab', { name: 'Booking' })).toHaveAttribute('aria-selected', 'true');
    } finally {
      await query('update organizations set slug = $2 where id = $1', [organizationId, slug]);
      await query('update work_item_types set booking_status_id = null, booking_duration_minutes = null, booking_cadence_minutes = null where id = $1', [type.id]);
    }
  });

  test('Work types: one trail level, URL-backed tabs, and a phone flow from the list to a type and back', async ({ page }) => {
    const { organizationId } = loadDemoContext();
    const base = `/organizations/${organizationId}`;
    const type = await firstScheduledType(organizationId);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${base}/work/configuration?type=${type.id}`);
    await settle(page);
    // A selected type is a query selection, not a level: the trail ends at Work types.
    const trail = page.getByRole('navigation', { name: 'breadcrumb' }).first();
    await expect(trail).toContainText('Work types');
    await expect(trail).not.toContainText(type.name);
    await expect(page.getByRole('heading', { name: type.name, level: 2 })).toBeVisible();
    // Choosing a tab is in the address, so reload keeps it.
    await page.getByRole('tab', { name: 'Checklists' }).click();
    await page.waitForURL(/tab=checklists/);
    await page.reload();
    await settle(page);
    await expect(page.getByRole('tab', { name: 'Checklists' })).toHaveAttribute('aria-selected', 'true');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}/work/configuration`);
    await settle(page);
    await expect(page.getByRole('navigation', { name: 'Work types' })).toBeVisible();
    await page.getByRole('navigation', { name: 'Work types' }).getByRole('link', { name: new RegExp(type.name) }).click();
    await page.waitForURL(new RegExp(`type=${type.id}`));
    await expect(page.getByRole('heading', { name: type.name, level: 2 })).toBeVisible();
    await page.getByRole('link', { name: 'Work types' }).last().click();
    await page.waitForURL(/\/work\/configuration$/);
    await expect(page.getByRole('navigation', { name: 'Work types' })).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(1);
  });

  test('the Work items Configure rail configures the type on screen without a second type switcher', async ({ page }) => {
    const { organizationId } = loadDemoContext();
    const type = await firstScheduledType(organizationId);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/organizations/${organizationId}/work?type=${type.id}`);
    await settle(page);
    await page.getByRole('main').getByRole('button', { name: 'Settings', exact: true }).first().click();
    const rail = page.getByLabel('Page panel');
    await expect(rail.getByRole('heading', { name: type.name })).toBeVisible();
    await expect(rail.getByRole('navigation', { name: 'Work types' })).toHaveCount(0);
  });
});
