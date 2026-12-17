import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { foundBusiness } from '@/tests/support/founding';
import { holdCallingNumber, holdDialer } from '@/tests/support/dialer';
import { createContact } from '@/lib/domain/contacts/contacts';
import { createRole, updateRoleCapabilities } from '@/lib/domain/tenancy/roles';
import { addMember, changeMembershipStatus } from '@/lib/domain/tenancy/members';
import { setModuleEnabled } from '@/lib/domain/tenancy/modules';
import { getOrganization } from '@/lib/domain/tenancy/organizations';
import { currentMembershipId } from '@/lib/domain/reception/inbox';
import { dismissCallFollowUp, linkCallCustomer, listCallPage } from '@/lib/domain/reception/calls';
import { changeTaskStatus, listTasks, removeFromCallList } from '@/lib/domain/tasks/tasks';
import { addToCallList, assertCallTaskManagement, callListAvailable, callListOpen } from '@/lib/application/communications/call-list';
import { loadHome } from '@/lib/application/home/load';
import {
  callbackContext, callListCounts, listCallListEntries, reassignCallTask, rescheduleCallTask, scheduleCallback,
} from '@/lib/domain/tasks/call-list';
import type { Capability } from '@/lib/domain/tenancy/capabilities';

/**
 * A callback to a caller nobody has linked to a contact (20261216120000), against real PostgreSQL
 * with real row security: scheduled from the call alone, on the call list with the call's own
 * number, returned only on that number, kept open by an unanswered attempt, closed by completing or
 * cancelling with a reason, carried to a contact only when someone links the call, never merged
 * with another call from the same number, never duplicated by two people at once or reopened by a
 * late repeat, and closed to other businesses and to members who have left.
 *
 * Nothing here rings a telephone: `open_call` is asked directly, which is where the destination
 * rule lives, and calls the carrier would have recorded are written as the carrier's webhook would.
 */

const SUPABASE_URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const CONNECTION = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY ?? '', options);

type Person = { email: string; userId: string; db: SupabaseClient; membershipId?: string };
async function account(): Promise<Person> {
  const email = `callbacks-${randomUUID()}@example.test`; const password = randomUUID();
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
/** A distinct caller number per test, so one test's calls never satisfy another's destination rule. */
let serial = 0;
const caller = () => `+1647${String(5000000 + Math.floor(Math.random() * 400) * 1000 + (serial++))}`;

let pg: Client;
let owner: Person, outsider: Person;
let operator: Person, taskOnly: Person, viewerOnly: Person, leaver: Person, dialer: Person, remover: Person;
let organizationId: string, otherOrg: string;
let operatorRole: string;

async function member(org: string, by: Person, capabilities: Capability[], name: string): Promise<Person & { roleId: string }> {
  const person = await account();
  const roleId = await createRole(as(by), { organizationId: org, name: `${name} ${randomUUID().slice(0, 6)}`, capabilities });
  await addMember(as(by), { organizationId: org, email: person.email, roleId });
  return { ...person, roleId, membershipId: (await currentMembershipId(as(person), { organizationId: org }))! };
}

/** An inbound call as the carrier's webhook records it: missed unless said otherwise. */
async function inbound(from: string | null, input: { org?: string; status?: string; startedAt?: string } = {}): Promise<string> {
  const startedAt = input.startedAt ?? new Date(Date.now() - 10 * 60_000).toISOString();
  const { rows } = await pg.query<{ id: string }>(
    `insert into public.calls (organization_id, direction, status, from_number, to_number, created_by, started_at, ended_at)
     values ($1, 'inbound', $2, $3, $4, $5, $6, $6) returning id`,
    [input.org ?? organizationId, input.status ?? 'no_answer', from, OUR_NUMBER, owner.userId, startedAt],
  );
  return rows[0].id;
}
/** Opens an outbound call as this person; the database answers with the call or the refusal. */
const ring = (person: Person, toNumber: string, org = organizationId) =>
  person.db.rpc('open_call', { p_organization_id: org, p_customer_id: null as unknown as string, p_conference_name: `gold-${randomUUID()}`, p_from_number: OUR_NUMBER, p_to_number: toNumber });
const attempt = (person: Person, callId: string, taskId: string, org = organizationId) =>
  person.db.rpc('record_call_attempt', { p_organization_id: org, p_call_id: callId, p_task_id: taskId });
const later = (ms: number) => new Date(Date.now() + ms).toISOString();
const task = async (id: string) => (await pg.query('select * from public.crm_tasks where id = $1', [id])).rows[0];
const callbacksOf = async (callId: string) =>
  (await pg.query('select id, status, customer_id from public.crm_tasks where callback_of_call_id = $1 order by created_at', [callId])).rows;
const listed = (person: Person, input: { view?: 'all' | 'callbacks' | 'mine' | 'due' | 'overdue' | 'upcoming'; search?: string; limit?: number; offset?: number } = {}, org = organizationId) =>
  listCallListEntries(as(person), { organizationId: org, limit: 100, ...input });

beforeAll(async () => {
  pg = new Client({ connectionString: CONNECTION });
  await pg.connect();
  [owner, outsider] = await Promise.all([account(), account()]);
  // A currency nothing prices, so opening a call never waits on credit.
  organizationId = await foundBusiness({ ownerEmail: owner.email, name: `Callbacks ${tag}`, currency: 'XXX', timezone: 'America/Toronto' });
  otherOrg = await foundBusiness({ ownerEmail: outsider.email, name: `Other callbacks ${tag}`, currency: 'XXX' });
  // Callbacks need the Dialer, which the database checks (20261216140000).
  await Promise.all([holdDialer(pg, organizationId), holdDialer(pg, otherOrg)]);
  // Calls are opened only from a number the caller may use for that kind of call (20261217100000).
  await Promise.all([holdCallingNumber(pg, organizationId, OUR_NUMBER), holdCallingNumber(pg, otherOrg, OUR_NUMBER)]);
  owner.membershipId = (await currentMembershipId(as(owner), { organizationId }))!;
  const people = await Promise.all([
    // Works the Dialer and its callbacks; cannot browse contacts.
    member(organizationId, owner, ['call.place', 'follow_up.manage'], 'Operator'),
    // Manages tasks and views contacts; places no calls.
    member(organizationId, owner, ['follow_up.manage', 'customer.read'], 'Task only'),
    member(organizationId, owner, ['customer.read', 'call.place'], 'Viewer caller'),
    member(organizationId, owner, ['call.place', 'follow_up.manage'], 'Leaver'),
    member(organizationId, owner, ['call.place', 'call.dial_manual', 'follow_up.manage'], 'Manual dialer'),
    member(organizationId, owner, ['call.place', 'follow_up.manage', 'call_list.remove'], 'Remover'),
  ]);
  [operator, taskOnly, viewerOnly, leaver, dialer, remover] = people;
  operatorRole = people[0].roleId;
}, 120_000);

afterAll(async () => { await pg.end(); });

describe('an unknown caller', () => {
  let number: string, callId: string, callbackId: string;

  beforeAll(async () => {
    number = caller();
    callId = await inbound(number);
  });

  it('is called back without anyone creating a contact, and shows on the call list as the call recorded them', async () => {
    const context = await callbackContext(as(operator), { organizationId, callId });
    expect(context).toMatchObject({ callId, direction: 'inbound', status: 'no_answer', externalNumber: number, returnNumber: number, contact: null, callback: null, entry: null, attempts: 0 });
    const due = later(2 * HOUR);
    const result = await scheduleCallback(as(operator), { organizationId, callId, dueAt: due, reason: ' Wants a quote for a deck ', ownerMembershipId: operator.membershipId });
    expect(result.result).toBe('scheduled');
    callbackId = result.taskId;
    expect(await task(callbackId)).toMatchObject({ customer_id: null, callback_of_call_id: callId, kind: 'call', status: 'open', title: 'Wants a quote for a deck', owner_membership_id: operator.membershipId });
    // No contact anywhere: the business's directory is exactly as it was.
    expect((await pg.query('select count(*)::int as n from public.contacts where organization_id = $1', [organizationId])).rows[0].n).toBe(0);
    const [entry] = await listed(operator, { view: 'callbacks', search: 'deck' });
    expect(entry).toMatchObject({
      task: { id: callbackId, customerId: null, customerName: null, ownerMembershipId: operator.membershipId },
      customer: null, standing: { callback: true, mine: true, due: false },
      origin: { callId, direction: 'inbound', status: 'no_answer', returnNumber: number },
    });
  });

  it('is found by the number it called from and by the reason, and counted in its views', async () => {
    const digits = number.slice(2);
    expect((await listed(operator, { search: digits })).map(entry => entry.task.id)).toEqual([callbackId]);
    expect((await listed(operator, { search: `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` })).map(entry => entry.task.id)).toEqual([callbackId]);
    expect((await listed(operator, { search: 'quote for a deck' })).map(entry => entry.task.id)).toEqual([callbackId]);
    expect(await callListCounts(as(operator), { organizationId, search: digits })).toEqual({ all: 1, mine: 1, due: 0, overdue: 0, upcoming: 1, callbacks: 1 });
  });

  it('is returned on the call’s own number with the existing permission, and on no other without manual dialing', async () => {
    const back = await ring(operator, number);
    expect(back.error).toBeNull();
    // Recording the attempt checks the number too: the call went to this callback's own number.
    expect((await attempt(operator, back.data as string, callbackId)).error).toBeNull();
    // A number someone typed, read off a note, or suggested by anything else is not a destination.
    const substitute = await ring(operator, caller());
    expect(substitute.error?.code).toBe('42501');
    // Even a manual dialer's call to another number is not an attempt at this callback.
    const elsewhere = await ring(dialer, caller());
    expect(elsewhere.error).toBeNull();
    expect((await attempt(dialer, elsewhere.data as string, callbackId)).error?.code).toBe('42501');
    // Nor may anyone record someone else's call against it.
    expect((await attempt(dialer, back.data as string, callbackId)).error?.code).toBe('42501');
  });

  it('stays open after an unanswered attempt, with the attempt counted on the callback', async () => {
    await pg.query(`update public.calls set status = 'no_answer', ended_at = now() where call_task_id = $1`, [callbackId]);
    expect(await task(callbackId)).toMatchObject({ status: 'open', callback_of_call_id: callId });
    expect((await callbackContext(as(operator), { organizationId, callId }))!.attempts).toBe(1);
    expect((await listed(operator, { view: 'callbacks' })).map(entry => entry.task.id)).toContain(callbackId);
  });

  it('keeps its due time, owner and call when the caller is linked to a contact, and only by someone who may view contacts', async () => {
    const before = await task(callbackId);
    const contact = await createContact(as(owner), { organizationId, name: `Linked Lee ${tag}`, phone: caller() });
    // Placing calls is not browsing the directory.
    await expect(linkCallCustomer(as(operator), { organizationId, callId, customerId: contact })).rejects.toThrow('your role cannot link it');
    await linkCallCustomer(as(viewerOnly), { organizationId, callId, customerId: contact });
    const after = await task(callbackId);
    expect(after).toMatchObject({ id: callbackId, customer_id: contact, callback_of_call_id: callId, owner_membership_id: before.owner_membership_id, title: before.title, status: 'open' });
    expect(after.due_at.toISOString()).toBe(before.due_at.toISOString());
    const [entry] = await listed(operator, { view: 'callbacks', search: 'Linked Lee' });
    expect(entry).toMatchObject({ task: { id: callbackId, customerId: contact }, customer: { id: contact }, origin: { callId } });
  });
});

describe('the same call, scheduled more than once', () => {
  it('ends with one callback when scheduled twice, or by several people at once, and never overwrites the first', async () => {
    const callId = await inbound(caller());
    const first = await scheduleCallback(as(operator), { organizationId, callId, dueAt: later(HOUR), reason: 'First reason', ownerMembershipId: operator.membershipId });
    const again = await scheduleCallback(as(remover), { organizationId, callId, dueAt: later(5 * HOUR), reason: 'Second reason', ownerMembershipId: remover.membershipId });
    expect(again).toEqual({ taskId: first.taskId, result: 'existing' });
    expect(await task(first.taskId)).toMatchObject({ title: 'First reason', owner_membership_id: operator.membershipId });

    const raced = await inbound(caller());
    const results = await Promise.all([operator, remover, dialer, operator].map(person =>
      scheduleCallback(as(person), { organizationId, callId: raced, dueAt: later(HOUR), reason: 'Race', ownerMembershipId: person.membershipId })));
    expect(new Set(results.map(result => result.taskId)).size).toBe(1);
    expect(results.filter(result => result.result === 'scheduled')).toHaveLength(1);
    expect(await callbacksOf(raced)).toHaveLength(1);
  });

  it('is never reopened by a late repeat, only by someone who says they mean another callback', async () => {
    const callId = await inbound(caller());
    const { taskId } = await scheduleCallback(as(operator), { organizationId, callId, dueAt: later(HOUR), reason: 'Ring back' });
    await changeTaskStatus(as(operator), { organizationId, id: taskId, status: 'completed' });
    // A replayed or late request (an enrichment arriving after the work is done) changes nothing.
    await expect(scheduleCallback(as(operator), { organizationId, callId, dueAt: later(DAY), reason: 'Ring back' })).rejects.toThrow('This call’s callback is already closed.');
    expect(await callbacksOf(callId)).toEqual([expect.objectContaining({ id: taskId, status: 'completed' })]);
    const another = await scheduleCallback(as(operator), { organizationId, callId, dueAt: later(DAY), reason: 'They asked again', afterClosed: true });
    expect(another.result).toBe('scheduled');
    expect((await callbacksOf(callId)).map(row => row.status)).toEqual(['completed', 'open']);
  });
});

describe('one telephone number, several calls and contacts', () => {
  it('keeps two calls from the same number as two commitments, never merged', async () => {
    const number = caller();
    const [morning, afternoon] = [await inbound(number), await inbound(number)];
    const a = await scheduleCallback(as(operator), { organizationId, callId: morning, dueAt: later(HOUR), reason: 'Price for gutters' });
    const b = await scheduleCallback(as(operator), { organizationId, callId: afternoon, dueAt: later(2 * HOUR), reason: 'Reschedule a visit' });
    expect(a.taskId).not.toBe(b.taskId);
    const rows = await listed(operator, { search: number.slice(2) });
    expect(rows.map(entry => [entry.task.title, entry.origin?.callId])).toEqual([['Price for gutters', morning], ['Reschedule a visit', afternoon]]);
  });

  it('leaves a call unlinked when several contacts share the number, and calls it back on that number', async () => {
    const shared = caller();
    const [one, two] = await Promise.all([
      createContact(as(owner), { organizationId, name: `Shared One ${tag}`, phone: shared }),
      createContact(as(owner), { organizationId, name: `Shared Two ${tag}`, phone: shared }),
    ]);
    const callId = await inbound(shared);
    const context = (await callbackContext(as(operator), { organizationId, callId }))!;
    // Nobody guessed which of them it was.
    expect(context.contact).toBeNull();
    expect(context.returnNumber).toBe(shared);
    const { taskId } = await scheduleCallback(as(operator), { organizationId, callId, dueAt: later(HOUR), reason: 'Which account?' });
    expect((await task(taskId)).customer_id).toBeNull();
    await linkCallCustomer(as(viewerOnly), { organizationId, callId, customerId: two });
    expect((await task(taskId)).customer_id).toBe(two);
    expect((await listTasks(as(owner), { organizationId, customerId: one, status: 'open' }))).toEqual([]);
  });

  it('keeps two requests from one contact apart, and the contact’s list entry protected and only moved when named', async () => {
    const number = caller();
    const contact = await createContact(as(owner), { organizationId, name: `Two Asks ${tag}`, phone: number });
    const added = await addToCallList(as(owner), { organizationId, target: { customerIds: [contact] }, reason: 'Annual review', dueAt: later(3 * DAY) });
    expect(added.added).toBe(1);
    const entry = (await listTasks(as(owner), { organizationId, customerId: contact, status: 'open', kind: 'call' }))[0];
    const [first, second] = [await inbound(number), await inbound(number)];
    const context = (await callbackContext(as(operator), { organizationId, callId: first }))!;
    // Shown first, so nobody moves it by accident.
    expect(context.contact).toMatchObject({ id: contact });
    expect(context.entry).toMatchObject({ id: entry.id, title: 'Annual review' });
    const a = await scheduleCallback(as(operator), { organizationId, callId: first, dueAt: later(HOUR), reason: 'Leak in the basement' });
    const b = await scheduleCallback(as(operator), { organizationId, callId: second, dueAt: later(2 * HOUR), reason: 'Invoice question' });
    const open = await listTasks(as(owner), { organizationId, customerId: contact, status: 'open', kind: 'call' });
    expect(open.map(t => t.title).sort()).toEqual(['Annual review', 'Invoice question', 'Leak in the basement']);
    expect(new Set([a.taskId, b.taskId, entry.id]).size).toBe(3);
    // The ordinary entry is still one per contact, however it is added.
    expect((await addToCallList(as(owner), { organizationId, target: { customerIds: [contact] }, reason: 'Again' })).added).toBe(0);
    const direct = await owner.db.from('crm_tasks').insert({ organization_id: organizationId, customer_id: contact, kind: 'call', title: 'Sneaky', due_at: later(DAY), created_by: owner.userId });
    expect(direct.error?.code).toBe('23505');
    // A named entry that has since changed is refused, never guessed.
    const third = await inbound(number);
    await expect(scheduleCallback(as(operator), { organizationId, callId: third, dueAt: later(HOUR), moveTaskId: a.taskId })).rejects.toThrow('That call task has changed. Review it again.');
    const moved = await scheduleCallback(as(operator), { organizationId, callId: third, dueAt: later(4 * HOUR), moveTaskId: entry.id });
    expect(moved).toEqual({ taskId: entry.id, result: 'moved' });
    expect(await task(entry.id)).toMatchObject({ title: 'Annual review', callback_of_call_id: third, status: 'open' });
  });
});

describe('working a callback', () => {
  it('is rescheduled, reassigned, completed and cancelled with a reason, each on the same task', async () => {
    const callId = await inbound(caller());
    const { taskId } = await scheduleCallback(as(operator), { organizationId, callId, dueAt: later(HOUR), reason: 'Boiler noise' });
    const when = later(3 * DAY);
    await rescheduleCallTask(as(operator), { organizationId, taskId, dueAt: when });
    await reassignCallTask(as(operator), { organizationId, taskId, ownerMembershipId: remover.membershipId! });
    expect(await task(taskId)).toMatchObject({ owner_membership_id: remover.membershipId, status: 'open' });
    expect((await task(taskId)).due_at.toISOString()).toBe(when);
    const changes = await pg.query(`select payload->'changed' as changed from public.events where entity_id = $1 and action = 'follow_up.updated' order by occurred_at`, [taskId]);
    expect(changes.rows.map(row => row.changed)).toEqual([['due_at'], ['owner_membership_id']]);

    // Cancelling is the list's removal permission, and a callback needs its reason.
    await expect(removeFromCallList(as(operator), { organizationId, taskId, reason: 'No longer needed' })).rejects.toThrow();
    await expect(removeFromCallList(as(remover), { organizationId, taskId })).rejects.toThrow('Enter why the callback is cancelled.');
    await removeFromCallList(as(remover), { organizationId, taskId, reason: 'Customer called back and booked' });
    expect(await task(taskId)).toMatchObject({ status: 'cancelled', cancel_reason: 'Customer called back and booked' });
    expect((await callbackContext(as(operator), { organizationId, callId }))!.callback).toMatchObject({ id: taskId, status: 'cancelled', cancelReason: 'Customer called back and booked' });

    const other = await inbound(caller());
    const done = await scheduleCallback(as(operator), { organizationId, callId: other, dueAt: later(HOUR), reason: 'Confirm address' });
    await changeTaskStatus(as(operator), { organizationId, id: done.taskId, status: 'completed' });
    expect((await listed(operator)).map(entry => entry.task.id)).not.toContain(done.taskId);
  });

  it('is managed by a member who cannot view contacts, and by one who places no calls', async () => {
    const callId = await inbound(caller());
    const { taskId } = await scheduleCallback(as(operator), { organizationId, callId, dueAt: later(HOUR), reason: 'Gate code' });
    expect((await listed(operator, { search: 'Gate code' })).map(entry => entry.task.id)).toEqual([taskId]);
    expect((await listed(taskOnly, { search: 'Gate code' })).map(entry => entry.task.id)).toEqual([taskId]);
    await rescheduleCallTask(as(taskOnly), { organizationId, taskId, dueAt: later(2 * HOUR) });
    // Placing calls is not managing tasks.
    await expect(scheduleCallback(as(viewerOnly), { organizationId, callId: await inbound(caller()), dueAt: later(HOUR), reason: 'No' })).rejects.toThrow('Your role cannot schedule callbacks.');
    // Contactless callbacks are telephone work: CRM's task list and dashboard do not count them.
    expect((await listTasks(as(owner), { organizationId, status: 'open' })).map(t => t.id)).not.toContain(taskId);
  });
});

describe('a missed call and its follow-up', () => {
  it('stops waiting for review once a callback is scheduled or nobody needs one, and its status never changes', async () => {
    const [scheduled, dismissed, waiting] = [await inbound(caller()), await inbound(caller()), await inbound(caller())];
    await scheduleCallback(as(operator), { organizationId, callId: scheduled, dueAt: later(HOUR), reason: 'Missed them' });
    await dismissCallFollowUp(as(operator), { organizationId, callId: dismissed });
    const page = await listCallPage(as(owner), { organizationId, filter: { needsFollowUp: true }, limit: 100 });
    const ids = page.items.map(call => call.id);
    expect(ids).toContain(waiting);
    expect(ids).not.toContain(scheduled);
    expect(ids).not.toContain(dismissed);
    const statuses = await pg.query('select id, status from public.calls where id = any($1)', [[scheduled, dismissed]]);
    expect(statuses.rows.every(row => row.status === 'no_answer')).toBe(true);
    // Not twice, not for a call with an open callback, not for an answered call, not without call.place.
    await expect(dismissCallFollowUp(as(operator), { organizationId, callId: dismissed })).rejects.toThrow('That call is not a missed call waiting for review.');
    await expect(dismissCallFollowUp(as(operator), { organizationId, callId: scheduled })).rejects.toThrow('This call has a callback scheduled.');
    await expect(dismissCallFollowUp(as(operator), { organizationId, callId: await inbound(caller(), { status: 'completed' }) })).rejects.toThrow('That call is not a missed call waiting for review.');
    await expect(dismissCallFollowUp(as(taskOnly), { organizationId, callId: waiting })).rejects.toThrow('Your role cannot change this call.');
  });
});

describe('a number that cannot be called back', () => {
  it('gives a withheld or carrier stand-in caller no return number, and never makes one a destination', async () => {
    const withheld = await inbound(null);
    const anonymous = await inbound('+266696687');
    for (const callId of [withheld, anonymous]) {
      expect((await callbackContext(as(operator), { organizationId, callId }))!.returnNumber).toBeNull();
    }
    // The commitment can still be recorded (a caller may have left another way to reach them); it has no number to ring.
    const { taskId } = await scheduleCallback(as(operator), { organizationId, callId: anonymous, dueAt: later(HOUR), reason: 'Withheld caller' });
    const [entry] = await listed(operator, { search: 'Withheld caller' });
    expect(entry).toMatchObject({ task: { id: taskId }, customer: null, origin: { returnNumber: null } });
    // Somebody once rang from the stand-in; that does not make it a number anyone may ring.
    expect((await ring(operator, '+266696687')).error?.code).toBe('42501');
    // A calling session never picks a callback it cannot ring by itself.
    expect((await listCallListEntries(as(operator), { organizationId, callableOnly: true, limit: 100 })).map(e => e.task.id)).not.toContain(taskId);
  });
});

describe('who may act on a callback', () => {
  it('is closed to another business: not read, changed or acted on', async () => {
    const callId = await inbound(caller());
    const { taskId } = await scheduleCallback(as(operator), { organizationId, callId, dueAt: later(HOUR), reason: 'Private matter' });
    expect(await callbackContext(as(outsider), { organizationId: otherOrg, callId })).toBeNull();
    await expect(callbackContext(as(outsider), { organizationId, callId })).rejects.toThrow();
    expect(await listed(outsider, { search: 'Private matter' }, otherOrg)).toEqual([]);
    await expect(scheduleCallback(as(outsider), { organizationId: otherOrg, callId, dueAt: later(HOUR), reason: 'Cross' })).rejects.toThrow('That call could not be found.');
    await expect(scheduleCallback(as(outsider), { organizationId, callId, dueAt: later(HOUR), reason: 'Cross' })).rejects.toThrow('Your role cannot schedule callbacks.');
    await expect(rescheduleCallTask(as(outsider), { organizationId, taskId, dueAt: later(DAY) })).rejects.toThrow();
    await expect(removeFromCallList(as(outsider), { organizationId, taskId, reason: 'Cross' })).rejects.toThrow();
    const theirs = await ring(outsider, OUR_NUMBER.replace('0000', '9999'), otherOrg);
    if (!theirs.error) expect((await attempt(outsider, theirs.data as string, taskId, otherOrg)).error?.code).toBe('42501');
    expect((await outsider.db.from('crm_tasks').select('id').eq('id', taskId)).data).toEqual([]);
    expect(await task(taskId)).toMatchObject({ status: 'open', title: 'Private matter' });
  });

  it('is closed to a member who has been removed or suspended, and to one whose role lost calling', async () => {
    const callId = await inbound(caller());
    const { taskId } = await scheduleCallback(as(leaver), { organizationId, callId, dueAt: later(HOUR), reason: 'Before leaving' });
    await changeMembershipStatus(as(owner), { membershipId: leaver.membershipId!, status: 'suspended' });
    await expect(rescheduleCallTask(as(leaver), { organizationId, taskId, dueAt: later(DAY) })).rejects.toThrow();
    await changeMembershipStatus(as(owner), { membershipId: leaver.membershipId!, status: 'removed' });
    await expect(scheduleCallback(as(leaver), { organizationId, callId: await inbound(caller()), dueAt: later(HOUR), reason: 'After leaving' })).rejects.toThrow('Your role cannot schedule callbacks.');
    expect((await ring(leaver, (await callbackContext(as(owner), { organizationId, callId }))!.returnNumber!)).error).not.toBeNull();
    await expect(listed(leaver)).rejects.toThrow('Your role cannot see the call list.');

    // Calling taken away from a role: the callback can still be worked as a task, not returned.
    const number = caller();
    const other = await inbound(number);
    const second = await scheduleCallback(as(operator), { organizationId, callId: other, dueAt: later(HOUR), reason: 'Lost calling' });
    await updateRoleCapabilities(as(owner), { roleId: operatorRole, name: `Operator ${tag}`, capabilities: ['follow_up.manage'] });
    try {
      expect((await ring(operator, number)).error).not.toBeNull();
      await expect(dismissCallFollowUp(as(operator), { organizationId, callId: await inbound(caller()) })).rejects.toThrow('Your role cannot change this call.');
      expect((await task(second.taskId)).status).toBe('open');
    } finally {
      await updateRoleCapabilities(as(owner), { roleId: operatorRole, name: `Operator ${tag}`, capabilities: ['call.place', 'follow_up.manage'] });
    }
  });
});

describe('a business with the Dialer and without CRM or AI', () => {
  let dialerOnly: string, boss: Person, agent: Person & { roleId: string };

  beforeAll(async () => {
    boss = await account();
    dialerOnly = await foundBusiness({ ownerEmail: boss.email, name: `Dialer only ${tag}`, currency: 'XXX', timezone: 'America/Vancouver' });
    await setModuleEnabled(as(boss), { organizationId: dialerOnly, key: 'reception', enabled: true });
    await pg.query("insert into public.organization_commercial_terms(organization_id,product_key,period_start,period_end,quantity,price_minor,currency,recorded_by,note) values($1,'module:reception','2020-01-01','9999-12-31',1,0,'CAD',$2,'Callback test fixture')", [dialerOnly, boss.userId]);
    // Tasks and the calling module's AI switched off by the business; the assistant was never on.
    await pg.query(
      `insert into public.organization_feature_activation_overrides (organization_id, feature_id, disabled_by)
       select $1, f.id, $2 from public.platform_catalog_features f where f.key in ('follow_ups', 'ai_receptionist', 'ai_call_summary')`,
      [dialerOnly, boss.userId]);
    await holdCallingNumber(pg, dialerOnly, OUR_NUMBER);
    agent = await member(dialerOnly, boss, ['call.place', 'follow_up.manage'], 'Agent');
  }, 120_000);

  it('schedules, lists, returns and completes its callbacks, and Home shows them', async () => {
    const organization = { id: dialerOnly, capabilities: ['call.place', 'follow_up.manage'] as Capability[] };
    expect(await callListOpen(as(agent), organization)).toBe(true);
    await expect(assertCallTaskManagement(as(agent), organization)).resolves.toBeUndefined();
    // Putting contacts on the list is CRM's; working callbacks is not.
    expect(await callListAvailable(as(agent), { ...organization, capabilities: [...organization.capabilities, 'customer.read'] })).toBe(false);

    const number = caller();
    const callId = await inbound(number, { org: dialerOnly });
    const { taskId } = await scheduleCallback(as(agent), { organizationId: dialerOnly, callId, dueAt: new Date(Date.now() - HOUR).toISOString(), reason: 'Due already' });
    // Due an hour ago: due now, in the business's own day (the start of a Vancouver day is what makes one overdue).
    expect((await listed(agent, { view: 'due' }, dialerOnly)).map(entry => entry.task.id)).toEqual([taskId]);
    const home = await loadHome(as(boss), (await getOrganization(as(boss), dialerOnly))!, {});
    const comms = home.results.find(result => result.source === 'Communications');
    expect(comms?.state).toBe('ready');
    if (comms?.state !== 'ready') return;
    expect(comms.data.categories.find(category => category.key === 'callback')?.total).toBe(1);
    expect(comms.data.attention.filter(item => item.key === `CRM:follow-up:${taskId}`)).toHaveLength(1);

    const back = await ring(agent, number, dialerOnly);
    expect(back.error).toBeNull();
    expect((await attempt(agent, back.data as string, taskId, dialerOnly)).error).toBeNull();
    await changeTaskStatus(as(agent), { organizationId: dialerOnly, id: taskId, status: 'completed' });
    expect(await listed(agent, {}, dialerOnly)).toEqual([]);
  });
});

describe('Home', () => {
  it('lists and counts each callback once, whichever workspace reads it', async () => {
    const boss = await account();
    const org = await foundBusiness({ ownerEmail: boss.email, name: `Home callbacks ${tag}`, currency: 'XXX', timezone: 'America/Toronto' });
    await setModuleEnabled(as(boss), { organizationId: org, key: 'reception', enabled: true });
    await pg.query("insert into public.organization_commercial_terms(organization_id,product_key,period_start,period_end,quantity,price_minor,currency,recorded_by,note) values($1,'module:reception','2020-01-01','9999-12-31',1,0,'CAD',$2,'Callback test fixture')", [org, boss.userId]);
    const known = caller();
    const contact = await createContact(as(boss), { organizationId: org, name: `Known Kim ${tag}`, phone: known });
    const due = new Date(Date.now() - HOUR).toISOString();
    const insert = (from: string) => pg.query<{ id: string }>(
      `insert into public.calls (organization_id, direction, status, from_number, to_number, created_by, started_at, ended_at)
       values ($1, 'inbound', 'no_answer', $2, $3, $4, now() - interval '2 hours', now() - interval '2 hours') returning id`, [org, from, OUR_NUMBER, boss.userId]).then(r => r.rows[0].id);
    const [knownCall, unknownCall, waiting] = [await insert(known), await insert(caller()), await insert(caller())];
    const kim = await scheduleCallback(as(boss), { organizationId: org, callId: knownCall, dueAt: due, reason: 'Known caller' });
    const stranger = await scheduleCallback(as(boss), { organizationId: org, callId: unknownCall, dueAt: due, reason: 'Unknown caller' });
    expect((await task(kim.taskId)).customer_id).toBe(contact);

    const home = await loadHome(as(boss), (await getOrganization(as(boss), org))!, {});
    const ready = home.results.flatMap(result => result.state === 'ready' ? [result] : []);
    const category = (source: string, key: string) => ready.find(result => result.source === source)?.data.categories.find(c => c.key === key)?.total;
    // The contact's callback is CRM's task; the stranger's is the Dialer's. Neither is counted twice.
    expect(category('CRM', 'follow-up')).toBe(1);
    expect(category('Communications', 'callback')).toBe(1);
    // The missed calls with callbacks no longer wait for review; the one without still does.
    expect(category('Communications', 'missed-call')).toBe(1);
    const keys = ready.flatMap(result => result.data.attention.map(item => item.key));
    for (const id of [kim.taskId, stranger.taskId]) expect(keys.filter(key => key === `CRM:follow-up:${id}`)).toHaveLength(1);
    expect(keys.filter(key => key.endsWith(waiting))).toHaveLength(1);
  });
});
