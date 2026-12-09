import { notFound } from 'next/navigation';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { platformParams, requirePlatformArea } from '@/lib/route/platform';
import { PROVIDERS_LABEL, platformAncestry, platformHref } from '@/lib/navigation/administration';
import { AppPage } from '@/components/layout/app-page';
import { PageHeader } from '@/components/headers/page-header';
import { getDb } from '@/lib/db/server';
import { inspectSubaccount, type SubaccountInspection } from '@/lib/domain/providers/telephony-management';
import { SubaccountDetailView } from '@/features/administration/providers/subaccounts';

export const dynamic = 'force-dynamic';

/** One subaccount beneath a GildOps parent account, read from the carrier now. */
export default async function SubaccountPage({
  params,
  searchParams,
}: PageProps<'/organizations/[organizationId]/administration/providers/twilio/subaccounts/[subaccountSid]'>) {
  const { organizationId: goldId } = await platformParams(params);
  await requirePlatformArea(goldId, 'platform.providers');
  const { subaccountSid } = await params;
  const { account } = await searchParams;
  if (typeof account !== 'string' || !/^AC[0-9a-fA-F]{32}$/.test(subaccountSid)) notFound();

  let inspection: SubaccountInspection | null = null;
  let error: string | null = null;
  try {
    inspection = await inspectSubaccount(await getDb(), { accountId: account, subaccountSid });
  } catch (cause) {
    error = cause instanceof Error ? cause.message : 'The carrier could not be read.';
  }

  return (
    <AppPage>
      <PageHeader
        title={inspection?.row.organization?.name ?? 'Subaccount'}
        meta={<span className="break-all font-mono text-xs text-muted">{subaccountSid}</span>}
        crumbs={[
          ...platformAncestry(goldId, 'providers'),
          { label: PROVIDERS_LABEL, href: platformHref(goldId, 'providers') },
          { label: 'Twilio', href: platformHref(goldId, 'providers/twilio') },
          { label: 'Subaccounts', href: platformHref(goldId, `providers/twilio?tab=subaccounts&account=${account}`) },
        ]}
      />
      {inspection ? (
        <SubaccountDetailView goldId={goldId} inspection={inspection} />
      ) : (
        <Alert variant="destructive">
          <AlertTitle>The subaccount could not be read</AlertTitle>
          <AlertDescription className="break-words [overflow-wrap:anywhere]">{error}</AlertDescription>
        </Alert>
      )}
    </AppPage>
  );
}
