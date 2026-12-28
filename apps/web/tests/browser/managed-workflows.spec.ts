import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config as loadEnv } from 'dotenv';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { test, expect, type Page } from '@playwright/test';
import { addAutomationAction, createAutomationRule } from '../../lib/domain/automation/rules';
import { createMessageTemplate } from '../../lib/domain/automation/templates';
import { createCustomer } from '../../lib/domain/customers/customers';
import { createRole } from '../../lib/domain/tenancy/roles';
import { createWorkItemStatus } from '../../lib/domain/work-items/statuses';
import { createWorkItemTransition } from '../../lib/domain/work-items/transitions';
import { createWorkItemType } from '../../lib/domain/work-items/types';
import { createWorkItem } from '../../lib/domain/work-items/work-items';
import { readyEmailSender } from '../support/email-sender';
import { foundBusiness } from '../support/founding';
import { assignFixturePlan, createFixturePlanGranting, holdSeededPlan } from '../support/plans';
import { createFixtureAccount } from './fixture-account';
import { DEMO_PASSWORD } from '../../scripts/demo/businesses';
import { signInWithForm } from './helpers';

/**
 * Built-in workflows as a person meets them (ADR-080): one collection beside the business's own, a drawing
 * with real branches and nothing to edit, settings that lead to their owners, a run followed to its
 * delivery, a business without Automations reaching its own through Work, and system workflows only in
 * Administration. Its own businesses. `E2E_SHOTS=<dir>` writes screenshots.
 */
loadEnv({ path: path.join(__dirname, '..', '..', '..', '..', '.env.test') });
const SHOTS = process.env.E2E_SHOTS ?? '';
const URL_ = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const WIDTHS = [{ name: 'desktop', width: 1440, height: 1000 }, { name: 'tablet', width: 820, height: 1100 }, { name: 'phone', width: 390, height: 844 }];
const SYSTEM = /platform\.(clock|provision|entitlement|provider_check|telephony|inquiry)|apps\/api|supabase\/migrations|\/tasks\//;

test.use({ storageState: { cookies: [], origins: [] } });

let pg: Client;
type Person = { db: SupabaseClient; userId: string; email: string; password: string };
let owner: Person, plain: Person, reader: Person;
let french: string, workOnly: string, workItemId: string;

async function person(label: string): Promise<Person> {
  const admin = createClient(URL_, process.env.SUPABASE_SERVICE_ROLE_KEY ?? '', { auth: { autoRefreshToken: false, persistSession: false } });
  const account = { email: `${label}-${randomUUID().slice(0, 8)}@example.test`, password: `pw-${randomUUID()}` };
  const created = await createFixtureAccount(admin, { ...account, email_confirm: true });
  if (created.error) throw created.error;
  const db = createClient(URL_, process.env.SUPABASE_ANON_KEY ?? '', { auth: { autoRefreshToken: false, persistSession: false } });
  const signedIn = await db.auth.signInWithPassword(account);
  if (signedIn.error) throw signedIn.error;
  return { db, userId: signedIn.data.user!.id, ...account };
}
async function shots(page: Page, name: string) {
  for (const size of WIDTHS) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    if (SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: path.join(SHOTS, `${name}-${size.name}.png`) }); }
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
}
const machine = async (role: string, sql: string, values: unknown[]) => {
  await pg.query('begin');
  await pg.query(`set local role ${role}`);
  await pg.query(sql, values);
  await pg.query('commit');
};

test.beforeAll(async () => {
  pg = new Client({ connectionString: process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
  await pg.connect();
  [owner, plain, reader] = [await person('proprio'), await person('work-only'), await person('lecteur')];

  french = (await foundBusiness({ ownerEmail: owner.email, name: 'Chauffage Québec', displayName: 'Élodie', timezone: 'America/Toronto', currency: 'CAD' })) as string;
  await holdSeededPlan(french);
  await readyEmailSender(pg, owner.db as never, french);
  const typeId = await createWorkItemType(owner.db, { organizationId: french, name: 'Entretien annuel', schedulable: true });
  const status = (name: string, position: number) => createWorkItemStatus(owner.db, { organizationId: french, typeId, name, position });
  const [requested, confirmed] = [await status('Demandé', 0), await status('Confirmé', 1)];
  await createWorkItemTransition(owner.db, { organizationId: french, typeId, fromStatusId: requested, toStatusId: confirmed });
  const customerId = await createCustomer(owner.db, { organizationId: french, name: 'Benoît Lavoie', email: 'benoit@example.test' });
  const templateId = await createMessageTemplate(owner.db, { organizationId: french, name: 'Confirmation', subject: 'Votre rendez-vous', body: 'Bonjour {{customer}}, votre visite est confirmée.' });
  const ruleId = await createAutomationRule(owner.db, { organizationId: french, name: 'Confirmer chaque nouvelle demande', triggerKind: 'event', triggerEventAction: 'work_item.created' });
  await addAutomationAction(owner.db, { organizationId: french, ruleId, kind: 'change_status', statusId: confirmed });
  await addAutomationAction(owner.db, { organizationId: french, ruleId, kind: 'notify', templateId, channel: 'email' });
  workItemId = await createWorkItem(owner.db, { organizationId: french, statusId: requested, title: 'Entretien de la fournaise', customerId });
  // The provider's two answers, as the machine roles that carry them write them. Nothing is sent.
  const { rows } = await pg.query('select id from public.message_deliveries where organization_id = $1', [french]);
  const reference = `re_${randomUUID()}`;
  await machine('automation_runner', 'select id from public.claim_message_deliveries(200)', []);
  await machine('automation_runner', `select public.finish_message_delivery($1, 'accepted', $2, null)`, [rows[0].id, reference]);
  await machine('tenant_email_webhook', `select public.record_email_event($1, 'delivered', $2, null, '{}', now())`, [reference, `evt_${randomUUID()}`]);

  const roleId = await createRole(owner.db, { organizationId: french, name: 'Lecture des contacts', capabilities: ['customer.read'] });
  await pg.query('insert into public.memberships (organization_id, user_id, role_id, created_by) values ($1, $2, $3, $4)', [french, reader.userId, roleId, owner.userId]);

  workOnly = (await foundBusiness({ ownerEmail: plain.email, name: 'Bookings Only Ltd', displayName: 'Sam', timezone: 'UTC', currency: 'CAD' })) as string;
  const planId = await createFixturePlanGranting({ key: `w3_work_${randomUUID().slice(0, 8)}`, label: 'Bookings', featureKeys: ['booking', 'work_items'] });
  await assignFixturePlan({ organizationId: workOnly, planId, periodStart: '2026-01-01', periodEnd: '9999-12-31' });
});
test.afterAll(async () => { await pg?.end(); });

test('one collection holds the business’s own workflows and the built-in ones, and each opens as a drawing', async ({ page }) => {
  test.setTimeout(240_000);
  await signInWithForm(page, owner);
  const base = `/organizations/${french}/automations/workflows`;
  await page.goto(base);
  await expect(page.getByRole('link', { name: 'Confirmer chaque nouvelle demande' }).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Workflow message sending' }).filter({ visible: true }).first()).toBeVisible();
  // The last column holds the switch: it has to be reachable without scrolling the table sideways.
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.getByRole('button', { name: /Disable/ }).filter({ visible: true }).first()).toBeInViewport({ ratio: 1 });
  expect(await page.content()).not.toMatch(SYSTEM);
  await shots(page, 'collection');
  await page.goto(`${base}?workspace=field`);
  await expect(page.getByRole('link', { name: 'Online booking' }).filter({ visible: true }).first()).toBeVisible();

  await page.goto(`${base}?workspace=finance`);
  await expect(page.getByText('Confirmer chaque nouvelle demande').filter({ visible: true })).toHaveCount(0);
  await page.goto(`${base}/managed/work.booking`);
  await expect(page.getByRole('heading', { level: 1 })).toBeAttached();
  // A straight connector has no width, which the browser reads as not visible.
  await expect(page.locator('.react-flow__edge').first()).toBeAttached({ timeout: 60_000 });
  expect(await page.locator('.react-flow__edge').count()).toBeGreaterThan(3);
  await expect(page.getByRole('switch')).toHaveCount(0);
  await expect(page.getByText('No public address yet').locator('..').getByRole('link')).toHaveAttribute('href', `/organizations/${french}/settings/domains`);
  expect(await page.content()).not.toMatch(SYSTEM);
  await shots(page, 'managed-booking');

  await page.goto(`${base}/managed/automations.messages`);
  const setting = page.getByRole('complementary', { name: 'Inspector' }).getByRole('link', { name: 'Email sending', exact: true });
  // The drawing arrives after the page does, and a press before then selects nothing.
  await expect(async () => {
    await page.getByRole('button', { name: /Step 2: Send from your address/ }).filter({ visible: true }).first().click();
    await expect(setting).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await expect(setting).toHaveAttribute('href', `/organizations/${french}/settings/email`);
  await shots(page, 'managed-messages');
});

test('a run is followed from the job that started it to the message that was delivered', async ({ page }) => {
  test.setTimeout(240_000);
  await signInWithForm(page, owner);
  await page.goto(`/organizations/${french}/automations/runs?when=all`);
  await page.getByText('Confirmer chaque nouvelle demande').filter({ visible: true }).first().click();
  const drawer = page.getByRole('dialog').or(page.getByRole('complementary')).filter({ hasText: 'Started by' }).first();
  await expect(drawer).toBeVisible({ timeout: 60_000 });
  await expect(drawer.getByText('Delivered').first()).toBeVisible();
  await expect(drawer.locator(`a[href*="${workItemId}"]`).first()).toBeAttached();
  await shots(page, 'run-evidence');
});

test('a member without the permission finds neither the collection nor the workflow', async ({ page }) => {
  test.setTimeout(120_000);
  await signInWithForm(page, reader);
  await page.goto(`/organizations/${french}/automations/workflows/managed/finance.invoice`);
  await expect(page.getByText('This page does not exist')).toBeVisible();
  expect(await page.content()).not.toContain('Invoice sending');
});

test('a business without Automations reaches its built-in workflows from Work', async ({ page }) => {
  test.setTimeout(240_000);
  await signInWithForm(page, plain);
  await page.goto(`/organizations/${workOnly}/automations/workflows?workspace=field`);
  await expect(page.getByRole('link', { name: /Online booking/ }).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'New workflow' })).toHaveCount(0);
  await expect(page.getByText('Workflow message sending')).toHaveCount(0);
  await shots(page, 'without-automations');
});

test('platform staff see system workflows and whether scheduled work is running', async ({ page }) => {
  test.setTimeout(240_000);
  await signInWithForm(page, { email: 'staff@gold.test', password: DEMO_PASSWORD });
  const { rows } = await pg.query('select operating_organization_id as id from public.platform_settings where singleton');
  await page.goto(`/organizations/${rows[0].id}/administration/workflows`);
  await expect(page.getByRole('heading', { name: 'System workflows' })).toBeVisible();
  await expect(page.getByText('Automation clock').filter({ visible: true }).first()).toBeVisible();
  await shots(page, 'administration');
  await page.goto(`/organizations/${rows[0].id}/administration/workflows/platform.provider_check`);
  await expect(page.locator('.react-flow__edge').first()).toBeAttached({ timeout: 60_000 });
  await shots(page, 'administration-workflow');
});
