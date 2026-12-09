import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { AppPage } from '@/components/layout/app-page';
import { PageHeader } from '@/components/headers/page-header';
import { PageLocationRecords } from '@/components/navigation/workspace-crumbs';
import { ButtonLink } from '@/components/controls/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { getDb } from '@/lib/db/server';
import { PROVIDERS_LABEL, platformAncestry, platformHref } from '@/lib/navigation/administration';
import { platformParams, requirePlatformArea } from '@/lib/route/platform';
import { telephonyProviderKey } from '@/lib/adapters/telephony';
import { getTenant } from '@/lib/domain/platform/tenants';
import { listProviderOrganizationStandings } from '@/lib/domain/providers/accounts';
import { criteriaProblems, criteriaToParams, type AcquisitionCriteria } from '@/lib/domain/providers/number-search';
import { loadAcquisitionForm, loadAcquisitionResults } from '@/lib/application/administration/number-acquisition';
import { NumberCriteriaForm } from '@/features/administration/organizations/number-criteria';
import { NumberResults } from '@/features/administration/organizations/number-results';
import { TenantWorkspaceNav } from '@/features/administration/tenant-workspace';

export const dynamic = 'force-dynamic';

/**
 * Buying a telephone number for one business: where, what kind, what is available, then buy one.
 * Staff only (`platform.providers`), into the business's own active calling account. The search is
 * the page's address; the purchase is the one action that changes anything, and it confirms the
 * carrier's price first.
 */
export default async function BuyNumberPage({
  params,
  searchParams,
}: PageProps<'/organizations/[organizationId]/administration/organizations/[targetOrganizationId]/providers/numbers'>) {
  const { organizationId: goldId, targetOrganizationId: organizationId } = await platformParams(params);
  const permissions = await requirePlatformArea(goldId, 'platform.providers');
  const db = await getDb();
  const tenant = await getTenant(db, organizationId);
  if (!tenant) notFound();

  const providersHref = platformHref(goldId, `organizations/${organizationId}/providers`);
  const pathname = `${providersHref}/numbers`;
  const header = (
    <>
      <PageLocationRecords records={{ targetOrganizationId: { state: 'ready', label: tenant.name } }} />
      <PageHeader
        title="Buy a number"
        crumbs={[
          ...platformAncestry(goldId, 'organizations'),
          { label: 'Organizations', ...(permissions.has('platform.organizations') ? { href: platformHref(goldId, 'organizations') } : {}) },
          { label: tenant.name, href: providersHref },
          { label: PROVIDERS_LABEL, href: providersHref },
        ]}
      />
      <TenantWorkspaceNav goldId={goldId} id={organizationId} permissions={permissions} />
    </>
  );

  const [standing] = await listProviderOrganizationStandings(db, { providerKey: telephonyProviderKey(), organizationId });
  if (standing?.bindingStatus !== 'active' || !standing.providerAccountId) {
    return (
      <AppPage>
        {header}
        <Alert>
          <AlertTitle>No active calling account</AlertTitle>
          <AlertDescription className="flex flex-col items-start gap-2">
            Numbers are bought only into an active calling account.
            <ButtonLink size="small" href={providersHref}>Open communications infrastructure</ButtonLink>
          </AlertDescription>
        </Alert>
      </AppPage>
    );
  }

  const query = await searchParams;
  const form = await loadAcquisitionForm(db, { organizationId, params: query });
  const problems = form.submitted ? criteriaProblems(form.criteria, form.today) : [];

  return (
    <AppPage>
      {header}
      <section className="@container flex flex-col gap-6">
        <NumberCriteriaForm criteria={form.criteria} offeredTypes={form.offeredTypes} problems={problems} today={form.today} />
        {form.submitted ? (
          <Suspense key={criteriaToParams(form.criteria).toString()} fallback={<ResultsLoading />}>
            <Results organizationId={organizationId} criteria={form.criteria} today={form.today} pathname={pathname} returnHref={`${providersHref}#numbers`} />
          </Suspense>
        ) : null}
      </section>
    </AppPage>
  );
}

async function Results(props: { organizationId: string; criteria: AcquisitionCriteria; today: string; pathname: string; returnHref: string }) {
  const results = await loadAcquisitionResults(await getDb(), { organizationId: props.organizationId, criteria: props.criteria });
  return (
    <NumberResults
      results={results}
      criteria={props.criteria}
      today={props.today}
      organizationId={props.organizationId}
      pathname={props.pathname}
      returnHref={props.returnHref}
    />
  );
}

function ResultsLoading() {
  return (
    <div className="flex flex-col gap-2" role="status" aria-label="Searching Twilio">
      <Skeleton className="h-4 w-64" />
      {Array.from({ length: 5 }, (_, index) => (
        <Skeleton key={index} className="h-10 w-full" />
      ))}
    </div>
  );
}
