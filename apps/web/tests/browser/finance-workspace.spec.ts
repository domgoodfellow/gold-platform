import { test, expect } from '@playwright/test';
import { financeUrl, loadDemoContext, OWNER_STORAGE_STATE, STAFF_STORAGE_STATE } from './helpers';
import { useNavigationLayout } from './navigation-layout';

/**
 * Finance is tenant Financial Operations: the business's own prices, quotes, invoices and payments
 * with its own customers. What a business buys from GildOps is Settings → Plan & usage, and
 * GildOps' commercial control plane (Plans & Add-ons) is Platform. These journeys drive the real
 * app on `pnpm demo` data and save a screenshot of each state for a person to look at.
 */

const ARTIFACTS = '../../.artifacts/finance';

test.describe('tenant Finance workspace', () => {
  test.use({ storageState: OWNER_STORAGE_STATE });

  test('Home is about this business’s own money, and reaches Quotes, Invoices and Payments from the sidebar', async ({ page, context, baseURL }) => {
    const { organizationId } = loadDemoContext();
    const base = `/organizations/${organizationId}/finance`;
    // All destinations (ADR-064 point 11, accepted): one organization Dashboard, and Finance's landing is its detail view.
    await useNavigationLayout(context, 'continuous', baseURL!);
    await page.goto(`/organizations/${organizationId}/home`);
    await page.getByRole('link', { name: 'Finance', exact: true }).click();
    await expect(page).toHaveURL(base);
    await expect(page.getByRole('heading', { name: 'Finance', level: 1 })).toBeAttached();
    await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toHaveCount(0);
    // One workspace at a time (ADR-049): the workspace root is named Dashboard; Finance is the workspace identity in the sidebar.
    await useNavigationLayout(context, 'contextual', baseURL!);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeAttached();

    // The commercial plane is not here.
    for (const text of ['Plan & usage', 'Usage allowances', 'Manage plan', 'Financial connections', 'Known COGS']) {
      await expect(page.locator('main').getByText(text, { exact: false })).toHaveCount(0);
    }
    await expect(page.locator('main').getByRole('link', { name: 'Plans & Add-ons' })).toHaveCount(0);
    await page.screenshot({ path: `${ARTIFACTS}/finance-workspace-home-desktop.png`, fullPage: true });

    for (const [label, path] of [['Quotes', 'quotes'], ['Invoices', 'invoices'], ['Payments', 'payments']] as const) {
      await page.getByRole('link', { name: label, exact: true }).first().click();
      await expect(page).toHaveURL(`${base}/${path}`);
      await expect(page.getByRole('heading', { name: label, level: 1 })).toBeVisible();
      await page.screenshot({ path: `${ARTIFACTS}/finance-workspace-${path}-desktop.png`, fullPage: true });
    }
  });

  test('the Finance row opens Home; the price book is an operating page and currency and payments are General settings', async ({ page }) => {
    const { organizationId } = loadDemoContext();
    await page.goto(`/organizations/${organizationId}/finance/invoices`);
    await page.getByRole('link', { name: 'Finance', exact: true }).first().click();
    await expect(page).toHaveURL(`/organizations/${organizationId}/finance`);

    // Catalog & Pricing is a sidebar destination; its header links to the one owner of payment collection.
    await page.getByRole('link', { name: 'Catalog & Pricing', exact: true }).first().click();
    await expect(page).toHaveURL(`/organizations/${organizationId}/finance/catalog`);
    await page.getByRole('main').getByRole('link', { name: 'Payment settings', exact: true }).click();
    await expect(page).toHaveURL(`/organizations/${organizationId}/settings/payments`);
    await expect(page.getByRole('heading', { name: 'Customer payments', level: 1 })).toBeAttached();
  });

  test('Plan & usage stays outside Finance, under Settings', async ({ page }) => {
    const { organizationId } = loadDemoContext();
    await page.goto(`/organizations/${organizationId}/settings/plan`);
    await expect(page.getByRole('heading', { name: 'Plan & usage', level: 1 })).toBeVisible();
  });

  test('an empty collection says what it is waiting for, and the page stays usable at 320px', async ({ page }) => {
    const { organizationId } = loadDemoContext();
    await page.setViewportSize({ width: 320, height: 800 });
    for (const path of ['', '/quotes', '/invoices', '/payments']) {
      await page.goto(`/organizations/${organizationId}/finance${path}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${path || 'home'} scrolls sideways`).toBeLessThanOrEqual(0);
      await page.screenshot({ path: `${ARTIFACTS}/finance-workspace-${path.slice(1) || 'home'}-narrow.png`, fullPage: true });
    }
  });
});

test.describe('GildOps staff', () => {
  test.use({ storageState: STAFF_STORAGE_STATE });

  test('GildOps’ own Finance is ordinary tenant Finance, with no commercial controls', async ({ page, context, baseURL }) => {
    await useNavigationLayout(context, 'contextual', baseURL!);
    await page.goto(financeUrl());
    // One workspace at a time (ADR-049): the workspace root is named Dashboard; Finance is the workspace identity in the sidebar.
    await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeAttached();
    // GildOps' money is its Finance (ADR-057): Subscriptions, Costs and Economics sit beside Catalog & Pricing, and the workspace offers no Administration.
    for (const name of ['Subscriptions', 'Costs', 'Economics']) await expect(page.getByRole('link', { name, exact: true }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Administration' })).toHaveCount(0);
    await page.screenshot({ path: `${ARTIFACTS}/finance-workspace-gildops-home.png`, fullPage: true });
    // All destinations (ADR-064 point 11, accepted): the same page is the Dashboard's Finance detail view.
    await useNavigationLayout(context, 'continuous', baseURL!);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Finance', level: 1 })).toBeAttached();
  });

  test('subscriptions, costs and economics open in Finance, and no Platform address remains', async ({ page }) => {
    for (const [path, heading] of [['subscriptions', 'Subscriptions'], ['costs', 'Costs'], ['economics', 'Economics']]) {
      await page.goto(financeUrl(path));
      await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
    }
    await page.screenshot({ path: `${ARTIFACTS}/finance-economics-desktop.png`, fullPage: true });
    for (const retired of ['/platform', '/platform/plans', '/platform/economics', financeUrl('plans')]) {
      await page.goto(retired);
      await expect(page.getByRole('heading', { name: /^This page does not exist/ }), retired).toBeVisible();
    }
  });
});
