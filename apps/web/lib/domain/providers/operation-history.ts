import type { Db } from '@/lib/db/types';
import { fromDatabaseError } from '@/lib/domain/errors';
import type { TenantFinding } from './reconciliation';

export type ProviderCheckResult = {
  operation: 'verify' | 'reconcile';
  outcome: 'succeeded' | 'failed';
  checkedAt: string;
  error: string | null;
  counts: Record<string, number>;
  findings: TenantFinding[];
  findingsTotal: number;
  unmanagedTotal: number;
  unmanagedOpenTotal?: number;
};
export type ProviderOperation = {
  id: string;
  accountId: string;
  actorId: string;
  operatingOrganizationId: string;
  organizationId: string | null;
  occurredAt: string;
  action: string;
  trigger: 'human' | 'agent';
  result: ProviderCheckResult | null;
  subject: string | null;
  account: {id: string; providerKey: string; label: string};
};

export type ProviderOperationalOverview = {
  verifiedAccounts: number;
  failedBindings: number;
  findingsTotal: number;
  accounts: {id:string; providerKey:string; label:string; status:string; verificationState:string; verificationError:string|null; credentialSetAt:string|null}[];
};

export async function providerOperationalOverview(db:Db, organizationId:string):Promise<ProviderOperationalOverview> {
  const {data,error} = await db.rpc('provider_operational_overview', {p_organization_id:organizationId});
  if(error)throw fromDatabaseError(error, 'provider.overview_unavailable');
  return data as unknown as ProviderOperationalOverview;
}

/** The existing events ledger, scoped by the caller's current platform authority. */
export async function providerOperationHistory(db: Db, organizationId: string, accountId?: string): Promise<ProviderOperation[]> {
  const { data, error } = await db.rpc('provider_operation_history', {
    p_organization_id: organizationId, p_account_id: accountId, p_limit: 12,
  });
  if (error) throw fromDatabaseError(error, 'provider.history_unavailable');
  return data as unknown as ProviderOperation[];
}
