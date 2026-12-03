import type { Db } from '@/lib/db/types';
import { callDomainCommand, requireAccessToken } from '@/lib/api/client';
import { DomainError } from '@/lib/domain/errors';
import {
  telephonyAccountOperations,
  telephonyProviderKey,
  validateTelephonyAccountIdentity,
} from '@/lib/adapters/telephony';
import {
  getProviderAccount,
  recordProviderAccount,
  storeProviderAccountCredential,
  type ProviderAccount,
} from './accounts';
import { type Reconciliation } from './reconciliation';

/**
 * Operating GOLD's telephony parent account: configuring it, proving it works, and comparing it
 * with what the carrier actually holds.
 *
 * **Verification is the carrier's answer, recorded by `apps/api`.** This file asks and shows the
 * outcome; it cannot mark an account verified, because the only door that does is granted to the
 * machine role that made the request (`record_provider_account_verification`).
 */

export async function configureTelephonyAccount(
  db: Db,
  input: {
    accountId?: string;
    label: string;
    externalAccountId: string;
    credentialKind: string;
    credentialIdentifier: string | null;
    /** Omitted on an edit that keeps the stored credential. */
    secret?: string;
  },
): Promise<string> {
  const problem = validateTelephonyAccountIdentity({
    accountId: input.externalAccountId.trim(),
    credentialKind: input.credentialKind,
    credentialIdentifier: input.credentialIdentifier?.trim() || null,
  });
  if (problem) throw new DomainError(problem, 'providers.account_invalid');

  if (!input.accountId && !input.secret?.trim()) {
    throw new DomainError('A new account needs its credential.', 'providers.credential_invalid');
  }

  const id = await recordProviderAccount(db, {
    providerKey: telephonyProviderKey(),
    label: input.label,
    externalAccountId: input.externalAccountId.trim(),
    credentialKind: input.credentialKind,
    credentialIdentifier: input.credentialIdentifier?.trim() || null,
    accountId: input.accountId,
  });

  if (input.secret?.trim()) await storeProviderAccountCredential(db, { accountId: id, secret: input.secret });
  return id;
}

/** Asks the carrier whether the stored credential works. The outcome is on the account row. */
export async function verifyTelephonyAccount(db: Db, input: { accountId: string }): Promise<ProviderAccount> {
  const account = await getProviderAccount(db, input.accountId);
  if (!account) throw new DomainError('No such calling account.', 'providers.account_missing');
  if (!account.credentialSetAt) throw new DomainError('Set a credential before verifying.', 'providers.credential_missing');

  const operations = await telephonyAccountOperations({ token: await requireAccessToken(db), accountId: account.id });
  const check=await operations.verify();

  const after = await getProviderAccount(db, input.accountId);
  if (!after) throw new DomainError('No such calling account.', 'providers.account_missing');
  if(!check.ok&&after.verificationState==='verified')throw new DomainError(check.error??'Verification could not be completed.','providers.check_failed');
  return after;
}

export type ReconciliationResult = Reconciliation & { checkedAt: string; counts?:Record<string,number>; findingsTotal?:number; unmanagedTotal?:number; unmanagedOpenTotal?:number };

/**
 * Compares every binding under this account with the carrier's own list of subaccounts.
 *
 * Records what each binding's comparison found and changes nothing else — no status moves, no
 * resource is disabled, and nothing at the carrier is created, closed or adopted.
 */
export async function reconcileTelephonyAccount(db: Db, input: { accountId: string; requestId?: string }): Promise<ReconciliationResult> {
  const account = await getProviderAccount(db, input.accountId);
  if (!account) throw new DomainError('No such calling account.', 'providers.account_missing');
  if (account.verificationState !== 'verified') {
    throw new DomainError('Verify this account before reconciling it.', 'providers.account_unverified');
  }

  const result=await callDomainCommand<ReconciliationResult & {outcome:string;error:string|null}>('/providers/operate',{
    token:await requireAccessToken(db),body:{account_id:account.id,operation:'check_reconcile',arguments:{request_id:input.requestId}},
  });
  if(result.outcome==='failed')throw new DomainError(result.error??'Reconciliation could not be completed.','providers.check_failed');
  return result;
}
