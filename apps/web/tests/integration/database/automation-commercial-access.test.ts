import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  TRIGGER_EVENTS,
  addAutomationAction,
  createAutomationRule,
  listAutomationRules,
  updateAutomationRule,
} from '@/lib/domain/automation/rules';
import { managedWorkflowsFor } from '@/lib/domain/automation/registry';
import { createAsset } from '@/lib/domain/assets/assets';
import { recordAssetReading } from '@/lib/domain/assets/readings';
import { beginBooking, resolveBookingSlug, resolveOwnBooking } from '@/lib/domain/booking/booking';
import { cancelBooking, getBookingChangeOptions } from '@/lib/domain/booking/changes';
import { availableFeatureKeys, disableOrganizationFeature, enableOrganizationFeature, organizationResolvedFeatureStates } from '@/lib/domain/catalogue/organization-plans';
import { createCustomer } from '@/lib/domain/customers/customers';
import { createLocation, setLocationCoordinates } from '@/lib/domain/locations/locations';
import { SERVICEABLE_SUBSCRIPTION_STATUS, resolveServiceAccess } from '@/lib/domain/platform-billing/service-access';
import { createResource } from '@/lib/domain/resources/resources';
import { scheduleWorkItem } from '@/lib/domain/scheduling/schedule';
import type { Capability } from '@/lib/domain/tenancy/capabilities';
import { addMember } from '@/lib/domain/tenancy/members';
import { createRole } from '@/lib/domain/tenancy/roles';
import { listWorkItemTimeline } from '@/lib/domain/timeline/timeline';
import { createWorkItemStatus } from '@/lib/domain/work-items/statuses';
import { createWorkItemTransition } from '@/lib/domain/work-items/transitions';
import { createWorkItemType } from '@/lib/domain/work-items/types';
import { createWorkItem } from '@/lib/domain/work-items/work-items';
import { foundBusiness } from '@/tests/support/founding';
import { assignFixturePlan, createFixturePlanGranting, endFixtureTerm, recordFixtureTerm, removeFixturePlans } from '@/tests/support/plans';
import { stackValue } from '@/tests/support/test-stack';

/**
 * Whether a rule runs, a queued message leaves and a booking is taken, by what the business holds
 * (ADR-078). Every case looks at what actually happened to a job, a message or a booking, not at what a
 * resolver answered.
 *
 * **No business here is given an `organization_modules` row to make it work.** That row is what hid the
 * defect: every fixture wrote it and no plan ever does. The one legacy case writes it because a
 * legacy business is exactly a business that has one. Nothing is sent: messages stop at the queue the
 * sender reads from.
 */

const SUPABASE_URL = stackValue('SUPABASE_URL');
const ANON_KEY = process.env.SUPABASE_ANON_KEY ?? '';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
const FAR = '9999-12-31';
const today = () => new Date().toISOString().slice(0, 10);
const RULES = ['rule_authoring', 'domain_event_trigger', 'schedule_trigger', 'counter_trigger', 'external_condition_trigger', 'email_action', 'create_work_action', 'update_work_action'];

let pg: Client;
let plans: { rules: string; billable: string; bare: string; addon: string };

type Business = {
  db: SupabaseClient; userId: string; organizationId: string; slug: string;
  typeId: string; requestedId: string; confirmedId: string; unwiredId: string; cancelledId: string;
};

async function account(label: string) {
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const email = `${label}-${randomUUID().slice(0, 8)}@example.test`;
  const password = `pw-${randomUUID()}`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const db = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const signedIn = await db.auth.signInWithPassword({ email, password });
  if (signedIn.error) throw signedIn.error;
  return { db, email, userId: data.user.id };
}

/** A business with one kind of work, a two-step checklist, and one move it has not wired. */
async function business(label: string, planId?: string): Promise<Business> {
  const owner = await account(label);
  const organizationId = await foundBusiness({ ownerEmail: owner.email, name: `${label} Ltd`, timezone: 'UTC', currency: 'CAD' });
  if (planId) await assignFixturePlan({ organizationId, planId, periodStart: today(), periodEnd: FAR });
  const slug = `${label}-${randomUUID().slice(0, 8)}`;
  await pg.query('update public.organizations set slug = $2 where id = $1', [organizationId, slug]);
  const typeId = await createWorkItemType(owner.db, { organizationId, name: 'Callout', schedulable: true });
  const status = (name: string, position: number) => createWorkItemStatus(owner.db, { organizationId, typeId, name, position });
  const [requestedId, confirmedId, unwiredId, cancelledId] = [await status('Requested', 0), await status('Confirmed', 1), await status('Unwired', 2), await status('Cancelled', 3)];
  await pg.query('update public.work_item_statuses set releases_resource = true where id = $1', [cancelledId]);
  await createWorkItemTransition(owner.db, { organizationId, typeId, fromStatusId: requestedId, toStatusId: confirmedId });
  await createWorkItemTransition(owner.db, { organizationId, typeId, fromStatusId: requestedId, toStatusId: cancelledId });
  await pg.query(
    `insert into public.work_item_type_checklist_items (organization_id, type_id, label, position, created_by)
     values ($1, $2, 'Isolate', 0, $3), ($1, $2, 'Sign off', 1, $3)`, [organizationId, typeId, owner.userId]);
  return { ...owner, organizationId, slug, typeId, requestedId, confirmedId, unwiredId, cancelledId };
}

async function confirmRule(of: Business, name = `Confirm ${randomUUID().slice(0, 6)}`): Promise<string> {
  const ruleId = await createAutomationRule(of.db, { organizationId: of.organizationId, name, triggerKind: 'event', triggerEventAction: 'work_item.created' });
  await addAutomationAction(of.db, { organizationId: of.organizationId, ruleId, kind: 'change_status', statusId: of.confirmedId });
  return ruleId;
}

const job = (of: Business, title = 'A job', extra: { customerId?: string; locationId?: string } = {}) =>
  createWorkItem(of.db, { organizationId: of.organizationId, statusId: of.requestedId, title, ...extra });
const one = async <T = Record<string, unknown>>(sql: string, values: unknown[] = []) => (await pg.query(sql, values)).rows[0] as T;
const stageOf = async (id: string) => (await one<{ status_id: string }>('select status_id from public.work_items where id = $1', [id])).status_id;
const runsOf = async (ruleId: string) => (await pg.query('select outcome, detail, trigger_kind, subject_id from public.automation_runs where rule_id = $1 order by occurred_at, id', [ruleId])).rows as { outcome: string; detail: string | null; trigger_kind: string; subject_id: string }[];
/** The runs that did something or tried to; a withheld one only says that nothing was done. */
const ranOf = async (ruleId: string) => (await runsOf(ruleId)).filter((run) => run.outcome !== 'withheld');
/** Did the rule act on a new job? The business's own record answers, not a resolver. */
const ruleActs = async (of: Business) => (await stageOf(await job(of))) === of.confirmedId;

async function as<T = Record<string, unknown>>(role: string, sql: string, values: unknown[] = []): Promise<T[]> {
  await pg.query('begin');
  try {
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

/** The provider's word on a business's own GildOps subscription, as the webhook leaves it. */
async function subscription(of: Business, status: string | null, environment = 'sandbox') {
  await pg.query('delete from public.organization_platform_subscriptions where organization_id = $1 and environment = $2', [of.organizationId, environment]);
  if (status) await pg.query(
    `insert into public.organization_platform_subscriptions (organization_id, environment, subscription_reference, price_reference, status, currency)
     values ($1, $2, $3, 'price_test', $4, 'CAD')`, [of.organizationId, environment, `sub_${randomUUID()}`, status]);
}
/** Live without the launch checks (a published booking page, a payment account), which are not what these cases are about. */
async function setState(of: Business, operationalState: 'setup' | 'live') {
  await pg.query('begin');
  await pg.query('set local session_replication_role = replica');
  await pg.query('update public.organizations set operational_state = $2 where id = $1', [of.organizationId, operationalState]);
  await pg.query('commit');
}
const goLive = (of: Business) => setState(of, 'live');
const featureId = async (key: string) => (await one<{ id: string }>('select id from public.platform_catalog_features where key = $1', [key])).id;
const moduleRows = async (of: Business) => Number((await one<{ n: string }>(`select count(*) n from public.organization_modules where organization_id = $1 and module_key in ('automations', 'booking')`, [of.organizationId])).n);

beforeAll(async () => {
  pg = new Client({ connectionString: stackValue('SUPABASE_DB_URL') });
  await pg.connect();
  const tag = randomUUID().slice(0, 8);
  plans = {
    rules: await createFixturePlanGranting({ key: `w2_rules_${tag}`, label: 'Rules', featureKeys: [...RULES, 'booking'] }),
    billable: await createFixturePlanGranting({ key: `w2_billable_${tag}`, label: 'Paid', billable: true, featureKeys: [...RULES, 'booking'] }),
    bare: await createFixturePlanGranting({ key: `w2_bare_${tag}`, label: 'Bare', featureKeys: ['price_book'] }),
    addon: await createFixturePlanGranting({ key: `w2_addon_${tag}`, label: 'Automations add-on', kind: 'addon', featureKeys: RULES }),
  };
}, 60_000);
afterAll(async () => {
  if (plans) await removeFixturePlans(Object.values(plans));
  await pg?.end();
});

describe('which businesses a rule runs for', () => {
  it('runs for a business entitled only by its Plan', async () => {
    const of = await business('plan-only', plans.rules);
    await confirmRule(of);
    expect(await moduleRows(of)).toBe(0);
    expect(await ruleActs(of)).toBe(true);
  });

  it('runs for a business on the GildOps Internal plan, by the same rule as anyone else', async () => {
    const internal = await one<{ id: string; billable: boolean }>(`select id, billable from public.platform_plans where key = 'gold_internal'`);
    expect(internal.billable).toBe(false);
    const of = await business('internal', internal.id);
    await goLive(of);
    await confirmRule(of);
    expect(await moduleRows(of)).toBe(0);
    expect(await ruleActs(of)).toBe(true);
  });

  it('runs where an add-on grants it and not before', async () => {
    const of = await business('addon', plans.bare);
    await confirmRule(of);
    expect(await ruleActs(of)).toBe(false);
    await assignFixturePlan({ organizationId: of.organizationId, planId: plans.addon, periodStart: today(), periodEnd: FAR });
    expect(await ruleActs(of)).toBe(true);
  });

  it('does not run without the entitlement, even with an old module row left behind', async () => {
    const of = await business('none', plans.bare);
    const ruleId = await confirmRule(of);
    await pg.query(`insert into public.organization_modules (organization_id, module_key, enabled_by) values ($1, 'automations', $2)`, [of.organizationId, of.userId]);
    expect(await ruleActs(of)).toBe(false);
    expect(await ranOf(ruleId)).toEqual([]);
    expect(await runsOf(ruleId)).toMatchObject([{ outcome: 'withheld', detail: expect.stringContaining('could not use Automations') }]);
  });

  it('keeps running for a legacy business while its term is paid, and stops when it ends', async () => {
    const of = await business('legacy');
    await pg.query(`insert into public.organization_modules (organization_id, module_key, enabled_by) values ($1, 'automations', $2)`, [of.organizationId, of.userId]);
    await recordFixtureTerm({ organizationId: of.organizationId, productKey: 'module:automations', periodStart: today(), periodEnd: FAR, priceMinor: 0 });
    await confirmRule(of);
    expect(await ruleActs(of)).toBe(true);
    await endFixtureTerm({ organizationId: of.organizationId, productKey: 'module:automations' });
    expect(await ruleActs(of)).toBe(false);
  });

  it('stops when the business switches the feature or that trigger off, and a disabled rule stays off', async () => {
    const of = await business('off', plans.rules);
    const ruleId = await confirmRule(of);
    for (const key of ['rule_authoring', 'domain_event_trigger']) {
      const id = await featureId(key);
      await disableOrganizationFeature(of.db, { organizationId: of.organizationId, featureId: id });
      expect(await ruleActs(of), key).toBe(false);
      await enableOrganizationFeature(of.db, { organizationId: of.organizationId, featureId: id });
      expect(await ruleActs(of), key).toBe(true);
    }
    await updateAutomationRule(of.db, { id: ruleId, enabled: false });
    expect(await ruleActs(of)).toBe(false);
  });

  it('records why when a step uses a feature the business switched off', async () => {
    const of = await business('step-off', plans.rules);
    const ruleId = await confirmRule(of);
    await disableOrganizationFeature(of.db, { organizationId: of.organizationId, featureId: await featureId('update_work_action') });
    expect(await ruleActs(of)).toBe(false);
    expect(await runsOf(ruleId)).toMatchObject([{ outcome: 'failed', detail: expect.stringContaining('switched off') }]);
  });

  it('suspends on a lapse and resumes on restoration, keeping the rule and its history', async () => {
    const of = await business('lapse', plans.billable);
    await goLive(of);
    await subscription(of, 'active');
    const ruleId = await confirmRule(of);
    const [before] = await listAutomationRules(of.db, { organizationId: of.organizationId });
    expect(await ruleActs(of)).toBe(true);

    await subscription(of, 'past_due');
    const during = await job(of, 'While lapsed');
    expect(await stageOf(during)).toBe(of.requestedId);
    expect(await listAutomationRules(of.db, { organizationId: of.organizationId })).toEqual([before]);
    expect(await ranOf(ruleId)).toHaveLength(1);
    expect((await runsOf(ruleId)).map((run) => run.outcome)).toEqual(['done', 'withheld']);

    await subscription(of, 'active');
    expect(await ruleActs(of)).toBe(true);
    // Coming back starts from now: the job made while access was gone is left as it was.
    expect(await stageOf(during)).toBe(of.requestedId);
    expect(await ranOf(ruleId)).toHaveLength(2);
  });

  it('reads service access exactly as the application does, in every state', async () => {
    const of = await business('agree', plans.billable);
    const statuses = [null, ...Object.keys(SERVICEABLE_SUBSCRIPTION_STATUS)] as (keyof typeof SERVICEABLE_SUBSCRIPTION_STATUS | null)[];
    for (const operationalState of ['setup', 'live'] as const) {
      await setState(of, operationalState);
      for (const status of statuses) {
        await subscription(of, status);
        const expected = resolveServiceAccess({ plan: { key: 'x', billable: true }, subscriptions: status ? [{ status, environment: 'sandbox' }] : [], environment: 'sandbox', operationalState }).permitted;
        const { permitted } = await one<{ permitted: boolean }>('select app.service_access_permitted($1) permitted', [of.organizationId]);
        expect(permitted, `${operationalState} ${status}`).toBe(expected);
      }
    }
    // Only the declared environment counts, whatever the other one says (ADR-079). This stack declares sandbox.
    await subscription(of, 'active');
    await subscription(of, 'canceled', 'live');
    expect(await one('select app.service_access_permitted($1) permitted', [of.organizationId])).toEqual({ permitted: true });
    await subscription(of, 'canceled');
    await subscription(of, 'active', 'live');
    expect(await one('select app.service_access_permitted($1) permitted', [of.organizationId])).toEqual({ permitted: false });
  });
});

describe('the other three triggers', () => {
  it('runs a timed rule and a weather rule only while the business may, and watches only its places', async () => {
    const of = await business('timed', plans.billable);
    await goLive(of);
    await subscription(of, 'active');
    const customerId = await createCustomer(of.db, { organizationId: of.organizationId, name: 'Ana' });
    const locationId = await createLocation(of.db, { organizationId: of.organizationId, label: 'Site', address: '1 Road' });
    await setLocationCoordinates(of.db, { id: locationId, latitude: 45, longitude: -73 });
    const resourceId = await createResource(of.db, { organizationId: of.organizationId, name: 'Van', resourceClass: 'other' });
    const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
    const rule = async (name: string, trigger: object) => {
      const ruleId = await createAutomationRule(of.db, { organizationId: of.organizationId, name, ...trigger } as Parameters<typeof createAutomationRule>[1]);
      await addAutomationAction(of.db, { organizationId: of.organizationId, ruleId, kind: 'change_status', statusId: of.confirmedId });
      return ruleId;
    };
    const timed = await rule('Day before', { triggerKind: 'schedule', triggerMinutesBefore: 60 });
    const soon = await job(of, 'Soon', { customerId });
    await scheduleWorkItem(of.db, { workItemId: soon, resourceIds: [resourceId], startsAt: at(0.5), endsAt: at(1) });

    await subscription(of, 'past_due');
    await tick();
    expect(await runsOf(timed)).toEqual([]);
    await subscription(of, 'active');
    await tick();
    expect(await runsOf(timed)).toMatchObject([{ outcome: 'done', trigger_kind: 'schedule', subject_id: soon }]);
    await tick();
    expect(await runsOf(timed)).toHaveLength(1);

    const windy = await rule('Too windy', { triggerKind: 'external_reading', triggerMetric: 'wind_speed', triggerComparison: 'above', triggerThreshold: 40, triggerUnit: 'km/h' });
    const later = await job(of, 'Later', { locationId });
    await scheduleWorkItem(of.db, { workItemId: later, resourceIds: [resourceId], startsAt: at(24), endsAt: at(25) });
    await pg.query(`insert into public.external_readings (organization_id, location_id, metric, value, unit, applies_at)
                    values ($1, $2, 'wind_speed', 60, 'km/h', $3)`, [of.organizationId, locationId, at(24)]);
    const watched = async () => (await as<{ location_id: string }>('automation_runner', 'select location_id from public.places_to_watch()')).some((row) => row.location_id === locationId);
    await subscription(of, 'canceled');
    expect(await watched()).toBe(false);
    await tick();
    expect(await runsOf(windy)).toEqual([]);
    await subscription(of, 'active');
    expect(await watched()).toBe(true);
    await tick();
    expect(await runsOf(windy)).toMatchObject([{ outcome: 'done', trigger_kind: 'external_reading', subject_id: later }]);
  });

  it('counts on through a suspension without raising the services that passed in it', async () => {
    const of = await business('counter', plans.rules);
    const assetId = await createAsset(of.db, { organizationId: of.organizationId, name: 'Compressor' });
    const ruleId = await createAutomationRule(of.db, { organizationId: of.organizationId, name: 'Service it', triggerKind: 'counter_threshold', triggerCounterStep: 100, triggerUnit: 'h' });
    await addAutomationAction(of.db, { organizationId: of.organizationId, ruleId, kind: 'create_work_item', typeId: of.typeId, statusId: of.requestedId });
    const read = (value: number) => recordAssetReading(of.db, { organizationId: of.organizationId, assetId, value, unit: 'h' });
    await read(0);
    await read(110);
    expect(await runsOf(ruleId)).toMatchObject([{ outcome: 'done', trigger_kind: 'counter_threshold' }]);

    const id = await featureId('rule_authoring');
    await disableOrganizationFeature(of.db, { organizationId: of.organizationId, featureId: id });
    await read(540);
    await enableOrganizationFeature(of.db, { organizationId: of.organizationId, featureId: id });
    await read(550);
    expect(await runsOf(ruleId)).toHaveLength(1);
    await read(605);
    expect(await runsOf(ruleId)).toHaveLength(2);
  });
});

describe('a rule uses the operations a person uses', () => {
  let of: Business;
  beforeAll(async () => { of = await business('shared', plans.rules); }, 60_000);

  it('raises a job with its checklist and the event a person’s job has', async () => {
    const ruleId = await createAutomationRule(of.db, { organizationId: of.organizationId, name: 'Follow-up visit', triggerKind: 'event', triggerEventAction: 'work_item.updated' });
    await addAutomationAction(of.db, { organizationId: of.organizationId, ruleId, kind: 'create_work_item', typeId: of.typeId, statusId: of.requestedId });
    const own = await job(of, 'Original');
    const { error } = await of.db.rpc('update_work_item', { p_id: own, p_title: 'Edited', p_customer_id: null, p_location_id: null, p_asset_id: null, p_custom: {} });
    expect(error).toBeNull();
    const raised = await one<{ id: string }>(`select id from public.work_items where organization_id = $1 and title = 'Follow-up visit'`, [of.organizationId]);
    const checklist = async (id: string) => (await pg.query('select label, position from public.work_item_checklist_items where work_item_id = $1 order by position', [id])).rows;
    expect(await checklist(raised.id)).toEqual([{ label: 'Isolate', position: 0 }, { label: 'Sign off', position: 1 }]);
    expect(await checklist(own)).toEqual(await checklist(raised.id));
    const created = (id: string) => one<{ payload: Record<string, unknown>; actor_id: string }>(`select payload, actor_id from public.events where entity_id = $1 and action = 'work_item.created'`, [id]);
    const [byRule, byPerson] = [await created(raised.id), await created(own)];
    expect(Object.keys(byRule.payload).sort()).toEqual([...Object.keys(byPerson.payload), 'automation_rule_id', 'automation_rule_name', 'automation_run_id'].sort());
    expect(byRule.payload).toMatchObject({ checklist_items: 2, type_id: of.typeId, automation_rule_id: ruleId });
    expect(byPerson.actor_id).toBe(of.userId);
    await updateAutomationRule(of.db, { id: ruleId, enabled: false });
  });

  it('moves a stage only where the business allows it, and the timeline names the stage and the workflow', async () => {
    const ruleId = await confirmRule(of, 'Confirm it');
    const moved = await job(of, 'Moves');
    expect((await one<{ payload: object }>(`select payload from public.events where entity_id = $1 and action = 'work_item.status_changed'`, [moved])).payload)
      .toMatchObject({ from_status_id: of.requestedId, to_status_id: of.confirmedId, automation_rule_id: ruleId });
    const entry = (await listWorkItemTimeline(of.db, { organizationId: of.organizationId, workItemId: moved })).find((e) => e.action === 'work_item.status_changed');
    expect(entry).toMatchObject({ description: expect.stringContaining('Moved to Confirmed'), actorName: 'Workflow “Confirm it”' });

    // As a rule wrote it before the change: read as it is, never rewritten.
    await pg.query(`insert into public.events (organization_id, actor_id, entity_type, entity_id, action, payload)
      values ($1, '00000000-0000-4000-8000-0000000000a2', 'work_item', $2, 'work_item.message_queued', '{}'),
             ($1, '00000000-0000-4000-8000-0000000000a2', 'work_item', $2, 'work_item.status_changed', $3)`, [of.organizationId, moved, { status_id: of.requestedId, automation_rule_name: 'Older rule' }]);
    const older = (await listWorkItemTimeline(of.db, { organizationId: of.organizationId, workItemId: moved })).filter((e) => e.action === 'work_item.status_changed').map((e) => e.description);
    expect(older.some((text) => text.startsWith('Moved to Requested'))).toBe(true);
    expect(older.join()).not.toContain('no longer exists');
    await updateAutomationRule(of.db, { id: ruleId, enabled: false });

    const refused = await createAutomationRule(of.db, { organizationId: of.organizationId, name: 'Jump', triggerKind: 'event', triggerEventAction: 'work_item.created' });
    await addAutomationAction(of.db, { organizationId: of.organizationId, ruleId: refused, kind: 'change_status', statusId: of.unwiredId });
    const stays = await job(of, 'Stays');
    expect(await stageOf(stays)).toBe(of.requestedId);
    expect(await runsOf(refused)).toMatchObject([{ outcome: 'failed', detail: expect.stringContaining('may not move') }]);
    await updateAutomationRule(of.db, { id: refused, enabled: false });
  });

  it('does not move a job onto a resource that is busy, and says so', async () => {
    const resourceId = await createResource(of.db, { organizationId: of.organizationId, name: 'Only van', resourceClass: 'other' });
    const day = Date.now() + 5 * 86_400_000;
    const at = (hours: number) => new Date(day + hours * 3_600_000).toISOString();
    const blocker = await job(of, 'Blocker');
    await scheduleWorkItem(of.db, { workItemId: blocker, resourceIds: [resourceId], startsAt: at(2), endsAt: at(3) });
    const ruleId = await createAutomationRule(of.db, { organizationId: of.organizationId, name: 'Push back', triggerKind: 'event', triggerEventAction: 'work_item.scheduled' });
    await addAutomationAction(of.db, { organizationId: of.organizationId, ruleId, kind: 'shift_schedule', shiftMinutes: 120 });
    const clashes = await job(of, 'Clashes');
    await scheduleWorkItem(of.db, { workItemId: clashes, resourceIds: [resourceId], startsAt: at(0), endsAt: at(1) });
    const startsAt = async (id: string) => (await one<{ at: Date }>('select lower(scheduled_during) at from public.work_items where id = $1', [id])).at.toISOString();
    expect(await startsAt(clashes)).toBe(at(0));
    expect((await runsOf(ruleId)).at(-1)).toMatchObject({ outcome: 'failed', detail: expect.any(String) });

    const fits = await job(of, 'Fits');
    await scheduleWorkItem(of.db, { workItemId: fits, resourceIds: [resourceId], startsAt: at(6), endsAt: at(7) });
    expect(await startsAt(fits)).toBe(at(8));
    const { payload } = await one<{ payload: Record<string, unknown> }>(`select payload from public.events where entity_id = $1 and action = 'work_item.scheduled' and payload ? 'automation_rule_id'`, [fits]);
    expect(payload).toMatchObject({ resource_ids: [resourceId], shift_minutes: 120 });
    expect(new Date(String(payload.starts_at)).toISOString()).toBe(at(8));
    // Its own move is a `work_item.scheduled` event too, and does not start it again.
    expect((await runsOf(ruleId)).filter((run) => run.subject_id === fits)).toHaveLength(1);
    await updateAutomationRule(of.db, { id: ruleId, enabled: false });
  });
});

describe('who may start a rule', () => {
  it('refuses a hand-written event for every trigger, and starts nothing', async () => {
    const of = await business('forge', plans.rules);
    const target = await job(of, 'Untouched');
    const ruleId = await confirmRule(of);
    const viewer = await account('viewer');
    const roleId = await createRole(of.db, { organizationId: of.organizationId, name: 'Looks only', capabilities: ['report.read'] });
    await addMember(of.db, { organizationId: of.organizationId, email: viewer.email, roleId, displayName: 'Vic' });
    const forge = (by: { db: SupabaseClient; userId: string }, action: string, organizationId = of.organizationId) =>
      by.db.from('events').insert({ organization_id: organizationId, actor_id: by.userId, entity_type: 'work_item', entity_id: target, action, payload: {} });

    // The owner is refused as well: nobody writes one of these by hand, whatever their role.
    for (const by of [viewer, of]) for (const { action } of TRIGGER_EVENTS) {
      expect((await forge(by, action)).error?.code, action).toBe('42501');
    }
    expect(await stageOf(target)).toBe(of.requestedId);
    expect(await runsOf(ruleId)).toEqual([]);

    // The way in is the operation itself, which asks for the permission.
    const attempt = await viewer.db.rpc('create_work_item', { p_organization_id: of.organizationId, p_title: 'No', p_status_id: of.requestedId, p_customer_id: null, p_location_id: null, p_resource_ids: null, p_asset_id: null, p_custom: null } as never);
    expect(attempt.error?.code).toBe('42501');
    expect((await viewer.db.rpc('change_work_item_status', { p_work_item_id: target, p_status_id: of.confirmedId })).error?.code).toBe('42501');
    expect(await runsOf(ruleId)).toEqual([]);

    // Ordinary activity is still recorded, under a person's own name and in their own business.
    expect((await forge(of, 'call.wrapped_up')).error).toBeNull();
    const outsider = await business('outsider', plans.rules);
    expect((await forge(outsider, 'call.wrapped_up')).error?.code).toBe('42501');
    expect((await outsider.db.rpc('change_work_item_status', { p_work_item_id: target, p_status_id: of.confirmedId })).error?.code).toBe('42501');
  });

  it('keeps the writer out of the API and refuses a borrowed name', async () => {
    const of = await business('writer', plans.rules);
    const target = await job(of);
    expect((await of.db.rpc('record_work_item_event' as never, {} as never)).error).not.toBeNull();
    await pg.query('begin');
    await pg.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: of.userId, role: 'authenticated' })]);
    await expect(pg.query(`select app.record_work_item_event($1, $2, $3, 'work_item.created', '{}')`, [of.organizationId, target, randomUUID()])).rejects.toThrow(/person who made the change/);
    await pg.query('rollback');
  });
});

describe('what was already waiting', () => {
  /** A message exactly as a rule queues it, without a verified sender, which these cases are not about. */
  const queued = (of: Business, over: { state?: string; attempts?: number } = {}) => one<{ id: string }>(
    `insert into public.message_deliveries (organization_id, rule_id, rule_name, subject_type, subject_id, channel, recipient, body, state, attempts, first_attempt_at, claimed_at)
     values ($1, gen_random_uuid(), 'Reminder', 'work_item', gen_random_uuid(), 'sms', '+15005550006', 'Hello', $2, $3, case when $3 > 0 then now() - interval '30 minutes' end, case when $2 = 'sending' then now() - interval '30 minutes' end) returning id`,
    [of.organizationId, over.state ?? 'queued', over.attempts ?? 0]);
  const claim = async () => (await as<{ id: string }>('automation_runner', 'select id from public.claim_message_deliveries(200)')).map((row) => row.id);
  const state = (id: string) => one<{ state: string; detail: string | null; sent_at: Date | null }>('select state, detail, sent_at from public.message_deliveries where id = $1', [id]);

  it('does not send after access is lost, and does not send later when it returns', async () => {
    const of = await business('queue', plans.billable);
    await goLive(of);
    await subscription(of, 'active');
    const other = await business('queue-other', plans.rules);
    const [waiting, tried, theirs] = [await queued(of), await queued(of, { attempts: 1 }), await queued(other)];

    await subscription(of, 'unpaid');
    const claimed = await claim();
    expect(claimed).toContain(theirs.id);
    expect(claimed).not.toContain(waiting.id);
    expect(await state(waiting.id)).toMatchObject({ state: 'withheld', detail: expect.stringContaining('Not sent'), sent_at: null });
    // It may have reached the provider, so it is not called unsent.
    expect(await state(tried.id)).toMatchObject({ state: 'uncertain', detail: expect.stringContaining('may have reached') });

    await subscription(of, 'active');
    expect(await claim()).toEqual([]);
    expect((await state(waiting.id)).state).toBe('withheld');
    const fresh = await queued(of);
    expect(await claim()).toContain(fresh.id);
  });

  it('does not make a queued tool call after access is lost, and records that it did not', async () => {
    const of = await business('tools', plans.rules);
    const call = () => one<{ id: string; rule_id: string }>(
      `insert into public.integration_action_queue (organization_id, rule_id, action_id, grant_id, subject_type, subject_id, arguments)
       values ($1, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'work_item', gen_random_uuid(), '{}') returning id, rule_id`, [of.organizationId]);
    const claimTools = async () => (await as<{ id: string }>('integration_operator', 'select id from public.claim_integration_actions(50)')).map((row) => row.id);
    const waiting = await call();
    const id = await featureId('rule_authoring');
    await disableOrganizationFeature(of.db, { organizationId: of.organizationId, featureId: id });
    expect(await claimTools()).not.toContain(waiting.id);
    expect(await one('select state from public.integration_action_queue where id = $1', [waiting.id])).toEqual({ state: 'withheld' });
    expect(await runsOf(waiting.rule_id)).toMatchObject([{ outcome: 'withheld', trigger_kind: 'tool', detail: expect.stringContaining('Not run') }]);
    await enableOrganizationFeature(of.db, { organizationId: of.organizationId, featureId: id });
    const fresh = await call();
    expect(await claimTools()).toEqual([fresh.id]);
  });
});

describe('rules that had never been able to run', () => {
  const file = (path: string) => readFileSync(fileURLToPath(new URL(`../../../../../${path}`, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
  // The statements that ship, run again over rules put back as the migration found them.
  const hold = /with held as \([\s\S]*?where m\.rule_id = held\.id;/.exec(file('supabase/migrations/20261227140000_automations_run_on_what_a_business_holds.sql'))![0];
  const preflight = file('supabase/preflight/20261227_automation_and_booking_access.sql');

  it('holds exactly the ones that could not run before, as the preflight says it will', async () => {
    const silent = await business('silent', plans.rules);
    const running = await business('running', plans.rules);
    const unentitled = await business('unentitled', plans.bare);
    for (const of of [running, unentitled]) await pg.query(`insert into public.organization_modules (organization_id, module_key, enabled_by) values ($1, 'automations', $2)`, [of.organizationId, of.userId]);
    const nothing = await business('nothing', plans.bare);
    const ids = { silent: await confirmRule(silent), off: await confirmRule(silent), running: await confirmRule(running), unentitled: await confirmRule(unentitled), nothing: await confirmRule(nothing) };
    await updateAutomationRule(silent.db, { id: ids.off, enabled: false });

    // The third result set of the preflight lists each rule that changes.
    await pg.query('begin');
    const statements = preflight.replace(/^\\echo.*$/gm, '').replace(/^--.*$/gm, '').split(';').map((text) => text.trim()).filter((text) => text.startsWith('with'));
    const listed = (await pg.query(statements[1])).rows as { rule_id: string; becomes: string }[];
    await pg.query('rollback');
    const becomes = (id: string) => listed.find((row) => row.rule_id === id)?.becomes;
    expect([becomes(ids.silent), becomes(ids.off), becomes(ids.running), becomes(ids.unentitled), becomes(ids.nothing)])
      .toEqual(['held', undefined, undefined, 'suspended', 'held_no_access']);

    // Kept to these businesses, so a rule another test left in this database is not touched.
    await pg.query(hold.replace('where r.enabled', `where r.enabled and r.organization_id in ('${[silent, running, unentitled, nothing].map((of) => of.organizationId).join("','")}')`));
    const after = async (id: string) => one<{ enabled: boolean; held: boolean }>('select enabled, held_for_review_at is not null held from public.automation_rules where id = $1', [id]);
    expect(await after(ids.silent)).toEqual({ enabled: false, held: true });
    expect(await after(ids.nothing)).toEqual({ enabled: false, held: true });
    expect(await after(ids.off)).toEqual({ enabled: false, held: false });
    expect(await after(ids.running)).toEqual({ enabled: true, held: false });
    expect(await after(ids.unentitled)).toEqual({ enabled: true, held: false });

    expect(await ruleActs(silent)).toBe(false);
    expect(await ruleActs(running)).toBe(true);
    expect(await ruleActs(unentitled)).toBe(false);
    // The owner looks, and switches it on.
    await updateAutomationRule(silent.db, { id: ids.silent, enabled: true });
    expect(await after(ids.silent)).toEqual({ enabled: true, held: false });
    expect(await ruleActs(silent)).toBe(true);
  });

  it('writes nothing and prints no name, contact or message', () => {
    expect(preflight).toMatch(/^begin transaction read only;$/m);
    expect(preflight.trim().endsWith('rollback;')).toBe(true);
    expect(preflight.replace(/^--.*$/gm, '')).not.toMatch(/\b(insert|update|delete|alter|drop|create)\b|\.name\b|recipient|\bbody\b|contacts/);
  });
});

describe('public booking', () => {
  const start = () => { const at = new Date(Date.now() + 3 * 86_400_000); at.setUTCHours(10, 0, 0, 0); return at; };
  async function bookable(label: string, planId?: string) {
    const of = await business(label, planId);
    const resourceId = await createResource(of.db, { organizationId: of.organizationId, name: 'Van', resourceClass: 'other' });
    await pg.query('update public.work_item_types set booking_status_id = $2, booking_duration_minutes = 60, booking_cadence_minutes = 60, booking_cancellation_status_id = $3 where id = $1', [of.typeId, of.requestedId, of.cancelledId]);
    return { ...of, resourceId };
  }
  async function visitor(of: Business) {
    const db = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
    await beginBooking(db, { organizationId: of.organizationId });
    return db;
  }
  const book = (db: SupabaseClient, of: Business & { resourceId: string }) => db.rpc('create_booking', {
    p_organization_id: of.organizationId, p_type_id: of.typeId, p_allocations: [{ resource_id: of.resourceId }], p_starts_at: start().toISOString(), p_name: 'Visitor', p_email: '', p_phone: '',
  } as never);

  it('takes a booking for a Plan-only business, with its checklist, and starts its booking rule', async () => {
    const of = await bookable('book-plan', plans.rules);
    const ruleId = await createAutomationRule(of.db, { organizationId: of.organizationId, name: 'On booking', triggerKind: 'event', triggerEventAction: 'work_item.booked' });
    await addAutomationAction(of.db, { organizationId: of.organizationId, ruleId, kind: 'change_status', statusId: of.confirmedId });
    expect(await resolveBookingSlug(of.db, of.slug)).toBe(of.organizationId);
    const { data, error } = await book(await visitor(of), of);
    expect(error).toBeNull();
    expect(await stageOf(data as unknown as string)).toBe(of.confirmedId);
    expect(Number((await one<{ n: string }>('select count(*) n from public.work_item_checklist_items where work_item_id = $1', [data])).n)).toBe(2);
  });

  it('closes to new bookings on a lapse, and lets a customer see and cancel the one they have', async () => {
    const of = await bookable('book-lapse', plans.billable);
    await goLive(of);
    await subscription(of, 'active');
    const [customer, second] = [await visitor(of), await visitor(of)];
    const made = await book(customer, of);
    expect(made.error).toBeNull();
    const workItemId = made.data as unknown as string;

    await subscription(of, 'canceled');
    expect(await resolveBookingSlug(customer, of.slug)).toBeNull();
    expect((await book(second, of)).error?.code).toBe('42501');
    expect(await resolveOwnBooking(customer, { slug: of.slug, workItemId })).toBe(of.organizationId);
    expect(await resolveOwnBooking(second, { slug: of.slug, workItemId })).toBeNull();
    expect(await getBookingChangeOptions(customer, { workItemId })).toMatchObject({ canReschedule: false, canCancel: true });
    const move = await customer.rpc('customer_reschedule_booking', { p_work_item_id: workItemId, p_allocations: [{ resource_id: of.resourceId }], p_starts_at: new Date(start().getTime() + 7_200_000).toISOString() } as never);
    expect(move.error?.code).toBe('42501');
    await cancelBooking(customer, { workItemId });
    expect(await stageOf(workItemId)).toBe(of.cancelledId);
  });

  it('stays closed for a business without the feature or that switched it off', async () => {
    const without = await bookable('book-none', plans.bare);
    expect(await resolveBookingSlug(without.db, without.slug)).toBeNull();
    const off = await bookable('book-off', plans.rules);
    await disableOrganizationFeature(off.db, { organizationId: off.organizationId, featureId: await featureId('booking') });
    expect(await resolveBookingSlug(off.db, off.slug)).toBeNull();
  });
});

describe('what a business is shown as managed by GildOps', () => {
  it('follows the same resolved features as the sidebar, and the member’s own permissions', async () => {
    const of = await business('managed', plans.rules);
    const shown = async (capabilities: Capability[], senderProblem: string | null = null) => {
      const features = await organizationResolvedFeatureStates(of.db, { organizationId: of.organizationId });
      return managedWorkflowsFor({
        organizationId: of.organizationId, features, featureNames: new Map(), senderProblem, publicAddress: true,
        gate: { featureAvailability: availableFeatureKeys(features), capabilities: new Set(capabilities) },
      }).filter((entry) => entry.workspace === 'automations').map((entry) => [entry.key, entry.state]);
    };
    const all = [['automations.clock', 'on'], ['automations.messages', 'on'], ['automations.tool_calls', 'on']];
    expect(await shown(['automation.manage'])).toEqual(all);
    expect(await shown(['customer.read'])).toEqual([]);
    expect(await shown([])).toEqual([]);
    // Included, but it could not send: enabled is not the same as working.
    expect(await shown(['automation.manage'], 'No sender address.')).toEqual([all[0], ['automations.messages', 'setup'], all[2]]);
    await disableOrganizationFeature(of.db, { organizationId: of.organizationId, featureId: await featureId('email_action') });
    expect(await shown(['automation.manage'])).toEqual([all[0], ['automations.messages', 'off'], all[2]]);
  });
});
