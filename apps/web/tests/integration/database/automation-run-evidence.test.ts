import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@/lib/db/types';
import { getRunEvidence } from '@/lib/domain/automation/evidence';
import { recentWorkflowActivity } from '@/lib/domain/automation/registry';
import { addAutomationAction, createAutomationRule, listAutomationRuns, updateAutomationRule } from '@/lib/domain/automation/rules';
import { createMessageTemplate } from '@/lib/domain/automation/templates';
import { disableOrganizationFeature, enableOrganizationFeature } from '@/lib/domain/catalogue/organization-plans';
import { createCustomer } from '@/lib/domain/customers/customers';
import { createWorkItemStatus } from '@/lib/domain/work-items/statuses';
import { changeWorkItemStatus, createWorkItemTransition } from '@/lib/domain/work-items/transitions';
import { createWorkItemType } from '@/lib/domain/work-items/types';
import { createWorkItem } from '@/lib/domain/work-items/work-items';
import { readyEmailSender } from '@/tests/support/email-sender';
import { asPlatformStaff, foundBusiness } from '@/tests/support/founding';
import { holdSeededPlan } from '@/tests/support/plans';
import { stackValue } from '@/tests/support/test-stack';

/**
 * What a business can find out about one run (ADR-080): what started it, what each step did, and what
 * became of it. Followed through the records each part already keeps, in the order they happen. No provider
 * is contacted: its answers are written by the machine roles that would have carried them.
 */
const URL_ = stackValue('SUPABASE_URL');
const anon = () => createClient(URL_, process.env.SUPABASE_ANON_KEY ?? '', { auth: { autoRefreshToken: false, persistSession: false } });
let pg: Client;
type Business = { db: SupabaseClient; userId: string; organizationId: string; requested: string; confirmed: string; unwired: string; customerId: string };

async function business(label: string): Promise<Business> {
  const admin = createClient(URL_, process.env.SUPABASE_SERVICE_ROLE_KEY ?? '', { auth: { autoRefreshToken: false, persistSession: false } });
  const [email, password] = [`${label}-${randomUUID().slice(0, 8)}@example.test`, `pw-${randomUUID()}`];
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const db = anon();
  const signedIn = await db.auth.signInWithPassword({ email, password });
  if (signedIn.error) throw signedIn.error;
  const organizationId = await foundBusiness({ ownerEmail: email, name: `Atelier Québec ${label}`, timezone: 'UTC', currency: 'CAD' });
  await holdSeededPlan(organizationId);
  const typeId = await createWorkItemType(db, { organizationId, name: 'Appel de service', schedulable: true });
  const status = (name: string, position: number) => createWorkItemStatus(db, { organizationId, typeId, name, position });
  const [requested, confirmed, unwired] = [await status('Demandé', 0), await status('Confirmé', 1), await status('Terminé', 2)];
  await createWorkItemTransition(db, { organizationId, typeId, fromStatusId: requested, toStatusId: confirmed });
  const customerId = await createCustomer(db, { organizationId, name: 'Élodie Tremblay', email: `elodie-${randomUUID().slice(0, 8)}@example.test` });
  return { db, userId: data.user.id, organizationId, requested, confirmed, unwired, customerId };
}
const job = (of: Business) => createWorkItem(of.db, { organizationId: of.organizationId, statusId: of.requested, title: 'Réparation', customerId: of.customerId });
const rule = (of: Business) => createAutomationRule(of.db, { organizationId: of.organizationId, name: `Confirmer ${randomUUID().slice(0, 6)}`, triggerKind: 'event', triggerEventAction: 'work_item.created' });
const move = (of: Business, ruleId: string, statusId: string) => addAutomationAction(of.db, { organizationId: of.organizationId, ruleId, kind: 'change_status', statusId });
const runs = (of: Business, ruleId: string) => listAutomationRuns(of.db, { organizationId: of.organizationId, ruleId });
const evidence = async (of: Business, runId: string) => (await getRunEvidence(of.db, { organizationId: of.organizationId, runId }))!;
const one = async <T>(sql: string, values: unknown[] = []) => (await pg.query(sql, values)).rows[0] as T;

async function as<T = Record<string, unknown>>(role: string, sql: string, values: unknown[] = []): Promise<T[]> {
  await pg.query('begin');
  try {
    // PostgREST sets both: the role, and the claim `auth.role()` reads.
    await pg.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role })]);
    await pg.query(`set local role ${role}`);
    const { rows } = await pg.query(sql, values);
    await pg.query('commit');
    return rows as T[];
  } catch (error) {
    await pg.query('rollback');
    throw error;
  }
}
const tick = () => as('automation_runner', 'select public.run_due_automations()');

beforeAll(async () => {
  pg = new Client({ connectionString: stackValue('SUPABASE_DB_URL') });
  await pg.connect();
}, 60_000);
afterAll(async () => { await pg?.end(); });

describe('one run, from what started it to what became of it', () => {
  it('goes from a new job to a delivered email, each stage in its own words', async () => {
    const of = await business('parcours');
    const sender = await readyEmailSender(pg, of.db as Db, of.organizationId);
    const ruleId = await rule(of);
    const templateId = await createMessageTemplate(of.db, { organizationId: of.organizationId, name: 'Confirmation', subject: 'Rendez-vous {{business}}', body: 'Bonjour {{customer}}' });
    await move(of, ruleId, of.confirmed);
    await addAutomationAction(of.db, { organizationId: of.organizationId, ruleId, kind: 'notify', templateId, channel: 'email' });
    const { revision } = await one<{ revision: number }>('select revision from public.automation_rules where id = $1', [ruleId]);

    const workItemId = await job(of);
    const [run] = await runs(of, ruleId);
    const queued = await evidence(of, run.id);
    expect(queued.run).toMatchObject({ outcome: 'done', attempt: 1, ruleRevision: revision });
    expect(queued.cause).toMatchObject({ kind: 'event', action: 'work_item.created', actorId: of.userId });
    expect(queued.steps.map((step) => [step.kind, step.outcome, step.recordType])).toEqual([['change_status', 'done', 'work_item'], ['notify', 'queued', 'message_delivery']]);
    expect(queued.steps[0].recordId).toBe(workItemId);
    expect(queued.changes.map((change) => change.action)).toContain('work_item.message_queued');
    // Queued is not accepted, and accepted is not delivered.
    expect(queued.deliveries).toMatchObject([{ id: queued.steps[1].recordId, state: 'queued', providerState: null }]);

    const deliveryId = queued.deliveries[0].id;
    const claimed = await as<{ id: string; from_address: string }>('automation_runner', 'select id, from_address from public.claim_message_deliveries(200)');
    expect(claimed.find((row) => row.id === deliveryId)?.from_address).toBe(sender.address);
    const reference = `re_${randomUUID()}`;
    await as('automation_runner', 'select public.finish_message_delivery($1, $2, $3, null)', [deliveryId, 'accepted', reference]);
    expect((await evidence(of, run.id)).deliveries).toMatchObject([{ state: 'sent', providerState: null }]);
    await as('tenant_email_webhook', `select public.record_email_event($1, 'delivered', $2, null, '{}', now())`, [reference, `evt_${randomUUID()}`]);
    expect((await evidence(of, run.id)).deliveries).toMatchObject([{ state: 'sent', providerState: 'delivered' }]);

    // The run holds no copy of the recipient or the message, and nobody outside the business can read it.
    expect(JSON.stringify([queued.run, queued.steps, queued.cause])).not.toMatch(/elodie|Bonjour/i);
    const other = await business('voisin');
    expect(await getRunEvidence(other.db as Db, { organizationId: of.organizationId, runId: run.id })).toBeNull();
    expect((await other.db.from('automation_run_steps' as never).select('*')).data).toEqual([]);
    expect((await of.db.from('automation_run_steps' as never).delete().eq('run_id', run.id).select()).data ?? []).toEqual([]);
    expect((await evidence(of, run.id)).steps).toHaveLength(2);
  });

  it('keeps the revision that ran when the workflow is edited afterwards', async () => {
    const of = await business('revision');
    const ruleId = await rule(of);
    await move(of, ruleId, of.confirmed);
    await job(of);
    await updateAutomationRule(of.db, { id: ruleId, name: 'Renommée' });
    await job(of);
    const [after, before] = await runs(of, ruleId);
    expect(after.ruleRevision).toBeGreaterThan(before.ruleRevision!);
  });

  it('says which step failed and that the ones before it were undone', async () => {
    const of = await business('annule');
    const ruleId = await rule(of);
    await move(of, ruleId, of.confirmed);
    await move(of, ruleId, of.unwired);
    const workItemId = await job(of);
    const found = await evidence(of, (await runs(of, ruleId))[0].id);
    expect(found.run.outcome).toBe('failed');
    expect(found.steps.map((step) => step.outcome)).toEqual(['undone', 'failed']);
    expect(found.steps[0].recordId).toBeNull();
    expect(found.run.retryAt).toBeNull();
    expect((await one<{ status_id: string }>('select status_id from public.work_items where id = $1', [workItemId])).status_id).toBe(of.requested);
  });

  it('records a run that had nothing to do as skipped, and one a suspension stopped as withheld, once', async () => {
    const of = await business('rien');
    const ruleId = await rule(of);
    await move(of, ruleId, of.requested);
    await job(of);
    expect((await runs(of, ruleId)).map((run) => run.outcome)).toEqual(['skipped']);

    const { id } = await one<{ id: string }>(`select id from public.platform_catalog_features where key = 'rule_authoring'`);
    await disableOrganizationFeature(of.db, { organizationId: of.organizationId, featureId: id });
    await job(of); await job(of);
    expect((await runs(of, ruleId)).map((run) => run.outcome)).toEqual(['withheld', 'skipped']);
    await enableOrganizationFeature(of.db, { organizationId: of.organizationId, featureId: id });
    await tick();
    expect(await runs(of, ruleId)).toHaveLength(2);
  });

  it('gives a built-in workflow the business’s own events as its activity, and no others', async () => {
    const of = await business('activite');
    const other = await business('activite-autre');
    const workItemId = await job(of);
    await changeWorkItemStatus(of.db, { workItemId, toStatusId: of.confirmed });
    const activity = (db: SupabaseClient) => recentWorkflowActivity(db as Db, { organizationId: of.organizationId, key: 'work.progress' });
    const seen = await activity(of.db);
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen.map((entry) => entry.entityId))).toEqual(new Set([workItemId]));
    expect(await activity(other.db)).toEqual([]);
  });
});

describe('trying a run again', () => {
  /** A real passing failure: another session holds the row the step needs, and this one will not wait. */
  async function blocked(of: Business, work: () => Promise<void>) {
    const holder = new Client({ connectionString: stackValue('SUPABASE_DB_URL') });
    await holder.connect();
    await holder.query('begin');
    await holder.query('select id from public.work_item_statuses where id = $1 for update', [of.confirmed]);
    await pg.query(`set lock_timeout = '150ms'`);
    try { await work(); } finally {
      await pg.query('reset lock_timeout');
      await holder.query('rollback');
      await holder.end();
    }
  }
  const started = (of: Business, workItemId: string) => pg.query(
    `insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload) values ($1, $2, 'work_item', $3, 'work_item.created', '{}')`, [of.organizationId, of.userId, workItemId]);
  const due = (ruleId: string) => pg.query(`update public.automation_runs set retry_at = now() - interval '1 second' where rule_id = $1 and retry_at is not null`, [ruleId]);
  const stage = async (id: string) => (await one<{ status_id: string }>('select status_id from public.work_items where id = $1', [id])).status_id;
  async function failedOnce(label: string) {
    const of = await business(label);
    const workItemId = await job(of);
    const ruleId = await rule(of);
    await move(of, ruleId, of.confirmed);
    await blocked(of, async () => { await started(of, workItemId); });
    const [run] = await runs(of, ruleId);
    expect(run).toMatchObject({ outcome: 'failed', attempt: 1 });
    expect(run.retryAt).not.toBeNull();
    return { of, workItemId, ruleId, run };
  }

  it('waits, then succeeds once, and keeps the first failure in the history', async () => {
    const { of, workItemId, ruleId } = await failedOnce('reprise');
    await tick();
    expect(await runs(of, ruleId)).toHaveLength(1);
    await due(ruleId);
    await tick();
    expect(await stage(workItemId)).toBe(of.confirmed);
    await tick();
    expect((await runs(of, ruleId)).map((run) => [run.outcome, run.attempt, run.retryAt])).toEqual([['done', 2, null], ['failed', 1, null]]);
    const [latest] = await runs(of, ruleId);
    expect((await evidence(of, latest.id)).cause).toMatchObject({ kind: 'event', action: 'work_item.created' });
  });

  it('stops after three', async () => {
    const { of, ruleId } = await failedOnce('trois');
    await blocked(of, async () => { for (let n = 0; n < 4; n += 1) { await due(ruleId); await tick(); } });
    expect((await runs(of, ruleId)).map((run) => [run.outcome, run.attempt, run.retryAt]).sort()).toEqual([['failed', 1, null], ['failed', 2, null], ['failed', 3, null]]);
  });

  it('never tries again after an edit, a suspension or two hours', async () => {
    const edited = await failedOnce('modifie');
    await updateAutomationRule(edited.of.db, { id: edited.ruleId, name: 'Autre règle' });
    const suspended = await failedOnce('suspendu');
    const { id } = await one<{ id: string }>(`select id from public.platform_catalog_features where key = 'rule_authoring'`);
    await disableOrganizationFeature(suspended.of.db, { organizationId: suspended.of.organizationId, featureId: id });
    const old = await failedOnce('ancien');
    await pg.query(`update public.automation_runs set occurred_at = now() - interval '3 hours' where id = $1`, [old.run.id]);
    for (const entry of [edited, suspended, old]) await due(entry.ruleId);
    await tick();
    await enableOrganizationFeature(suspended.of.db, { organizationId: suspended.of.organizationId, featureId: id });
    await tick();
    for (const entry of [edited, suspended, old]) {
      expect(await stage(entry.workItemId)).toBe(entry.of.requested);
      expect((await runs(entry.of, entry.ruleId)).filter((run) => run.outcome !== 'withheld')).toHaveLength(1);
    }
  });
});

describe('whether the clock itself is running', () => {
  const record = (role: string, task: string, outcome: string, counts: object = {}) => as(role, 'select public.record_scheduled_task($1, $2, $3::jsonb)', [task, outcome, JSON.stringify(counts)]);
  const health = () => one<{ last_outcome: string; consecutive_failures: number; last_counts: object; started: boolean }>(
    `select last_outcome, consecutive_failures, last_counts, last_started_at is not null started from public.scheduled_task_health where task = 'automation-tick'`);

  it('is recorded by the worker that runs it, in numbers only, and by no other', async () => {
    const before = (await pg.query('select * from public.scheduled_task_health where task = $1', ['automation-tick'])).rows[0];
    try {
      await record('automation_runner', 'automation-tick', 'started');
      await record('automation_runner', 'automation-tick', 'succeeded', { ran: 3, note: 'a customer name' });
      expect(await health()).toEqual({ last_outcome: 'succeeded', consecutive_failures: 0, last_counts: { ran: 3 }, started: true });
      await record('automation_runner', 'automation-tick', 'failed');
      await record('automation_runner', 'automation-tick', 'failed');
      expect(await health()).toMatchObject({ last_outcome: 'failed', consecutive_failures: 2 });
      await expect(record('integration_operator', 'automation-tick', 'succeeded')).rejects.toMatchObject({ code: '42501' });
      await expect(record('authenticated', 'automation-tick', 'succeeded')).rejects.toMatchObject({ code: '42501' });
    } finally {
      await pg.query('update public.scheduled_task_health set last_started_at = $2, last_finished_at = $3, last_succeeded_at = $4, last_outcome = $5, last_counts = $6, consecutive_failures = $7 where task = $1',
        ['automation-tick', before.last_started_at, before.last_finished_at, before.last_succeeded_at, before.last_outcome, before.last_counts, before.consecutive_failures]);
    }
  });

  it('is read by platform health staff and by no business', async () => {
    const of = await business('horloge');
    expect((await of.db.from('scheduled_task_health' as never).select('task')).data ?? []).toEqual([]);
    const staff = await asPlatformStaff();
    expect((await staff.from('scheduled_task_health' as never).select('task')).data).toHaveLength(3);
  });
});
