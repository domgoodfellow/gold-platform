import { providerOperationHistory } from '@/lib/domain/providers/operation-history';
import type { Db } from '@/lib/db/types';
import { telephonyBootstrapConfigured, telephonyProviderKey } from '@/lib/adapters/telephony';
import { listProviderAccounts, listProviderOrganizationStandings } from '@/lib/domain/providers/accounts';
import { localHealth } from '@/lib/domain/providers/reconciliation';
import { providerReadiness } from '@/lib/domain/providers/status';
import { selectProviderAccount, type ProviderAccount } from '@/lib/domain/providers/accounts';
import { listBindingResourceInventory } from '@/lib/domain/providers/bindings';
import { listProviderCheckDelegations } from '@/lib/domain/providers/check-delegations';
import { providerResourceForDisplay } from './provider-resources';

export function selectTwilioAccount(accounts: ProviderAccount[], requested?: string) {
  const primary = accounts.find((account) => account.isDefault);
  const selected = selectProviderAccount(accounts, requested);
  const blocker = !selected ? (requested ? 'The selected parent account is unavailable. Choose an account.' : 'Choose a parent account.')
    : selected.status !== 'active' ? 'Enable this parent account before reading or reconciling it.'
    : selected.verificationState !== 'verified' ? 'Verify this parent account before reading or reconciling it.' : null;
  return { primary, selected, blocker };
}

export async function loadTwilioProvider(db: Db, input: { accountId?: string; resources?:boolean; organizationId?:string } = {}) {
  const [accounts, standings] = await Promise.all([
    listProviderAccounts(db, { providerKey: telephonyProviderKey() }),
    listProviderOrganizationStandings(db, { providerKey: telephonyProviderKey() }),
  ]);
  const bootstrapConfigured = telephonyBootstrapConfigured();
  const { primary, selected, blocker } = selectTwilioAccount(accounts, input.accountId);
  const readiness = providerReadiness({ accounts: selected ? [selected] : [], bootstrapConfigured: !input.accountId && accounts.length===0 && bootstrapConfigured, apiConfigured: Boolean(process.env.GOLD_API_URL) });
  const scopedStandings = selected ? standings.filter(row=>!row.bindingId||row.providerAccountId===selected.id) : [];
  const bound = scopedStandings.filter((row) => row.bindingId);
  const resourceInventory = input.resources && selected ? await listBindingResourceInventory(db,bound.map(row=>row.bindingId!)) : null;
  const standingCountByAccount = new Map<string, number>();
  for (const row of standings) {
    if (row.providerAccountId) standingCountByAccount.set(row.providerAccountId, (standingCountByAccount.get(row.providerAccountId) ?? 0) + 1);
  }
  const [operations, delegations] = input.organizationId && selected
    ? await Promise.all([providerOperationHistory(db, input.organizationId, selected.id), listProviderCheckDelegations(db, input.organizationId, selected.id)])
    : [[], []];
  return {
    operations,
    /** The selected account's scheduled check (ADR-061), if it has one. */
    delegation: delegations[0] ?? null,
    accounts,
    standings,
    scopedStandings,
    readiness,
    primary,
    selected,
    requestedAccountId: input.accountId,
    blocker,
    bound,
    resourceInventory: resourceInventory ? { ...resourceInventory, resources: resourceInventory.resources.map(providerResourceForDisplay) } : null,
    attention: scopedStandings.filter((row) => ['failed', 'remote_missing', 'remote_changed'].includes(localHealth(row))),
    accountLabel: new Map(accounts.map((account) => [account.id, account.label])),
    organizationNames: Object.fromEntries(standings.map((row) => [row.organizationId, row.organizationName])),
    standingCountByAccount,
    activeBoundCount: bound.filter((row) => row.bindingStatus === 'active').length,
    unprovisionedCount: scopedStandings.length - bound.length,
    resourceTotal: bound.reduce((sum, row) => sum + row.resourceCount, 0),
    bootstrapConfigured,
  };
}

export type TwilioProviderModel = Awaited<ReturnType<typeof loadTwilioProvider>>;
