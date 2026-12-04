import type { Db } from '@/lib/db/types';
import { callDomainCommand, requireAccessToken } from '@/lib/api/client';
import { DomainError, fromDatabaseError } from '@/lib/domain/errors';
import type { ProviderCheckResult } from './operation-history';

/**
 * Scheduled provider checks under a platform machine delegation (ADR-061). The database owns the
 * authority: every command here proves the caller's live provider permission and operating
 * Membership again, and a delegation runs only while its delegator still holds both.
 */

export const DELEGATED_CHECKS = ['verify', 'reconcile'] as const;
export type DelegatedCheck = (typeof DELEGATED_CHECKS)[number];

/** The intervals offered, in minutes. The automation clock runs every 15 minutes. */
export const CHECK_INTERVALS = [15, 60, 360, 1440] as const;

export type ProviderCheckDelegation = {
  id: string;
  name: string;
  accountId: string;
  operations: DelegatedCheck[];
  intervalMinutes: number;
  enabled: boolean;
  nextRunAt: string;
  /** Due half an hour ago and still unclaimed, by the database's clock: the automation clock is not running. */
  overdue: boolean;
  grantedBy: string;
  grantedByName: string | null;
  grantedAt: string;
  changedAt: string | null;
  /** Why it would be refused if it ran now, for authority reasons; null when it may run. */
  refusal: string | null;
  lastRun: { occurredAt: string; operation: string; outcome: string; conclusion: string | null } | null;
};

export async function listProviderCheckDelegations(db: Db, organizationId: string, accountId?: string): Promise<ProviderCheckDelegation[]> {
  const { data, error } = await db.rpc('provider_check_delegations', { p_organization_id: organizationId, p_account_id: accountId });
  if (error) throw fromDatabaseError(error, 'provider.delegations_unavailable');
  return data as unknown as ProviderCheckDelegation[];
}

function checks(values: string[]): DelegatedCheck[] {
  const chosen = DELEGATED_CHECKS.filter((check) => values.includes(check));
  if (chosen.length === 0 || chosen.length !== new Set(values).size) {
    throw new DomainError('Choose verification, reconciliation or both.', 'provider.delegation_invalid');
  }
  return chosen;
}

function interval(value: number): number {
  // The form offers `CHECK_INTERVALS`; the database accepts any whole number of minutes in this range.
  if (!Number.isInteger(value) || value < 15 || value > 10080) {
    throw new DomainError('Choose how often the check runs.', 'provider.delegation_invalid');
  }
  return value;
}

export async function delegateProviderCheck(db: Db, input: {
  organizationId: string; accountId: string; name: string; operations: string[]; intervalMinutes: number;
}): Promise<string> {
  const { data, error } = await db.rpc('delegate_provider_check', {
    p_organization_id: input.organizationId, p_account_id: input.accountId, p_name: input.name.trim(),
    p_operations: checks(input.operations), p_interval_minutes: interval(input.intervalMinutes),
  });
  if (error) throw fromDatabaseError(error, 'provider.delegation_failed');
  return data as string;
}

export async function changeProviderCheckDelegation(db: Db, input: {
  organizationId: string; delegationId: string; name?: string; intervalMinutes?: number; enabled?: boolean;
}): Promise<void> {
  const { error } = await db.rpc('change_provider_check_delegation', {
    p_organization_id: input.organizationId, p_delegation_id: input.delegationId,
    p_name: input.name?.trim(), p_interval_minutes: input.intervalMinutes === undefined ? undefined : interval(input.intervalMinutes),
    p_enabled: input.enabled,
  });
  if (error) throw fromDatabaseError(error, 'provider.delegation_failed');
}

export async function revokeProviderCheckDelegation(db: Db, input: { organizationId: string; delegationId: string }): Promise<void> {
  const { error } = await db.rpc('revoke_provider_check_delegation', { p_organization_id: input.organizationId, p_delegation_id: input.delegationId });
  if (error) throw fromDatabaseError(error, 'provider.delegation_failed');
}

/**
 * Run a scheduled check's sequence now, under the operator's own authority: the same application
 * operation the schedule runs, recorded as a human check.
 */
export async function runProviderChecksNow(db: Db, input: { accountId: string; operations: string[]; runId: string }): Promise<ProviderCheckResult[]> {
  const result = await callDomainCommand<{ results: ProviderCheckResult[] }>('/providers/operate', {
    token: await requireAccessToken(db),
    body: { account_id: input.accountId, operation: 'check_run', arguments: { operations: checks(input.operations), run_id: input.runId } },
  });
  return result.results;
}
