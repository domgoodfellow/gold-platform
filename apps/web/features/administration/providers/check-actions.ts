'use server';

import { randomUUID } from 'node:crypto';
import { getDb } from '@/lib/db/server';
import { requirePlatformCapability } from '@/lib/route/platform';
import {
  changeProviderCheckDelegation,
  delegateProviderCheck,
  revokeProviderCheckDelegation,
  runProviderChecksNow,
} from '@/lib/domain/providers/check-delegations';
import type { CheckCommandState } from './check-action-states';

/**
 * Scheduled provider check commands (ADR-061). The operating organization comes from the caller's
 * own membership (`requirePlatformCapability`), never from the form; the database proves live
 * provider authority again for each command.
 *
 * No server revalidation: the control that started a command shows its toast and then refreshes the
 * page itself. Revalidating here would replace the section (Set up becomes the scheduled check, a
 * revoked check becomes Set up) before that control could say what happened.
 */

function failed(error: unknown): CheckCommandState {
  return { error: error instanceof Error ? error.message : 'That could not be completed.', done: null };
}

const text = (form: FormData, key: string) => String(form.get(key) ?? '');

export async function delegateCheckAction(_: CheckCommandState, form: FormData): Promise<CheckCommandState> {
  try {
    const organizationId = await requirePlatformCapability('platform.providers');
    await delegateProviderCheck(await getDb(), {
      organizationId, accountId: text(form, 'accountId'), name: text(form, 'name'),
      operations: form.getAll('operations').map(String), intervalMinutes: Number(text(form, 'intervalMinutes')),
    });
    return { error: null, done: 'Scheduled check set up.' };
  } catch (error) {
    return failed(error);
  }
}

export async function changeCheckAction(_: CheckCommandState, form: FormData): Promise<CheckCommandState> {
  try {
    const organizationId = await requirePlatformCapability('platform.providers');
    const enabled = form.has('enabled') ? text(form, 'enabled') === 'true' : undefined;
    await changeProviderCheckDelegation(await getDb(), {
      organizationId, delegationId: text(form, 'delegationId'), enabled,
      name: form.has('name') ? text(form, 'name') : undefined,
      intervalMinutes: form.has('intervalMinutes') ? Number(text(form, 'intervalMinutes')) : undefined,
    });
    return { error: null, done: enabled === undefined ? 'Scheduled check saved.' : enabled ? 'Scheduled check resumed.' : 'Scheduled check paused.' };
  } catch (error) {
    return failed(error);
  }
}

export async function revokeCheckAction(_: CheckCommandState, form: FormData): Promise<CheckCommandState> {
  try {
    const organizationId = await requirePlatformCapability('platform.providers');
    await revokeProviderCheckDelegation(await getDb(), { organizationId, delegationId: text(form, 'delegationId') });
    return { error: null, done: 'Scheduled check revoked.' };
  } catch (error) {
    return failed(error);
  }
}

/** The scheduled sequence, run now under the operator's own authority and recorded as theirs. */
export async function runCheckNowAction(_: CheckCommandState, form: FormData): Promise<CheckCommandState> {
  try {
    await requirePlatformCapability('platform.providers');
    const results = await runProviderChecksNow(await getDb(), {
      accountId: text(form, 'accountId'), operations: form.getAll('operations').map(String), runId: randomUUID(),
    });
    const clean = results.length > 0 && results.every((result) => result.conclusion === 'no_problems');
    return { error: null, done: clean ? 'Check complete. No problems found.' : 'Check complete. Review the results.' };
  } catch (error) {
    return failed(error);
  }
}
