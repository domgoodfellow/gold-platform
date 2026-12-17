'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '@/lib/db/server';
import { DomainError } from '@/lib/domain/errors';
import {
  NUMBER_PURPOSES,
  OUTBOUND_USES,
  assignPhoneNumber,
  configurePhoneNumber,
  releasePhoneNumberAssignment,
  setOutboundPreference,
  setOutboundRestriction,
  setOutboundSharing,
  type NumberPurpose,
  type OutboundUse,
} from '@/lib/domain/reception/numbers';
import { requireOrganization } from '@/lib/route/organization';

/**
 * How a business uses its numbers. Every write is a domain operation that the database re-checks:
 * none of these touches where a number came from, which provider resource stands behind it, or
 * whether it exists — that is provisioning, and it is not reachable from here.
 */

/** `savedAt` changes on every successful save, so a form can say so once. */
export type NumberFormState = { error: string | null; savedAt?: number };

async function attempt(organizationId: string, phoneNumberId: string, run: () => Promise<unknown>): Promise<NumberFormState> {
  try {
    await run();
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message };
    throw error;
  }
  revalidatePath(`/organizations/${organizationId}/comms/configuration/numbers`);
  revalidatePath(`/organizations/${organizationId}/comms/configuration/numbers/${phoneNumberId}`);
  // Who may call from a number changes what the Dialer offers.
  revalidatePath(`/organizations/${organizationId}/calls`);
  return { error: null, savedAt: Date.now() };
}

export async function configureNumberAction(_previous: NumberFormState, formData: FormData): Promise<NumberFormState> {
  const organizationId = String(formData.get('organizationId') ?? '');
  const phoneNumberId = String(formData.get('phoneNumberId') ?? '');
  await requireOrganization(organizationId);
  const purpose = String(formData.get('purpose') ?? '');

  return attempt(organizationId, phoneNumberId, async () => {
    const db = await getDb();
    await configurePhoneNumber(db, {
      organizationId,
      phoneNumberId,
      label: String(formData.get('label') ?? ''),
      purpose: (NUMBER_PURPOSES as readonly string[]).includes(purpose) ? (purpose as NumberPurpose) : 'general',
      // An unticked box is absent from the payload rather than false.
      voiceInbound: formData.get('voiceInbound') !== null,
      voiceOutbound: formData.get('voiceOutbound') !== null,
      smsInbound: formData.get('smsInbound') !== null,
      smsOutbound: formData.get('smsOutbound') !== null,
      // Sent only by a form that showed the uses; every unticked use is absent, so none ticked is none.
      ...(formData.get('outboundUsesShown') !== null
        ? { outboundUses: formData.getAll('outboundUses').map(String).filter((use): use is OutboundUse => (OUTBOUND_USES as readonly string[]).includes(use)) }
        : {}),
    });
  });
}

export async function assignNumberAction(_previous: NumberFormState, formData: FormData): Promise<NumberFormState> {
  const organizationId = String(formData.get('organizationId') ?? '');
  const phoneNumberId = String(formData.get('phoneNumberId') ?? '');
  await requireOrganization(organizationId);

  return attempt(organizationId, phoneNumberId, async () => {
    const db = await getDb();
    await assignPhoneNumber(db, {
      organizationId,
      phoneNumberId,
      memberId: String(formData.get('memberId') ?? ''),
      isDefault: formData.get('isDefault') !== null,
    });
  });
}

export async function releaseAssignmentAction(_previous: NumberFormState, formData: FormData): Promise<NumberFormState> {
  const organizationId = String(formData.get('organizationId') ?? '');
  const phoneNumberId = String(formData.get('phoneNumberId') ?? '');
  await requireOrganization(organizationId);

  return attempt(organizationId, phoneNumberId, async () => {
    const db = await getDb();
    await releasePhoneNumberAssignment(db, { organizationId, assignmentId: String(formData.get('assignmentId') ?? '') });
  });
}

/** Share a number with everyone who may place calls, or stop sharing it. */
export async function shareNumberAction(_previous: NumberFormState, formData: FormData): Promise<NumberFormState> {
  const organizationId = String(formData.get('organizationId') ?? '');
  const phoneNumberId = String(formData.get('phoneNumberId') ?? '');
  await requireOrganization(organizationId);

  return attempt(organizationId, phoneNumberId, async () => {
    const db = await getDb();
    await setOutboundSharing(db, { organizationId, phoneNumberId, shared: formData.get('shared') === 'true' });
  });
}

export async function useNumberAsMineAction(_previous: NumberFormState, formData: FormData): Promise<NumberFormState> {
  const organizationId = String(formData.get('organizationId') ?? '');
  const phoneNumberId = String(formData.get('phoneNumberId') ?? '');
  await requireOrganization(organizationId);

  return attempt(organizationId, phoneNumberId, async () => {
    const db = await getDb();
    await setOutboundPreference(db, { organizationId, phoneNumberId });
  });
}

/** Pause outbound calls from a number with a reason, or resume them with a blank one. */
export async function restrictNumberAction(_previous: NumberFormState, formData: FormData): Promise<NumberFormState> {
  const organizationId = String(formData.get('organizationId') ?? '');
  const phoneNumberId = String(formData.get('phoneNumberId') ?? '');
  await requireOrganization(organizationId);

  return attempt(organizationId, phoneNumberId, async () => {
    const db = await getDb();
    await setOutboundRestriction(db, { organizationId, phoneNumberId, reason: String(formData.get('reason') ?? '') });
  });
}
