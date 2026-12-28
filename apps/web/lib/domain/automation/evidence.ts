import type { Db } from '@/lib/db/types';
import { fromDatabaseError } from '@/lib/domain/errors';
import { listAutomationRuns, type AutomationRun } from './rules';
import { listMessageDeliveries, type MessageDelivery } from './templates';

export type AutomationRunStep = {
  position: number;
  kind: string;
  /** `queued`: handed to a queue, not yet done. `undone`: it worked, then a later step failed and it was rolled back. */
  outcome: 'done' | 'queued' | 'skipped' | 'failed' | 'undone';
  detail: string | null;
  recordType: 'work_item' | 'message_delivery' | 'tool_call' | null;
  recordId: string | null;
};

export type RunCause =
  | { kind: 'event'; action: string; at: string; actorId: string }
  | { kind: 'reading'; label: string; at: string };

/** One run followed from what started it to what became of it, out of the records each part already keeps. */
export type RunEvidence = {
  run: AutomationRun;
  cause: RunCause | null;
  steps: AutomationRunStep[];
  /** Changes the run made to records, as the activity log has them. */
  changes: { id: string; action: string; at: string; entityId: string }[];
  deliveries: MessageDelivery[];
  /** Results of the connected tools it asked for. */
  toolResults: AutomationRun[];
};

export async function getRunEvidence(db: Db, input: { organizationId: string; runId: string }): Promise<RunEvidence | null> {
  const [run] = await listAutomationRuns(db, { organizationId: input.organizationId, id: input.runId, limit: 1 });
  if (!run) return null;
  const scope = input.organizationId;
  const [link, steps, changes, deliveries, results] = await Promise.all([
    db.from('automation_runs').select('cause_kind, cause_id').eq('organization_id', scope).eq('id', run.id).maybeSingle(),
    db.from('automation_run_steps').select('position, action_kind, outcome, detail, record_type, record_id').eq('organization_id', scope).eq('run_id', run.id).order('position'),
    // A run and what it writes share one transaction, so they carry the same moment.
    db.from('events').select('id, action, occurred_at, entity_id').eq('organization_id', scope).eq('entity_type', 'work_item').contains('payload', { automation_run_id: run.id })
      .eq('occurred_at', run.occurredAt).limit(50),
    listMessageDeliveries(db, { organizationId: scope, runId: run.id }),
    db.from('automation_runs').select('id').eq('organization_id', scope).eq('parent_run_id', run.id),
  ]);
  for (const result of [link, steps, changes, results]) if (result.error) throw fromDatabaseError(result.error, 'automations.evidence_failed');
  const toolResults = (await Promise.all((results.data ?? []).map((row) => listAutomationRuns(db, { organizationId: scope, id: row.id, limit: 1 })))).flat();
  return {
    run,
    cause: await readCause(db, scope, link.data?.cause_kind ?? null, link.data?.cause_id ?? null),
    steps: (steps.data ?? []).map((row) => ({
      position: row.position, kind: row.action_kind, outcome: row.outcome as AutomationRunStep['outcome'], detail: row.detail,
      recordType: row.record_type as AutomationRunStep['recordType'], recordId: row.record_id,
    })),
    changes: (changes.data ?? []).map((row) => ({ id: row.id, action: row.action, at: row.occurred_at, entityId: row.entity_id })),
    deliveries,
    toolResults,
  };
}

async function readCause(db: Db, organizationId: string, kind: string | null, id: string | null): Promise<RunCause | null> {
  if (!kind || !id) return null;
  if (kind === 'event') {
    const { data, error } = await db.from('events').select('action, occurred_at, actor_id').eq('organization_id', organizationId).eq('id', id).maybeSingle();
    if (error) throw fromDatabaseError(error, 'automations.evidence_failed');
    return data ? { kind: 'event', action: data.action, at: data.occurred_at, actorId: data.actor_id } : null;
  }
  const reading = kind === 'asset_reading'
    ? await db.from('asset_readings').select('value, unit, at:read_at').eq('organization_id', organizationId).eq('id', id).maybeSingle()
    : await db.from('external_readings').select('value, unit, at:observed_at').eq('organization_id', organizationId).eq('id', id).maybeSingle();
  if (reading.error) throw fromDatabaseError(reading.error, 'automations.evidence_failed');
  return reading.data ? { kind: 'reading', label: `${reading.data.value} ${reading.data.unit}`, at: reading.data.at } : null;
}
