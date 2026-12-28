'use server';
import { revalidatePath } from 'next/cache';
import { requireOrganization } from '@/lib/route/organization';
import { DomainError } from '@/lib/domain/errors';
import {
  addToCallList, assertCallListAccess, assertCallTaskManagement, findCallListCandidates, planCallListAdd, removeFromCallList, reviewCallListAdd,
  type CallListCandidate, type CallListOutcome, type CallListReviewEntry, type CallListTarget, type CallListTaskDraft,
} from '@/lib/application/communications/call-list';
import { listFieldDefinitions, type FieldDefinition } from '@/lib/domain/fields/field-definitions';
import { listMembers } from '@/lib/domain/tenancy/members';
import { exactLocalDateTimeToInstant, localDateTimeToInstant } from '@/lib/domain/scheduling/window';
import { requireOperatingArea } from '@/lib/route/workspace-configuration';
import { CALL_LIST_PAGE_SIZE, callListEntryNumber } from '@/lib/domain/tasks/call-list-views';
import { normalizePhoneNumber } from '@/lib/phone';
import { callListEntriesLeftByHand, callListQuery, loadCallList, nextCallListEntry, type CallListPage, type CallListQuery, type DialerQueueEntry } from '@/lib/application/communications/dialer-queue';
import { callbackContext, listCallListEntries, reassignCallTask, rescheduleCallTask, scheduleCallback, type CallbackContext, type ScheduleCallbackResult } from '@/lib/domain/tasks/call-list';
import { changeTaskStatus } from '@/lib/domain/tasks/tasks';
import { listCallPage } from '@/lib/domain/reception/calls';
import { recentCallRows, type RecentCallRow } from '@/features/communications/voice/format';
import type { Db } from '@/lib/db/types';

export type AddToCallListResult = { error: string | null; added: number; alreadyOnList: number; doNotCall: number; noPhone: number; conflicts: number; outcomes: Record<string, CallListOutcome> };
export type CallListPreview = { error: string | null; matching: number; toAdd: number; alreadyOnList: number; doNotCall: number; noPhone: number };

const NOTHING_ADDED = { added: 0, alreadyOnList: 0, doNotCall: 0, noPhone: 0, conflicts: 0, outcomes: {} };

/** The business's timezone, the present moment in it and its members: what a due date and an owner are chosen from. */
async function taskOptions(db: Db, organization: { id: string; timezone: string }) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: organization.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
  const part = (key: string) => parts.find(part => part.type === key)!.value;
  return { timezone: organization.timezone, dueAt: `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}`,
    members: (await listMembers(db, { organizationId: organization.id })).map(member => ({ id: member.id, name: member.displayName })) };
}

export async function callListTaskOptions(organizationId: string) {
  const { db, organization } = await requireOrganization(organizationId);
  await assertCallListAccess(db, organization);
  return taskOptions(db, organization);
}

/** The same choices for changing a call already on the list: its time and its owner. Needs task permission. */
export async function callTaskEditOptions(organizationId: string) {
  const { db, organization } = await requireOrganization(organizationId);
  await assertCallTaskManagement(db, organization);
  return taskOptions(db, organization);
}

/** Contacts for the Dialer's Add to list, each marked when already on the call list. */
export async function findCallListContacts(organizationId: string, search: string): Promise<{ error: string | null; contacts: CallListCandidate[] }> {
  try {
    const { db, organization } = await requireOrganization(organizationId);
    await assertCallListAccess(db, organization);
    return { error: null, contacts: await findCallListCandidates(db, { organizationId, search }) };
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, contacts: [] };
    throw error;
  }
}

/** The Add to list review: the chosen contacts as they stand now, read again rather than remembered. */
export async function reviewCallListContacts(organizationId: string, customerIds: string[]): Promise<{ error: string | null; entries: CallListReviewEntry[] }> {
  try {
    const { db, organization } = await requireOrganization(organizationId);
    await assertCallListAccess(db, organization);
    return { error: null, entries: await reviewCallListAdd(db, { organizationId, customerIds }) };
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, entries: [] };
    throw error;
  }
}

/**
 * The business's own contact fields, for creating a contact inside Add to list. Offered only to a
 * member who may add contacts; the canonical creation command checks that again when saving.
 */
export async function callListContactFields(organizationId: string): Promise<{ error: string | null; definitions: FieldDefinition[] }> {
  const { db, organization } = await requireOrganization(organizationId);
  if (!organization.capabilities.includes('customer.create')) return { error: 'Your role cannot add contacts.', definitions: [] };
  return { error: null, definitions: await listFieldDefinitions(db, { organizationId, entityType: 'customer' }) };
}

/** What adding would do, before anything is written: how many would be added and why the rest are skipped. */
export async function previewAddToCallList(organizationId: string, target: CallListTarget): Promise<CallListPreview> {
  try {
    const { db, organization } = await requireOrganization(organizationId);
    await assertCallListAccess(db, organization);
    const plan = await planCallListAdd(db, { organizationId, target });
    return { error: null, matching: plan.matching, toAdd: plan.toAdd.length, alreadyOnList: plan.alreadyOnList.length, doNotCall: plan.doNotCall.length, noPhone: plan.noPhone.length };
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, matching: 0, toAdd: 0, alreadyOnList: 0, doNotCall: 0, noPhone: 0 };
    throw error;
  }
}

/** Puts contacts on the call list. Anyone already on it, or with no phone number, is skipped and counted. */
export async function addToCallListAction(organizationId: string, target: CallListTarget, reason: string, details?: CallListTaskDraft): Promise<AddToCallListResult> {
  try {
    const { db, organization } = await requireOrganization(organizationId);
    await assertCallListAccess(db, organization);
    const result = await addToCallList(db, { organizationId, target, reason, ...(details ? { dueAt: localDateTimeToInstant(details.dueAt, organization.timezone), ownerMembershipId: details.ownerMembershipId, notes: details.notes } : {}) });
    revalidatePath(`/organizations/${organizationId}`, 'layout');
    return { error: null, ...result };
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, ...NOTHING_ADDED };
    throw error;
  }
}

/** Takes one entry off the call list by cancelling its open Call task; a callback is cancelled with its reason. Needs `call_list.remove`. */
export async function removeFromCallListAction(organizationId: string, taskId: string, reason?: string): Promise<{ error: string | null }> {
  try {
    const { db, organization } = await requireOrganization(organizationId);
    await removeFromCallList(db, organization, taskId, reason);
    revalidatePath(`/organizations/${organizationId}`, 'layout');
    return { error: null };
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message };
    throw error;
  }
}

const EMPTY_COUNTS = { all: 0, mine: 0, due: 0, overdue: 0, upcoming: 0, callbacks: 0 };
export type CallListLoad = CallListPage & { error: string | null };

/** The call list comes with the Dialer: for someone who may open the Dialer at all. */
async function callListContext(organizationId: string) {
  return requireOperatingArea(organizationId, 'calls');
}

/**
 * One page of the call list for a view and search, with every view's count. A failed read is an
 * error, never an empty list: the Dialer must not claim there is nobody to call.
 */
export async function loadCallListAction(organizationId: string, query: Partial<CallListQuery>, page: { offset?: number; limit?: number; selectedId?: string | null } = {}): Promise<CallListLoad> {
  try {
    const { db } = await callListContext(organizationId);
    return { error: null, ...await loadCallList(db, organizationId, callListQuery(query), { offset: page.offset, limit: page.limit ?? CALL_LIST_PAGE_SIZE, selectedId: page.selectedId }) };
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, items: [], counts: EMPTY_COUNTS, total: 0 };
    throw error;
  }
}

/** Who a calling session moves to next; `passed` are the calls already made this session. */
export async function nextCallListEntryAction(organizationId: string, query: Partial<CallListQuery>, passed: string[]): Promise<{ error: string | null; entry: DialerQueueEntry | null; byHand?: number }> {
  try {
    const { db } = await callListContext(organizationId);
    const asked = callListQuery(query);
    const entry = await nextCallListEntry(db, organizationId, asked, passed);
    // Nobody to prepare: say how many are still there to be chosen by hand.
    return { error: null, entry, byHand: entry ? 0 : await callListEntriesLeftByHand(db, organizationId, asked, passed) };
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, entry: null };
    throw error;
  }
}

export type CallBackChoices = { error: string | null; number: string | null; own: DialerQueueEntry | null; others: DialerQueueEntry[] };

/**
 * What Call back on a call history row may prepare, read on the server: the call's own return
 * number (none for a withheld caller), its own open callback, and otherwise every open call list
 * entry rung on that same number, for the member to choose between. Nothing is placed here.
 */
export async function callBackChoicesAction(organizationId: string, callId: string): Promise<CallBackChoices> {
  const none = { number: null, own: null, others: [] };
  try {
    const { db, organization } = await callListContext(organizationId);
    if (!organization.capabilities.includes('call.place')) return { error: 'Your role cannot place calls.', ...none };
    const context = await callbackContext(db, { organizationId, callId });
    if (!context) return { error: 'This call is no longer here.', ...none };
    const number = context.returnNumber;
    if (!number) return { error: 'There is no number to call back.', ...none };
    const [own] = context.callback?.status === 'open' ? await listCallListEntries(db, { organizationId, taskIds: [context.callback.id], limit: 1 }) : [];
    if (own) return { error: null, number, own, others: [] };
    const listed = await listCallListEntries(db, { organizationId, search: number, limit: CALL_LIST_PAGE_SIZE });
    const others = listed.filter((entry) => {
      const entryNumber = callListEntryNumber(entry);
      return entryNumber !== null && (normalizePhoneNumber(entryNumber) ?? entryNumber) === number;
    });
    return { error: null, number, own: null, others };
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, ...none };
    throw error;
  }
}

/** How many of a listed contact's recent calls the Dialer shows beside them. */
const RECENT_CALLS_PER_CONTACT = 3;

/**
 * One call list entry as it stands now, with the contact's recent calls. `entry` is null when the
 * task is no longer on the list (completed, removed or cancelled by anyone), which is how a stale
 * selection is noticed before it is called.
 */
export async function callListEntryAction(organizationId: string, taskId: string): Promise<{ error: string | null; entry: DialerQueueEntry | null; recentCalls: RecentCallRow[] }> {
  try {
    const { db, organization } = await callListContext(organizationId);
    const [entry] = await listCallListEntries(db, { organizationId, taskIds: [taskId], limit: 1 });
    if (!entry) return { error: null, entry: null, recentCalls: [] };
    // A caller nobody has identified: the calls from the number the callback will ring, never a guess at who they are.
    const filter = entry.customer ? { customerId: entry.customer.id } : entry.origin?.returnNumber ? { search: entry.origin.returnNumber } : null;
    const recent = filter ? await listCallPage(db, { organizationId, filter, limit: RECENT_CALLS_PER_CONTACT }) : { items: [] };
    return { error: null, entry, recentCalls: recentCallRows(recent.items, organization.timezone) };
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, entry: null, recentCalls: [] };
    throw error;
  }
}

async function changeCallTask(organizationId: string, run: (context: Awaited<ReturnType<typeof requireOrganization>>) => Promise<unknown>): Promise<{ error: string | null }> {
  try {
    const context = await requireOrganization(organizationId);
    await assertCallTaskManagement(context.db, context.organization);
    await run(context);
    revalidatePath(`/organizations/${organizationId}`, 'layout');
    return { error: null };
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message };
    throw error;
  }
}

/** Moves a call to another time (given in the business's timezone). The same task; nothing is duplicated. */
export async function rescheduleCallTaskAction(organizationId: string, taskId: string, dueAt: string): Promise<{ error: string | null }> {
  return changeCallTask(organizationId, ({ db, organization }) => {
    const instant = exactLocalDateTimeToInstant(dueAt, organization.timezone);
    if (!instant) throw new DomainError(`That time does not exist in ${organization.timezone}. Choose another.`, 'call_list.due_invalid');
    return rescheduleCallTask(db, { organizationId, taskId, dueAt: instant });
  });
}

/** Gives a call to another member, or to nobody. */
export async function reassignCallTaskAction(organizationId: string, taskId: string, ownerMembershipId: string): Promise<{ error: string | null }> {
  return changeCallTask(organizationId, ({ db }) => reassignCallTask(db, { organizationId, taskId, ownerMembershipId: ownerMembershipId || null }));
}

/** Marks a call task done through the canonical task operation. Hanging up never does this by itself. */
export async function completeCallTaskAction(organizationId: string, taskId: string): Promise<{ error: string | null }> {
  return changeCallTask(organizationId, ({ db }) => changeTaskStatus(db, { organizationId, id: taskId, status: 'completed' }));
}

/** A callback as the form sends it: the time is a wall time in the business's timezone. */
export type ScheduleCallbackDraft = {
  dueAt: string; reason?: string; ownerMembershipId?: string; notes?: string;
  /** The contact's ordinary entry the person was shown and chose to move. */
  moveTaskId?: string;
  /** Another callback for a call whose callback was already closed. */
  afterClosed?: boolean;
};
export type ScheduleCallbackOutcome = { error: string | null; result?: ScheduleCallbackResult['result']; dueAt?: string; context?: CallbackContext | null };

/**
 * Schedules a callback for a call: with or without a contact, never by moving an entry the person
 * did not choose, and never twice for one call. When someone else scheduled this call's callback
 * first, the result is `existing` with that callback as it stands, so it is shown, not overwritten.
 * A time that does not exist in the business's timezone (clocks going forward) is refused.
 */
export async function scheduleCallbackAction(organizationId: string, callId: string, draft: ScheduleCallbackDraft): Promise<ScheduleCallbackOutcome> {
  try {
    const { db, organization } = await requireOrganization(organizationId);
    await assertCallTaskManagement(db, organization);
    const dueAt = exactLocalDateTimeToInstant(draft.dueAt, organization.timezone);
    if (!dueAt) return { error: `That time does not exist in ${organization.timezone}. Choose another.` };
    const scheduled = await scheduleCallback(db, {
      organizationId, callId, dueAt, reason: draft.reason, ownerMembershipId: draft.ownerMembershipId || null, notes: draft.notes,
      moveTaskId: draft.moveTaskId || null, afterClosed: draft.afterClosed ?? false,
    });
    revalidatePath(`/organizations/${organizationId}`, 'layout');
    const context = scheduled.result === 'existing' ? await callbackContext(db, { organizationId, callId }) : null;
    return { error: null, result: scheduled.result, dueAt: context?.callback?.dueAt ?? dueAt, context };
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message };
    throw error;
  }
}

export type CallbackFormContext = { error: string | null; context: CallbackContext | null; options: Awaited<ReturnType<typeof taskOptions>> | null };

/** What the schedule callback form opens with: the call's callback context, the members and the business's timezone. */
export async function callbackContextAction(organizationId: string, callId: string): Promise<CallbackFormContext> {
  try {
    const { db, organization } = await requireOrganization(organizationId);
    await assertCallTaskManagement(db, organization);
    const [context, options] = await Promise.all([callbackContext(db, { organizationId, callId }), taskOptions(db, organization)]);
    if (!context) return { error: 'That call could not be found.', context: null, options: null };
    return { error: null, context, options };
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, context: null, options: null };
    throw error;
  }
}
