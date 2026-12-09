import type { Db } from '@/lib/db/types';
import { listProviders } from '@/lib/domain/commercial/catalogue';
import { listProviderAccounts, selectProviderAccount } from '@/lib/domain/providers/accounts';

/** Account metadata for the supported shared workbench; no credential or provider call. */
export async function loadProviderAccounts(db: Db, providerKey: string, requested?: string) {
  const [providers, accounts] = await Promise.all([listProviders(db), listProviderAccounts(db, { providerKey })]);
  const provider = providers.find((candidate) => candidate.key === providerKey);
  const account = selectProviderAccount(accounts, requested);
  return { provider, accounts, account, missing: Boolean(requested && requested !== 'new' && !account) };
}
