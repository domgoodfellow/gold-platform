import type { Db } from '@/lib/db/types';
import { fromDatabaseError } from '@/lib/domain/errors';

export type ScheduledTask = 'automation-tick' | 'customer-notifications' | 'integration-sync';

/** How often each runs (`apps/api/vercel.json`), and how late it may be before its silence means something. */
export const SCHEDULED_TASKS: Readonly<Record<ScheduledTask, { label: string; everyMinutes: number; lateAfterMinutes: number }>> = {
  'automation-tick': { label: 'Automation clock', everyMinutes: 15, lateAfterMinutes: 35 },
  'customer-notifications': { label: 'Customer notifications', everyMinutes: 1, lateAfterMinutes: 10 },
  'integration-sync': { label: 'Source synchronization', everyMinutes: 15, lateAfterMinutes: 35 },
};

export type SchedulerHealth = {
  task: ScheduledTask;
  /** `never`: no run has been recorded, which is not evidence that it stopped. */
  state: 'running' | 'failing' | 'late' | 'never';
  lastStartedAt: string | null;
  lastSucceededAt: string | null;
  consecutiveFailures: number;
  counts: Record<string, number>;
};

export function schedulerState(row: { lastStartedAt: string | null; lastOutcome: string | null }, task: ScheduledTask, now: Date): SchedulerHealth['state'] {
  if (!row.lastStartedAt) return 'never';
  if (now.getTime() - new Date(row.lastStartedAt).getTime() > SCHEDULED_TASKS[task].lateAfterMinutes * 60_000) return 'late';
  return row.lastOutcome === 'failed' ? 'failing' : 'running';
}

/** Platform staff with `platform.health` only; nobody else is given a row. */
export async function listSchedulerHealth(db: Db, now = new Date()): Promise<SchedulerHealth[]> {
  const { data, error } = await db.from('scheduled_task_health').select('task, last_started_at, last_succeeded_at, last_outcome, consecutive_failures, last_counts').order('task');
  if (error) throw fromDatabaseError(error, 'platform.scheduler_failed');
  return (data ?? []).map((row) => {
    const task = row.task as ScheduledTask;
    return {
      task,
      state: schedulerState({ lastStartedAt: row.last_started_at, lastOutcome: row.last_outcome }, task, now),
      lastStartedAt: row.last_started_at, lastSucceededAt: row.last_succeeded_at, consecutiveFailures: row.consecutive_failures,
      counts: (row.last_counts ?? {}) as Record<string, number>,
    };
  });
}
