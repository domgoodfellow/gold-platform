'use server';

import { getDb } from '@/lib/db/server';
import { requirePlatformCapability, revalidatePlatform } from '@/lib/route/platform';
import {
  changeSubaccount,
  releaseClosedSubaccountRecord,
  type SubaccountChange,
} from '@/lib/domain/providers/telephony-management';
import { resolveDuplicateSubaccounts } from '@/lib/application/administration/telephony-duplicates';
import type { ResolveState, SubaccountCommandState } from './subaccount-action-states';

/**
 * Platform's writes onto the subaccounts beneath a GildOps carrier account. Each proves
 * `platform.providers` here; the database and `apps/api` prove it again before anything is read or
 * changed. What the carrier reports afterwards is what the page shows next.
 */

function message(error: unknown): string {
  return error instanceof Error ? error.message : 'That could not be completed.';
}

/** The number identifiers the operator was shown, carried in the form so a change since is refused. */
function reviewed(value: FormDataEntryValue | null): string[] {
  return String(value ?? '').split(',').map((sid) => sid.trim()).filter(Boolean);
}

const DONE: Record<SubaccountChange['action'], string> = {
  rename: 'Subaccount renamed.',
  suspend: 'Subaccount suspended.',
  reactivate: 'Subaccount reactivated.',
  close: 'Subaccount closed.',
};

export async function changeSubaccountAction(_: SubaccountCommandState, form: FormData): Promise<SubaccountCommandState> {
  try {
    await requirePlatformCapability('platform.providers');
    const action = String(form.get('change') ?? '');
    const change: SubaccountChange | null =
      action === 'rename' ? { action, friendlyName: String(form.get('friendlyName') ?? '') }
        : action === 'suspend' || action === 'reactivate' ? { action }
          : action === 'close' ? { action, reviewedNumbers: reviewed(form.get('reviewedNumbers')) }
            : null;
    if (!change) return { error: 'Choose what to change.', done: null };
    await changeSubaccount(await getDb(), {
      accountId: String(form.get('accountId') ?? ''),
      subaccountSid: String(form.get('subaccountSid') ?? ''),
      change,
    });
    return { error: null, done: DONE[change.action] };
  } catch (error) {
    return { error: message(error), done: null };
  } finally {
    revalidatePlatform();
  }
}

export async function releaseSubaccountRecordAction(_: SubaccountCommandState, form: FormData): Promise<SubaccountCommandState> {
  try {
    await requirePlatformCapability('platform.providers');
    await releaseClosedSubaccountRecord(await getDb(), {
      accountId: String(form.get('accountId') ?? ''),
      subaccountSid: String(form.get('subaccountSid') ?? ''),
    });
    return { error: null, done: 'Record released. Provision the organization to give it a new subaccount.' };
  } catch (error) {
    return { error: message(error), done: null };
  } finally {
    revalidatePlatform();
  }
}

export async function resolveDuplicatesAction(_: ResolveState, form: FormData): Promise<ResolveState> {
  try {
    await requirePlatformCapability('platform.providers');
    const retainSid = String(form.get('retainSid') ?? '');
    if (!retainSid) return { error: 'Choose the subaccount to keep.', resolved: false, provisioningError: null, closures: [] };
    // Each `close` entry is `<sid>:<reviewed number sids, comma-separated>`.
    const close = form.getAll('close').map((entry) => {
      const [sid, numbers = ''] = String(entry).split(':');
      return { sid, reviewedNumbers: reviewed(numbers) };
    }).filter((entry) => entry.sid && entry.sid !== retainSid);
    const result = await resolveDuplicateSubaccounts(await getDb(), {
      accountId: String(form.get('accountId') ?? ''),
      organizationId: String(form.get('organizationId') ?? ''),
      retainSid,
      close,
    });
    return {
      error: null,
      resolved: true,
      provisioningError: result.provisioning.ok ? null : result.provisioning.error,
      closures: result.closures,
    };
  } catch (error) {
    return { error: message(error), resolved: false, provisioningError: null, closures: [] };
  } finally {
    revalidatePlatform();
  }
}
