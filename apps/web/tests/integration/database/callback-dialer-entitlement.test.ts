import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { holdCallingNumber } from '@/tests/support/dialer';
import { foundBusiness } from '@/tests/support/founding';
import { assignFixturePlan, createFixturePlan } from '@/tests/support/plans';
import { createContact } from '@/lib/domain/contacts/contacts';
import { createRole } from '@/lib/domain/tenancy/roles';
import { addMember } from '@/lib/domain/tenancy/members';
import { setModuleEnabled } from '@/lib/domain/tenancy/modules';
import { currentMembershipId } from '@/lib/domain/reception/inbox';
import { dismissCallFollowUp, linkCallCustomer } from '@/lib/domain/reception/calls';
import { changeTaskStatus, createTask, removeFromCallList, updateTask } from '@/lib/domain/tasks/tasks';
import { callListOpen } from '@/lib/application/communications/call-list';
import { availableFeatureKeys, organizationResolvedFeatureStates } from '@/lib/domain/catalogue/organization-plans';
import { listCallListEntries, reassignCallTask, rescheduleCallTask, scheduleCallback } from '@/lib/domain/tasks/call-list';
import { AREAS } from '@/lib/navigation/workspaces';
import type { Capability } from '@/lib/domain/tenancy/capabilities';

/**
 * Callbacks belong to the Dialer, and the database enforces it (20261216140000), against real
 * PostgreSQL with signed-in members: every path that creates, changes or works a callback is
 * refused in a business without effective Dialer access, whether the Dialer was never held, its
 * paid term ended or the business switched its calling Features off; Tasks without the Dialer
 * does not open them; ordinary tasks, carrier finalization and the records themselves are left
 * alone; and restoring access restores the same callbacks, never new ones. The database's answer
 * is held to the application's (`callListOpen`) in every state tested.
 *
 * Nothing rings: `open_call` is asked directly, and the carrier's reports are written as its
 * webhook would write them, with no signed-in person. Simulated carrier behaviour only.
 */

const SUPABASE_URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const CONNECTION = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY ?? '', options);
const REFUSED = 'Callbacks need the Dialer, which this business does not have.';
const DIALER_FEATURES = ['inbound_calling', 'outbound_calling', 'recording', 'call_dispositions'];

type Person = { email: string; userId: string; db: SupabaseClient; membershipId?: string };
async function account(): Promise<Person> {
  const email = `callback-dialer-${randomUUID()}@example.test`; const password = randomUUID();
  const user = await admin.auth.admin.createUser({ email, password, email_confirm: true }); if (user.error) throw user.error;
  const db = createClient(SUPABASE_URL, process.env.SUPABASE_ANON_KEY ?? '', options);
  const login = await db.auth.signInWithPassword({ email, password }); if (login.error) throw login.error;
  return { email, userId: user.data.user.id, db };
}
const as = (person: Person) => person.db as never;
const tag = randomUUID().slice(0, 8);
const HOUR = 3_600_000;
const OUR_NUMBER = '+14165550000';
let serial = 0;
const caller = () => `+1905${String(6000000 + Math.floor(Math.random() * 400) * 1000 + (serial++))}`;
const later = (ms: number) => new Date(Date.now() + ms).toISOString();

let pg: Client;
async function member(org: string, by: Person, capabilities: Capability[], name: string): Promise<Person> {
  const person = await account();
  const roleId = await createRole(as(by), { organizationId: org, name: `${name} ${randomUUID().slice(0, 6)}`, capabilities });
  await addMember(as(by), { organizationId: org, email: person.email, roleId });
  return { ...person, membershipId: (await currentMembershipId(as(person), { organizationId: org }))! };
}
async function inbound(org: string, from: string, createdBy: string, customerId: string | null = null): Promise<string> {
  const startedAt = new Date(Date.now() - 10 * 60_000).toISOString();
  const { rows } = await pg.query<{ id: string }>(
    `insert into public.calls (organization_id, direction, status, from_number, to_number, created_by, started_at, ended_at, customer_id)
     values ($1, 'inbound', 'no_answer', $2, $3, $4, $5, $5, $6) returning id`,
    [org, from, OUR_NUMBER, createdBy, startedAt, customerId],
  );
  return rows[0].id;
}
const ring = (person: Person, org: string, toNumber: string, taskId?: string) =>
  person.db.rpc('open_call', {
    p_organization_id: org, p_customer_id: null as unknown as string, p_conference_name: `gold-${randomUUID()}`,
    p_from_number: OUR_NUMBER, p_to_number: toNumber, ...(taskId ? { p_call_task_id: taskId } : {}),
  });
const task = async (id: string) => (await pg.query('select * from public.crm_tasks where id = $1', [id])).rows[0];
const dialerInDatabase = async (org: string) => (await pg.query<{ open: boolean }>('select app.dialer_available($1) as open', [org])).rows[0].open;
const callCount = async (org: string) => (await pg.query<{ n: number }>('select count(*)::int as n from public.calls where organization_id = $1', [org])).rows[0].n;
const taskCount = async (org: string) => (await pg.query<{ n: number }>('select count(*)::int as n from public.crm_tasks where organization_id = $1', [org])).rows[0].n;

const AGENT: Capability[] = ['call.place', 'follow_up.manage', 'customer.read', 'customer.create', 'call_list.remove'];

/** A legacy business holding the Dialer's module on a paid term, as the earlier callback suites set it up. */
async function legacyBusiness(name: string) {
  const boss = await account();
  const org = await foundBusiness({ ownerEmail: boss.email, name: `${name} ${tag}`, currency: 'XXX', timezone: 'America/Toronto' });
  await setModuleEnabled(as(boss), { organizationId: org, key: 'reception', enabled: true });
  await pg.query("insert into public.organization_commercial_terms(organization_id,product_key,period_start,period_end,quantity,price_minor,currency,recorded_by,note) values($1,'module:reception','2020-01-01','9999-12-31',1,0,'CAD',$2,'Callback entitlement fixture')", [org, boss.userId]);
  // Calls are opened only from a number the caller may use for that kind of call (20261217100000).
  await holdCallingNumber(pg, org, OUR_NUMBER);
  const agent = await member(org, boss, AGENT, 'Agent');
  return { boss, org, agent, organization: { id: org, capabilities: AGENT } };
}
const switchOff = (org: string, by: string, keys: string[]) => pg.query(
  `insert into public.organization_feature_activation_overrides (organization_id, feature_id, disabled_by)
   select $1, f.id, $2 from public.platform_catalog_features f where f.key = any($3) on conflict do nothing`, [org, by, keys]);
const switchOn = (org: string, keys: string[]) => pg.query(
  `delete from public.organization_feature_activation_overrides o using public.platform_catalog_features f
    where o.organization_id = $1 and o.feature_id = f.id and f.key = any($2)`, [org, keys]);
const endTerm = (org: string) => pg.query("update public.organization_commercial_terms set period_end = current_date where organization_id = $1 and product_key = 'module:reception'", [org]);
const renewTerm = (org: string) => pg.query("update public.organization_commercial_terms set period_end = '9999-12-31' where organization_id = $1 and product_key = 'module:reception'", [org]);

beforeAll(async () => {
  pg = new Client({ connectionString: CONNECTION });
  await pg.connect();
}, 60_000);
afterAll(async () => { await pg.end(); });

describe('the database asks the resolver’s question', () => {
  it('names the same calling Features as the Dialer’s navigation area', async () => {
    const area = AREAS.find((candidate) => candidate.segment === 'calls');
    expect([...(area?.featureKeys ?? [])].sort()).toEqual([...DIALER_FEATURES].sort());
    const { rows } = await pg.query<{ definition: string }>("select pg_get_functiondef('app.dialer_available(uuid)'::regprocedure) as definition");
    for (const key of DIALER_FEATURES) expect(rows[0].definition).toContain(`'${key}'`);
  });

  it('is not open to signed-in members directly', async () => {
    const { org, agent } = await legacyBusiness('Not granted');
    const asked = await agent.db.schema('app' as never).rpc('dialer_available' as never, { p_organization_id: org } as never);
    expect(asked.error).not.toBeNull();
  });
});

describe('Dialer without Tasks', () => {
  it('lets an authorized member schedule, change, call, complete and cancel callbacks', async () => {
    const { boss, org, agent, organization } = await legacyBusiness('Dialer only');
    await switchOff(org, boss.userId, ['follow_ups']);
    expect(await callListOpen(as(agent), organization)).toBe(true);
    expect(await dialerInDatabase(org)).toBe(true);
    expect(availableFeatureKeys(await organizationResolvedFeatureStates(as(agent), { organizationId: org })).has('follow_ups')).toBe(false);

    const number = caller();
    const callId = await inbound(org, number, boss.userId);
    const { taskId } = await scheduleCallback(as(agent), { organizationId: org, callId, dueAt: later(HOUR), reason: 'Dialer only' });
    await rescheduleCallTask(as(agent), { organizationId: org, taskId, dueAt: later(2 * HOUR) });
    await reassignCallTask(as(agent), { organizationId: org, taskId, ownerMembershipId: agent.membershipId! });
    expect((await ring(agent, org, number, taskId)).error).toBeNull();
    await changeTaskStatus(as(agent), { organizationId: org, id: taskId, status: 'completed' });
    expect(await task(taskId)).toMatchObject({ status: 'completed', owner_membership_id: agent.membershipId });

    const second = await inbound(org, caller(), boss.userId);
    const { taskId: other } = await scheduleCallback(as(agent), { organizationId: org, callId: second, dueAt: later(HOUR), reason: 'To cancel' });
    await removeFromCallList(as(agent), { organizationId: org, taskId: other, reason: 'Booked online' });
    expect(await task(other)).toMatchObject({ status: 'cancelled', cancel_reason: 'Booked online' });
    await dismissCallFollowUp(as(agent), { organizationId: org, callId: await inbound(org, caller(), boss.userId) });
  });
});

describe('Tasks without the Dialer', () => {
  let boss: Person, agent: Person, org: string, organization: { id: string; capabilities: Capability[] };
  beforeAll(async () => {
    boss = await account();
    org = await foundBusiness({ ownerEmail: boss.email, name: `Tasks only ${tag}`, currency: 'XXX' });
    // A Plan that grants Tasks and none of the calling Features: the Plan is authoritative.
    const planId = await createFixturePlan({ key: `callback_tasks_only_${tag}`, label: `Tasks only ${tag}` });
    await pg.query(`insert into public.platform_plan_feature_grants (plan_id, feature_id, included)
      select $1, f.id, f.key = 'follow_ups' from public.platform_catalog_features f where f.key = any($2)`, [planId, ['follow_ups', ...DIALER_FEATURES]]);
    await assignFixturePlan({ organizationId: org, planId, periodStart: '2020-01-01', periodEnd: '9999-12-31' });
    agent = await member(org, boss, AGENT, 'Agent');
    organization = { id: org, capabilities: AGENT };
  }, 120_000);

  it('has Tasks and not the Dialer, in the application and the database alike', async () => {
    const available = availableFeatureKeys(await organizationResolvedFeatureStates(as(agent), { organizationId: org }));
    expect(available.has('follow_ups')).toBe(true);
    expect(DIALER_FEATURES.some((key) => available.has(key))).toBe(false);
    expect(await callListOpen(as(agent), organization)).toBe(false);
    expect(await dialerInDatabase(org)).toBe(false);
  });

  it('refuses to schedule a callback, directly or through the application, and writes nothing', async () => {
    const callId = await inbound(org, caller(), boss.userId);
    const before = await taskCount(org);
    const direct = await agent.db.rpc('schedule_callback', { p_organization_id: org, p_call_id: callId, p_due_at: later(HOUR), p_reason: 'Direct' } as never);
    expect(direct.error).toMatchObject({ code: '42501', message: REFUSED });
    await expect(scheduleCallback(as(agent), { organizationId: org, callId, dueAt: later(HOUR), reason: 'Through the app' })).rejects.toThrow(REFUSED);
    await expect(dismissCallFollowUp(as(agent), { organizationId: org, callId })).rejects.toThrow(REFUSED);
    expect(await taskCount(org)).toBe(before);
  });

  it('leaves ordinary tasks as they were: created, changed and completed', async () => {
    const customerId = await createContact(as(agent), { organizationId: org, name: `Ordinary ${tag}`, contactType: 'person' });
    const id = await createTask(as(agent), { organizationId: org, customerId, kind: 'call', title: 'Ordinary call', dueAt: later(HOUR) });
    await updateTask(as(agent), { id, organizationId: org, customerId, kind: 'call', title: 'Ordinary call, moved', dueAt: later(2 * HOUR) });
    await changeTaskStatus(as(agent), { organizationId: org, id, status: 'completed' });
    expect(await task(id)).toMatchObject({ status: 'completed', title: 'Ordinary call, moved', callback_of_call_id: null });
  });
});

describe('losing the Dialer after a callback was scheduled', () => {
  let boss: Person, agent: Person, viewer: Person, placer: Person, outsider: Person;
  let org: string, otherOrg: string, organization: { id: string; capabilities: Capability[] };
  let number: string, callId: string, taskId: string, attemptId: string, ordinaryId: string, customerId: string;
  let kept: Record<string, unknown>;

  beforeAll(async () => {
    ({ boss, org, agent, organization } = await legacyBusiness('Lapsed'));
    viewer = await member(org, boss, ['customer.read'], 'Viewer');
    placer = await member(org, boss, ['call.place'], 'Caller only');
    outsider = await account();
    otherOrg = await foundBusiness({ ownerEmail: outsider.email, name: `Elsewhere ${tag}`, currency: 'XXX' });
    number = caller();
    callId = await inbound(org, number, boss.userId);
    ({ taskId } = await scheduleCallback(as(agent), { organizationId: org, callId, dueAt: later(HOUR), reason: 'Lapsed quote', notes: 'Side door', ownerMembershipId: agent.membershipId }));
    const placed = await ring(agent, org, number, taskId);
    expect(placed.error).toBeNull();
    attemptId = placed.data as unknown as string;
    customerId = await createContact(as(agent), { organizationId: org, name: `Kept ${tag}`, contactType: 'person' });
    ordinaryId = await createTask(as(agent), { organizationId: org, customerId, kind: 'task', title: 'Ordinary follow-up', dueAt: later(HOUR) });
    kept = await task(taskId);
    await endTerm(org);
  }, 120_000);

  it('is closed in the application and the database alike', async () => {
    expect(await callListOpen(as(agent), organization)).toBe(false);
    expect(await dialerInDatabase(org)).toBe(false);
  });

  it('refuses every path that would change or work the callback', async () => {
    const generic = await agent.db.from('crm_tasks').update({ due_at: later(3 * HOUR) }).eq('id', taskId).select('id');
    expect(generic.error).toMatchObject({ code: '42501', message: REFUSED });
    const reassigned = await agent.db.from('crm_tasks').update({ owner_membership_id: null }).eq('id', taskId).select('id');
    expect(reassigned.error).toMatchObject({ code: '42501', message: REFUSED });
    await expect(changeTaskStatus(as(agent), { organizationId: org, id: taskId, status: 'completed' })).rejects.toThrow(REFUSED);
    await expect(removeFromCallList(as(agent), { organizationId: org, taskId, reason: 'Lapsed' })).rejects.toThrow(REFUSED);
    await expect(rescheduleCallTask(as(agent), { organizationId: org, taskId, dueAt: later(4 * HOUR) })).rejects.toThrow(REFUSED);
    // An attempt is refused before any call exists.
    const calls = await callCount(org);
    const attempt = await ring(agent, org, number, taskId);
    expect(attempt.error).toMatchObject({ code: '42501', message: REFUSED });
    expect(await callCount(org)).toBe(calls);
    // Linking the call would carry the callback, so it is refused too, and Create and link creates nobody.
    await expect(linkCallCustomer(as(agent), { organizationId: org, callId, customerId })).rejects.toThrow(REFUSED);
    const contacts = (await pg.query('select count(*)::int as n from public.contacts where organization_id = $1', [org])).rows[0].n;
    await expect(createContact(as(agent), { organizationId: org, name: 'Never made', contactType: 'person', linkCallId: callId })).rejects.toThrow(REFUSED);
    expect((await pg.query('select count(*)::int as n from public.contacts where organization_id = $1', [org])).rows[0].n).toBe(contacts);
    // No new callback, and no No further action.
    const another = await inbound(org, caller(), boss.userId);
    await expect(scheduleCallback(as(agent), { organizationId: org, callId: another, dueAt: later(HOUR), reason: 'New' })).rejects.toThrow(REFUSED);
    await expect(dismissCallFollowUp(as(agent), { organizationId: org, callId: another })).rejects.toThrow(REFUSED);
  });

  it('keeps the callback, its notes, owner, call, attempt and history exactly as they were', async () => {
    expect(await task(taskId)).toEqual(kept);
    expect((await pg.query('select call_task_id from public.calls where id = $1', [attemptId])).rows[0].call_task_id).toBe(taskId);
    expect((await pg.query("select count(*)::int as n from public.events where entity_type = 'follow_up' and entity_id = $1", [taskId])).rows[0].n).toBeGreaterThan(0);
    // Still listed for reading: nothing is hidden or removed by losing access.
    expect((await listCallListEntries(as(agent), { organizationId: org, taskIds: [taskId], limit: 1 })).map((entry) => entry.task.id)).toEqual([taskId]);
  });

  it('leaves ordinary tasks to their own rules', async () => {
    const changed = await agent.db.from('crm_tasks').update({ title: 'Ordinary follow-up, moved' }).eq('id', ordinaryId).select('id');
    expect(changed.error).toBeNull();
    expect(changed.data).toHaveLength(1);
  });

  it('lets the carrier finish and reconcile calls with no signed-in person', async () => {
    await pg.query("update public.calls set status = 'completed', answered_at = started_at, ended_at = started_at + interval '1 minute', duration_seconds = 60 where id = $1", [attemptId]);
    expect((await pg.query('select status, call_task_id from public.calls where id = $1', [attemptId])).rows[0]).toEqual({ status: 'completed', call_task_id: taskId });
    expect(await inbound(org, caller(), boss.userId)).toBeTruthy();
  });

  it('gives a member without the permissions, and another business, nothing more than before', async () => {
    for (const person of [viewer, placer]) {
      const touched = await person.db.from('crm_tasks').update({ title: 'Not theirs' }).eq('id', taskId).select('id');
      expect(touched.data ?? []).toHaveLength(0);
    }
    const seen = await outsider.db.from('crm_tasks').select('id').eq('id', taskId);
    expect(seen.data ?? []).toHaveLength(0);
    const theirs = await outsider.db.from('crm_tasks').update({ title: 'Not theirs' }).eq('id', taskId).select('id');
    expect(theirs.data ?? []).toHaveLength(0);
    const scheduled = await outsider.db.rpc('schedule_callback', { p_organization_id: org, p_call_id: callId, p_due_at: later(HOUR), p_reason: 'Elsewhere' } as never);
    expect(scheduled.error).not.toBeNull();
    // This business's call list says nothing to a member of another one.
    expect(await listCallListEntries(as(outsider), { organizationId: org, search: number, limit: 25 }).catch(() => [])).toEqual([]);
    expect(otherOrg).not.toBe(org);
    expect((await task(taskId)).title).toBe('Lapsed quote');
  });

  it('restores the same callbacks when access returns, and creates none', async () => {
    await renewTerm(org);
    expect(await callListOpen(as(agent), organization)).toBe(true);
    expect(await dialerInDatabase(org)).toBe(true);
    const tasks = await taskCount(org);
    const again = await scheduleCallback(as(agent), { organizationId: org, callId, dueAt: later(HOUR), reason: 'Again' });
    expect(again).toEqual({ taskId, result: 'existing' });
    await rescheduleCallTask(as(agent), { organizationId: org, taskId, dueAt: later(5 * HOUR) });
    expect((await ring(agent, org, number, taskId)).error).toBeNull();
    expect(await taskCount(org)).toBe(tasks);
    expect(await task(taskId)).toMatchObject({ status: 'open', title: 'Lapsed quote', notes: 'Side door', owner_membership_id: agent.membershipId });
  });

  it('is refused again when the business switches its calling Features off, and open again when it switches them on', async () => {
    await switchOff(org, boss.userId, DIALER_FEATURES);
    expect(await callListOpen(as(agent), organization)).toBe(false);
    expect(await dialerInDatabase(org)).toBe(false);
    await expect(rescheduleCallTask(as(agent), { organizationId: org, taskId, dueAt: later(6 * HOUR) })).rejects.toThrow(REFUSED);
    await switchOn(org, DIALER_FEATURES);
    expect(await dialerInDatabase(org)).toBe(true);
    await rescheduleCallTask(as(agent), { organizationId: org, taskId, dueAt: later(6 * HOUR) });
  });
});

describe('the Dialer and the number are two separate checks', () => {
  it('refuses a callback attempt for want of the Dialer even from a permitted number, and for the number even with the Dialer', async () => {
    const { boss, org, agent } = await legacyBusiness('Two checks');
    const from = caller();
    const callId = await inbound(org, from, boss.userId);
    const { taskId } = await scheduleCallback(as(agent), { organizationId: org, callId, dueAt: later(-60_000), reason: 'Two checks' });

    // Paused: the business's one number may place no call at all, so even a callback is refused as the number's.
    await pg.query("update public.phone_numbers set outbound_restriction_reason = 'Under review', outbound_restricted_at = now() where organization_id = $1", [org]);
    expect((await ring(agent, org, from, taskId)).error).toMatchObject({ code: '42501', message: 'Outbound calls from that number are paused.' });
    await pg.query('update public.phone_numbers set outbound_restriction_reason = null, outbound_restricted_at = null where organization_id = $1', [org]);

    // Without the Dialer the attempt is refused as the Dialer's, however permitted the number.
    await endTerm(org);
    try {
      expect((await ring(agent, org, from, taskId)).error).toMatchObject({ code: '42501', message: 'Callbacks need the Dialer, which this business does not have.' });
    } finally { await renewTerm(org); }
    expect((await ring(agent, org, from, taskId)).error).toBeNull();
  });
});
