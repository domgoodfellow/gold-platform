import type { Db } from '@/lib/db/types';
import { DomainError, fromDatabaseError } from '@/lib/domain/errors';

/**
 * A business's numbers, as identities it operates — not as carrier resources.
 *
 * **Two questions, two owners.** Whether the carrier knows a number, and in what state, is provider
 * provisioning (`lib/domain/providers/`). What a business uses a ready number *for*, who dials from
 * it and whether it takes calls or texts is this file, and it is the only thing the Numbers screen
 * lets a tenant change. Nothing here writes where a number came from, which resource stands behind
 * it, or whether it exists.
 */

/**
 * Who this identity belongs to, not who dialled it (the telephony-identity design, restated for the number itself).
 * `provisioned`: GildOps created it at the carrier and holds the provider resource behind it.
 * `external`: a number this business already owned, taken as an outbound caller id where the
 * carrier's own rules permit — GildOps controls no inbound traffic on it. `browser`: an internal
 * calling endpoint, never presented as a public number. `sip`: reserved vocabulary with no writer
 * and no behaviour; nothing in the product offers it.
 */
export type PhoneNumberOrigin = 'provisioned' | 'external' | 'browser' | 'sip';

/** What a number is for, in the few words the platform has to understand. The business's own word is the label. */
export const NUMBER_PURPOSES = ['general', 'main', 'reception', 'sales', 'support'] as const;
export type NumberPurpose = (typeof NUMBER_PURPOSES)[number];

/**
 * The kinds of outbound call a number may place: `callback` returns a call or works a callback,
 * `service` calls an existing customer, `sales` is everything else. Separate from the purpose (what
 * the business calls the number), the channel switches, readiness and a restriction. Which kind a
 * call is, is decided by the server from the records (`app.outbound_call_use`), never by the caller.
 */
export const OUTBOUND_USES = ['callback', 'service', 'sales'] as const;
export type OutboundUse = (typeof OUTBOUND_USES)[number];

/** What the business is recommended to allow for each purpose; a general number has no recommendation for sales. */
export function recommendedOutboundUses(purpose: NumberPurpose): OutboundUse[] {
  return purpose === 'sales' ? ['callback', 'service', 'sales'] : ['callback', 'service'];
}

/** Derived on every read from the provider's state; never stored (see `phone_number_readiness`). */
export type NumberReadiness = 'ready' | 'setup_required' | 'degraded' | 'unavailable';

export type PhoneNumber = {
  id: string;
  e164: string;
  label: string | null;
  lifecycle: 'active' | 'inactive' | 'quarantined';
  purpose: NumberPurpose;
  voiceInboundEnabled: boolean;
  voiceOutboundEnabled: boolean;
  smsInboundEnabled: boolean;
  smsOutboundEnabled: boolean;
  /** Anyone in the business who may place calls may dial from it. */
  outboundShared: boolean;
  /** The kinds of outbound call it may place. */
  outboundUses: OutboundUse[];
  /** Whether the business set the uses itself, rather than taking the purpose's recommendation. */
  outboundUsesReviewed: boolean;
  /** Set while the business has stopped outbound calls from it, with why. */
  outboundRestriction: { reason: string; since: string } | null;
  readiness: NumberReadiness;
  origin: PhoneNumberOrigin;
  createdBy: string | null;
};

/** A general number whose uses nobody has decided: it places no sales calls until someone does. */
export function usesUndecided(number: Pick<PhoneNumber, 'purpose' | 'outboundUsesReviewed'>): boolean {
  return number.purpose === 'general' && !number.outboundUsesReviewed;
}

const NUMBER_COLUMNS =
  'id, e164, label, lifecycle, purpose, voice_inbound_enabled, voice_outbound_enabled, sms_inbound_enabled, sms_outbound_enabled, outbound_shared, outbound_uses, outbound_uses_reviewed, outbound_restriction_reason, outbound_restricted_at, origin, created_by';

type NumberRow = {
  id: string;
  e164: string;
  label: string | null;
  lifecycle: string;
  purpose: string;
  voice_inbound_enabled: boolean;
  voice_outbound_enabled: boolean;
  sms_inbound_enabled: boolean;
  sms_outbound_enabled: boolean;
  outbound_shared: boolean;
  outbound_uses: string[];
  outbound_uses_reviewed: boolean;
  outbound_restriction_reason: string | null;
  outbound_restricted_at: string | null;
  origin: string;
  created_by: string | null;
};

function toPhoneNumber(row: NumberRow, readiness: NumberReadiness): PhoneNumber {
  return {
    id: row.id,
    e164: row.e164,
    label: row.label,
    lifecycle: row.lifecycle as PhoneNumber['lifecycle'],
    purpose: row.purpose as NumberPurpose,
    voiceInboundEnabled: row.voice_inbound_enabled,
    voiceOutboundEnabled: row.voice_outbound_enabled,
    smsInboundEnabled: row.sms_inbound_enabled,
    smsOutboundEnabled: row.sms_outbound_enabled,
    outboundShared: row.outbound_shared,
    outboundUses: row.outbound_uses.filter((use): use is OutboundUse => (OUTBOUND_USES as readonly string[]).includes(use)),
    outboundUsesReviewed: row.outbound_uses_reviewed,
    outboundRestriction: row.outbound_restriction_reason && row.outbound_restricted_at
      ? { reason: row.outbound_restriction_reason, since: row.outbound_restricted_at }
      : null,
    readiness,
    origin: row.origin as PhoneNumberOrigin,
    createdBy: row.created_by,
  };
}

async function readinessByNumber(db: Db, organizationId: string): Promise<Map<string, NumberReadiness>> {
  const { data, error } = await db
    .from('phone_number_readiness')
    .select('phone_number_id, readiness')
    .eq('organization_id', organizationId);
  if (error) throw fromDatabaseError(error, 'numbers.readiness_failed');
  return new Map((data ?? []).map((row) => [row.phone_number_id as string, row.readiness as NumberReadiness]));
}

export async function listPhoneNumbers(db: Db, input: { organizationId: string }): Promise<PhoneNumber[]> {
  const [{ data, error }, readiness] = await Promise.all([
    db.from('phone_numbers').select(NUMBER_COLUMNS).eq('organization_id', input.organizationId).order('e164'),
    readinessByNumber(db, input.organizationId),
  ]);
  if (error) throw fromDatabaseError(error, 'numbers.list_failed');
  return (data ?? []).map((row) => toPhoneNumber(row, readiness.get(row.id) ?? 'unavailable'));
}

/** One number, or null if it does not exist in this organization — the honest absence, not a thrown error. */
export async function getPhoneNumber(
  db: Db,
  input: { organizationId: string; phoneNumberId: string },
): Promise<PhoneNumber | null> {
  const [{ data, error }, readiness] = await Promise.all([
    db
      .from('phone_numbers')
      .select(NUMBER_COLUMNS)
      .eq('organization_id', input.organizationId)
      .eq('id', input.phoneNumberId)
      .maybeSingle(),
    readinessByNumber(db, input.organizationId),
  ]);
  if (error) throw fromDatabaseError(error, 'numbers.read_failed');
  return data ? toPhoneNumber(data, readiness.get(data.id) ?? 'unavailable') : null;
}

/**
 * What a business says about how it uses a number. The label is its own word; the purpose is one of
 * a few; each capability is a separate yes or no for each channel. A number the business does not
 * hold at the carrier cannot be told to take inbound traffic, and the database says so.
 */
export async function configurePhoneNumber(
  db: Db,
  input: {
    organizationId: string;
    phoneNumberId: string;
    label: string;
    purpose: NumberPurpose;
    voiceInbound: boolean;
    voiceOutbound: boolean;
    smsInbound: boolean;
    smsOutbound: boolean;
    /**
     * The kinds of outbound call it may place. Left out, the uses stay as they are, or take the new
     * purpose's recommendation when the purpose changes.
     */
    outboundUses?: OutboundUse[];
  },
): Promise<void> {
  if (!NUMBER_PURPOSES.includes(input.purpose)) {
    throw new DomainError('That is not something a number can be used for.', 'numbers.purpose_invalid');
  }
  if (input.outboundUses?.some((use) => !OUTBOUND_USES.includes(use))) {
    throw new DomainError('That is not a kind of call a number can be used for.', 'numbers.use_invalid');
  }
  const { error } = await db.rpc('configure_phone_number', {
    p_organization_id: input.organizationId,
    p_phone_number_id: input.phoneNumberId,
    p_label: input.label,
    p_purpose: input.purpose,
    p_voice_inbound: input.voiceInbound,
    p_voice_outbound: input.voiceOutbound,
    p_sms_inbound: input.smsInbound,
    p_sms_outbound: input.smsOutbound,
    ...(input.outboundUses ? { p_outbound_uses: input.outboundUses } : {}),
  });
  if (error) {
    throw new DomainError(
      error.code === '42501' ? 'Your role cannot change how this number is used.' : error.message,
      'numbers.configure_failed',
    );
  }
}

export async function assignPhoneNumber(
  db: Db,
  input: { organizationId: string; phoneNumberId: string; memberId?: string; resourceId?: string; isDefault?: boolean },
): Promise<string> {
  const { data, error } = await db.rpc('assign_phone_number', {
    p_organization_id: input.organizationId,
    p_phone_number_id: input.phoneNumberId,
    p_member_id: input.memberId,
    p_resource_id: input.resourceId,
    p_default: input.isDefault ?? false,
  });
  if (error) {
    if (error.code === '23514' && error.details === 'membership_not_eligible') {
      throw new DomainError('Numbers go to active members whose role can place calls.', 'numbers.member_not_eligible');
    }
    throw new DomainError(
      error.code === '42501' ? 'Your role cannot assign numbers.' : error.message,
      'numbers.assign_failed',
    );
  }
  return data as string;
}

export async function releasePhoneNumberAssignment(
  db: Db,
  input: { organizationId: string; assignmentId: string },
): Promise<void> {
  const { error } = await db.rpc('release_phone_number_assignment', {
    p_organization_id: input.organizationId,
    p_assignment_id: input.assignmentId,
  });
  if (error) {
    throw new DomainError(
      error.code === '42501' ? 'Your role cannot release numbers.' : error.message,
      'numbers.release_failed',
    );
  }
}

/**
 * Share a number, or stop sharing it. A shared number may be dialed from by anyone in the business
 * who may place calls; it is a fact about the number, apart from any one member's assignment.
 */
export async function setOutboundSharing(
  db: Db,
  input: { organizationId: string; phoneNumberId: string; shared: boolean },
): Promise<void> {
  const { error } = await db.rpc('set_phone_number_outbound_sharing', {
    p_organization_id: input.organizationId,
    p_phone_number_id: input.phoneNumberId,
    p_shared: input.shared,
  });
  if (error) {
    throw new DomainError(
      error.code === '42501' ? 'Your role cannot change who may call from this number.' : error.message,
      'numbers.sharing_failed',
    );
  }
}

/**
 * Stop outbound calls from a number, with why, or lift that with a blank reason. Inbound calls and
 * calls already in progress carry on.
 */
export async function setOutboundRestriction(
  db: Db,
  input: { organizationId: string; phoneNumberId: string; reason: string | null },
): Promise<void> {
  const { error } = await db.rpc('set_phone_number_outbound_restriction', {
    p_organization_id: input.organizationId,
    p_phone_number_id: input.phoneNumberId,
    p_reason: input.reason ?? '',
  });
  if (error) {
    throw new DomainError(
      error.code === '42501' ? 'Your role cannot pause outbound calls on this number.' : error.message,
      'numbers.restriction_failed',
    );
  }
}

/**
 * Why a person may dial from a number, in the order the resolver prefers them: the number the call
 * being returned used, the number they chose as theirs, their default, another number assigned to
 * them, the business's default number, then a number the business shares.
 */
export type OutboundNumberSource = 'original' | 'preference' | 'member_default' | 'member' | 'organization_default' | 'shared';

export type OutboundNumber = { phoneNumberId: string; e164: string; source: OutboundNumberSource; outboundUse: OutboundUse | null };

/** Why a number this person holds cannot be used for this call. */
export type OutboundRefusal = 'restricted' | 'use_not_permitted';

/**
 * One number this person may dial from. `automatic` marks the one a call uses when none is named.
 * A number they hold that cannot be used for this call is still listed, with `refusal`, so the
 * screen can say why rather than leave it out.
 */
export type OutboundNumberOption = Omit<OutboundNumber, 'outboundUse'> & {
  label: string | null;
  purpose: NumberPurpose;
  automatic: boolean;
  eligible: boolean;
  refusal: OutboundRefusal | null;
  restrictionReason: string | null;
};

/** Who is being called, when it is known: the server decides from it what kind of call this is. */
export type OutboundDestination = { toNumber?: string | null; callTaskId?: string | null };

const destinationArguments = (destination: OutboundDestination) => ({
  ...(destination.toNumber ? { p_to_number: destination.toNumber } : {}),
  ...(destination.toNumber && destination.callTaskId ? { p_call_task_id: destination.callTaskId } : {}),
});

/**
 * Every number this person may dial from, in the resolver's order, eligible ones first. It reads
 * the same candidates `resolveOutboundNumber` does, so an eligible number listed here is not refused
 * when a call names it, and nothing a call would accept is missing. With a destination, the kind of
 * call is the server's own reading of the records, returned as `outboundUse`.
 */
export async function listOutboundNumberOptions(
  db: Db,
  input: { organizationId: string } & OutboundDestination,
): Promise<{ options: OutboundNumberOption[]; outboundUse: OutboundUse | null }> {
  const { data, error } = await db.rpc('outbound_number_options', { p_organization_id: input.organizationId, ...destinationArguments(input) });
  if (error) throw fromDatabaseError(error, 'numbers.options_failed');
  const rows = data ?? [];
  return {
    outboundUse: (rows[0]?.outbound_use as OutboundUse | null | undefined) ?? null,
    options: rows.map((row) => ({
      phoneNumberId: row.phone_number_id,
      e164: row.e164,
      label: row.label,
      purpose: row.purpose as NumberPurpose,
      source: row.source as OutboundNumberSource,
      automatic: row.automatic,
      eligible: row.eligible,
      refusal: (row.refusal as OutboundRefusal | null) ?? null,
      restrictionReason: row.restriction_reason ?? null,
    })),
  };
}

/**
 * The number this person dials from: for a returned call, the number it used; then their
 * preference, their default, another number assigned to them, the business's default, then a
 * shared number — of those that may be used for this kind of call. The only answer to the question:
 * the Dialer, the pop-out window, a contact's page and the number page all ask the database
 * function and none re-derives it. Naming a number asks whether this person may use that one for
 * this call; it never widens what they may use and is never swapped for another. Null when nothing
 * eligible is configured, which is an ordinary state and not a fault.
 */
export async function resolveOutboundNumber(
  db: Db,
  input: { organizationId: string; phoneNumberId?: string | null } & OutboundDestination,
): Promise<OutboundNumber | null> {
  const { data, error } = await db.rpc('resolve_outbound_number', {
    p_organization_id: input.organizationId,
    p_phone_number_id: input.phoneNumberId ?? undefined,
    ...destinationArguments(input),
  });
  if (error) throw fromDatabaseError(error, 'numbers.resolve_failed');
  const row = (data ?? [])[0];
  return row
    ? { phoneNumberId: row.phone_number_id, e164: row.e164, source: row.source as OutboundNumberSource, outboundUse: (row.outbound_use as OutboundUse | null) ?? null }
    : null;
}

export type PhoneNumberAssignment = {
  id: string;
  phoneNumberId: string;
  memberId: string | null;
  resourceId: string | null;
  isDefault: boolean;
};

/** Active assignments only — a released one is history, not a current fact about who dials from where. */
export async function listPhoneNumberAssignments(
  db: Db,
  input: { organizationId: string },
): Promise<PhoneNumberAssignment[]> {
  const { data, error } = await db
    .from('phone_number_assignments')
    .select('id, phone_number_id, member_id, resource_id, is_default')
    .eq('organization_id', input.organizationId)
    .is('released_at', null);
  if (error) throw fromDatabaseError(error, 'numbers.assignments_failed');
  return (data ?? []).map((row) => ({
    id: row.id,
    phoneNumberId: row.phone_number_id,
    memberId: row.member_id,
    resourceId: row.resource_id,
    isDefault: row.is_default,
  }));
}

/** Make one of the numbers assigned to me the one I dial from. The database checks it is mine to use. */
export async function setOutboundPreference(
  db: Db,
  input: { organizationId: string; phoneNumberId: string },
): Promise<void> {
  const { error } = await db.rpc('set_user_phone_number_preference', {
    p_organization_id: input.organizationId,
    p_phone_number_id: input.phoneNumberId,
  });
  if (error) {
    throw new DomainError(
      error.code === '42501' ? 'That number is not one of yours to dial from.' : error.message,
      'numbers.preference_failed',
    );
  }
}

/** A kind of call in the words a refusal uses. */
export const OUTBOUND_USE_CALLS: Record<OutboundUse, string> = {
  callback: 'return calls',
  service: 'calls to customers',
  sales: 'sales calls',
};

function numberName(option: Pick<OutboundNumberOption, 'label' | 'e164'>): string {
  return option.label ? `${option.label} (${option.e164})` : option.e164;
}

/**
 * Why no number can place this call, in words that say who can fix it. Read from the same options
 * the resolver used, so the reason given is the reason it refused. Null when a number is eligible.
 */
export function outboundRefusal(
  input: { options: OutboundNumberOption[]; outboundUse: OutboundUse | null; phoneNumberId?: string | null },
): { code: 'calls.no_calling_number' | 'calls.number_restricted' | 'calls.number_not_for_this_call' | 'calls.no_number_for_this_call'; message: string } | null {
  const { options, outboundUse } = input;
  if (input.phoneNumberId) {
    const named = options.find((option) => option.phoneNumberId === input.phoneNumberId);
    if (!named) return { code: 'calls.no_calling_number', message: 'You can no longer call from that number. Choose another, or use Automatic.' };
    if (named.eligible) return null;
    if (named.refusal === 'restricted') {
      return { code: 'calls.number_restricted', message: `Outbound calls from ${numberName(named)} are paused${named.restrictionReason ? `: ${named.restrictionReason}` : ''}. Choose another number.` };
    }
    return {
      code: 'calls.number_not_for_this_call',
      message: `${numberName(named)} is not used for ${OUTBOUND_USE_CALLS[outboundUse ?? 'sales']}. Choose another number, or ask a manager to allow it under Numbers.`,
    };
  }
  if (options.some((option) => option.eligible)) return null;
  if (!options.length) return { code: 'calls.no_calling_number', message: 'No outbound number is assigned to you or shared in this business.' };
  if (options.every((option) => option.refusal === 'restricted')) {
    return { code: 'calls.number_restricted', message: 'Outbound calls are paused on every number you may call from.' };
  }
  return {
    code: 'calls.no_number_for_this_call',
    message: `None of your numbers is used for ${OUTBOUND_USE_CALLS[outboundUse ?? 'sales']}. Ask a manager to allow it on a number under Numbers.`,
  };
}
