'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '@/lib/db/server';
import { DomainError } from '@/lib/domain/errors';
import { requireAccessToken } from '@/lib/api/client';
import { wrapUpCall } from '@/lib/api/voice';
import { createCallOutcome } from '@/lib/domain/reception/outcomes';
import { dismissCallFollowUp, linkCallCustomer, recordCall } from '@/lib/domain/reception/calls';
import { setCallingNumber } from '@/lib/domain/reception/telephony';
import { requireOrganization } from '@/lib/route/organization';
import { requireOperatingArea } from '@/lib/route/workspace-configuration';
import { callContact, callTiming, dialerContactCandidates, getCall, listCallPage, type CallContact } from '@/lib/domain/reception/calls';
import { recentCallRows, type RecentCallRow } from '@/features/communications/voice/format';
import { listContacts } from '@/lib/domain/contacts/contacts';
import { contactCallListEntry, listCallListEntries, type CallListEntry } from '@/lib/domain/tasks/call-list';

export async function matchDialerContact(organizationId: string, number: string): Promise<{ state: 'matched'; contact: CallContact } | { state: 'none' | 'ambiguous' | 'unavailable' }> {
  try {
    const { db } = await requireOperatingArea(organizationId, 'calls');
    const matches = await dialerContactCandidates(db, { organizationId, number });
    return matches.length === 1 ? { state: 'matched', contact: matches[0] } : { state: matches.length ? 'ambiguous' : 'none' };
  } catch (error) { if (error instanceof DomainError) return { state: 'unavailable' }; throw error; }
}

/**
 * What the Dialer needs after a call: its recorded status, any outcome already given, and its
 * time in two parts as the carrier's events recorded them (see `callTiming`).
 */
export type EndedCallRecord = { id: string; status: string; note: string; outcome: { id: string; name: string; reached: boolean } | null; ringSeconds: number | null; talkSeconds: number | null };

/** Reads one call of this business as the viewer; null when it is not theirs to see or cannot be read. */
export async function endedCallRecord(organizationId: string, callId: string): Promise<EndedCallRecord | null> {
  try {
    const { db } = await requireOperatingArea(organizationId, 'calls');
    const call = await getCall(db, { organizationId, callId });
    return call ? { id: call.id, status: call.status, note: call.note, outcome: call.outcome, ...callTiming(call) } : null;
  } catch (error) { if (error instanceof DomainError) return null; throw error; }
}

/** How many of a call's contact's recent calls the Dialer shows beside a call. */
const CALL_CONTEXT_RECENT = 3;

/** Who a call is with, and their recent calls. `contact` is null for a call linked to nobody. */
export type CallContactContext = {
  callId: string;
  contact: CallContact | null;
  recentCalls: RecentCallRow[];
  /**
   * The Call task the call is about: the entry it was placed for when it was placed from the call
   * list (a callback attempt included, with or without a contact), otherwise the contact's ordinary
   * call list entry. Never a callback the call was not placed for.
   */
  task?: CallListEntry | null;
};

/**
 * The contact a call is linked to, read from the call itself as the viewer. It does not depend on
 * the call list page the Dialer happens to have loaded, and it never matches by phone number: a
 * call linked to nobody answers nobody. Null when the call cannot be read at all.
 */
export async function callContactContext(organizationId: string, callId: string): Promise<CallContactContext | null> {
  try {
    const { db, organization } = await requireOperatingArea(organizationId, 'calls');
    const [contact, call] = await Promise.all([callContact(db, { organizationId, callId }), getCall(db, { organizationId, callId })]);
    // An attempt at a list entry: that entry, while it is still open, whoever it is for.
    const [attemptOf] = call?.callTaskId ? await listCallListEntries(db, { organizationId, taskIds: [call.callTaskId], limit: 1 }) : [];
    if (!contact) return { callId, contact: null, recentCalls: [], task: attemptOf ?? null };
    const [recent, entry] = await Promise.all([
      listCallPage(db, { organizationId, filter: { customerId: contact.id }, limit: CALL_CONTEXT_RECENT }),
      // Otherwise their ordinary entry, found by the contact (there is at most one), not by what is highlighted.
      attemptOf ? Promise.resolve(null) : contactCallListEntry(db, { organizationId, customerId: contact.id }),
    ]);
    return { callId, contact, recentCalls: recentCallRows(recent.items, organization.timezone), task: attemptOf ?? entry };
  } catch (error) { if (error instanceof DomainError) return null; throw error; }
}

/**
 * The Voice module's writes.
 *
 * **Stage actions moved to `customers/pipeline/actions.ts`.** Naming and moving a pipeline stage
 * are CRM/Sales's own configuration and command, and stayed bundled here only because the
 * `reception` module's history bundled the two Products' screens together — see the Pipeline
 * page's own comment.
 */

export type FormState = { error: string | null };

/** One shape for every action here, because every one of them fails the same way. */
async function attempt(
  organizationId: string,
  path: string,
  run: () => Promise<unknown>,
): Promise<FormState> {
  try {
    await run();
  } catch (error) {
    if (error instanceof DomainError) {
      return { error: error.message };
    }
    throw error;
  }

  revalidatePath(`/organizations/${organizationId}${path}`);
  return { error: null };
}

export async function createOutcomeAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const db = await getDb();
  const organizationId = String(formData.get('organizationId') ?? '');
  await requireOrganization(organizationId);

  return attempt(organizationId, '/calls', () =>
    createCallOutcome(db, {
      organizationId,
      name: String(formData.get('name') ?? ''),
      // An unticked checkbox is absent from the payload rather than false.
      reached: formData.get('reached') !== null,
      position: Number(formData.get('position') ?? 0),
    }),
  );
}

/** Write down a call that happened on somebody's mobile. */
export async function recordCallAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const db = await getDb();
  const organizationId = String(formData.get('organizationId') ?? '');
  await requireOrganization(organizationId);
  const customerId = String(formData.get('customerId') ?? '');
  const direction = String(formData.get('direction') ?? 'outbound');

  return attempt(organizationId, `/crm/contacts/${customerId}`, () =>
    recordCall(db, {
      organizationId,
      customerId,
      // Narrowed by the domain layer's own type and refused by the check constraint behind it;
      // this cast asserts nothing the database does not already enforce.
      direction: direction === 'inbound' ? 'inbound' : 'outbound',
      fromNumber: String(formData.get('fromNumber') ?? ''),
      toNumber: String(formData.get('toNumber') ?? ''),
    }),
  );
}

/**
 * How it went, filled in after the call.
 *
 * Reaches `apps/api/app/domains/communications/voice/wrap_up.py::wrap_up_call` under the
 * operator's own forwarded access token — the FastAPI-authoritative write for this
 * act, replacing what `recordCallOutcome` (formerly in `lib/domain/reception/calls.ts`) used to
 * perform as two separate requests to Postgres.
 */
export async function wrapUpCallAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const db = await getDb();
  const organizationId = String(formData.get('organizationId') ?? '');
  await requireOrganization(organizationId);
  const outcomeId = String(formData.get('outcomeId') ?? '');
  const duration = String(formData.get('durationSeconds') ?? '');

  return attempt(organizationId, '/calls', async () => {
    const token = await requireAccessToken(db);
    await wrapUpCall({
      token,
      organizationId,
      callId: String(formData.get('callId') ?? ''),
      // An empty select means nobody has said yet, which is a real answer and not a validation
      // failure.
      outcomeId: outcomeId === '' ? null : outcomeId,
      note: String(formData.get('note') ?? ''),
      durationSeconds: duration === '' ? null : Number(duration),
    });
  });
}

/**
 * The number this business dials from.
 *
 * `organization.manage` rather than `field.manage`, and decided by the policy rather than here:
 * naming a stage is configuring how a business records work, and the number its customers see
 * when it rings them is the business itself.
 */
export async function setCallingNumberAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const organizationId = String(formData.get('organizationId') ?? '');
  await requireOrganization(organizationId);

  return attempt(organizationId, '/calls', async () => {
    const db = await getDb();
    // An empty field clears it — a business taking its number down rather than a mistake.
    // `set_calling_number` reads it as null, and dialling refuses again.
    await setCallingNumber(db, {
      organizationId,
      number: String(formData.get('number') ?? ''),
    });
  });
}

/** How many contacts one search for linking a call offers; a longer list is narrowed by typing more. */
const LINK_SEARCH_LIMIT = 8;
export type LinkableContact = { id: string; name: string; phone: string | null; email: string | null };

/**
 * Contacts a call could be linked to, searched by the server. Choosing who a call was with is
 * browsing the directory, so it needs `customer.read`; without it the search finds nobody.
 */
export async function findContactsToLink(organizationId: string, search: string): Promise<{ error: string | null; contacts: LinkableContact[] }> {
  try {
    const { db, organization } = await requireOperatingArea(organizationId, 'calls');
    if (!organization.capabilities.includes('customer.read') || !organization.capabilities.includes('call.place')) return { error: null, contacts: [] };
    const found = await listContacts(db, { organizationId, search: search.slice(0, 100), limit: LINK_SEARCH_LIMIT });
    return { error: null, contacts: found.map((contact) => ({ id: contact.id, name: contact.name, phone: contact.phone ?? null, email: contact.email ?? null })) };
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, contacts: [] };
    throw error;
  }
}

/**
 * Contacts already holding the number a call came from, offered before Create and link so a member
 * chooses between linking one and creating another. Matched by the canonical number, never merged;
 * at most two, enough to tell one from several. Browsing the directory, so it needs `customer.read`.
 */
export async function callContactMatches(organizationId: string, callId: string): Promise<{ error: string | null; contacts: LinkableContact[] }> {
  try {
    const { db, organization } = await requireOperatingArea(organizationId, 'calls');
    if (!organization.capabilities.includes('customer.read') || !organization.capabilities.includes('call.place')) return { error: null, contacts: [] };
    const call = await getCall(db, { organizationId, callId });
    if (!call || call.customerId || !call.externalNumber) return { error: null, contacts: [] };
    const found = await dialerContactCandidates(db, { organizationId, number: call.externalNumber });
    return { error: null, contacts: found.map((contact) => ({ id: contact.id, name: contact.name, phone: contact.phone, email: contact.email })) };
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, contacts: [] };
    throw error;
  }
}

/** Say who an unknown caller was, from a control rather than a form. The database refuses a call that already has a contact. */
export async function linkCallContact(organizationId: string, callId: string, customerId: string): Promise<FormState> {
  const db = await getDb();
  await requireOrganization(organizationId);
  const result = await attempt(organizationId, `/calls/${callId}`, () => linkCallCustomer(db, { organizationId, callId, customerId }));
  // The call's callbacks moved with it: the call list, history, Home and the contact read it again.
  if (!result.error) revalidatePath(`/organizations/${organizationId}`, 'layout');
  return result;
}

/** A missed call nobody needs to return: it stops waiting for review. Its status and history are unchanged. */
export async function dismissCallFollowUpAction(organizationId: string, callId: string): Promise<FormState> {
  const { db } = await requireOperatingArea(organizationId, 'calls');
  return attempt(organizationId, `/calls/${callId}`, () => dismissCallFollowUp(db, { organizationId, callId }));
}
