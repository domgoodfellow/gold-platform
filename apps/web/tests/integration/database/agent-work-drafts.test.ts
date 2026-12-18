import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { beforeAll, describe, expect, it } from 'vitest';
import { foundBusiness } from '@/tests/support/founding';
import { createRole } from '@/lib/domain/tenancy/roles';
import { addMember } from '@/lib/domain/tenancy/members';
import { createWorkItemType } from '@/lib/domain/work-items/types';
import { listWorkItemStatuses } from '@/lib/domain/work-items/statuses';
import { createWorkItem } from '@/lib/domain/work-items/work-items';
import { decideOnAction } from '@/lib/domain/assistant/questions';
import { approveWorkItemDraft, draftSteps, reviewWorkTypes } from '@/lib/domain/assistant/work-drafts';
import type { Db } from '@/lib/db/types';

/**
 * The Agent's Work types review and the one Work item it may draft, against real RLS: what the
 * review counts, which business it can see, and that approving a draft creates exactly one Work
 * item under the approver's own permission — never for someone who cannot add Work items.
 */

const url = process.env.SUPABASE_URL ?? '';
const key = process.env.SUPABASE_ANON_KEY ?? '';
const admin = () => createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY ?? '', { auth: { persistSession: false } });

type Person = { db: SupabaseClient; userId: string; email: string };

async function person(label: string): Promise<Person> {
  const email = `agent-drafts-${label}-${randomUUID()}@example.test`;
  const password = randomUUID();
  const created = await admin().auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  const db = createClient(url, key, { auth: { persistSession: false } });
  const signed = await db.auth.signInWithPassword({ email, password });
  if (signed.error) throw signed.error;
  return { db, userId: signed.data.user.id, email };
}

let owner: Person, restricted: Person, outsider: Person;
let org: string, otherOrg: string;
const types: Record<string, string> = {};
let fileUnder: string;
let outsiderStage: string;
let outsiderType: string;

async function pendingDraft(who: Person, organizationId: string, typeIds: string[]): Promise<string> {
  const conversation = await who.db.from('agent_conversations').insert({ organization_id: organizationId, created_by: who.userId, title: 'Review our Work types' }).select('id').single();
  if (conversation.error) throw conversation.error;
  const run = await who.db.from('agent_runs').insert({
    organization_id: organizationId,
    conversation_id: conversation.data.id,
    created_by: who.userId,
    question: 'Review our Work types.',
    answer: 'Two intake types look alike.',
    outcome: 'answered',
    tools: [{ tool: 'work_type_review', arguments: { p_organization_id: organizationId }, rows: 4 }],
    answered_by: 'test adapter',
    proposed_action: {
      name: 'propose_work_item',
      arguments: { title: 'Review the two intake types', description: 'They look alike.', type_ids: typeIds, completion_criterion: 'The team has chosen one intake type.', because: 'Similar names.' },
      because: 'Similar names.',
    },
    action_outcome: 'pending',
  }).select('id').single();
  if (run.error) throw run.error;
  return run.data.id;
}

async function workItemsTitled(db: SupabaseClient, organizationId: string, title: string) {
  const { data, error } = await db.from('work_items').select('id').eq('organization_id', organizationId).eq('title', title);
  if (error) throw error;
  return data ?? [];
}

async function runState(db: SupabaseClient, runId: string) {
  const { data, error } = await db.from('agent_runs').select('action_outcome, action_record_id').eq('id', runId).single();
  if (error) throw error;
  return data;
}

beforeAll(async () => {
  owner = await person('owner');
  restricted = await person('restricted');
  outsider = await person('outsider');
  org = await foundBusiness({ ownerEmail: owner.email, name: 'Drafts business', currency: 'CAD' });
  otherOrg = await foundBusiness({ ownerEmail: outsider.email, name: 'Other business', currency: 'CAD' });
  const db = owner.db as unknown as Db;
  for (const name of ['Intake call', 'Client intake', 'Test', 'Service visit']) {
    types[name] = await createWorkItemType(db, { organizationId: org, name, schedulable: false, withStarterStages: true });
  }
  const intakeStage = (await listWorkItemStatuses(db, { organizationId: org, typeId: types['Intake call'] }))[0].id;
  for (const title of ['Intake A', 'Intake B']) await createWorkItem(db, { organizationId: org, title, statusId: intakeStage });
  fileUnder = (await listWorkItemStatuses(db, { organizationId: org, typeId: types['Service visit'] }))[0].id;
  await createWorkItem(db, { organizationId: org, title: 'Visit A', statusId: fileUnder });

  outsiderType = await createWorkItemType(outsider.db as unknown as Db, { organizationId: otherOrg, name: 'Intake call', schedulable: false, withStarterStages: true });
  outsiderStage = (await listWorkItemStatuses(outsider.db as unknown as Db, { organizationId: otherOrg, typeId: outsiderType }))[0].id;

  // Reads Work and asks the Agent; cannot add Work items.
  const roleId = await createRole(db, { organizationId: org, name: 'Agent reader', capabilities: ['assistant.ask'] });
  await addMember(db, { organizationId: org, email: restricted.email, roleId });
}, 120_000);

describe('the Work types review', () => {
  it('counts what uses each type and flags clues, not verdicts', async () => {
    const review = await reviewWorkTypes(owner.db as unknown as Db, org);
    const byName = new Map(review.map((type) => [type.name, type]));
    expect([...byName.keys()].sort()).toEqual(['Client intake', 'Intake call', 'Service visit', 'Test']);
    expect(byName.get('Intake call')).toMatchObject({ workItems: 2, openWorkItems: 2, stages: 3, nameSuggestsTest: false });
    expect(byName.get('Client intake')).toMatchObject({ workItems: 0, openWorkItems: 0, lastWorkItemAt: null });
    expect(byName.get('Test')).toMatchObject({ workItems: 0, nameSuggestsTest: true });
    expect(byName.get('Intake call')!.similar.map((other) => other.name)).toEqual(['Client intake']);
    expect(byName.get('Service visit')!.similar).toEqual([]);
  });

  it('reads one business only', async () => {
    const outsiderView = await outsider.db.rpc('work_type_review', { p_organization_id: org });
    expect(outsiderView.error).toBeNull();
    expect(outsiderView.data).toEqual([]);
    const ownerView = await reviewWorkTypes(owner.db as unknown as Db, org);
    expect(ownerView.some((type) => type.id === outsiderType)).toBe(false);
    expect(ownerView.filter((type) => type.name === 'Intake call')).toHaveLength(1);
  });

  it('gives a member who cannot add Work items the same evidence', async () => {
    const review = await reviewWorkTypes(restricted.db as unknown as Db, org);
    expect(review.find((type) => type.name === 'Intake call')?.workItems).toBe(2);
  });
});

describe('approving a Work item draft', () => {
  it('creates exactly one Work item, however many times it is pressed', async () => {
    const runId = await pendingDraft(owner, org, [types['Intake call'], types['Client intake']]);
    const title = `Review the two intake types ${randomUUID().slice(0, 8)}`;
    const steps = draftSteps(['Compare their stages'], 'The team has chosen one intake type.');
    const press = () => approveWorkItemDraft(owner.db as unknown as Db, { organizationId: org, runId, title, statusId: fileUnder, steps });

    const [first, second] = await Promise.all([press(), press()]);
    expect(second).toBe(first);
    expect(await press()).toBe(first);
    expect(await workItemsTitled(owner.db, org, title)).toEqual([{ id: first }]);
    expect(await runState(owner.db, runId)).toEqual({ action_outcome: 'done', action_record_id: first });

    const checklist = await owner.db.from('work_item_checklist_items').select('label').eq('work_item_id', first).order('position');
    expect(checklist.data?.map((row) => row.label)).toEqual(['Compare their stages', 'Done when: The team has chosen one intake type.']);
    const typesAfter = await reviewWorkTypes(owner.db as unknown as Db, org);
    expect(typesAfter.map((type) => type.name).sort()).toEqual(['Client intake', 'Intake call', 'Service visit', 'Test']);
  });

  it('creates nothing when the draft is cancelled, and cannot be approved afterwards', async () => {
    const runId = await pendingDraft(owner, org, [types['Test']]);
    const title = `Cancelled ${randomUUID().slice(0, 8)}`;
    await decideOnAction(owner.db as unknown as Db, { runId, carryOut: false });
    expect((await runState(owner.db, runId)).action_outcome).toBe('declined');
    await expect(approveWorkItemDraft(owner.db as unknown as Db, { organizationId: org, runId, title, statusId: fileUnder, steps: [] }))
      .rejects.toMatchObject({ code: 'assistant.action_decided' });
    expect(await workItemsTitled(owner.db, org, title)).toEqual([]);
  });

  it('is never carried out by the plain Approve button', async () => {
    const runId = await pendingDraft(owner, org, [types['Test']]);
    await expect(decideOnAction(owner.db as unknown as Db, { runId, carryOut: true })).rejects.toMatchObject({ code: 'assistant.review_required' });
    expect((await runState(owner.db, runId)).action_outcome).toBe('pending');
  });

  it('keeps the draft waiting when the save is refused', async () => {
    const runId = await pendingDraft(owner, org, [types['Test']]);
    const title = `Refused ${randomUUID().slice(0, 8)}`;
    await expect(approveWorkItemDraft(owner.db as unknown as Db, { organizationId: org, runId, title, statusId: outsiderStage, steps: [] }))
      .rejects.toMatchObject({ code: 'work_items.reference_not_found' });
    expect(await runState(owner.db, runId)).toEqual({ action_outcome: 'pending', action_record_id: null });
    expect(await workItemsTitled(owner.db, org, title)).toEqual([]);
  });

  it('refuses a member who cannot add Work items, writing nothing', async () => {
    const runId = await pendingDraft(restricted, org, [types['Intake call']]);
    const title = `Not allowed ${randomUUID().slice(0, 8)}`;
    await expect(approveWorkItemDraft(restricted.db as unknown as Db, { organizationId: org, runId, title, statusId: fileUnder, steps: ['A step'] }))
      .rejects.toMatchObject({ code: 'work_items.forbidden' });
    // Straight at the database function too: the browser is not the boundary.
    const direct = await restricted.db.rpc('approve_agent_work_item', { p_run_id: runId, p_title: title, p_status_id: fileUnder, p_steps: [] });
    expect(direct.error?.code).toBe('42501');
    expect(await runState(restricted.db, runId)).toEqual({ action_outcome: 'pending', action_record_id: null });
    expect(await workItemsTitled(owner.db, org, title)).toEqual([]);
  });

  it("cannot approve somebody else's draft or point a run at a record", async () => {
    const runId = await pendingDraft(owner, org, [types['Intake call']]);
    const title = `Not theirs ${randomUUID().slice(0, 8)}`;
    const borrowed = await restricted.db.rpc('approve_agent_work_item', { p_run_id: runId, p_title: title, p_status_id: fileUnder, p_steps: [] });
    expect(borrowed.error?.code).toBe('P0002');
    const forged = await owner.db.from('agent_runs').update({ action_outcome: 'done', action_taken_at: new Date().toISOString(), action_record_id: randomUUID() } as never).eq('id', runId);
    expect(forged.error).not.toBeNull();
    expect(await runState(owner.db, runId)).toEqual({ action_outcome: 'pending', action_record_id: null });
    expect(await workItemsTitled(owner.db, org, title)).toEqual([]);
  });
});

describe('saving an agent that reviews Work types', () => {
  // Generated RPC types omit SQL argument nullability; null requests creation.
  const nullId = null as unknown as string;
  const save = (configuration: Record<string, unknown>) =>
    owner.db.rpc('save_ai_assistant', { p_organization_id: org, p_id: nullId, p_name: `Reviewer ${randomUUID().slice(0, 8)}`, p_instructions: 'Review our Work types.', p_configuration: configuration });

  it('accepts the review and a list of the suggestions it may make', async () => {
    const saved = await save({ policy: 'human_approval', tools: ['work_type_review'], actions: ['propose_work_item'] });
    expect(saved.error).toBeNull();
    const { data } = await owner.db.from('ai_assistants').select('configuration').eq('id', saved.data!).single();
    expect(data?.configuration).toMatchObject({ tools: ['work_type_review'], actions: ['propose_work_item'] });
  });

  it('refuses a suggestion it does not know, and a list that is not a list', async () => {
    expect((await save({ policy: 'suggest', actions: ['delete_work_type'] })).error?.code).toBe('22023');
    expect((await save({ policy: 'suggest', actions: 'propose_work_item' })).error?.code).toBe('22023');
  });
});
