import { notFound } from 'next/navigation';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { platformParams, requirePlatformArea } from '@/lib/route/platform';
import { PROVIDERS_LABEL, platformAncestry, platformHref } from '@/lib/navigation/administration';
import { AppPage } from '@/components/layout/app-page';
import { PageHeader } from '@/components/headers/page-header';
import { getDb } from '@/lib/db/server';
import { loadDuplicateCandidates } from '@/lib/domain/providers/telephony-management';
import { DuplicateResolution } from '@/features/administration/providers/subaccount-controls';

export const dynamic = 'force-dynamic';

/** Several subaccounts carry one organization's name: choose the one to keep and which to close. */
export default async function ResolveDuplicatesPage({
  params,
  searchParams,
}: PageProps<'/organizations/[organizationId]/administration/providers/twilio/subaccounts/resolve'>) {
  const { organizationId: goldId } = await platformParams(params);
  await requirePlatformArea(goldId, 'platform.providers');
  const { account, organization } = await searchParams;
  if (typeof account !== 'string' || typeof organization !== 'string') notFound();

  let loaded: Awaited<ReturnType<typeof loadDuplicateCandidates>> | null = null;
  let error: string | null = null;
  try {
    loaded = await loadDuplicateCandidates(await getDb(), { accountId: account, organizationId: organization });
  } catch (cause) {
    error = cause instanceof Error ? cause.message : 'The carrier could not be read.';
  }
  const subaccountsHref = platformHref(goldId, `providers/twilio?tab=subaccounts&account=${account}`);

  return (
    <AppPage>
      <PageHeader
        title={loaded ? `Duplicates for ${loaded.organizationName}` : 'Duplicates'}
        crumbs={[
          ...platformAncestry(goldId, 'providers'),
          { label: PROVIDERS_LABEL, href: platformHref(goldId, 'providers') },
          { label: 'Twilio', href: platformHref(goldId, 'providers/twilio') },
          { label: 'Subaccounts', href: subaccountsHref },
        ]}
      />
      {!loaded ? (
        <Alert variant="destructive">
          <AlertTitle>The subaccounts could not be read</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : (
        // Always the same component, so the outcome of a resolution survives the page refreshing.
        <DuplicateResolution
          accountId={loaded.account.id}
          organizationId={organization}
          organizationName={loaded.organizationName}
          boundSid={loaded.boundSid}
          candidates={loaded.candidates}
        />
      )}
    </AppPage>
  );
}
