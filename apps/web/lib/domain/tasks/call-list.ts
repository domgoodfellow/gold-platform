import type { Db } from '@/lib/db/types';
import { DomainError, fromDatabaseError } from '@/lib/domain/errors';
import { requireActor } from '@/lib/domain/tenancy/actor';
import { memberDisplayNames } from '@/lib/domain/tenancy/members';
import type { CallContact } from '@/lib/domain/reception/calls';
import type { CrmTask } from './tasks';
import type { CallListCounts, CallListView } from './call-list-views';

/**
 * The Dialer's call list as the database reads it: open Call tasks with the contact each is for.
 * A view and its count come from the same rows (`app.call_list_rows`), so they cannot disagree.
 * The views themselves are named in `call-list-views.ts`.
 */
export { CALL_LIST_VIEWS, isCallListView, type CallListCounts, type CallListView } from './call-list-views';

/** Where one entry stands, as the database computed it when the list was read. */
export type CallListStanding = { mine: boolean; due: boolean; overdue: boolean; callback: boolean };
/**
 * The call a callback follows, as the call records it. `returnNumber` is the only number a callback
 * to a caller nobody has identified can ring: the database derives it from that call, and it is
 * null for a withheld, missing or malformed number.
 */
export type CallbackOrigin = { callId: string; startedAt: string; direction: 'inbound' | 'outbound'; status: string; returnNumber: string | null };
/** A Call task as the call list reads it. A callback to an unidentified caller has no contact. */
export type CallListTask = Omit<CrmTask, 'customerId' | 'customerName'> & { customerId: string | null; customerName: string | null };
export type CallListEntry = { task: CallListTask; customer: CallContact | null; standing: CallListStanding; origin: CallbackOrigin | null };

export type CallListFilter = {
  organizationId: string;
  view?: CallListView;
  search?: string;
  /** Tasks left out of the rows and of every count: those skipped for a calling session. */
  exclude?: readonly string[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Task ids as the database will accept them: well-formed, once each, and a bounded number. */
export function taskIds(ids: readonly string[] | undefined, limit = 500): string[] {
  return [...new Set((ids ?? []).filter(id => typeof id === 'string' && UUID.test(id)))].slice(0, limit);
}

/**
 * The database refuses callback work in a business without the Dialer (`app.dialer_available`),
 * however it is attempted. Said as what it is, never as a role the member lacks.
 */
export function dialerRefusal(error: { code?: string; message?: string } | null | undefined): DomainError | null {
  return error?.code === '42501' && error.message?.startsWith('Callbacks need the Dialer')
    ? new DomainError('Callbacks need the Dialer, which this business does not have.', 'call_list.unavailable')
    : null;
}

function refused(error: { code?: string; message: string }, code: string): DomainError {
  if (error.code === '42501') return new DomainError('Your role cannot see the call list.', 'call_list.forbidden');
  return fromDatabaseError(error, code);
}

/**
 * One page of a view, earliest due first. `taskIds` narrows to named tasks (reading a selection
 * again, whatever view it was chosen in); `callableOnly` leaves out contacts with no phone number.
 */
export async function listCallListEntries(db: Db, input: CallListFilter & { limit?: number; offset?: number; taskIds?: readonly string[]; callableOnly?: boolean }): Promise<CallListEntry[]> {
  const { data, error } = await db.rpc('call_list_page', {
    p_organization_id: input.organizationId,
    p_view: input.view ?? 'all',
    p_search: input.search?.trim() || undefined,
    p_exclude: taskIds(input.exclude),
    p_limit: input.limit ?? 25,
    p_offset: input.offset ?? 0,
    p_task_ids: input.taskIds ? taskIds(input.taskIds) : undefined,
    p_callable_only: input.callableOnly ?? false,
  });
  if (error) throw refused(error, 'call_list.read_failed');
  const rows = data ?? [];
  const names = rows.some(row => row.owner_membership_id) ? await memberDisplayNames(db, input.organizationId) : new Map<string, string>();
  // The generated row type cannot say which columns a function leaves null; a callback with no
  // contact has no contact columns, and an ordinary entry has no originating call.
  return rows.map(row => ({
    task: {
      id: row.id, customerId: row.customer_id ?? null, customerName: row.contact_name ?? null, opportunityId: row.opportunity_id, opportunityTitle: row.opportunity_title,
      kind: 'call', title: row.title, notes: row.notes, dueAt: row.due_at, ownerMembershipId: row.owner_membership_id,
      ownerName: row.owner_membership_id ? names.get(row.owner_membership_id) ?? 'Member' : null,
      status: 'open', completedAt: null, createdAt: row.created_at,
    },
    customer: row.customer_id ? {
      id: row.customer_id, name: row.contact_name, email: row.contact_email, phone: row.contact_phone, archived: row.contact_archived,
      contactType: row.contact_type as CallContact['contactType'], companyId: row.company_id, companyName: row.company_name, title: row.contact_title,
    } : null,
    standing: { mine: row.is_mine, due: row.is_due, overdue: row.is_overdue, callback: row.callback_of_call_id !== null },
    origin: row.callback_of_call_id ? {
      callId: row.callback_of_call_id, startedAt: row.origin_started_at, direction: row.origin_direction as CallbackOrigin['direction'],
      status: row.origin_status, returnNumber: row.return_number ?? null,
    } : null,
  }));
}

/**
 * A contact's ordinary call list entry (the Call task that is not a callback; a contact has at most
 * one), as the call list shows it, or null when they have none.
 */
export async function contactCallListEntry(db: Db, input: { organizationId: string; customerId: string }): Promise<CallListEntry | null> {
  const { data, error } = await db.from('crm_tasks').select('id').eq('organization_id', input.organizationId).eq('customer_id', input.customerId)
    .eq('status', 'open').eq('kind', 'call').is('callback_of_call_id', null).limit(1);
  if (error) throw fromDatabaseError(error, 'call_list.read_failed');
  if (!data[0]) return null;
  const [entry] = await listCallListEntries(db, { organizationId: input.organizationId, taskIds: [data[0].id], limit: 1 });
  return entry ?? null;
}

/** How many calls each view holds for this search, with the same tasks left out. */
export async function callListCounts(db: Db, input: Omit<CallListFilter, 'view'>): Promise<CallListCounts> {
  const { data, error } = await db.rpc('call_list_counts', {
    p_organization_id: input.organizationId,
    p_search: input.search?.trim() || undefined,
    p_exclude: taskIds(input.exclude),
  });
  if (error) throw refused(error, 'call_list.count_failed');
  const row = (data ?? [])[0];
  return { all: Number(row?.all_calls ?? 0), mine: Number(row?.mine ?? 0), due: Number(row?.due ?? 0), overdue: Number(row?.overdue ?? 0), upcoming: Number(row?.upcoming ?? 0), callbacks: Number(row?.callbacks ?? 0) };
}

const GONE = 'This contact is no longer on the call list.';

async function changeOpenCallTask(db: Db, input: { organizationId: string; taskId: string }, change: { due_at: string } | { owner_membership_id: string | null }): Promise<void> {
  await requireActor(db);
  const { data, error } = await db.from('crm_tasks').update(change)
    .eq('organization_id', input.organizationId).eq('id', input.taskId).eq('status', 'open').eq('kind', 'call').select('id');
  if (error) throw dialerRefusal(error) ?? fromDatabaseError(error, 'call_list.change_failed');
  // Row security hides the task from a member who may not manage tasks, so nothing changes for them either.
  if (!data.length) throw new DomainError(GONE, 'call_list.not_listed');
}

/** Moves one open Call task to another time. The same task: nothing is created or cancelled. */
export async function rescheduleCallTask(db: Db, input: { organizationId: string; taskId: string; dueAt: string }): Promise<void> {
  if (!Number.isFinite(Date.parse(input.dueAt))) throw new DomainError('Enter a valid date and time.', 'call_list.due_invalid');
  await changeOpenCallTask(db, input, { due_at: new Date(input.dueAt).toISOString() });
}

/** Gives one open Call task to another member, or to nobody. */
export async function reassignCallTask(db: Db, input: { organizationId: string; taskId: string; ownerMembershipId: string | null }): Promise<void> {
  await changeOpenCallTask(db, input, { owner_membership_id: input.ownerMembershipId || null });
}

export type ScheduleCallbackInput = {
  organizationId: string; callId: string; dueAt: string; reason?: string; ownerMembershipId?: string | null; notes?: string;
  /** The contact's ordinary entry the person was shown and chose to move into this callback. */
  moveTaskId?: string | null;
  /** Schedules another callback for a call whose callback was already completed or cancelled. */
  afterClosed?: boolean;
};
/** `existing`: the call already had an open callback, returned unchanged. */
export type ScheduleCallbackResult = { taskId: string; result: 'scheduled' | 'moved' | 'existing' };

/**
 * Schedules a callback for a call, with or without a contact. Never moves an entry it was not told
 * to, never creates a second open callback for the same call, and never reopens a closed one unless
 * `afterClosed` says so. The number it will ring is the call's own, never one given here.
 */
export async function scheduleCallback(db: Db, input: ScheduleCallbackInput): Promise<ScheduleCallbackResult> {
  await requireActor(db);
  if (!Number.isFinite(Date.parse(input.dueAt))) throw new DomainError('Enter when to call back.', 'call_list.due_invalid');
  const { data, error } = await db.rpc('schedule_callback', {
    p_organization_id: input.organizationId, p_call_id: input.callId, p_due_at: new Date(input.dueAt).toISOString(),
    p_reason: input.reason?.trim() || undefined,
    p_owner_membership_id: input.ownerMembershipId || undefined,
    p_notes: input.notes?.trim() || undefined,
    p_move_task_id: input.moveTaskId || undefined,
    p_after_closed: input.afterClosed ?? false,
  });
  if (!error) {
    const row = (data ?? [])[0];
    if (!row) throw new DomainError('The callback could not be scheduled.', 'call_list.callback_failed');
    return { taskId: row.task_id, result: row.result as ScheduleCallbackResult['result'] };
  }
  throw dialerRefusal(error) ?? (error.code === '42501' ? new DomainError('Your role cannot schedule callbacks.', 'call_list.callback_forbidden')
    : error.code === 'P0002' ? new DomainError('That call could not be found.', 'call_list.call_missing')
    : fromDatabaseError(error, 'call_list.callback_failed'));
}

/** A call's callback, open or the latest closed one. */
export type CallbackRecord = {
  id: string; title: string; notes: string | null; dueAt: string; status: 'open' | 'completed' | 'cancelled';
  ownerMembershipId: string | null; ownerName: string | null; cancelReason: string | null; completedAt: string | null;
};
/**
 * What scheduling a callback for a call would meet, read before anything is written: who called
 * as the call records them, the call's own callback, and the contact's ordinary call list entry,
 * so an existing commitment is shown before anything is moved.
 */
export type CallbackContext = {
  callId: string; direction: 'inbound' | 'outbound'; status: string; startedAt: string;
  externalNumber: string | null; returnNumber: string | null;
  contact: { id: string; name: string; archived: boolean } | null;
  callback: CallbackRecord | null;
  entry: { id: string; title: string; dueAt: string; ownerMembershipId: string | null; ownerName: string | null } | null;
  attempts: number;
  dismissedAt: string | null;
};

type ContextRow = {
  call_id: string; direction: string; status: string; started_at: string; external_number: string | null; return_number: string | null;
  contact: { id: string; name: string; archived: boolean } | null;
  callback: { id: string; title: string; notes: string | null; due_at: string; status: string; owner_membership_id: string | null; cancel_reason: string | null; completed_at: string | null } | null;
  entry: { id: string; title: string; due_at: string; owner_membership_id: string | null } | null;
  attempts: number; dismissed_at: string | null;
};

export async function callbackContext(db: Db, input: { organizationId: string; callId: string }): Promise<CallbackContext | null> {
  const { data, error } = await db.rpc('callback_context', { p_organization_id: input.organizationId, p_call_id: input.callId });
  if (error) {
    if (error.code === 'P0002') return null;
    throw refused(error, 'call_list.callback_context_failed');
  }
  const row = data as unknown as ContextRow | null;
  if (!row) return null;
  const owners = [row.callback?.owner_membership_id, row.entry?.owner_membership_id].filter(Boolean);
  const names = owners.length ? await memberDisplayNames(db, input.organizationId) : new Map<string, string>();
  const owner = (id: string | null | undefined) => (id ? names.get(id) ?? 'Member' : null);
  return {
    callId: row.call_id, direction: row.direction as CallbackContext['direction'], status: row.status, startedAt: row.started_at,
    externalNumber: row.external_number, returnNumber: row.return_number, contact: row.contact,
    callback: row.callback ? {
      id: row.callback.id, title: row.callback.title, notes: row.callback.notes, dueAt: row.callback.due_at,
      status: row.callback.status as CallbackRecord['status'], ownerMembershipId: row.callback.owner_membership_id,
      ownerName: owner(row.callback.owner_membership_id), cancelReason: row.callback.cancel_reason, completedAt: row.callback.completed_at,
    } : null,
    entry: row.entry ? { id: row.entry.id, title: row.entry.title, dueAt: row.entry.due_at, ownerMembershipId: row.entry.owner_membership_id, ownerName: owner(row.entry.owner_membership_id) } : null,
    attempts: Number(row.attempts ?? 0),
    dismissedAt: row.dismissed_at,
  };
}
