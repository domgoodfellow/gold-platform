import type { Db } from '@/lib/db/types';
import { DomainError, fromDatabaseError } from '@/lib/domain/errors';
import { resolveCustom } from '@/lib/domain/fields/field-definitions';
import { requireActor } from '@/lib/domain/tenancy/actor';
import { listWorkItemTypes } from '@/lib/domain/work-items/types';
import { listWorkItemStatuses } from '@/lib/domain/work-items/statuses';

/**
 * The Agent's Work types review and the one Work item it may draft.
 *
 * The evidence is read again, live, under the viewer's own session: an Agent run records which
 * tools ran and how many rows came back, never the rows, so what the drawer shows beside an answer
 * is the same read the Agent made (`work_type_review`), as it stands now.
 */

export type SimilarWorkType = { id: string; name: string; signal: string };

export type WorkTypeEvidence = {
  id: string;
  name: string;
  archived: boolean;
  schedulable: boolean;
  publiclyBookable: boolean;
  stages: number;
  workItems: number;
  openWorkItems: number;
  lastWorkItemAt: string | null;
  catalogItems: number;
  workflowActions: number;
  workflowRules: number;
  resourceRequirements: number;
  checklistTemplateSteps: number;
  nameSuggestsTest: boolean;
  similar: SimilarWorkType[];
};

function similarFrom(value: unknown): SimilarWorkType[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const row = item as Record<string, unknown>;
    return typeof row.work_type_id === 'string' && typeof row.name === 'string'
      ? [{ id: row.work_type_id, name: row.name, signal: typeof row.signal === 'string' ? row.signal : '' }]
      : [];
  });
}

export async function reviewWorkTypes(db: Db, organizationId: string): Promise<WorkTypeEvidence[]> {
  const { data, error } = await db.rpc('work_type_review', { p_organization_id: organizationId });
  if (error) throw fromDatabaseError(error, 'assistant.work_types_failed');
  return (data ?? []).map((row) => ({
    id: row.work_type_id,
    name: row.name,
    archived: row.archived,
    schedulable: row.schedulable,
    publiclyBookable: row.publicly_bookable,
    stages: row.stages,
    workItems: row.work_items,
    openWorkItems: row.open_work_items,
    lastWorkItemAt: row.last_work_item_created_at,
    catalogItems: row.catalog_items,
    workflowActions: row.workflow_actions,
    workflowRules: row.workflow_rules_naming_it,
    resourceRequirements: row.resource_requirements,
    checklistTemplateSteps: row.checklist_template_steps,
    nameSuggestsTest: row.name_suggests_test,
    similar: similarFrom(row.similar_types),
  }));
}

/** Where a draft can be filed: each active type that has a stage, with its stages in order. */
export type WorkDraftTarget = { typeId: string; typeName: string; stages: { id: string; name: string }[] };

export async function listWorkDraftTargets(db: Db, organizationId: string): Promise<WorkDraftTarget[]> {
  const types = await listWorkItemTypes(db, { organizationId });
  const stages = await Promise.all(types.map((type) => listWorkItemStatuses(db, { organizationId, typeId: type.id })));
  return types
    .map((type, index) => ({ typeId: type.id, typeName: type.name, stages: stages[index].map((stage) => ({ id: stage.id, name: stage.name })) }))
    .filter((target) => target.stages.length > 0);
}

export const DRAFT_TITLE_MAX = 300;
export const DRAFT_STEP_MAX = 200;
export const DRAFT_STEPS_MAX = 12;
export const DONE_WHEN_PREFIX = 'Done when: ';

/** The steps a draft is saved with: the person's own lines, then what done looks like. */
export function draftSteps(steps: string[], doneWhen: string): string[] {
  const lines = steps.map((step) => step.trim()).filter(Boolean);
  const criterion = doneWhen.trim();
  return criterion ? [...lines, `${DONE_WHEN_PREFIX}${criterion}`] : lines;
}

/** Checked here for words a person can act on, and again by `approve_agent_work_item`. */
export function checkWorkDraft(input: { title: string; statusId: string; steps: string[] }): void {
  const title = input.title.trim();
  if (!title) throw new DomainError('A Work item needs a title.', 'work_items.title_required');
  if (title.length > DRAFT_TITLE_MAX) throw new DomainError(`That title is longer than ${DRAFT_TITLE_MAX} characters.`, 'work_items.title_too_long');
  if (!input.statusId) throw new DomainError('Choose the Work type and stage to file it under.', 'work_items.status_required');
  if (input.steps.length > DRAFT_STEPS_MAX) throw new DomainError(`A draft can carry at most ${DRAFT_STEPS_MAX} steps.`, 'assistant.draft_too_many_steps');
  const long = input.steps.find((step) => step.length > DRAFT_STEP_MAX);
  if (long) throw new DomainError(`Each step can be at most ${DRAFT_STEP_MAX} characters; shorten “${long.slice(0, 40)}…”.`, 'assistant.draft_step_too_long');
}

/**
 * Approve one Work item draft: exactly one Work item, created through the ordinary Work functions
 * under the approver's own permission. A second press or a retry returns the item the first made.
 * A refusal writes nothing and leaves the draft waiting, so the person can correct it or cancel.
 */
export async function approveWorkItemDraft(
  db: Db,
  input: { organizationId: string; runId: string; title: string; statusId: string; steps: string[] },
): Promise<string> {
  await requireActor(db);
  checkWorkDraft(input);
  // Defaults and required custom fields apply exactly as on the New work form.
  const custom = await resolveCustom(db, { organizationId: input.organizationId, entityType: 'work_item', custom: {} });
  const { data, error } = await db.rpc('approve_agent_work_item', {
    p_run_id: input.runId,
    p_title: input.title.trim(),
    p_status_id: input.statusId,
    p_steps: input.steps,
    p_custom: custom,
  });
  if (error) {
    if (error.code === '42501') throw new DomainError('Your role cannot add Work items, so this draft cannot be approved.', 'work_items.forbidden');
    if (error.code === '23503') throw new DomainError('That Work type or stage is not available here.', 'work_items.reference_not_found');
    if (error.code === '55000') throw new DomainError('That has already been decided.', 'assistant.action_decided');
    if (error.code === 'P0002') throw new DomainError('No such suggestion.', 'assistant.run_not_found');
    if (error.code === '22023') throw new DomainError(error.message, 'assistant.draft_invalid');
    if (error.code === '23514') throw fromDatabaseError(error, 'work_items.custom_invalid');
    throw fromDatabaseError(error, 'assistant.draft_approve_failed');
  }
  return data;
}
