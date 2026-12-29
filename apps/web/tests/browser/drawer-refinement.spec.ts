import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { OWNER_STORAGE_STATE, loadDemoContext, openAccountPanel } from './helpers';
import { populateFinanceBusiness, signInOwner } from './finance-fixtures';
import { guardedShot } from './visual-guard';

const baseline = process.env.DRAWER_REFINEMENT_PHASE === 'before';
const out = path.resolve(__dirname, `../../../../.artifacts/drawer-refinement/${baseline ? 'before' : 'after'}`);
const measurements: unknown[] = [];

async function capture(page: Page, name: string) {
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await page.waitForTimeout(450); // Let the sidebar's existing width transition finish before measuring.
  const geometry = await page.evaluate(() => {
    const width = (selector: string) => Math.round(document.querySelector(selector)?.getBoundingClientRect().width ?? 0);
    const panel = document.querySelector('aside[aria-label="Page panel"]');
    const drawer = width('aside[aria-label="Page panel"]');
    const sidebar = width('[data-slot="sidebar-gap"]');
    const agent = width('dialog[aria-label="Agent"]');
    const collection = [...document.querySelectorAll('table')].some(el => el.checkVisibility());
    return { viewport: innerWidth, sidebar, drawer, agent, canvas: innerWidth - sidebar - agent - (panel?.getAttribute('data-presentation') === 'docked' ? drawer : 0), presentation: panel?.getAttribute('data-presentation'), collection: collection ? 'rows' : 'cards', overflow: document.documentElement.scrollWidth > innerWidth };
  });
  measurements.push({ name, ...geometry });
  expect(geometry.overflow, name).toBe(false);
  await guardedShot(page, { url: /^\/organizations\//, content: page.locator('[data-page-drawer]:visible').first() }, { path: path.join(out, `${name}.png`) });
  writeFileSync(path.join(out, 'geometry.json'), JSON.stringify(measurements, null, 2));
}

test.use({ storageState: OWNER_STORAGE_STATE });
test('drawers preserve the collection, contextual Activity, resizing and phone access', async ({ page }) => {
  test.setTimeout(600_000);
  mkdirSync(out, { recursive: true });
  const { organizationId, customerId } = loadDemoContext();
  const { db } = await signInOwner();
  const finance = await populateFinanceBusiness(db, organizationId);
  const contacts = `/organizations/${organizationId}/crm/contacts`;
  const invoices = `/organizations/${organizationId}/finance/invoices`;
  for (const width of [320, 390, 768, 1280, 1440, 1720, 1920]) {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 1000 });
    await page.goto(`${contacts}?contact=${customerId}`);
    await expect(page.locator('[data-page-drawer]:visible')).toBeVisible();
    if (width < 768) {
      await expect(page.locator('aside[aria-label="Page panel"]')).toHaveAttribute('data-presentation', 'fullscreen');
      await expect(page.getByRole('button', { name: 'Expand panel', exact: true })).toHaveCount(0);
      await expect(page.locator('[inert]')).toHaveCount(1);
    }
    await capture(page, `contacts-${width}`);
    await page.goto(`${invoices}?invoice=${finance.invoices.overdueA}`);
    await expect(page.getByRole('dialog', { name: /^Invoice #/ })).toBeVisible();
    await capture(page, `invoice-${width}`);
    if (width === 390) {
      const panel = page.getByRole('dialog', { name: /^Invoice #/ });
      await panel.getByRole('link', { name: /Open Settings/ }).scrollIntoViewIfNeeded();
      await expect(panel.locator('[data-drawer-footer]')).toBeInViewport();
      await page.setViewportSize({ width: 844, height: 390 });
      await expect(panel).toBeVisible();
      await expect(panel.locator('[data-drawer-footer]')).toBeInViewport();
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.locator('aside[aria-label="Page panel"]')).toHaveAttribute('data-presentation', 'fullscreen');
    }
    if (width === 1440) {
      const handle = page.getByRole('separator', { name: 'Resize panel' });
      await handle.focus();
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('ArrowLeft');
      await capture(page, 'invoice-resized-1440-focus');
      await page.getByRole('button', { name: 'Expand panel', exact: true }).click();
      await page.getByRole('button', { name: 'Restore panel size', exact: true }).click();
      await expect(handle).toHaveAttribute('aria-valuenow', '496');
      await handle.dblclick();
      await expect(handle).toHaveAttribute('aria-valuenow', '448');
      await handle.hover();
      await handle.evaluate(element => (element as HTMLElement).blur());
      await handle.hover();
      await capture(page, 'invoice-handle-hover-1440');
      await page.locator('[data-account-appearance]').evaluate(element => element.setAttribute('data-appearance', 'dark'));
      await capture(page, 'invoice-dark-1440');
      await page.locator('[data-account-appearance]').evaluate(element => element.setAttribute('data-appearance', 'light'));
    }
    if (width === 1720) {
      await page.getByRole('button', { name: 'Agent', exact: true }).click();
      await capture(page, 'invoice-agent-1720');
    }
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${contacts}?contact=${customerId}`);
  const preview = page.locator('[data-page-drawer]:visible');
  const contactName = await preview.getByRole('heading', { level: 2 }).innerText();
  await preview.getByRole('button', { name: 'View all activity' }).click();
  const recordActivity = page.getByRole('dialog', { name: 'Organization activity' });
  if (baseline) await recordActivity.getByRole('button', { name: 'Close organization activity' }).click();
  else await recordActivity.getByRole('button', { name: `Back to ${contactName}` }).click();
  await expect(preview.getByRole('heading', { name: contactName, exact: true })).toBeVisible();
  // Exercise draft protection without placing or recording a call.
  await preview.getByRole('button', { name: 'Call', exact: true }).click();
  await preview.getByRole('textbox', { name: 'To', exact: true }).fill('+14165550142');
  await preview.getByRole('button', { name: `Back to ${contactName}` }).click();
  const discard = page.getByRole('dialog', { name: 'Discard unsaved changes?' });
  await expect(discard).toBeVisible();
  await discard.getByRole('button', { name: 'Keep editing' }).click();
  await expect(preview.getByRole('textbox', { name: 'To', exact: true })).toHaveValue(/416.*555.*0142/);
  await preview.getByRole('button', { name: `Back to ${contactName}` }).click();
  await discard.getByRole('button', { name: 'Discard changes' }).click();
  await expect(preview.getByRole('heading', { name: contactName, exact: true })).toBeVisible();
  await page.goto(contacts);
  await page.getByRole('button', { name: 'More for Contacts', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Activity', exact: true }).click();
  const activity = page.getByRole('dialog', { name: baseline ? 'Contact activity' : 'Organization activity' });
  await expect(activity.getByRole('heading', { name: baseline ? 'Contact activity' : 'Activity: Contacts' })).toBeVisible();
  await expect(activity.getByText('Loading activity...')).toHaveCount(0);
  await expect(activity.getByText('Activity is unavailable.')).toHaveCount(0);
  await guardedShot(page, { url: /^\/organizations\//, content: activity }, { path: path.join(out, 'contacts-activity-1440.png') });
  if (!baseline) {
    await activity.getByRole('button', { name: 'Back to all activity' }).click();
    await expect(activity.getByRole('heading', { name: 'Activity', exact: true })).toBeVisible();
  }
  await activity.getByRole('button', { name: 'Close', exact: true }).click();
  await openAccountPanel(page, 'Activity');
  const globalActivity = page.getByRole('dialog', { name: 'Organization activity' });
  await expect(globalActivity.getByText('Loading activity...')).toHaveCount(0);
  await guardedShot(page, { url: /^\/organizations\//, content: globalActivity }, { path: path.join(out, 'organization-activity-1440.png') });
  await globalActivity.getByRole('button', { name: baseline ? 'Close organization activity' : 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'More for Contacts', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Insights', exact: true }).click();
  if (!baseline) await expect(page.getByRole('separator', { name: 'Resize panel' })).toBeVisible();
  await capture(page, 'contacts-insights-1440');
  await page.goto(`/organizations/${organizationId}/work`);
  const settings = page.getByRole('button', { name: 'Settings', exact: true });
  await settings.click();
  await capture(page, 'configure-1440');
});

test('a drawer that names no size of its own, New agent, resizes and remembers its width', async ({ page }) => {
  const { organizationId } = loadDemoContext();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/organizations/${organizationId}/ai`);
  const drawer = page.locator('[data-page-drawer]:visible');
  const open = async () => {
    await page.getByRole('button', { name: 'New agent', exact: true }).click();
    await expect(drawer.getByRole('heading', { name: 'New agent', exact: true })).toBeVisible();
  };
  await open();
  const handle = page.getByRole('separator', { name: 'Resize panel' });
  await expect(handle).toHaveAttribute('aria-valuenow', '448');
  await handle.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(handle).toHaveAttribute('aria-valuenow', '472');
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 80, box.y + 200, { steps: 5 });
  await page.mouse.up();
  const dragged = Number(await handle.getAttribute('aria-valuenow'));
  expect(dragged).toBeGreaterThan(530);
  await drawer.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(drawer).toHaveCount(0);
  await open();
  await expect(handle).toHaveAttribute('aria-valuenow', String(dragged));
  await handle.dblclick();
  await expect(handle).toHaveAttribute('aria-valuenow', '448');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(drawer).toBeVisible();
  await expect(handle).toHaveCount(0);
});
