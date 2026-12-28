import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config as loadEnv } from 'dotenv';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { test, expect, type Page } from '@playwright/test';
import { addAutomationAction, createAutomationRule } from '../../lib/domain/automation/rules';
import { createResource } from '../../lib/domain/resources/resources';
import { getOrganization, updateOrganization } from '../../lib/domain/tenancy/organizations';
import { createWorkItemStatus } from '../../lib/domain/work-items/statuses';
import { createWorkItemTransition } from '../../lib/domain/work-items/transitions';
import { createWorkItemType, setTypeBookable } from '../../lib/domain/work-items/types';
import { createWorkItem } from '../../lib/domain/work-items/work-items';
import { foundBusiness } from '../support/founding';
import { holdSeededPlan } from '../support/plans';
import { createFixtureAccount } from './fixture-account';
import { signInWithForm } from './helpers';

/**
 * What a business entitled only by its Plan sees and gets (ADR-078), in a real browser: its workflow
 * runs, one held for review says so and can be switched on, the work GildOps manages is listed, a message
 * that was not sent says so, and a customer keeps the booking they have after the business loses access.
 *
 * Its own business; no `organization_modules` row is written. `E2E_SHOTS=<dir>` writes screenshots.
 */

loadEnv({ path: path.join(__dirname, '..', '..', '..', '..', '.env.test') });
const SHOTS = process.env.E2E_SHOTS ?? '';
const URL_ = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const WIDTHS = [{ name: 'desktop', width: 1440, height: 1000 }, { name: 'tablet', width: 820, height: 1100 }, { name: 'phone', width: 390, height: 844 }];

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial' });

let pg: Client;
let db: SupabaseClient;
let organizationId: string;
let slug: string;
let heldId: string;
let confirmedName: string;
const account = { email: `access-${randomUUID().slice(0, 8)}@example.test`, password: `pw-${randomUUID()}` };

/** Every width: nothing runs off the side of the page. */
async function shots(page: Page, name: string) {
  for (const size of WIDTHS) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}-${size.name}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
}

test.beforeAll(async () => {
  pg = new Client({ connectionString: process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
  await pg.connect();
  const admin = createClient(URL_, process.env.SUPABASE_SERVICE_ROLE_KEY ?? '', { auth: { autoRefreshToken: false, persistSession: false } });
  const created = await createFixtureAccount(admin, { ...account, email_confirm: true });
  if (created.error) throw created.error;
  db = createClient(URL_, process.env.SUPABASE_ANON_KEY ?? '', { auth: { autoRefreshToken: false, persistSession: false } });
  const signIn = await db.auth.signInWithPassword(account);
  if (signIn.error) throw signIn.error;

  organizationId = (await foundBusiness({ ownerEmail: account.email, name: 'Plan Only Heating', displayName: 'Founder', timezone: 'UTC', currency: 'CAD' })) as string;
  await holdSeededPlan(organizationId);
  const typeId = await createWorkItemType(db, { organizationId, name: 'Boiler service', schedulable: true });
  const status = (name: string, position: number) => createWorkItemStatus(db, { organizationId, typeId, name, position });
  const [requested, confirmed, cancelled] = [await status('Requested', 0), await status('Confirmed', 1), await status('Cancelled', 2)];
  confirmedName = 'Confirmed';
  await pg.query('update public.work_item_statuses set releases_resource = true where id = $1', [cancelled]);
  await createWorkItemTransition(db, { organizationId, typeId, fromStatusId: requested, toStatusId: confirmed });
  await createWorkItemTransition(db, { organizationId, typeId, fromStatusId: requested, toStatusId: cancelled });
  await createWorkItemTransition(db, { organizationId, typeId, fromStatusId: confirmed, toStatusId: cancelled });
  await createResource(db, { organizationId, name: 'Robin', resourceClass: 'person', capabilityIds: [] });

  const rule = async (name: string) => {
    const ruleId = await createAutomationRule(db, { organizationId, name, triggerKind: 'event', triggerEventAction: 'work_item.created' });
    await addAutomationAction(db, { organizationId, ruleId, kind: 'change_status', statusId: confirmed });
    return ruleId;
  };
  await rule('Confirm new services');
  heldId = await rule('Written before it could run');
  await pg.query('update public.automation_rules set enabled = false, held_for_review_at = now() where id = $1', [heldId]);
  await createWorkItem(db, { organizationId, statusId: requested, title: 'Annual service' });
  await pg.query(
    `insert into public.message_deliveries (organization_id, rule_id, rule_name, subject_type, subject_id, channel, recipient, body, state, detail)
     values ($1, gen_random_uuid(), 'Visit reminder', 'work_item', gen_random_uuid(), 'email', 'customer@example.test', 'See you tomorrow', 'withheld',
             'Not sent: this business could not use Automations when the message was due.')`, [organizationId]);

  const org = await getOrganization(db, organizationId);
  slug = `access-${randomUUID().slice(0, 8)}`;
  await updateOrganization(db, { id: organizationId, name: org!.name, timezone: 'UTC', currency: 'CAD', bufferMinutes: 0, slug });
  await setTypeBookable(db, { id: typeId, statusId: requested, durationMinutes: 60 });
  await pg.query('update public.work_item_types set booking_cancellation_status_id = $2 where id = $1', [typeId, cancelled]);
});
test.afterAll(async () => { await pg?.end(); });

test('a Plan alone opens Workflows, and a held workflow says so until a person switches it on', async ({ page }) => {
  test.setTimeout(240_000);
  await signInWithForm(page, account);
  const base = `/organizations/${organizationId}/automations`;
  await page.goto(`${base}/workflows`);
  await expect(page.getByText('Off for review').filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText('Workflow message sending').filter({ visible: true }).first()).toBeVisible();
  // Where the platform's own code lives is not sent to a business's browser.
  expect(await page.content()).not.toMatch(/apps\/api\/api|supabase\/migrations/);
  await shots(page, 'workflows');

  await page.goto(`${base}/workflows/${heldId}`);
  await expect(page.getByText('Off for review').filter({ visible: true }).first()).toBeVisible();
  await page.getByRole('button', { name: '1 to check' }).click();
  await expect(page.getByText(/It was on but had never been able to run/).filter({ visible: true }).first()).toBeVisible();
  await shots(page, 'held-workflow');
  await page.goto(`${base}/workflows/${heldId}`);
  await page.getByRole('button', { name: 'Enable', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Enable automation' }).click();
  await expect(page.getByText('Off for review').filter({ visible: true })).toHaveCount(0);
  await expect.poll(async () => (await pg.query('select enabled, held_for_review_at from public.automation_rules where id = $1', [heldId])).rows[0]).toEqual({ enabled: true, held_for_review_at: null });

  await page.goto(`${base}/runs?when=all`);
  await expect(page.getByText('Confirm new services').filter({ visible: true }).first()).toBeVisible();
  await page.goto(`${base}/runs?when=all&stream=deliveries`);
  await expect(page.getByText('Not sent', { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await shots(page, 'messages');

  const { rows } = await pg.query(`select s.name from public.work_items w join public.work_item_statuses s on s.id = w.status_id where w.organization_id = $1 and w.title = 'Annual service'`, [organizationId]);
  expect(rows).toEqual([{ name: confirmedName }]);
});

test('a customer books, and still sees and cancels that booking once the business has lost access', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto(`/book/${slug}`);
  await page.getByRole('link', { name: 'Next day' }).click();
  await expect(page.getByRole('link', { name: 'Previous day' })).toBeVisible();
  await page.getByRole('button', { name: /^\d{1,2}:\d{2}$/ }).first().click();
  await page.getByPlaceholder('Your name').fill('Ariane');
  await page.getByPlaceholder('Email').fill('ariane@example.test');
  await page.getByRole('button', { name: /^Book / }).click();
  await expect(page.getByText('Your booking is confirmed.')).toBeVisible({ timeout: 60_000 });
  const booking = page.url();

  // The business goes live and its subscription is cancelled.
  await pg.query('begin');
  await pg.query('set local session_replication_role = replica');
  await pg.query(`update public.organizations set operational_state = 'live' where id = $1`, [organizationId]);
  await pg.query('commit');

  await page.goto(`/book/${slug}`);
  await expect(page.getByRole('heading', { name: 'This page is not available.' })).toBeVisible();
  await page.goto(booking);
  await expect(page.getByText('Your booking is confirmed.')).toBeVisible();
  await expect(page.getByRole('link', { name: /new time|reschedule/i })).toHaveCount(0);
  await shots(page, 'booking-after-lapse');
  await page.getByRole('button', { name: /cancel/i }).first().click();
  const confirm = page.getByRole('button', { name: /cancel (the |my |this )?booking|yes/i }).last();
  if (await confirm.isVisible().catch(() => false)) await confirm.click();
  await expect(page.getByText('Your booking has been cancelled.')).toBeVisible({ timeout: 60_000 });
});
