import type { Db } from '@/lib/db/types';
import { DomainError } from '@/lib/domain/errors';
import { scheduleWorkItem } from '@/lib/domain/scheduling/schedule';
import { saveCalendarEvent } from '@/lib/domain/calendar/events';
import { WORKSPACES, type WorkspaceKey } from '@/lib/navigation/workspaces';

/**
 * What an intended action may be, and what turns one into a write. The whitelist here is the
 * authority — the other runtime only declares actions a model can name; a name this file doesn't
 * know is a refusal rather than a dispatch, so the two sides can disagree safely with no shared
 * version. Every executor calls a domain function that already exists and adds no capability —
 * the refusal for somebody who may not move a job comes from the policy on `work_items`, the same
 * as if they'd dragged it by hand.
 */

export type ActionExecutor = (
  db: Db,
  input: { organizationId: string; arguments: Record<string, unknown> },
) => Promise<void>;

/** Run twice: once by the executor before it writes, once when recording the run — so a suggestion that could never work never reaches a person as a button that will fail on press. */
export type ActionValidator = (values: Record<string, unknown>) => void;

function requiredText(
  values: Record<string, unknown>,
  key: string,
  label: string,
): string {
  const value = values[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new DomainError(
      `That suggestion is missing ${label}, so it cannot be carried out.`,
      'assistant.action_incomplete',
    );
  }
  return value.trim();
}

function requiredInstant(
  values: Record<string, unknown>,
  key: string,
  label: string,
): string {
  const value = requiredText(values, key, label);
  // An unparseable date is caught here because "that is not a time" is the useful sentence —
  // everything else about when a job may land (overlap, buffer) is the database's to refuse.
  if (Number.isNaN(Date.parse(value))) {
    throw new DomainError(
      `That suggestion's ${label} is not a time this platform can read.`,
      'assistant.action_invalid',
    );
  }
  return value;
}

/** What a uuid looks like. Nothing else can name a row here. */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A weak model sometimes names a job in words rather than by id — this is what keeps that from ever appearing as a button. */
const validateReschedule: ActionValidator = (values) => {
  const workItemId = requiredText(values, 'work_item_id', 'which job');
  if (!ID.test(workItemId)) {
    throw new DomainError(
      'That suggestion does not name a real job, so it cannot be carried out.',
      'assistant.action_unknown_job',
    );
  }

  const starts = requiredInstant(values, 'starts_at', 'start');
  const ends = requiredInstant(values, 'ends_at', 'end');
  if (Date.parse(ends) <= Date.parse(starts)) {
    throw new DomainError(
      'That suggestion ends before it starts, so it cannot be carried out.',
      'assistant.action_backwards',
    );
  }
};

/**
 * Asserts an instant rather than searching for one — not a second `freeWindows`; whether it
 * lands is the exclusion constraint's call, not a check here. Who is on the job is not named:
 * `scheduleWorkItem` leaves the assignments as they are when none are given, so moving something
 * in time can never quietly reassign it — moving and reassigning are two decisions, and only one
 * is here. Every resource already on it is tested against the new time in the same transaction.
 */
const rescheduleWorkItem: ActionExecutor = async (db, input) => {
  validateReschedule(input.arguments);
  const workItemId = requiredText(input.arguments, 'work_item_id', 'which job');

  await scheduleWorkItem(db, {
    workItemId,
    startsAt: requiredInstant(input.arguments, 'starts_at', 'start'),
    endsAt: requiredInstant(input.arguments, 'ends_at', 'end'),
  });
};

const validateCalendarEvent: ActionValidator = (values) => {
  const title = requiredText(values, 'title', 'a title');
  if (title.length > 200) {
    throw new DomainError('That suggestion’s title is too long, so it cannot be carried out.', 'assistant.action_invalid');
  }
  const workspace = requiredText(values, 'workspace', 'a workspace');
  if (!WORKSPACES.some((item) => item.key === workspace)) {
    throw new DomainError('That suggestion does not name a workspace, so it cannot be carried out.', 'assistant.action_invalid');
  }
  const starts = requiredInstant(values, 'starts_at', 'start');
  const ends = requiredInstant(values, 'ends_at', 'end');
  if (Date.parse(ends) <= Date.parse(starts)) {
    throw new DomainError('That suggestion ends before it starts, so it cannot be carried out.', 'assistant.action_backwards');
  }
};

/**
 * The person who presses the button creates the event, with their own permission; the event
 * records that the assistant proposed it (ADR-065). Nobody is assigned: that is a separate decision.
 */
const createCalendarEvent: ActionExecutor = async (db, input) => {
  validateCalendarEvent(input.arguments);
  const notes = input.arguments.notes;
  await saveCalendarEvent(db, {
    organizationId: input.organizationId,
    workspace: requiredText(input.arguments, 'workspace', 'a workspace') as WorkspaceKey,
    title: requiredText(input.arguments, 'title', 'a title'),
    startsAt: requiredInstant(input.arguments, 'starts_at', 'start'),
    endsAt: requiredInstant(input.arguments, 'ends_at', 'end'),
    notes: typeof notes === 'string' ? notes : undefined,
    actingPrincipal: 'assistant',
  });
};

/**
 * A Work item draft: kept as a suggestion only if it names at least one Work type by id. Lengths
 * are not refused here — the person edits the draft before approving, and the approval checks them.
 */
/**
 * The Work types a draft is about. Small models often write a list as text (`"['…', '…']"`), so the
 * IDs are read out of that too; anything else in the text is ignored. The IDs only say which types
 * the draft concerns: the person still chooses where the item is filed, and creation checks it.
 */
export function draftTypeIds(value: unknown): string[] {
  const items = Array.isArray(value) ? value : typeof value === 'string' ? value.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) ?? [] : [];
  return [...new Set(items.filter((id): id is string => typeof id === 'string' && ID.test(id)).map((id) => id.toLowerCase()))];
}

/** A draft's steps: a list, or the same list written as text (JSON, or one step per line). Null when unreadable. */
export function draftStepList(value: unknown): string[] | null {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) return value.every((step) => typeof step === 'string') ? value : null;
  if (typeof value !== 'string') return null;
  for (const candidate of [value, value.replace(/'/g, '"')]) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (Array.isArray(parsed) && parsed.every((step) => typeof step === 'string')) return parsed;
    } catch {
      // Not JSON: fall through to one step per line.
    }
  }
  return value.split('\n').map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter(Boolean);
}

const validateWorkItemDraft: ActionValidator = (values) => {
  requiredText(values, 'title', 'a title');
  requiredText(values, 'completion_criterion', 'what done looks like');
  if (draftTypeIds(values.type_ids).length === 0) {
    throw new DomainError(
      'That suggestion does not name the Work types it is about, so it cannot be carried out.',
      'assistant.action_unknown_type',
    );
  }
  if (draftStepList(values.steps) === null) {
    throw new DomainError('That suggestion’s steps are not readable.', 'assistant.action_invalid');
  }
};

/** Approved from its review (`approveWorkItemDraft`), never by the generic button: the person chooses where it is filed. */
const reviewOnly: ActionExecutor = async () => {
  throw new DomainError('Review the draft and approve it there.', 'assistant.review_required');
};

const ACTIONS: Record<string, { validate: ActionValidator; execute: ActionExecutor }> = {
  propose_reschedule: { validate: validateReschedule, execute: rescheduleWorkItem },
  propose_calendar_event: { validate: validateCalendarEvent, execute: createCalendarEvent },
  propose_work_item: { validate: validateWorkItemDraft, execute: reviewOnly },
};

/** Suggestions a person reviews and edits before approving; the plain Approve button never carries one out. */
export const REVIEWED_ACTIONS = ['propose_work_item'] as const;

/** Null rather than a throw, so the caller can record "this platform cannot do that" as an outcome — an unmatched name is ordinary, not an error. */
export function executorFor(name: string): ActionExecutor | null {
  return ACTIONS[name]?.execute ?? null;
}

/** Returns rather than throws — the caller is deciding what to write down, not refusing a request. */
export function reasonActionCannotRun(
  name: string,
  values: Record<string, unknown>,
): string | null {
  const action = ACTIONS[name];
  if (!action) return 'This platform cannot carry out that kind of suggestion.';

  try {
    action.validate(values);
  } catch (error) {
    return error instanceof DomainError ? error.message : 'That cannot be carried out.';
  }
  return null;
}

/** Platform vocabulary — describes what the platform would do, not what the business calls anything. The model's own sentence explains why, shown alongside this. */
export const ACTION_LABELS: Record<string, string> = {
  propose_reschedule: 'Move this job',
  propose_calendar_event: 'Add this event',
  propose_work_item: 'Add this Work item',
};
