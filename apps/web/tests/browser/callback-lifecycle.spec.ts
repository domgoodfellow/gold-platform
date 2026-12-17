import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { expect, test, type Browser, type Page } from '@playwright/test';
import type { Db } from '../../lib/db/types';
import { foundBusiness } from '../support/founding';
import { grantHomeVerificationPlan } from '../support/home-fixture';
import { setModuleEnabled } from '../../lib/domain/tenancy/modules';
import { createRole } from '../../lib/domain/tenancy/roles';
import { addMember } from '../../lib/domain/tenancy/members';
import { createContact } from '../../lib/domain/contacts/contacts';
import { assignPhoneNumber } from '../../lib/domain/reception/numbers';
import { currentMembershipId } from '../../lib/domain/reception/inbox';
import { rescheduleCallTask, scheduleCallback } from '../../lib/domain/tasks/call-list';
import { createFixtureAccount } from './fixture-account';

/**
 * Callbacks from a missed call to resolution, in a real browser against a disposable business
 * (tests/browser/configs/isolated.config.ts): an unknown caller scheduled, listed, counted on Home,
 * returned and completed; Create and link from the call record; two commitments for one customer;
 * the pop-out carrying a callback and a manual call carrying none; a restricted member and another
 * business; busy, no answer, carrier failure, rescheduling, cancelling, repeated and simultaneous
 * scheduling, refreshing and stale screens.
 *
 * **Nothing rings.** Calls are placed from the development Dialer (`/dev/dialer`), whose test
 * telephone needs no carrier token. Pressing Call runs the real server path: the call and its
 * attempt are written by `open_call`, then the server asks the calling service to ring, and the
 * test server's calling service is a closed local port, so the carrier request fails as a carrier
 * failure would and the call is recorded as failed. Busy and no answer are written as the
 * carrier's webhook writes them. This is simulated carrier behaviour; it says nothing about
 * provider acceptance.
 */
test.use({ storageState: { cookies: [], origins: [] } });

const OUR_NUMBER = '+14385550100';
/** A shared number the business lets everyone place any call from, sales calls included. */
const SALES_NUMBER = '+14385550111';
type Account = { email: string; password: string; userId: string; db: SupabaseClient };
let pg: Client;
let owner: Account, agent: Account, outsider: Account;
let org: string, otherOrg: string;
const run = randomUUID().slice(0, 6);
/** A caller number per use, distinct within the run, so one journey's calls never satisfy another's destination rule. */
let serial = 1000 + Math.floor(Math.random() * 7000);
const callerNumber = () => `+1647555${String(serial++)}`;

async function account(admin: SupabaseClient, label: string): Promise<Account> {
  const email = `callback-${label}-${randomUUID()}@example.test`, password = `pw-${randomUUID()}`;
  const made = await createFixtureAccount(admin, { email, password, email_confirm: true });
  if (made.error) throw made.error;
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
  const login = await db.auth.signInWithPassword({ email, password }); if (login.error) throw login.error;
  return { email, password, userId: made.data.user!.id, db };
}
/** A missed inbound call, as the carrier's webhook records it. */
async function missedCall(from: string | null, input: { org?: string; customerId?: string; status?: string } = {}) {
  const { rows } = await pg.query<{ id: string }>(
    `insert into public.calls (organization_id, direction, status, from_number, to_number, created_by, started_at, ended_at, customer_id)
     values ($1, 'inbound', $2, $3, $4, $5, now() - interval '20 minutes', now() - interval '20 minutes', $6) returning id`,
    [input.org ?? org, input.status ?? 'no_answer', from, OUR_NUMBER, owner.userId, input.customerId ?? null]);
  return rows[0].id;
}
const tasksOf = async (callId: string) => (await pg.query('select id, status, customer_id, title, due_at, owner_membership_id, cancel_reason from public.crm_tasks where callback_of_call_id = $1 order by created_at', [callId])).rows;
const attemptsAt = async (taskId: string) => (await pg.query('select id, status, to_number from public.calls where call_task_id = $1 order by created_at', [taskId])).rows;

async function signIn(page: Page, who: Account, next: string) {
  await page.goto(`/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel('Email', { exact: true }).fill(who.email);
  await page.getByLabel('Password', { exact: true }).fill(who.password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.waitForURL(url => url.pathname === next.split('?')[0], { timeout: 60_000 });
}
async function asNew(browser: Browser, who: Account, next: string) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  await signIn(page, who, next);
  return { context, page };
}
async function scheduleFromRecord(page: Page, reason: string) {
  await page.getByRole('button', { name: 'Schedule callback', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'In 1 hour' }).click();
  await dialog.getByLabel('Reason for callback').fill(reason);
  await dialog.getByRole('button', { name: 'Schedule callback', exact: true }).click();
  await expect(dialog).toBeHidden();
}
async function noHorizontalScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
}

test.describe.serial('Callback lifecycle', () => {
  test.beforeAll(async () => {
    test.setTimeout(240_000);
    for (const value of [process.env.SUPABASE_URL!, process.env.SUPABASE_DB_URL!]) {
      if (!['localhost', '127.0.0.1'].includes(new URL(value).hostname)) throw new Error('Disposable loopback fixtures only');
    }
    pg = new Client(process.env.SUPABASE_DB_URL); await pg.connect();
    const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
    [owner, agent, outsider] = await Promise.all([account(admin, 'owner'), account(admin, 'agent'), account(admin, 'outsider')]);
    org = await foundBusiness({ ownerEmail: owner.email, name: `Callback browser ${run}`, currency: 'CAD', timezone: 'America/Toronto', displayName: 'Robin Ortega' });
    otherOrg = await foundBusiness({ ownerEmail: outsider.email, name: `Other callback browser ${run}`, currency: 'CAD', timezone: 'America/Toronto' });
    for (const id of [org, otherOrg]) {
      await grantHomeVerificationPlan(id);
      const by = id === org ? owner : outsider;
      await setModuleEnabled(by.db as Db, { organizationId: id, key: 'reception', enabled: true });
      await pg.query("insert into public.organization_commercial_terms(organization_id,product_key,period_start,period_end,quantity,price_minor,currency,recorded_by,note) values($1,'module:reception','2020-01-01','9999-12-31',1,0,'CAD',$2,'Callback browser fixture')", [id, by.userId]);
    }
    // A calling account recorded as active and a number to ring from: database rows only. The test
    // server's calling service is a closed port, so nothing reaches a carrier.
    const number = (await pg.query("insert into public.phone_numbers (organization_id,e164,label,origin,lifecycle,purpose,voice_outbound_enabled,sms_outbound_enabled,voice_inbound_enabled,sms_inbound_enabled,outbound_shared) values ($1,$2,'Main line','external','active','main',true,false,false,false,true) returning id", [org, OUR_NUMBER])).rows[0].id;
    await assignPhoneNumber(owner.db as Db, { organizationId: org, phoneNumberId: number, memberId: (await currentMembershipId(owner.db as Db, { organizationId: org }))!, isDefault: true });
    // The main line places no sales calls (its purpose's recommendation); a call to a number that
    // belongs to nobody goes out on the shared sales line (20261217100000).
    await pg.query("insert into public.phone_numbers (organization_id,e164,label,origin,lifecycle,purpose,voice_outbound_enabled,sms_outbound_enabled,voice_inbound_enabled,sms_inbound_enabled,outbound_shared) values ($1,$2,'Sales line','external','active','sales',true,false,false,false,true)", [org, SALES_NUMBER]);
    await pg.query("insert into public.organization_provider_bindings (organization_id,provider_key,external_account_id,status) values ($1,'twilio',$2,'active')", [org, `AC${randomUUID().replace(/-/g, '')}`]);
    // Works the Dialer and its callbacks; cannot browse contacts or dial any number.
    const roleId = await createRole(owner.db as Db, { organizationId: org, name: `Callback agent ${run}`, capabilities: ['call.place', 'follow_up.manage'] });
    await addMember(owner.db as Db, { organizationId: org, email: agent.email, displayName: 'Casey Agent', roleId });
  });

  test.afterAll(async () => { await pg?.end(); });

  test('A: an unknown caller is scheduled, listed, counted on Home, returned and completed', async ({ page }) => {
    test.setTimeout(240_000);
    const number = callerNumber();
    const callId = await missedCall(number);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page, owner, `/organizations/${org}/calls/${callId}`);
    await expect(page.getByRole('heading', { name: 'Unknown caller', level: 1 })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Callback' }).getByText('Needs review', { exact: true })).toBeVisible();
    await scheduleFromRecord(page, 'Wants a quote for a deck');
    await expect(page.getByRole('region', { name: 'Callback' }).getByText('Wants a quote for a deck', { exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Callback' }).getByText('Scheduled', { exact: true })).toBeVisible();
    const [callback] = await tasksOf(callId);
    expect(callback).toMatchObject({ status: 'open', customer_id: null, title: 'Wants a quote for a deck' });
    expect((await pg.query('select count(*)::int as n from public.contacts where organization_id = $1', [org])).rows[0].n).toBe(0);

    // On the call list as the call recorded the caller.
    await page.goto(`/organizations/${org}/calls`);
    const list = page.getByRole('region', { name: 'Call list' });
    await expect(list.getByRole('button', { name: /Unknown caller/ }).filter({ hasText: 'Wants a quote for a deck' })).toBeVisible();

    // Home: overdue once its time has passed, linking to the Dialer opened on it.
    await rescheduleCallTask(owner.db as Db, { organizationId: org, taskId: callback.id, dueAt: new Date(Date.now() - 5 * 60_000).toISOString() });
    await page.goto(`/organizations/${org}/home`);
    const totals = page.getByRole('navigation', { name: 'Attention category totals' });
    await expect(totals.getByRole('link', { name: /Callbacks due by today|Overdue callbacks/ })).toContainText('1');
    const item = page.getByRole('list', { name: 'Attention items' }).getByRole('link', { name: 'Open Wants a quote for a deck' });
    await expect(item).toHaveAttribute('href', `/organizations/${org}/calls?entry=${callback.id}`);
    // The missed call is not a second obligation beside its callback.
    await expect(page.getByText('Missed call awaiting a recorded outcome')).toHaveCount(0);
    // Following it opens the Dialer prepared for that callback.
    await item.click();
    await page.waitForURL(url => url.pathname.endsWith('/calls'));
    await expect(page.getByRole('region', { name: 'Calling console' })).toHaveAttribute('data-state', 'contact');
    await expect(page.getByRole('region', { name: 'Call list' }).getByRole('button', { name: /Unknown caller/, pressed: true })).toContainText('Wants a quote for a deck');

    // Returned from the Dialer opened on the callback; the carrier request fails (simulated).
    await page.goto(`/dev/dialer?organizationId=${org}&callId=none&state=idle&entry=${callback.id}`);
    const calling = page.getByRole('region', { name: 'Calling console' });
    await expect(calling).toHaveAttribute('data-state', 'contact');
    await calling.getByRole('button', { name: 'Call', exact: true }).click();
    await expect(calling.getByRole('alert')).toContainText('The call could not be placed');
    await expect.poll(() => attemptsAt(callback.id)).toEqual([expect.objectContaining({ status: 'failed', to_number: number })]);
    expect((await tasksOf(callId))[0]).toMatchObject({ status: 'open' });

    // Completed from the call record, and still completed after a refresh.
    await page.goto(`/organizations/${org}/calls/${callId}`);
    await expect(page.getByText('Calls made').locator('..')).toContainText('1');
    await page.getByRole('button', { name: 'Complete callback' }).click();
    await expect(page.getByRole('region', { name: 'Callback' }).getByText('Completed', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('region', { name: 'Callback' }).getByText('Completed', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Complete callback' })).toHaveCount(0);
    expect((await tasksOf(callId))[0]).toMatchObject({ status: 'completed' });
    await page.goto(`/organizations/${org}/calls`);
    await expect(page.getByRole('region', { name: 'Call list' }).getByText('Wants a quote for a deck')).toHaveCount(0);
  });

  test('B: Create and link from the call record keeps the call and its callback, and creates one contact', async ({ page }) => {
    test.setTimeout(180_000);
    const number = callerNumber();
    const callId = await missedCall(number);
    await scheduleCallback(owner.db as Db, { organizationId: org, callId, dueAt: new Date(Date.now() + 3 * 3_600_000).toISOString(), reason: 'New roof estimate', ownerMembershipId: (await currentMembershipId(owner.db as Db, { organizationId: org }))! });
    const [before] = await tasksOf(callId);
    const contacts = (await pg.query('select count(*)::int as n from public.contacts where organization_id = $1', [org])).rows[0].n;
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page, owner, `/organizations/${org}/calls/${callId}`);
    await page.getByRole('button', { name: 'Create and link' }).click();
    const dialog = page.getByRole('dialog', { name: 'Create and link contact' });
    await dialog.getByRole('radio', { name: /Person/ }).check({ force: true });
    await expect(dialog.getByLabel(/^Phone/)).not.toHaveValue('');
    await dialog.getByLabel('Name', { exact: true }).fill(`Rita Roof ${run}`);
    await dialog.getByRole('button', { name: 'Create and link' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('heading', { name: `Rita Roof ${run}`, level: 1 })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Callback' }).getByText('New roof estimate', { exact: true })).toBeVisible();
    const contactId = (await pg.query('select customer_id from public.calls where id = $1', [callId])).rows[0].customer_id;
    expect(contactId).toBeTruthy();
    expect(await tasksOf(callId)).toEqual([{ ...before, customer_id: contactId }]);
    expect((await pg.query('select count(*)::int as n from public.contacts where organization_id = $1', [org])).rows[0].n).toBe(contacts + 1);
    // The contact's activity has the call.
    await page.goto(`/organizations/${org}/crm/contacts/${contactId}?section=activity&view=calls`);
    await expect(page.locator(`a[href="/organizations/${org}/calls/${callId}"]`).first()).toBeVisible();
  });

  test('C: two calls from one customer are two commitments, and completing one leaves the other', async ({ page }) => {
    test.setTimeout(180_000);
    const number = callerNumber();
    const contactId = await createContact(owner.db as Db, { organizationId: org, name: `Two Calls ${run}`, phone: number });
    const first = await missedCall(number, { customerId: contactId });
    const second = await missedCall(number, { customerId: contactId });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page, owner, `/organizations/${org}/calls/${first}`);
    await scheduleFromRecord(page, 'Boiler service');
    await page.goto(`/organizations/${org}/calls/${second}`);
    await page.getByRole('button', { name: 'Schedule callback', exact: true }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Tomorrow' }).click();
    await dialog.getByLabel('Reason for callback').fill('Kitchen leak');
    await dialog.getByRole('button', { name: 'Schedule callback', exact: true }).click();
    await expect(dialog).toBeHidden();
    const [boiler] = await tasksOf(first), [leak] = await tasksOf(second);
    expect(boiler.id).not.toBe(leak.id);
    expect(boiler.due_at).not.toEqual(leak.due_at);
    await page.goto(`/organizations/${org}/calls`);
    const list = page.getByRole('region', { name: 'Call list' });
    await expect(list.getByText(/Boiler service/)).toBeVisible();
    await expect(list.getByText(/Kitchen leak/)).toBeVisible();
    await page.goto(`/organizations/${org}/calls/${first}`);
    await page.getByRole('button', { name: 'Complete callback' }).click();
    await expect(page.getByRole('region', { name: 'Callback' }).getByText('Completed', { exact: true })).toBeVisible();
    expect((await tasksOf(second))[0]).toEqual(leak);
    await page.goto(`/organizations/${org}/calls`);
    await expect(list.getByText(/Boiler service/)).toHaveCount(0);
    await expect(list.getByText(/Kitchen leak/)).toBeVisible();
  });

  test('D: the pop-out carries the selected callback; a manual call carries none', async ({ page }) => {
    test.setTimeout(180_000);
    const number = callerNumber();
    const callId = await missedCall(number);
    const { taskId } = await scheduleCallback(owner.db as Db, { organizationId: org, callId, dueAt: new Date(Date.now() - 60_000).toISOString(), reason: 'Pop-out return' });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page, owner, `/organizations/${org}/calls`);
    await page.goto(`/dev/dialer?organizationId=${org}&callId=none&state=idle&entry=${taskId}`);
    const calling = page.getByRole('region', { name: 'Calling console' });
    await expect(calling).toHaveAttribute('data-state', 'contact');
    const popupPromise = page.waitForEvent('popup');
    await page.getByRole('group', { name: 'Dialer toolbar' }).getByRole('button', { name: 'Pop out dialer' }).click();
    const popup = await popupPromise;
    await expect(popup.getByRole('heading', { name: 'Dialer', exact: true })).toBeVisible();
    await expect(popup.getByLabel('Number to call')).toHaveValue(/647/);
    await popup.getByRole('button', { name: 'Call', exact: true }).click();
    await expect.poll(() => attemptsAt(taskId)).toEqual([expect.objectContaining({ to_number: number })]);
    await popup.getByRole('button', { name: 'Return to GildOps' }).click();
    await expect(calling).toHaveAttribute('data-state', 'contact');
    // The callback is still selected and still open: a failed attempt resolves nothing.
    await expect(page.getByRole('region', { name: 'Call list' }).getByRole('button', { name: /Unknown caller/, pressed: true })).toContainText('Pop-out return');
    expect((await pg.query('select status from public.crm_tasks where id = $1', [taskId])).rows[0].status).toBe('open');
    // A number typed by hand is just a call.
    await calling.getByRole('button', { name: 'Dial a number' }).click();
    const other = callerNumber();
    await page.getByLabel('Number to call').fill(other);
    await calling.getByRole('button', { name: 'Call', exact: true }).click();
    await expect.poll(async () => (await pg.query('select call_task_id, from_number, outbound_use from public.calls where to_number = $1 and organization_id = $2', [other, org])).rows).toEqual([{ call_task_id: null, from_number: SALES_NUMBER, outbound_use: 'sales' }]);
    expect(await attemptsAt(taskId)).toHaveLength(1);
  });

  test('E: a restricted member works callbacks without the directory or manual dialing; another business sees nothing', async ({ browser }) => {
    test.setTimeout(180_000);
    const number = callerNumber();
    const callId = await missedCall(number);
    const { context, page } = await asNew(browser, agent, `/organizations/${org}/calls/${callId}`);
    try {
      await scheduleFromRecord(page, 'Agent callback');
      await expect(page.getByRole('region', { name: 'Callback' }).getByText('Agent callback', { exact: true })).toBeVisible();
      // No contact directory: neither linking nor Create and link is offered, and Contacts is closed.
      await expect(page.getByRole('searchbox', { name: 'Find the contact this call was with' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Create and link' })).toHaveCount(0);
      // A refusal is rendered as the shell's not-found page (streamed, so the status is not the signal).
      await page.goto(`/organizations/${org}/crm/contacts`);
      await expect(page.getByRole('heading', { name: 'This page does not exist' })).toBeVisible();
      await expect(page.getByText(`Rita Roof ${run}`)).toHaveCount(0);
      // The Dialer offers no number field to this member.
      await page.goto(`/organizations/${org}/calls`);
      await expect(page.getByRole('textbox', { name: 'Number to call' })).toHaveCount(0);
      // A number outside the business's calls is refused by the database whatever a screen offers.
      const refused = await agent.db.rpc('open_call', { p_organization_id: org, p_customer_id: null as unknown as string, p_conference_name: `gold-${randomUUID()}`, p_from_number: OUR_NUMBER, p_to_number: callerNumber() });
      expect(refused.error?.code).toBe('42501');
    } finally { await context.close(); }

    const [callback] = await tasksOf(callId);
    const foreign = await asNew(browser, outsider, `/organizations/${otherOrg}/calls`);
    try {
      await foreign.page.goto(`/organizations/${org}/calls/${callId}`);
      await expect(foreign.page.getByRole('heading', { name: 'This business is not available' })).toBeVisible();
      await expect(foreign.page.getByText('Agent callback')).toHaveCount(0);
      await foreign.page.goto(`/organizations/${otherOrg}/calls?entry=${callback.id}`);
      await expect(foreign.page.getByText('Agent callback')).toHaveCount(0);
      expect((await outsider.db.from('crm_tasks').select('id').eq('id', callback.id)).data).toEqual([]);
    } finally { await foreign.context.close(); }
  });

  test('F: busy, no answer and failure leave it open; reschedule, cancel with a reason, repeats, refresh and stale screens', async ({ page, browser }) => {
    test.setTimeout(240_000);
    const number = callerNumber();
    const callId = await missedCall(number);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page, owner, `/organizations/${org}/calls/${callId}`);
    // Two people schedule at once: one callback.
    const second = await asNew(browser, owner, `/organizations/${org}/calls/${callId}`);
    try {
      for (const screen of [page, second.page]) {
        await screen.getByRole('button', { name: 'Schedule callback', exact: true }).first().click();
        await screen.getByRole('dialog').getByRole('button', { name: 'In 1 hour' }).click();
        await screen.getByRole('dialog').getByLabel('Reason for callback').fill(screen === page ? 'First reason' : 'Second reason');
      }
      await Promise.all([page, second.page].map(screen => screen.getByRole('dialog').getByRole('button', { name: 'Schedule callback', exact: true }).click()));
      await expect.poll(async () => (await tasksOf(callId)).length).toBe(1);
      // One wins; the other is shown the callback that now exists, with nothing overwritten.
      const [winner] = await tasksOf(callId);
      const loser = winner.title === 'First reason' ? second.page : page;
      await expect(loser.getByRole('dialog').getByRole('status')).toContainText('A callback was already scheduled for');
      await expect(loser.getByRole('dialog')).toContainText(winner.title);
      await expect(loser.getByRole('dialog').getByRole('button', { name: 'Save changes' })).toBeDisabled();
      await expect((loser === page ? second.page : page).getByRole('dialog')).toBeHidden();
      await loser.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    } finally { await second.context.close(); }
    const [callback] = await tasksOf(callId);
    expect(['First reason', 'Second reason']).toContain(callback.title);
    // A repeated press on a stale screen changes nothing.
    await page.reload();
    await expect(page.getByRole('button', { name: 'Schedule callback', exact: true })).toHaveCount(0);

    // Busy, no answer and a carrier failure: three attempts, the callback still open.
    for (const status of ['busy', 'no_answer', 'failed']) {
      const placed = await owner.db.rpc('open_call', { p_organization_id: org, p_customer_id: null as unknown as string, p_conference_name: `gold-${randomUUID()}`, p_from_number: OUR_NUMBER, p_to_number: number, p_call_task_id: callback.id });
      expect(placed.error).toBeNull();
      await pg.query('update public.calls set status = $2, ended_at = now() where id = $1', [placed.data, status]);
    }
    await page.reload();
    await expect(page.getByText('Calls made').locator('..')).toContainText('3');
    await expect(page.getByText('Scheduled', { exact: true }).or(page.getByText('Overdue', { exact: true }))).toBeVisible();
    expect((await pg.query('select status from public.calls where id = $1', [callId])).rows[0].status).toBe('no_answer');

    // Rescheduled to tomorrow from the record.
    await page.getByRole('button', { name: 'Change callback' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Tomorrow' }).click();
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(dialog).toBeHidden();
    await expect.poll(async () => new Date((await tasksOf(callId))[0].due_at).getTime()).toBeGreaterThan(Date.now() + 6 * 3_600_000);

    // Cancelled with a reason, kept after a refresh; a cancel without one is not offered.
    await page.getByRole('button', { name: 'Cancel callback' }).click();
    const cancel = page.getByRole('alertdialog', { name: 'Cancel this callback?' });
    await expect(cancel.getByRole('button', { name: 'Cancel callback' })).toBeDisabled();
    await cancel.getByLabel(/Reason/).fill('Customer booked online');
    await cancel.getByRole('button', { name: 'Cancel callback' }).click();
    await expect(cancel).toBeHidden();
    await page.reload();
    await expect(page.getByRole('region', { name: 'Callback' }).getByText('Customer booked online', { exact: true })).toBeVisible();
    expect((await tasksOf(callId))[0]).toMatchObject({ status: 'cancelled', cancel_reason: 'Customer booked online' });
    await noHorizontalScroll(page);
  });

  test('G: Call back from call history prepares the callback where the history is, and the call placed is its attempt', async ({ page }) => {
    test.setTimeout(180_000);
    const number = callerNumber();
    const callId = await missedCall(number);
    const { taskId } = await scheduleCallback(owner.db as Db, { organizationId: org, callId, dueAt: new Date(Date.now() + 2 * 3_600_000).toISOString(), reason: 'History return' });
    const plain = callerNumber();
    await missedCall(plain);
    const historyRow = (shown: string) => page.locator('tr, li').filter({ hasText: shown }).filter({ visible: true })
      .filter({ has: page.getByRole('button', { name: 'Call back' }) }).last();
    await page.setViewportSize({ width: 1440, height: 1000 });

    // On the Dialer with the history filtered: the callback is prepared, nothing is dialed, the filter stays.
    const filtered = `/organizations/${org}/calls?q=${encodeURIComponent(number)}&direction=inbound`;
    await signIn(page, owner, filtered);
    const before = (await pg.query('select count(*)::int as n from public.calls where organization_id = $1', [org])).rows[0].n;
    const calling = page.getByRole('region', { name: 'Calling console' });
    await historyRow('(647)555-').getByRole('button', { name: 'Call back' }).click();
    await expect(calling).toHaveAttribute('data-state', 'contact');
    await expect(calling).toContainText('History return');
    expect(new URL(page.url()).search).toBe(new URL(filtered, 'http://x').search);
    await expect(historyRow('(647)555-')).toBeVisible();
    expect((await pg.query('select count(*)::int as n from public.calls where organization_id = $1', [org])).rows[0].n).toBe(before);

    // From the development Dialer, whose test telephone places the call through the real server path.
    await page.goto(`/dev/dialer?organizationId=${org}&callId=none&state=idle`);
    await page.getByRole('tab', { name: 'Call history' }).click();
    const shown = (e164: string) => `(${e164.slice(2, 5)})${e164.slice(5, 8)}-${e164.slice(8)}`;
    await historyRow(shown(number)).getByRole('button', { name: 'Call back' }).click();
    // The session's own first entry is prepared on arrival; wait for this callback to take its place.
    await expect(calling).toContainText('History return');
    await expect(calling).toHaveAttribute('data-state', 'contact');
    await calling.getByRole('button', { name: 'Call', exact: true }).click();
    await expect.poll(() => attemptsAt(taskId)).toEqual([expect.objectContaining({ to_number: number })]);
    expect((await tasksOf(callId))[0]).toMatchObject({ id: taskId, status: 'open' });

    // A number with nothing on the list for it is prepared alone, and its call is nobody's attempt.
    await page.getByRole('tab', { name: 'Call history' }).click();
    await historyRow(shown(plain)).getByRole('button', { name: 'Call back' }).click();
    // This member may dial any number, so it arrives in the number field, which they may still change.
    await expect(calling.getByLabel('Number to call')).toHaveValue(new RegExp(plain.slice(-4)));
    await calling.getByRole('button', { name: 'Call', exact: true }).click();
    await expect.poll(async () => (await pg.query('select call_task_id from public.calls where to_number = $1 and organization_id = $2 and direction = $3', [plain, org, 'outbound'])).rows).toEqual([{ call_task_id: null }]);
    expect(await attemptsAt(taskId)).toHaveLength(1);
  });

  test('H: a number’s uses decide which numbers may place a call, and the business changes them on Numbers', async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page, owner, `/organizations/${org}/comms/configuration/numbers`);
    const rows = page.locator('[data-slot="table-row"], tr');
    await expect(rows.filter({ hasText: 'Main line' }).filter({ hasText: 'No sales calls' }).first()).toBeVisible();
    await expect(rows.filter({ hasText: 'Sales line' }).filter({ hasText: 'Sales allowed' }).first()).toBeVisible();

    // The Dialer: a number that belongs to nobody is a sales call, so Automatic is the sales line and
    // the main line is listed, marked and not offered.
    await page.goto(`/dev/dialer?organizationId=${org}&callId=none&state=idle`);
    const calling = page.getByRole('region', { name: 'Calling console' });
    const dialButton = calling.getByRole('button', { name: 'Dial a number' });
    await expect(dialButton.or(page.getByLabel('Number to call')).first()).toBeVisible();
    if (await dialButton.isVisible()) await dialButton.click();
    const stranger = callerNumber();
    await page.getByLabel('Number to call').fill(stranger);
    await expect(calling.locator('[data-slot="line-note"]')).toHaveText('Sales call · Selected from the shared numbers');
    await calling.getByRole('combobox', { name: 'Call from' }).click();
    await expect(page.getByRole('option', { name: /Main line .* Not for sales calls/ })).toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Escape');

    // A return call goes out on the main line, which may make it.
    const returning = callerNumber();
    await missedCall(returning);
    await page.getByLabel('Number to call').fill(returning);
    await expect(calling.locator('[data-slot="line-note"]')).toHaveText('Return call · Your default number');

    // The business pauses the sales line, with a reason, in the drawer on Numbers.
    await page.goto(`/organizations/${org}/comms/configuration/numbers`);
    await page.getByRole('button', { name: /Sales line/ }).first().click();
    const drawer = page.getByRole('dialog').or(page.locator('[data-slot="page-drawer"]')).filter({ hasText: 'Pause outbound calls' }).first();
    for (const section of ['General', 'Usage', 'Assignment', 'Routing', 'Status']) {
      await expect(drawer.getByRole('heading', { name: section, exact: true })).toBeVisible();
    }
    await drawer.getByLabel('Reason to pause outbound calls').fill('Reported as spam by customers');
    await drawer.getByRole('button', { name: 'Pause outbound calls' }).click();
    await expect(page.getByText('Outbound calls paused', { exact: true })).toBeVisible();
    await expect.poll(async () => (await pg.query('select outbound_restriction_reason from public.phone_numbers where organization_id = $1 and e164 = $2', [org, SALES_NUMBER])).rows[0].outbound_restriction_reason).toBe('Reported as spam by customers');

    // Now nothing may place a sales call: Call is held with the reason, and nothing is rung.
    await page.goto(`/dev/dialer?organizationId=${org}&callId=none&state=idle`);
    await expect(dialButton.or(page.getByLabel('Number to call')).first()).toBeVisible();
    if (await dialButton.isVisible()) await dialButton.click();
    const refusedNumber = callerNumber();
    await page.getByLabel('Number to call').fill(refusedNumber);
    await expect(calling.getByText('None of your numbers is used for sales calls. Ask a manager to allow it on a number under Numbers.')).toBeVisible();
    await expect(calling.getByRole('button', { name: 'Call', exact: true })).toBeDisabled();
    expect((await pg.query('select count(*)::int as n from public.calls where to_number = $1', [refusedNumber])).rows[0].n).toBe(0);

    // Resumed, the sales line is offered again.
    await pg.query('update public.phone_numbers set outbound_restriction_reason = null, outbound_restricted_at = null, outbound_restricted_by = null where organization_id = $1 and e164 = $2', [org, SALES_NUMBER]);
  });

  test('responsive: Numbers and a number’s drawer, at four widths', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await signIn(page, owner, `/organizations/${org}/comms/configuration/numbers`);
    for (const width of [1440, 1280, 768, 390]) {
      await page.setViewportSize({ width, height: width < 500 ? 844 : 1000 });
      await page.goto(`/organizations/${org}/comms/configuration/numbers`);
      await expect(page.getByRole('button', { name: /Main line/ }).first()).toBeVisible();
      await noHorizontalScroll(page);
      await page.screenshot({ path: testInfo.outputPath(`numbers-${width}.png`), fullPage: true });
      await page.getByRole('button', { name: /Main line/ }).first().click();
      await expect(page.getByRole('heading', { name: 'Usage', exact: true }).first()).toBeVisible();
      await noHorizontalScroll(page);
      await page.screenshot({ path: testInfo.outputPath(`number-drawer-${width}.png`) });
    }
  });

  test('responsive: the call record and the Dialer with a callback, at four widths', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    const number = callerNumber();
    const callId = await missedCall(number);
    const { taskId } = await scheduleCallback(owner.db as Db, { organizationId: org, callId, dueAt: new Date(Date.now() + 2 * 3_600_000).toISOString(), reason: 'Water heater replacement quote', notes: 'Basement unit' });
    const waiting = await missedCall(callerNumber());
    await signIn(page, owner, `/organizations/${org}/calls/${callId}`);
    for (const width of [1440, 1280, 768, 390]) {
      await page.setViewportSize({ width, height: width < 500 ? 844 : 1000 });
      await page.goto(`/organizations/${org}/calls/${callId}`);
      // Shown once: the reason is the callback's, not repeated by any other panel.
      await expect(page.getByRole('region', { name: 'Callback' }).getByText('Water heater replacement quote', { exact: true })).toBeVisible();
      await expect(page.getByText('Water heater replacement quote', { exact: true }).filter({ visible: true })).toHaveCount(1);
      await noHorizontalScroll(page);
      await page.screenshot({ path: testInfo.outputPath(`record-scheduled-${width}.png`), fullPage: true });
      await page.goto(`/organizations/${org}/calls/${waiting}`);
      await expect(page.getByRole('region', { name: 'Callback' }).getByText('Needs review', { exact: true })).toBeVisible();
      await noHorizontalScroll(page);
      await page.screenshot({ path: testInfo.outputPath(`record-review-${width}.png`), fullPage: true });
      await page.goto(`/organizations/${org}/calls?entry=${taskId}`);
      await expect(page.getByRole('region', { name: 'Calling console' })).toHaveAttribute('data-state', 'contact');
      await noHorizontalScroll(page);
      await page.screenshot({ path: testInfo.outputPath(`dialer-callback-${width}.png`) });
      if (width >= 1280) {
        await page.getByRole('button', { name: 'Focus' }).click();
        await page.screenshot({ path: testInfo.outputPath(`dialer-focus-${width}.png`) });
        await page.getByRole('button', { name: 'Standard' }).click();
      }
    }
  });
});
