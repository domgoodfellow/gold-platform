import { test, expect } from '@playwright/test';
import './appearance-env';
import { foundBusiness } from '../support/founding';
import { createWebsite, listSiteTemplates } from '../../lib/domain/public-site/public-site';
import { createForm, saveFormDraft, publishFormRevision, formEditorState } from '../../lib/domain/forms/forms';
import { setAppStyle, setBrand } from '../../lib/domain/branding/brand';
import { brandPalette } from '../../lib/domain/branding/palette';
import type { Db } from '../../lib/db/types';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createClient } from '@supabase/supabase-js';
import { chooseOption, selectFieldValue } from './select-field';
import { createFixtureAccount } from './fixture-account';

const url = process.env.SUPABASE_URL!;
const email = `appearance-browser-${randomUUID()}@example.test`;
const otherEmail = `appearance-empty-${randomUUID()}@example.test`;
const password = `appearance-${randomUUID()}`;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const own = createClient(url, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
let id: string, otherId: string, first: string, second: string, publicFormKey: string;
const axe = readFileSync(createRequire(`${process.cwd()}/package.json`).resolve('axe-core/axe.min.js'), 'utf8');

test.beforeAll(async () => {
  if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) throw new Error('Appearance browser fixtures are local-only.');
  const created = await createFixtureAccount(admin, { email, password, email_confirm: true });
  if (created.error) throw created.error; id = created.data.user.id;
  const other = await createFixtureAccount(admin, { email: otherEmail, password, email_confirm: true });
  if (other.error) throw other.error; otherId = other.data.user.id;
  const signed = await own.auth.signInWithPassword({ email, password }); if (signed.error) throw signed.error;
  first = await foundBusiness({ ownerEmail: email, name: 'Appearance browser first', currency: 'USD' });
  second = await foundBusiness({ ownerEmail: email, name: 'Appearance browser second', currency: 'USD' });
  await setBrand(own as Db, { organizationId: second, accent: '#ffffcc', headingFont: 'sans', bodyFont: 'sans' });
  const templates = await listSiteTemplates(own as Db);
  await createWebsite(own as Db, { organizationId: second, templateKey: templates[0]?.key });
  const form = await createForm(own as Db, { organizationId: second, name: 'Appearance public regression' });
  await saveFormDraft(own as Db, { organizationId: second, revisionId: form.revisionId, definition: {
    title: 'Appearance public regression', submitLabel: 'Send', confirmation: { title: 'Received', message: 'Your response was received.' },
    fields: [{ id: 'name', type: 'short_text', label: 'Your name', required: true }],
  } });
  await publishFormRevision(own as Db, { organizationId: second, revisionId: form.revisionId });
  publicFormKey = (await formEditorState(own as Db, second, form.formId))!.form.publicKey;
});
test.afterAll(async () => { for (const account of [id, otherId]) if (account) await admin.auth.admin.deleteUser(account); });

test('Display is saved as chosen, belongs to the account, and never reaches public pages; the look is the business’s', async ({ page }, info) => {
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await own.from('account_appearance_preferences').delete().eq('user_id', id);
  await setAppStyle(own as Db, { organizationId: second, style: { preset: 'layered', shape: 'square' } });
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page).toHaveURL(/\/organizations\//);
  // The old address still arrives.
  await page.goto(`/settings/account/appearance?org=${first}`);
  await expect(page).toHaveURL(`/settings/account/display?org=${first}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Display', exact: true })).toBeVisible();
  for (const look of ['Shape', 'Background']) await expect(page.getByLabel(look, { exact: true })).toHaveCount(0);
  const shell = page.locator('[data-account-appearance]');
  await chooseOption(page.getByLabel('Theme', { exact: true }), 'light');
  await expect(shell).toHaveAttribute('data-appearance', 'light');
  await chooseOption(page.getByLabel('Density', { exact: true }), 'comfortable');
  await expect(shell).toHaveAttribute('data-density', 'comfortable');
  await chooseOption(page.getByLabel('Motion', { exact: true }), 'reduced');
  await expect(shell).toHaveAttribute('data-motion', 'reduced');
  await expect.poll(() => shell.evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgb(255, 255, 255)');
  await page.addScriptTag({ content: axe });
  const violations = await page.evaluate(async () => (window as unknown as { axe: { run: () => Promise<{ violations: { id: string; nodes: { failureSummary: string }[] }[] }> } }).axe.run());
  expect(violations.violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.failureSummary) }))).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('display-light.png'), fullPage: true });
  const serverHTML = await (await page.request.get(`/settings/account/display?org=${first}`)).text();
  expect(serverHTML).toMatch(/<div[^>]*data-account-appearance[^>]*data-appearance="light"/);
  await page.reload();
  await expect(selectFieldValue(page.getByLabel('Density', { exact: true }))).toHaveValue('comfortable');

  // The other business has its own look; this person's display comes with them.
  await page.goto(`/organizations/${second}/settings/general`);
  await expect(shell).toHaveAttribute('data-appearance', 'light');
  await expect(shell).toHaveAttribute('data-visual-preset', 'layered');
  const settingsCard = page.locator('main [data-slot="card"]:not([role=status] *)').first();
  await expect(settingsCard).toBeVisible();
  await expect.poll(() => settingsCard.evaluate(el => getComputedStyle(el).borderTopLeftRadius)).toBe('4px');
  const palette = brandPalette({ accent: '#ffffcc', headingFont: 'sans', bodyFont: 'sans' });
  expect(await shell.evaluate(el => getComputedStyle(el).getPropertyValue('--accent-text').trim())).toBe(`light-dark(${palette.accentTextLight},${palette.accentTextDark})`);
  await page.goto('/settings/account/display?org=00000000-0000-0000-0000-000000000000');
  await expect(page.getByRole('heading', { level: 1, name: 'Display', exact: true })).toBeVisible();
  expect(await page.locator('a[href*="00000000-0000-0000-0000-000000000000"]').count()).toBe(0);
  await page.emulateMedia({ colorScheme: 'light' });
  await chooseOption(page.getByLabel('Theme', { exact: true }), 'dark');
  await expect(shell).toHaveAttribute('data-appearance', 'dark');
  await expect.poll(() => shell.evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(10, 10, 10)');
  await page.screenshot({ path: info.outputPath('display-dark.png'), fullPage: true });

  const fresh = await page.context().browser()!.newContext({ baseURL: info.project.use.baseURL });
  try {
    const otherPage = await fresh.newPage();
    await otherPage.goto('/login');
    await otherPage.getByLabel('Email', { exact: true }).fill(otherEmail);
    await otherPage.getByLabel('Password', { exact: true }).fill(password);
    await otherPage.getByRole('button', { name: 'Log in', exact: true }).click();
    await expect(otherPage).toHaveURL(/\/organizations$/);
    await otherPage.goto('/settings/account/display');
    await expect(selectFieldValue(otherPage.getByLabel('Theme', { exact: true }))).toHaveValue('system');
    await expect(otherPage.getByRole('navigation', { name: 'Account' }).getByRole('link', { name: 'Display', exact: true })).toBeVisible();
  } finally { await fresh.close(); }

  for (const address of ['/portal/unavailable', `/forms/${publicFormKey}`]) {
    expect((await page.goto(address))?.status()).toBe(200);
    await expect(page.locator('[data-account-appearance], [data-visual-preset]')).toHaveCount(0);
    expect(await page.locator('body').evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(255, 255, 255)');
  }
});
