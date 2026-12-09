import { notFound } from 'next/navigation';
import { AppPage } from '@/components/layout/app-page';
import { PageHeader } from '@/components/headers/page-header';
import { getDb } from '@/lib/db/server';
import { platformParams, requirePlatformArea } from '@/lib/route/platform';
import { PROVIDERS_LABEL, platformAncestry, platformHref } from '@/lib/navigation/administration';
import { GENERIC_ACCOUNT_PROVIDER_KEYS } from '@/lib/route/provider-environment';
import { loadProviderAccounts } from '@/lib/application/administration/provider-accounts';
import { ProviderConfiguration } from '@/features/administration/providers/accounts/provider-configuration';
import { ProviderAccountsTable } from '@/features/administration/providers/accounts/provider-accounts-table';

export const dynamic = 'force-dynamic';

export default async function ProviderAccountSettings({ params, searchParams }: PageProps<'/organizations/[organizationId]/administration/providers/[providerKey]/configure'>) {
  const { organizationId: goldId, providerKey } = await platformParams(params);
  await requirePlatformArea(goldId, 'platform.providers');
  if (!GENERIC_ACCOUNT_PROVIDER_KEYS.has(providerKey)) notFound();
  const { account: requested } = await searchParams;
  const db = await getDb();
  const { provider, accounts, account, missing } = await loadProviderAccounts(db, providerKey, typeof requested === 'string' ? requested : undefined);
  if (!provider || missing) notFound();
  const choosing = !account && accounts.length > 0 && requested !== 'new';
  return <AppPage width="form">
    <PageHeader title={choosing ? `${provider.label} accounts` : account ? `Edit ${account.label}` : `Add ${provider.label} account`}
      crumbs={[...platformAncestry(goldId, 'providers'), { label: PROVIDERS_LABEL, href: platformHref(goldId, 'providers') },
        { label: provider.label, href: platformHref(goldId, `providers/${providerKey}`) }]} />
    {choosing ? <ProviderAccountsTable goldId={goldId} providerKey={providerKey} accounts={accounts} /> :
      <ProviderConfiguration providerKey={providerKey} account={account} />}
  </AppPage>;
}
