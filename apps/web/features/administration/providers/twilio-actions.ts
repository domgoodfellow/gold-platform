'use server';

import { requirePlatformCapability, revalidatePlatform } from '@/lib/route/platform';
import { getDb } from '@/lib/db/server';

import {
  configureTelephonyAccount,
  reconcileTelephonyAccount,
} from '@/lib/domain/providers/telephony-accounts';
import type { AccountFormState, ReconcileState } from './twilio-action-states';

/**
 * Server-only commands for GOLD's telephony account. The credential arrives in a form field, is
 * handed to the domain command and is never returned: no state below has a place to put it.
 */


function message(error: unknown): string {
  return error instanceof Error ? error.message : 'That could not be completed.';
}

export async function saveTelephonyAccountAction(_: AccountFormState, form: FormData): Promise<AccountFormState> {
  try {
    await requirePlatformCapability('platform.providers');
    const db = await getDb();
    await configureTelephonyAccount(db, {
      accountId: String(form.get('accountId') ?? '') || undefined,
      label: String(form.get('label') ?? ''),
      externalAccountId: String(form.get('externalAccountId') ?? ''),
      credentialKind: String(form.get('credentialKind') ?? ''),
      credentialIdentifier: String(form.get('credentialIdentifier') ?? '').trim() || null,
      secret: String(form.get('secret') ?? '') || undefined,
    });
    revalidatePlatform();
    return { error: null, saved: true };
  } catch (error) {
    return { error: message(error), saved: false };
  }
}

export async function reconcileTelephonyAction(_: ReconcileState, form: FormData): Promise<ReconcileState> {
  try {
    await requirePlatformCapability('platform.providers');
    const db = await getDb();
    const result = await reconcileTelephonyAccount(db, { accountId: String(form.get('accountId') ?? ''), requestId:String(form.get('requestId')??'')||undefined });
    const counts: Record<string, number> = result.counts??{};
    if(!result.counts)for (const finding of result.findings) counts[finding.health] = (counts[finding.health] ?? 0) + 1;
    revalidatePlatform();
    return {
      error: null,
      checkedAt: result.checkedAt,
      counts,
      unmanagedOpenTotal:result.unmanagedOpenTotal,
      findingsTotal:result.findingsTotal,
      findings: result.findings.filter((f) => f.health === 'remote_missing' || f.health === 'remote_changed'),
      unmanaged: result.unmanaged,
    };
  } catch (error) {
    return { error: message(error), checkedAt: null, counts: {}, findings: [], unmanaged: [] };
  }
}
