import { providerOperationHistory } from '@/lib/domain/providers/operation-history';
import { ProviderOperationHistory } from '@/features/administration/providers/operation-history';
import { ReviewWithAgent } from '@/features/administration/providers/review-with-agent';
import { platformParams } from '@/lib/route/platform';
import { notFound } from 'next/navigation';
import { requirePlatformArea, requirePlatformScope } from '@/lib/route/platform';
import { PROVIDERS_LABEL, platformAncestry, platformHref } from '@/lib/navigation/administration';
import { AppPage } from '@/components/layout/app-page';
import { ConfigureRegistrar } from '@/components/panels/configure-registrar';
import { PageHeader } from '@/components/headers/page-header';
import { SectionHeading } from '@/components/surfaces/section';
import { Card } from '@/components/surfaces/card';
import { ViewNav } from '@/components/navigation/view-nav';
import { Detail, DefinitionList } from '@/components/display/data';
import { getDb } from '@/lib/db/server';
import { listProviders } from '@/lib/domain/commercial/catalogue';
import { listProviderServicesFor } from '@/lib/domain/providers/services';
import { selectProviderAccount } from '@/lib/domain/providers/accounts';
import { AccountCreateDialog } from '@/features/administration/providers/accounts/account-create-dialog';
import { ProviderAccountsTable } from '@/features/administration/providers/accounts/provider-accounts-table';
import { GENERIC_ACCOUNT_PROVIDER_KEYS, platformEmailReadiness } from '@/lib/route/provider-environment';
import { PlatformEmailReadinessSection } from '@/features/administration/providers/platform-email-readiness';
import { AI_CAPABILITY_LABEL, listAiRuntimeAssignments } from '@/lib/domain/ai/runtime';
import { telephonyProviderKey } from '@/lib/adapters/telephony';
import { ProviderDetail } from '@/features/administration/providers/provider-detail';
import { ProviderIcon } from '@/features/administration/providers/provider-icon';
import { ProviderStagesSection } from '@/features/administration/providers/provider-stages-section';
import { listProviderAccounts } from '@/lib/domain/providers/accounts';
import { providerStages } from '@/lib/domain/providers/stages';
import { ProviderAccountSummary } from '@/features/administration/providers/accounts/provider-account-summary';
import { ProviderConfiguration } from '@/features/administration/providers/accounts/provider-configuration';

export const dynamic = 'force-dynamic';

const VIEWS = [
  ['overview', 'Overview'],
  ['services', 'Services'],
] as const;
type View = (typeof VIEWS)[number][0];

/**
 * The shared provider workbench uses registered generic account adapters. Twilio's subaccount and
 * number operations use its dedicated route, which Next resolves ahead of this dynamic segment.
 */
export default async function ProviderDetailPage({
  params,
  searchParams,
}: PageProps<'/organizations/[organizationId]/administration/providers/[providerKey]'>) {
  const { organizationId: goldId, providerKey } = await platformParams(params);
  await requirePlatformArea(goldId, 'platform.providers');
  const {organization: operating} = await requirePlatformScope(goldId);

  if (providerKey === telephonyProviderKey()) notFound(); // has its own route; never duplicated here

  const { view: requestedView, account: requestedAccount, configure } = await searchParams;
  const view: View = VIEWS.some(([key]) => key === requestedView) ? (requestedView as View) : 'overview';

  const db = await getDb();
  const [providers, services] = await Promise.all([listProviders(db), listProviderServicesFor(db, providerKey)]);
  const provider = providers.find((p) => p.key === providerKey);
  if (!provider) notFound();

  const hasAccountModel = GENERIC_ACCOUNT_PROVIDER_KEYS.has(providerKey);
  // Runtime usage follows the provider's registered services, independently of account support.
  const isAiRuntimeProvider = services.some((service) => service.kind === 'runtime');
  const [accounts, runtimeAssignments] = await Promise.all([
    hasAccountModel ? listProviderAccounts(db, { providerKey }) : Promise.resolve([]),
    isAiRuntimeProvider ? listAiRuntimeAssignments(db) : Promise.resolve([]),
  ]);
  const account = selectProviderAccount(accounts, typeof requestedAccount === 'string' ? requestedAccount : undefined);
  if (requestedAccount && requestedAccount !== 'new' && !account) notFound();
  const operations = account ? await providerOperationHistory(db, operating.id, account.id) : [];
  const canConfigure = hasAccountModel && (Boolean(account) || accounts.length === 0 || requestedAccount === 'new');
  const runtimeUsage = runtimeAssignments.filter((assignment) => assignment.providerKey === providerKey);
  // Asked of the API, which sends invitations, never read from this web project's own settings.
  const platformEmail = providerKey === 'resend' ? await platformEmailReadiness(db) : null;
  // Readiness is asked of the same facts the Providers list reads, so the two cannot disagree.
  const stages = providerStages({
    accountAdapter: hasAccountModel,
    accounts,
    services,
    runtimeAssignments: runtimeUsage.length,
    deploymentCredential: providerKey === 'resend' && platformEmail?.credentialSource === 'environment',
  });

  return (
    <AppPage>
      <PageHeader
        title={<span className="inline-flex items-center gap-3"><ProviderIcon providerKey={provider.key} label={provider.label} size="large" />{provider.label}</span>}
        breadcrumbLabel={provider.label}
        crumbs={[...platformAncestry(goldId, 'providers'), { label: PROVIDERS_LABEL, href: platformHref(goldId, 'providers') }]}
        configure={canConfigure}
        actions={hasAccountModel ? <>{account ? <ReviewWithAgent accountId={account.id} /> : null}<AccountCreateDialog providerKey={providerKey} label={provider.label} /></> : undefined}
      />

      <ViewNav
        label={`${provider.label} views`}
        current={view}
        views={VIEWS.map(([key, label]) => ({ key, label, href: platformHref(goldId, `providers/${providerKey}${key === 'overview' ? '' : `?view=${key}`}`) }))}
      />

      {view === 'services' ? (
        <ProviderDetail services={services} />
      ) : (
        <div className="flex flex-col gap-6">
          <ProviderStagesSection stages={stages} />
          {hasAccountModel && (account || accounts.length === 0) ? <ProviderAccountSummary account={account ?? null} /> : null}
          {hasAccountModel ? <ProviderAccountsTable goldId={goldId} providerKey={providerKey} accounts={accounts} /> : null}

          {hasAccountModel ? <ProviderOperationHistory goldId={goldId} accounts={accounts} operations={operations} /> : null}

          {platformEmail ? <PlatformEmailReadinessSection readiness={platformEmail} /> : null}

          {isAiRuntimeProvider ? (
            <Card as="section">
              <SectionHeading>AI answering</SectionHeading>
              {runtimeUsage.length === 0 ? (
                <p className="mt-2 text-sm text-muted">Not assigned to any AI job yet.</p>
              ) : (
                <DefinitionList>
                  {runtimeUsage.map((assignment) => (
                    <Detail key={assignment.capability} label={AI_CAPABILITY_LABEL[assignment.capability]}>
                      {assignment.providerServiceLabel} · {assignment.model}
                    </Detail>
                  ))}
                </DefinitionList>
              )}
              <a
                href={platformHref(goldId, 'ai-runtime')}
                className="mt-2 inline-block text-sm text-muted underline-offset-4 hover:underline"
              >
                Open AI answering →
              </a>
            </Card>
          ) : null}
        </div>
      )}

      {canConfigure ? (
        <ConfigureRegistrar
          widthKey="administration.provider.configuration"
          title={`Edit ${provider.label}`}
          settingsHref={platformHref(goldId, `providers/${providerKey}/configure?account=${account?.id ?? 'new'}`)}
          openOnArrival={configure === '1' && Boolean(account)}
        >
          <ProviderConfiguration
            providerKey={providerKey}
            account={account ?? undefined}
          />
        </ConfigureRegistrar>
      ) : null}
    </AppPage>
  );
}
