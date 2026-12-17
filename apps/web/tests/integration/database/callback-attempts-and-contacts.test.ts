import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { foundBusiness } from '@/tests/support/founding';
import { holdCallingNumber, holdDialer } from '@/tests/support/dialer';
import { archiveContact, createContact, deleteContact } from '@/lib/domain/contacts/contacts';
import { createRole } from '@/lib/domain/tenancy/roles';
import { addMember } from '@/lib/domain/tenancy/members';
import { setModuleEnabled } from '@/lib/domain/tenancy/modules';
import { getOrganization } from '@/lib/domain/tenancy/organizations';
import { currentMembershipId } from '@/lib/domain/reception/inbox';
import { dismissCallFollowUp, listCallPage } from '@/lib/domain/reception/calls';
import { changeTaskStatus, listTasks, removeFromCallList } from '@/lib/domain/tasks/tasks';
import { assertCallTaskManagement, callListAvailable, callListOpen } from '@/lib/application/communications/call-list';
import { callListEntriesLeftByHand, nextCallListEntry } from '@/lib/application/communications/dialer-queue';
import { loadHome } from '@/lib/application/home/load';
import { callbackContext, listCallListEntries, reassignCallTask, rescheduleCallTask, scheduleCallback } from '@/lib/domain/tasks/call-list';
import type { Capability } from '@/lib/domain/tenancy/capabilities';

/**
 * The callback foundation's second slice (20261216130000), against real PostgreSQL with real row
 * security: an attempt is recorded with the call in one transaction or the call is refused; a
 * retry is a second attempt and a carrier's repeated report is not; Create and link creates the
 * contact and links the call (carrying its callbacks) together or not at all; every reading of a
 * callback agrees after each change; a calling session never prepares a callback early; and what
 * each combination of features and permissions actually allows.
 *
 * Nothing rings: `open_call` is asked directly, and what the carrier would report is written as
 * its webhook would write it. That is simulated carrier behaviour, not provider acceptance.
 */

const SUPABASE_URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const CONNECTION = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY ?? '', options);

type Person = { email: string; userId: string; db: SupabaseClient; membershipId?: string };
async function account(): Promise<Person> {
  const email = `callback-attempts-${randomUUID()}@example.test`; const password = randomUUID();
  const user = await admin.auth.admin.createUser({ email, password, email_confirm: true }); if (user.error) throw user.error;
  const db = createClient(SUPABASE_URL, process.env.SUPABASE_ANON_KEY ?? '', options);
  const login = await db.auth.signInWithPassword({ email, password }); if (login.error) throw login.error;
  return { email, userId: user.data.user.id, db };
}
const as = (person: Person) => person.db as never;
const tag = randomUUID().slice(0, 8);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const OUR_NUMBER = '+14165550000';
let serial = 0;
const caller = () => `+1905${String(5000000 + Math.floor(Math.random() * 400) * 1000 + (serial++))}`;

let pg: Client;
let owner: Person, outsider: Person, operator: Person, dialer: Person, linker: Person, creatorOnly: Person, readerOnly: Person, viewer: Person;
let organizationId: string, otherOrg: string;

async function member(org: string, by: Person, capabilities: Capability[], name: string): Promise<Person> {
  const person = await account();
  const roleId = await createRole(as(by), { organizationId: org, name: `${name} ${randomUUID().slice(0, 6)}`, capabilities });
  await addMember(as(by), { organizationId: org, email: person.email, roleId });
  return { ...person, membershipId: (await currentMembershipId(as(person), { organizationId: org }))! };
}
async function inbound(from: string | null, input: { org?: string; status?: string; customerId?: string } = {}): Promise<string> {
  const startedAt = new Date(Date.now() - 10 * 60_000).toISOString();
  const { rows } = await pg.query<{ id: string }>(
    `insert into public.calls (organization_id, direction, status, from_number, to_number, created_by, started_at, ended_at, customer_id)
     values ($1, 'inbound', $2, $3, $4, $5, $6, $6, $7) returning id`,
    [input.org ?? organizationId, input.status ?? 'no_answer', from, OUR_NUMBER, owner.userId, startedAt, input.customerId ?? null],
  );
  return rows[0].id;
}
/** Opens an outbound call as this person, for a call list entry when one is named. */
const ring = (person: Person, toNumber: string, taskId?: string | null, org = organizationId) =>
  person.db.rpc('open_call', {
    p_organization_id: org, p_customer_id: null as unknown as string, p_conference_name: `gold-${randomUUID()}`,
    p_from_number: OUR_NUMBER, p_to_number: toNumber, ...(taskId !== undefined ? { p_call_task_id: taskId as string } : {}),
  });
const later = (ms: number) => new Date(Date.now() + ms).toISOString();
const task = async (id: string) => (await pg.query('select * from public.crm_tasks where id = $1', [id])).rows[0];
const callsTo = async (number: string) => (await pg.query('select id, call_task_id, status from public.calls where to_number = $1 and direction = $2 order by created_at', [number, 'outbound'])).rows;
const contactCount = async (org = organizationId) => (await pg.query('select count(*)::int as n from public.contacts where organization_id = $1', [org])).rows[0].n as number;
const listed = (person: Person, input: { view?: 'all' | 'callbacks' | 'due' | 'upcoming'; search?: string } = {}, org = organizationId) =>
  listCallListEntries(as(person), { organizationId: org, limit: 100, ...input });

beforeAll(async () => {
  pg = new Client({ connectionString: CONNECTION });
  await pg.connect();
  [owner, outsider] = await Promise.all([account(), account()]);
  organizationId = await foundBusiness({ ownerEmail: owner.email, name: `Callback attempts ${tag}`, currency: 'XXX', timezone: 'America/Toronto' });
  otherOrg = await foundBusiness({ ownerEmail: outsider.email, name: `Other attempts ${tag}`, currency: 'XXX' });
  // Callbacks need the Dialer, which the database checks (20261216140000).
  await Promise.all([holdDialer(pg, organizationId), holdDialer(pg, otherOrg)]);
  // Calls are opened only from a number the caller may use for that kind of call (20261217100000).
  await Promise.all([holdCallingNumber(pg, organizationId, OUR_NUMBER), holdCallingNumber(pg, otherOrg, OUR_NUMBER)]);
  owner.membershipId = (await currentMembershipId(as(owner), { organizationId }))!;
  [operator, dialer, linker, creatorOnly, readerOnly, viewer] = await Promise.all([
    member(organizationId, owner, ['call.place', 'follow_up.manage'], 'Operator'),
    member(organizationId, owner, ['call.place', 'call.dial_manual', 'follow_up.manage'], 'Manual dialer'),
    member(organizationId, owner, ['call.place', 'follow_up.manage', 'customer.read', 'customer.create'], 'Linker'),
    member(organizationId, owner, ['call.place', 'follow_up.manage', 'customer.create'], 'Creator only'),
    member(organizationId, owner, ['call.place', 'follow_up.manage', 'customer.read'], 'Reader only'),
    member(organizationId, owner, ['customer.read'], 'Viewer'),
  ]);
}, 120_000);

afterAll(async () => { await pg.end(); });

describe('a callback attempt is recorded with its call', () => {
  let number: string, callId: string, callbackId: string;
  beforeAll(async () => {
    number = caller();
    callId = await inbound(number);
    ({ taskId: callbackId } = await scheduleCallback(as(operator), { organizationId, callId, dueAt: later(HOUR), reason: 'Quote for a fence', ownerMembershipId: operator.membershipId }));
  });

  it('records the attempt in the transaction that opens the call', async () => {
    const back = await ring(operator, number, callbackId);
    expect(back.error).toBeNull();
    expect((await callsTo(number)).map(row => row.call_task_id)).toEqual([callbackId]);
    expect(await task(callbackId)).toMatchObject({ status: 'open', title: 'Quote for a fence', owner_membership_id: operator.membershipId });
  });

  it('refuses the call, before anyone is rung, when the entry is not for that number, and writes nothing', async () => {
    const before = (await pg.query('select count(*)::int as n from public.calls where organization_id = $1', [organizationId])).rows[0].n;
    const other = caller();
    const refused = await ring(dialer, other, callbackId);
    expect(refused.error?.code).toBe('42501');
    expect(refused.error?.message).toMatch(/^This call list entry is closed, or this is not its number/);
    expect((await pg.query('select count(*)::int as n from public.calls where organization_id = $1', [organizationId])).rows[0].n).toBe(before);
    // The same manual dialer, the same number, with no entry named: an ordinary call that inherits nothing.
    const plain = await ring(dialer, other);
    expect(plain.error).toBeNull();
    expect((await callsTo(other)).map(row => row.call_task_id)).toEqual([null]);
  });

  it('refuses an entry of another business, an entry id nobody has, and a closed entry, alike', async () => {
    const theirNumber = caller();
    const theirCall = await inbound(theirNumber, { org: otherOrg });
    const { taskId: theirs } = await scheduleCallback(as(outsider), { organizationId: otherOrg, callId: theirCall, dueAt: later(HOUR), reason: 'Theirs' });
    for (const id of [theirs, randomUUID()]) {
      const refused = await ring(dialer, theirNumber, id);
      expect(refused.error?.code).toBe('42501');
    }
    // A member of the other business cannot use this business's entry either.
    expect((await ring(outsider, number, callbackId, otherOrg)).error?.code).toBe('42501');
    const closedCall = await inbound(caller());
    const closed = await scheduleCallback(as(operator), { organizationId, callId: closedCall, dueAt: later(HOUR), reason: 'Closed' });
    await changeTaskStatus(as(operator), { organizationId, id: closed.taskId, status: 'completed' });
    const closedNumber = (await pg.query('select from_number from public.calls where id = $1', [closedCall])).rows[0].from_number;
    expect((await ring(operator, closedNumber, closed.taskId)).error?.code).toBe('42501');
    expect(await task(theirs)).toMatchObject({ status: 'open' });
  });

  it('counts a retry after a failed or unanswered attempt as a second attempt, and a repeated carrier report as nothing', async () => {
    const [first] = await callsTo(number);
    // The carrier refused the first: the call is marked failed and the callback stays open.
    await pg.query(`update public.calls set status = 'failed', ended_at = now() where id = $1`, [first.id]);
    // The carrier's report arriving twice changes nothing about attempts.
    await pg.query(`update public.calls set status = 'failed', ended_at = now() where id = $1`, [first.id]);
    expect((await callbackContext(as(operator), { organizationId, callId }))!.attempts).toBe(1);
    const retry = await ring(operator, number, callbackId);
    expect(retry.error).toBeNull();
    await pg.query(`update public.calls set status = 'busy', ended_at = now() where id = $1`, [retry.data]);
    // A recorded attempt cannot be pointed at anything again.
    expect((await operator.db.rpc('record_call_attempt', { p_organization_id: organizationId, p_call_id: retry.data as string, p_task_id: callbackId })).error?.code).toBe('42501');
    expect((await callbackContext(as(operator), { organizationId, callId }))!.attempts).toBe(2);
    expect(await task(callbackId)).toMatchObject({ status: 'open' });
    expect((await listed(operator, { view: 'callbacks', search: 'fence' })).map(entry => entry.task.id)).toEqual([callbackId]);
  });
});

describe('every reading of a callback agrees', () => {
  it('does not show a missed call with a callback as a second unhandled obligation', async () => {
    const number = caller();
    const callId = await inbound(number);
    const review = () => listCallPage(as(operator), { organizationId, filter: { needsFollowUp: true }, limit: 100 });
    expect((await review()).items.map(call => call.id)).toContain(callId);
    await scheduleCallback(as(operator), { organizationId, callId, dueAt: later(HOUR), reason: 'Call about the invoice' });
    expect((await review()).items.map(call => call.id)).not.toContain(callId);
    // The carrier's record of the call is unchanged by any of it.
    expect((await pg.query('select status from public.calls where id = $1', [callId])).rows[0].status).toBe('no_answer');
  });

  it('keeps a scheduled callback when the call gets an outcome, and an outcome never closes a callback', async () => {
    const callId = await inbound(caller());
    const { taskId } = await scheduleCallback(as(operator), { organizationId, callId, dueAt: later(HOUR), reason: 'Outcome test' });
    const { rows: [outcome] } = await pg.query<{ id: string }>(
      `insert into public.call_outcomes (organization_id, name, reached, position, created_by) values ($1, $2, false, 99, $3) returning id`, [organizationId, `Left a message ${tag}`, owner.userId]);
    const recorded = await operator.db.rpc('record_call_outcome', { p_organization_id: organizationId, p_call_id: callId, p_outcome_id: outcome.id, p_note: 'Voicemail full', p_duration_seconds: null as unknown as number });
    expect(recorded.error).toBeNull();
    expect(await task(taskId)).toMatchObject({ status: 'open', title: 'Outcome test' });
    expect((await listed(operator, { view: 'callbacks', search: 'Outcome test' })).map(entry => entry.task.id)).toEqual([taskId]);
    expect((await callbackContext(as(operator), { organizationId, callId }))!.callback).toMatchObject({ id: taskId, status: 'open' });
  });

  it('keeps two callbacks for one contact separate through reschedule, reassign, complete and cancel', async () => {
    const number = caller();
    const contactId = await createContact(as(owner), { organizationId, name: `Two Calls ${tag}`, phone: number });
    const firstCall = await inbound(number, { customerId: contactId });
    const secondCall = await inbound(number, { customerId: contactId });
    const first = await scheduleCallback(as(operator), { organizationId, callId: firstCall, dueAt: later(2 * HOUR), reason: 'Boiler service', ownerMembershipId: operator.membershipId });
    const second = await scheduleCallback(as(operator), { organizationId, callId: secondCall, dueAt: later(DAY), reason: 'Kitchen leak' });
    expect(first.taskId).not.toBe(second.taskId);
    await rescheduleCallTask(as(operator), { organizationId, taskId: second.taskId, dueAt: later(2 * DAY) });
    await reassignCallTask(as(operator), { organizationId, taskId: second.taskId, ownerMembershipId: dialer.membershipId! });
    const firstBefore = await task(first.taskId);
    await changeTaskStatus(as(operator), { organizationId, id: second.taskId, status: 'completed' });
    expect(await task(first.taskId)).toEqual(firstBefore);
    // Completed stays completed when read again, and is off the list.
    expect(await task(second.taskId)).toMatchObject({ status: 'completed', owner_membership_id: dialer.membershipId });
    expect((await listed(operator, { search: 'Kitchen leak' }))).toEqual([]);
    expect((await listed(operator, { search: 'Boiler service' })).map(entry => entry.task.id)).toEqual([first.taskId]);
    // The contact's tasks in CRM show both, each as it stands.
    const tasks = await listTasks(as(owner), { organizationId, customerId: contactId });
    expect(tasks.map(row => [row.id, row.status]).sort()).toEqual([[first.taskId, 'open'], [second.taskId, 'completed']].sort());
    // Cancelling keeps its reason, and is not completion.
    await removeFromCallList(as(owner), { organizationId, taskId: first.taskId, reason: 'Customer booked online' });
    expect(await task(first.taskId)).toMatchObject({ status: 'cancelled', cancel_reason: 'Customer booked online', completed_at: null });
  });

  it('tells No further action apart from a completed callback', async () => {
    const dismissedCall = await inbound(caller());
    await dismissCallFollowUp(as(operator), { organizationId, callId: dismissedCall });
    const dismissed = await callbackContext(as(operator), { organizationId, callId: dismissedCall });
    expect(dismissed).toMatchObject({ callback: null });
    expect(dismissed!.dismissedAt).toBeTruthy();
    const completedCall = await inbound(caller());
    const { taskId } = await scheduleCallback(as(operator), { organizationId, callId: completedCall, dueAt: later(HOUR), reason: 'Completed one' });
    await changeTaskStatus(as(operator), { organizationId, id: taskId, status: 'completed' });
    const completed = await callbackContext(as(operator), { organizationId, callId: completedCall });
    expect(completed).toMatchObject({ dismissedAt: null, callback: { id: taskId, status: 'completed' } });
  });

  it('cannot lose an open callback by archiving or deleting its contact', async () => {
    const number = caller();
    const contactId = await createContact(as(owner), { organizationId, name: `Archived Ann ${tag}`, phone: number });
    const callId = await inbound(number, { customerId: contactId });
    const { taskId } = await scheduleCallback(as(operator), { organizationId, callId, dueAt: later(HOUR), reason: 'Archive test' });
    await archiveContact(as(owner), { organizationId, contactId });
    const [entry] = await listed(operator, { search: 'Archive test' });
    expect(entry).toMatchObject({ task: { id: taskId }, customer: { archived: true } });
    await expect(deleteContact(as(owner), { organizationId, contactId })).rejects.toThrow('Archive it instead');
    expect(await task(taskId)).toMatchObject({ status: 'open', customer_id: contactId });
  });
});

describe('Create and link', () => {
  it('creates the contact and links the call together, carrying the callback with its time, owner, reason and attempts', async () => {
    const number = caller();
    const callId = await inbound(number);
    const { taskId } = await scheduleCallback(as(operator), { organizationId, callId, dueAt: later(3 * HOUR), reason: 'New roof estimate', notes: 'Prefers mornings', ownerMembershipId: operator.membershipId });
    const back = await ring(operator, number, taskId);
    expect(back.error).toBeNull();
    const before = await task(taskId);
    const contacts = await contactCount();

    const contactId = await createContact(as(linker), { organizationId, contactType: 'person', name: `Rita Roof ${tag}`, phone: number, linkCallId: callId });
    expect(await contactCount()).toBe(contacts + 1);
    expect((await pg.query('select customer_id from public.calls where id = $1', [callId])).rows[0].customer_id).toBe(contactId);
    expect(await task(taskId)).toEqual({ ...before, customer_id: contactId });
    expect(before).toMatchObject({ notes: 'Prefers mornings', owner_membership_id: operator.membershipId, title: 'New roof estimate' });
    expect((await pg.query('select call_task_id from public.calls where id = $1', [back.data])).rows[0].call_task_id).toBe(taskId);
    expect((await callbackContext(as(linker), { organizationId, callId }))!.attempts).toBe(1);
    // One task, now the contact's; CRM's activity names the call.
    expect((await pg.query('select count(*)::int as n from public.crm_tasks where callback_of_call_id = $1', [callId])).rows[0].n).toBe(1);
    expect((await pg.query(`select count(*)::int as n from public.events where entity_id = $1 and action = 'call.linked'`, [contactId])).rows[0].n).toBe(1);
    expect((await listCallPage(as(linker), { organizationId, filter: { customerId: contactId }, limit: 10 })).items.map(call => call.id)).toContain(callId);
  });

  it('creates nothing when the call is already linked, and one contact when two people try at once', async () => {
    const number = caller();
    const callId = await inbound(number);
    await scheduleCallback(as(operator), { organizationId, callId, dueAt: later(HOUR), reason: 'Race' });
    const contacts = await contactCount();
    const results = await Promise.allSettled([
      createContact(as(linker), { organizationId, contactType: 'person', name: `First ${tag}`, phone: number, linkCallId: callId }),
      createContact(as(owner), { organizationId, contactType: 'person', name: `Second ${tag}`, phone: number, linkCallId: callId }),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const refused = results.find(result => result.status === 'rejected') as PromiseRejectedResult;
    expect(refused.reason.message).toBe('This call is already linked to a contact.');
    expect(await contactCount()).toBe(contacts + 1);
    await expect(createContact(as(linker), { organizationId, contactType: 'person', name: `Late ${tag}`, linkCallId: callId })).rejects.toThrow('This call is already linked to a contact.');
    expect(await contactCount()).toBe(contacts + 1);
  });

  it('needs creating, viewing contacts and placing calls, and creates nothing for anyone missing one', async () => {
    const callId = await inbound(caller());
    const contacts = await contactCount();
    for (const person of [creatorOnly, readerOnly, operator, viewer]) {
      await expect(createContact(as(person), { organizationId, contactType: 'person', name: `Refused ${tag}`, linkCallId: callId })).rejects.toThrow();
    }
    await expect(createContact(as(outsider), { organizationId: otherOrg, contactType: 'person', name: `Cross ${tag}`, linkCallId: callId })).rejects.toThrow();
    await expect(createContact(as(linker), { organizationId, name: `No type ${tag}`, linkCallId: callId })).rejects.toThrow('Choose Person or Company.');
    expect(await contactCount()).toBe(contacts);
    expect((await pg.query('select customer_id from public.calls where id = $1', [callId])).rows[0].customer_id).toBeNull();
    // Without a call, creating a contact is unchanged.
    await expect(createContact(as(creatorOnly), { organizationId, contactType: 'person', name: `Plain ${tag}` })).resolves.toEqual(expect.any(String));
  });

  it('never merges by number: contacts who already hold it stay as they were', async () => {
    // Two contacts share the number, so the call is linked to neither when it is recorded.
    const number = caller();
    const holders = [await createContact(as(owner), { organizationId, name: `Holder one ${tag}`, phone: number }), await createContact(as(owner), { organizationId, name: `Holder two ${tag}`, phone: number })];
    const callId = await inbound(number);
    expect((await pg.query('select customer_id from public.calls where id = $1', [callId])).rows[0].customer_id).toBeNull();
    const fresh = await createContact(as(linker), { organizationId, contactType: 'person', name: `Someone else ${tag}`, phone: number, linkCallId: callId });
    expect(holders).not.toContain(fresh);
    expect((await pg.query('select name from public.contacts where id = any($1) order by name', [holders])).rows.map(row => row.name)).toEqual([`Holder one ${tag}`, `Holder two ${tag}`]);
    expect((await pg.query('select customer_id from public.calls where id = $1', [callId])).rows[0].customer_id).toBe(fresh);
  });
});

describe('a calling session', () => {
  it('never prepares a callback before it is due, nor one with no contact, and says how many are left to choose', async () => {
    const boss = await account();
    const org = await foundBusiness({ ownerEmail: boss.email, name: `Session ${tag}`, currency: 'XXX', timezone: 'America/Toronto' });
    await holdDialer(pg, org);
    await holdCallingNumber(pg, org, OUR_NUMBER);
    const known = caller();
    const contactId = await createContact(as(boss), { organizationId: org, name: `Later Lee ${tag}`, phone: known });
    const laterCall = await inbound(known, { org, customerId: contactId });
    const tomorrow = await scheduleCallback(as(boss), { organizationId: org, callId: laterCall, dueAt: later(DAY), reason: 'Tomorrow, as asked' });
    const unknownCall = await inbound(caller(), { org });
    const unknown = await scheduleCallback(as(boss), { organizationId: org, callId: unknownCall, dueAt: new Date(Date.now() - HOUR).toISOString(), reason: 'Unknown, due' });
    const query = { view: 'all' as const, search: '', skipped: [] };
    expect(await nextCallListEntry(as(boss), org, query, [])).toBeNull();
    expect(await callListEntriesLeftByHand(as(boss), org, query, [])).toBe(2);
    // Still listed and chosen by hand; nothing was completed by being passed over.
    expect((await listed(boss, {}, org)).length).toBe(2);
    expect(await task(unknown.taskId)).toMatchObject({ status: 'open' });
    // Once due, the known contact's callback is prepared.
    await rescheduleCallTask(as(boss), { organizationId: org, taskId: tomorrow.taskId, dueAt: new Date(Date.now() - 60_000).toISOString() });
    expect((await nextCallListEntry(as(boss), org, query, []))?.customer?.id).toBe(contactId);
  });
});

describe('what each combination allows', () => {
  async function business(features: { tasks: boolean; contacts: boolean; dialer?: boolean }) {
    const boss = await account();
    const org = await foundBusiness({ ownerEmail: boss.email, name: `Matrix ${randomUUID().slice(0, 6)}`, currency: 'XXX' });
    if (features.dialer !== false) {
      await setModuleEnabled(as(boss), { organizationId: org, key: 'reception', enabled: true });
      await pg.query("insert into public.organization_commercial_terms(organization_id,product_key,period_start,period_end,quantity,price_minor,currency,recorded_by,note) values($1,'module:reception','2020-01-01','9999-12-31',1,0,'CAD',$2,'Callback test fixture')", [org, boss.userId]);
    } else {
      await setModuleEnabled(as(boss), { organizationId: org, key: 'reception', enabled: false }).catch(() => undefined);
    }
    const off = [...(features.tasks ? [] : ['follow_ups']), ...(features.contacts ? [] : ['contacts', 'customer_profile'])];
    if (off.length) {
      await pg.query(`insert into public.organization_feature_activation_overrides (organization_id, feature_id, disabled_by)
        select $1, f.id, $2 from public.platform_catalog_features f where f.key = any($3)`, [org, boss.userId, off]);
    }
    const capabilities: Capability[] = ['call.place', 'follow_up.manage', 'customer.read'];
    const agent = await member(org, boss, capabilities, 'Agent');
    return { org, agent, organization: { id: org, capabilities } };
  }

  it.each([
    ['Dialer only', { tasks: false, contacts: false }, { open: true, add: false }],
    ['Dialer and CRM contacts', { tasks: false, contacts: true }, { open: true, add: false }],
    ['Dialer and Tasks', { tasks: true, contacts: false }, { open: true, add: true }],
    ['Dialer, CRM contacts and Tasks', { tasks: true, contacts: true }, { open: true, add: true }],
  ] as const)('%s: works callbacks, and puts contacts on the list only with Tasks', async (_name, features, expected) => {
    const { org, agent, organization } = await business(features);
    expect(await callListOpen(as(agent), organization)).toBe(expected.open);
    expect(await callListAvailable(as(agent), organization)).toBe(expected.add);
    const callId = await inbound(caller(), { org });
    const { taskId } = await scheduleCallback(as(agent), { organizationId: org, callId, dueAt: later(HOUR), reason: 'Matrix' });
    await changeTaskStatus(as(agent), { organizationId: org, id: taskId, status: 'completed' });
    expect(await task(taskId)).toMatchObject({ status: 'completed' });
  });

  it('without the Dialer: the server offers no call list, and the database refuses the callback itself', async () => {
    const { org, agent, organization } = await business({ tasks: true, contacts: true, dialer: false });
    expect(await callListOpen(as(agent), organization)).toBe(false);
    await expect(assertCallTaskManagement(as(agent), organization)).rejects.toThrow('This business does not have the Dialer, so there is no call list.');
    // The database enforces the Dialer as well as membership and permissions (20261216140000;
    // the full matrix is callback-dialer-entitlement.test.ts).
    const callId = await inbound(caller(), { org });
    const direct = await agent.db.rpc('schedule_callback', { p_organization_id: org, p_call_id: callId, p_due_at: later(HOUR), p_reason: 'Direct' } as never);
    expect(direct.error).toMatchObject({ code: '42501', message: 'Callbacks need the Dialer, which this business does not have.' });
  });

  it('places no call and schedules no callback for someone who may only view contacts; Home counts nothing for them to do', async () => {
    const callId = await inbound(caller());
    await expect(scheduleCallback(as(viewer), { organizationId, callId, dueAt: later(HOUR), reason: 'Viewer' })).rejects.toThrow('Your role cannot schedule callbacks.');
    expect((await ring(viewer, OUR_NUMBER.replace('0000', '1234'))).error?.code).toBe('42501');
    const home = await loadHome(as(viewer), (await getOrganization(as(viewer), organizationId))!, {});
    const comms = home.results.find(result => result.source === 'Communications');
    if (comms?.state === 'ready') expect(comms.data.categories.find(category => category.key === 'callback')?.total ?? 0).toBe(0);
  });
});

describe('the number a callback is placed from', () => {
  it('may be a reception number that places no sales calls, records the attempt as a return call, and prefers the number the caller reached', async () => {
    const boss = await account();
    const org = await foundBusiness({ ownerEmail: boss.email, name: `Callback number ${tag}`, currency: 'XXX', timezone: 'America/Toronto' });
    await holdDialer(pg, org);
    const reception = '+14165550002';
    const receptionId = await holdCallingNumber(pg, org, reception, ['callback', 'service']);
    // A second number the business may call from for anything; the callback still prefers reception.
    await holdCallingNumber(pg, org, '+14165550003');
    const from = caller();
    const { rows: [call] } = await pg.query<{ id: string }>(
      `insert into public.calls (organization_id, direction, status, from_number, to_number, phone_number_id, created_by, started_at, ended_at)
       values ($1, 'inbound', 'no_answer', $2, $3, $4, $5, now() - interval '5 minutes', now() - interval '5 minutes') returning id`,
      [org, from, reception, receptionId, boss.userId]);
    const { taskId } = await scheduleCallback(as(boss), { organizationId: org, callId: call.id, dueAt: later(-60_000), reason: 'Missed call' });

    const { data: chosen } = await boss.db.rpc('resolve_outbound_number', { p_organization_id: org, p_to_number: from, p_call_task_id: taskId });
    expect(chosen).toEqual([{ phone_number_id: receptionId, e164: reception, source: 'original', outbound_use: 'callback' }]);

    const opened = await boss.db.rpc('open_call', { p_organization_id: org, p_customer_id: null as unknown as string, p_conference_name: `gold-${randomUUID()}`, p_from_number: reception, p_to_number: from, p_call_task_id: taskId });
    expect(opened.error).toBeNull();
    const { rows: [attempt] } = await pg.query('select call_task_id, outbound_use, phone_number_id from public.calls where id = $1', [opened.data]);
    expect(attempt).toEqual({ call_task_id: taskId, outbound_use: 'callback', phone_number_id: receptionId });

    // The same entry named for a different number is no return call, and reception may not place it.
    const relabelled = await boss.db.rpc('open_call', { p_organization_id: org, p_customer_id: null as unknown as string, p_conference_name: `gold-${randomUUID()}`, p_from_number: reception, p_to_number: caller(), p_call_task_id: taskId });
    expect(relabelled.error).toMatchObject({ code: '42501', message: 'That number is not used for sales calls.' });
  });
});
