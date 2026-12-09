import { platformParams } from '@/lib/route/platform';
import { requirePlatformArea } from '@/lib/route/platform';
import { PROVIDERS_LABEL, platformAncestry, platformHref } from '@/lib/navigation/administration';
import { AppPage } from '@/components/layout/app-page';
import { PageHeader } from '@/components/headers/page-header';
import { getDb } from '@/lib/db/server';
import { telephonyProviderKey } from '@/lib/adapters/telephony';
import { getProviderAccount } from '@/lib/domain/providers/accounts';
import { TwilioConfiguration } from '@/features/administration/providers/twilio-configuration';
import { notFound } from 'next/navigation';

export const dynamic = 'force-dynamic';

/**
 * The full-page form of the same configuration the Twilio workspace opens in its Configure drawer.
 * Both render `TwilioConfiguration`; nothing here is a second implementation.
 */
export default async function ConfigureTwilioPage({ params, searchParams }: PageProps<'/organizations/[organizationId]/administration/providers/twilio/configure'>) {
  const { organizationId: goldId } = await platformParams(params);
  await requirePlatformArea(goldId, 'platform.providers');
  const { account: requested } = await searchParams;
  const db = await getDb();
  const id = typeof requested === 'string' && requested !== 'new' ? requested : null;
  const account = id ? await getProviderAccount(db, id) : null;
  const key = telephonyProviderKey();
  if (id && (!account || account.providerKey !== key)) notFound();

  return (
    <AppPage width="form">
      <PageHeader
        title={account ? `Edit ${account.label}` : 'Add a Twilio account'}
        crumbs={[
          ...platformAncestry(goldId, 'providers'),
          { label: PROVIDERS_LABEL, href: platformHref(goldId, 'providers') },
          { label: 'Twilio', href: platformHref(goldId, `providers/${key}`) },
        ]}
      />
      <TwilioConfiguration account={account ?? undefined} />
    </AppPage>
  );
}
