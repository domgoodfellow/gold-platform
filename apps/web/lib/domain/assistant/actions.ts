import type { Db } from '@/lib/db/types';
import { DomainError } from '@/lib/domain/errors';
import { scheduleWorkItem } from '@/lib/domain/scheduling/schedule';
import { saveCalendarEvent } from '@/lib/domain/calendar/events';
import { classifyContacts, CLASSIFY_LIMIT, countContacts, type ContactDirectoryFilter } from '@/lib/domain/contacts/contacts';
import { classificationLabel, CONTACT_LIFECYCLES, LEAD_TEMPERATURES, type ContactLifecycle, type LeadTemperature } from '@/lib/domain/customers/classification';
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

/** Looks up what the person must see before deciding, once, when the suggestion is recorded. A refusal records the suggestion as one that cannot be carried out. */
export type ActionPreparer = (db: Db, input: { organizationId: string; arguments: Record<string, unknown> }) => Promise<Record<string, unknown>>;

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

/** The most contacts a suggestion may name one by one; more are chosen with a filter. */
const NAMED_CONTACTS = 100;

const invalidContacts = (message: string) => new DomainError(message, 'assistant.action_invalid');

function oneOf<T extends string>(values: Record<string, unknown>, key: string, allowed: readonly T[]): T | undefined {
  const value = values[key];
  if (value === undefined || value === null || value === '') return undefined;
  const found = allowed.find((item) => item === value);
  // Never passed over: a filter that is dropped covers more contacts than the person was told.
  if (!found) throw invalidContacts('That suggestion names contacts in a way this platform cannot read.');
  return found;
}

export type ContactClassification = {
  lifecycle?: ContactLifecycle;
  leadTemperature?: LeadTemperature;
  target: { customerIds: string[] } | { filter: ContactDirectoryFilter };
};

/** What a suggestion about contacts means, or a refusal. The validator, the count, the card and the write all read it here. */
export function readContactClassification(values: Record<string, unknown>): ContactClassification {
  const lifecycle = oneOf(values, 'mark_as', CONTACT_LIFECYCLES);
  const leadTemperature = oneOf(values, 'set_temperature', LEAD_TEMPERATURES);
  if (!lifecycle && !leadTemperature) throw invalidContacts('That suggestion does not say what to mark the contacts.');

  const text = (key: string) => {
    const value = values[key];
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'string' || value.length > 200) throw invalidContacts('That suggestion names contacts in a way this platform cannot read.');
    // Characters the search itself discards are not a condition: alone, they would match everyone.
    return value.replace(/[%_,()\\]/g, ' ').trim() || undefined;
  };
  const filter: ContactDirectoryFilter = {
    search: text('search'), industry: text('industry'), province: text('province'),
    contactType: oneOf(values, 'contact_type', ['person', 'company', 'unspecified'] as const),
    lifecycle: oneOf(values, 'lifecycle', [...CONTACT_LIFECYCLES, 'unclassified'] as const),
    temperature: oneOf(values, 'temperature', LEAD_TEMPERATURES),
    website: oneOf(values, 'website', ['with', 'without'] as const),
    needsReview: values.needs_review === true || undefined,
  };
  const narrowed = Object.values(filter).some((value) => value !== undefined);

  // Small models write a list as text; the ids are read out of it, and anything that is not one refuses the suggestion.
  const raw = values.contact_ids;
  const named = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[\s,'"[\]]+/).filter(Boolean) : [];
  if (named.length > 0) {
    if (!named.every((id): id is string => typeof id === 'string' && ID.test(id))) throw invalidContacts('That suggestion does not name real contacts, so it cannot be carried out.');
    if (named.length > NAMED_CONTACTS) throw invalidContacts(`That suggestion names more than ${NAMED_CONTACTS} contacts one by one.`);
    return { lifecycle, leadTemperature, target: { customerIds: [...new Set(named.map((id) => id.toLowerCase()))] } };
  }
  if (!narrowed && values.everyone !== true) throw invalidContacts('That suggestion does not say which contacts.');
  return { lifecycle, leadTemperature, target: { filter } };
}

const contactsCounted = (count: number) => `${count.toLocaleString('en-CA')} ${count === 1 ? 'contact' : 'contacts'}`;

/**
 * Counts who the suggestion covers, for the person to see before deciding. Written over anything the
 * model put there: `matching` is this platform's number.
 */
const countClassification: ActionPreparer = async (db, input) => {
  const { target } = readContactClassification(input.arguments);
  const matching = await countContacts(db, { organizationId: input.organizationId, target });
  if (matching === 0) throw invalidContacts('No contact matches that.');
  if (matching > CLASSIFY_LIMIT) throw invalidContacts(`That covers ${contactsCounted(matching)}. At most ${CLASSIFY_LIMIT.toLocaleString('en-CA')} can be marked at once.`);
  return { ...input.arguments, matching };
};

const markContacts: ActionExecutor = async (db, input) => {
  const { lifecycle, leadTemperature, target } = readContactClassification(input.arguments);
  // The person approved a number. If a different number matches now, it is not what they approved.
  const matching = await countContacts(db, { organizationId: input.organizationId, target });
  if (matching !== input.arguments.matching) throw new DomainError(`${contactsCounted(matching)} match now, not ${String(input.arguments.matching)}. Ask again.`, 'assistant.contacts_changed');
  await classifyContacts(db, { organizationId: input.organizationId, target, lifecycle, leadTemperature });
};

function describeClassification(values: Record<string, unknown>): string {
  const { lifecycle, leadTemperature, target } = readContactClassification(values);
  const becomes = [lifecycle ? classificationLabel(lifecycle) : '', leadTemperature ? `${classificationLabel(leadTemperature)} temperature` : ''].filter(Boolean).join(', ');
  const who = 'customerIds' in target ? [] : [
    target.filter.search ? `matching “${target.filter.search}”` : '',
    target.filter.contactType ? { person: 'people', company: 'companies', unspecified: 'no type yet' }[target.filter.contactType] : '',
    target.filter.lifecycle ? `now ${classificationLabel(target.filter.lifecycle === 'unclassified' ? null : target.filter.lifecycle)}` : '',
    target.filter.temperature ? `now ${classificationLabel(target.filter.temperature)} temperature` : '',
    target.filter.industry ? `industry “${target.filter.industry}”` : '',
    target.filter.province ? `province “${target.filter.province}”` : '',
    target.filter.website ? `${target.filter.website} a website` : '',
    target.filter.needsReview ? 'needing review' : '',
  ].filter(Boolean);
  const everyone = 'filter' in target && who.length === 0 ? ' Every active contact.' : '';
  return `${contactsCounted(Number(values.matching) || 0)} → ${becomes}.${who.length ? ` ${who.join(', ').replace(/^./, (first) => first.toUpperCase())}.` : ''}${everyone}`;
}

const ACTIONS: Record<string, { validate: ActionValidator; execute: ActionExecutor; prepare?: ActionPreparer; describe?: (values: Record<string, unknown>) => string }> = {
  propose_reschedule: { validate: validateReschedule, execute: rescheduleWorkItem },
  propose_calendar_event: { validate: validateCalendarEvent, execute: createCalendarEvent },
  propose_work_item: { validate: validateWorkItemDraft, execute: reviewOnly },
  propose_contact_classification: { validate: (values) => void readContactClassification(values), execute: markContacts, prepare: countClassification, describe: describeClassification },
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

/** The suggestion as it will be kept, or why it cannot be carried out. Only a suggestion that passed `reasonActionCannotRun` comes here. */
export async function prepareAction(db: Db, organizationId: string, action: { name: string; arguments: Record<string, unknown> }): Promise<{ arguments: Record<string, unknown>; refusal: string | null }> {
  const prepare = ACTIONS[action.name]?.prepare;
  if (!prepare) return { arguments: action.arguments, refusal: null };
  try {
    return { arguments: await prepare(db, { organizationId, arguments: action.arguments }), refusal: null };
  } catch (error) {
    return { arguments: action.arguments, refusal: error instanceof DomainError ? error.message : 'That cannot be carried out.' };
  }
}

/** What approving does, from the arguments alone and never from the model's sentence. Null where the label says enough. */
export function describeAction(name: string, values: Record<string, unknown>): string | null {
  try {
    return ACTIONS[name]?.describe?.(values) ?? null;
  } catch {
    return null;
  }
}

/** Platform vocabulary — describes what the platform would do, not what the business calls anything. The model's own sentence explains why, shown alongside this. */
export const ACTION_LABELS: Record<string, string> = {
  propose_reschedule: 'Move this job',
  propose_calendar_event: 'Add this event',
  propose_work_item: 'Add this Work item',
  propose_contact_classification: 'Mark these contacts',
};
