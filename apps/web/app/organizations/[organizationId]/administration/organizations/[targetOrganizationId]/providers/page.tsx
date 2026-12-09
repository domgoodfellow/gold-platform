import { platformParams } from '@/lib/route/platform';
import { requirePlatformArea } from '@/lib/route/platform';
import { PROVIDER_LABEL, platformHref } from '@/lib/navigation/administration';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AppPage } from '@/components/layout/app-page';
import { SectionHeading } from '@/components/surfaces/section';
import { DataTable } from '@/components/display/table';
import { DefinitionList, Detail } from '@/components/display/data';
import { getDb } from '@/lib/db/server';
import { telephonyProviderKey, telephonyResourceLabel } from '@/lib/adapters/telephony';
import { getTenant } from '@/lib/domain/platform/tenants';
import { getProviderAccount, listProviderOrganizationStandings } from '@/lib/domain/providers/accounts';
import { listProviderBindings, listProviderResources } from '@/lib/domain/providers/bindings';
import { localHealth } from '@/lib/domain/providers/reconciliation';
import { TenantHealthBadge } from '@/features/administration/providers/health-badge';
import { driftLabel } from '@/features/administration/providers/labels';
import { TenantWorkspaceHeader } from '@/features/administration/tenant-workspace';
import { ProvisionTwilioForm } from '@/features/administration/organizations/forms';
import { CopyField } from '@/components/controls/copy-field';
import { formatPhoneForDisplay } from '@/lib/display/phone';
import { providerResourceForDisplay } from '@/lib/application/administration/provider-resources';
import { resourceStatusLabel } from '@/features/administration/providers/labels';
import { NumberRowActions } from '@/features/administration/organizations/numbers';
import { loadNumberInventory, type NumberFinding, type NumberInventoryRow } from '@/lib/domain/providers/telephony-management';
import { SEVERAL_CANDIDATES } from '@/lib/domain/providers/twilio-provisioning';
import { ButtonLink } from '@/components/controls/button';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/display/data';
import { Card } from '@/components/surfaces/card';

export const dynamic = 'force-dynamic';

function when(value: string | null): string {
  return value ? new Date(value).toLocaleString() : 'Never';
}

export default async function TenantProviders({ params }: PageProps<'/organizations/[organizationId]/administration/organizations/[targetOrganizationId]/providers'>) {
  const { organizationId: goldId, targetOrganizationId: organizationId } = await platformParams(params);
  const permissions = await requirePlatformArea(goldId, 'platform.providers');
  const db = await getDb();
  const tenant = await getTenant(db, organizationId);
  if (!tenant) notFound();

  const providerKey = telephonyProviderKey();
  const [bindings, resources, [standing]] = await Promise.all([
    listProviderBindings(db, { organizationId }),
    listProviderResources(db, { organizationId }),
    listProviderOrganizationStandings(db, { providerKey, organizationId }),
  ]);
  const account = standing?.providerAccountId ? await getProviderAccount(db, standing.providerAccountId) : null;
  // Numbers are read from the carrier, so only for a calling account GildOps manages from here.
  let numbers: { rows: NumberInventoryRow[]; error: string | null } | null = null;
  if (standing?.bindingId && standing.externalAccountId && standing.providerAccountId && standing.bindingStatus !== 'failed') {
    try {
      numbers = { rows: (await loadNumberInventory(db, { organizationId })).rows, error: null };
    } catch (error) {
      numbers = { rows: [], error: error instanceof Error ? error.message : 'The carrier could not be read.' };
    }
  }
  const health = standing ? localHealth(standing) : 'not_provisioned';
  const canProvision = health === 'not_provisioned' || health === 'failed';

  return (
    <AppPage>
      <TenantWorkspaceHeader permissions={permissions} goldId={goldId} id={organizationId} name={tenant.name} currency={tenant.currency} />

      <Card as="section">
        <SectionHeading>Communications infrastructure</SectionHeading>
        <div className="mt-3 flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <TenantHealthBadge health={health} />
            <Link href={platformHref(goldId, 'providers/twilio?tab=organizations')} className="text-sm underline-offset-4 hover:underline">
              Open in Twilio
            </Link>
          </div>
          <DefinitionList>
            <Detail label="Owned by GildOps account">
              {standing?.bindingId ? (account ? account.label : 'GildOps’ own credential (no account recorded)') : '—'}
            </Detail>
            {account ? (
              <Detail label="Account connection">
                {account.verificationState === 'verified' ? 'Verified' : account.verificationState === 'failed' ? 'Failed verification' : 'Not verified'}
                {account.verificationState === 'verified' && account.metadata?.signing_secrets_readable === false ? ' · Cannot read signing secrets' : null}
              </Detail>
            ) : null}
            {standing?.bindingStatus === 'active' ? <Detail label="At Twilio">{driftLabel(standing.reconciliationState)}</Detail> : null}
            <Detail label="Subaccount">{standing?.externalAccountId ? <CopyField value={standing.externalAccountId} label="Subaccount ID" size="small" mono masked /> : '—'}</Detail>
            <Detail label="Resources">{standing?.resourceCount ?? 0}</Detail>
            <Detail label="Last verified">{when(standing?.lastVerifiedAt ?? null)}</Detail>
            <Detail label="Last reconciled">{when(standing?.lastReconciledAt ?? null)}</Detail>
            {standing?.lastError ? <Detail label="Last error">{standing.lastError}</Detail> : null}
            {standing?.reconciliationDetail ? <Detail label="Reconciliation">{standing.reconciliationDetail}</Detail> : null}
          </DefinitionList>
          {standing?.lastError === SEVERAL_CANDIDATES && account ? (
            <ButtonLink
              size="small"
              className="w-fit"
              href={platformHref(goldId, `providers/twilio/subaccounts/resolve?account=${account.id}&organization=${organizationId}`)}
            >
              Choose the subaccount to keep
            </ButtonLink>
          ) : canProvision ? (
            <div>
              <ProvisionTwilioForm organizationId={organizationId} />
              <p className="mt-1 text-sm text-muted">
                {health === 'failed' ? 'Retrying resumes where it stopped and never creates a second subaccount.' : 'Provisions under the default GildOps account.'}
              </p>
            </div>
          ) : null}
        </div>
      </Card>

      {numbers ? (
        <Card as="section" id="numbers" className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <SectionHeading>Phone numbers</SectionHeading>
            {standing?.bindingStatus === 'active' ? (
              <ButtonLink size="small" tone="primary" href={platformHref(goldId, `organizations/${organizationId}/providers/numbers`)}>
                Buy number
              </ButtonLink>
            ) : null}
          </div>
          {numbers.error ? (
            <Alert variant="destructive">
              <AlertTitle>The carrier could not be read</AlertTitle>
              <AlertDescription>{numbers.error}</AlertDescription>
            </Alert>
          ) : (
            <DataTable
              rows={numbers.rows}
              rowKey={(row) => row.sid}
              empty="No numbers in this calling account."
              columns={[
                { key: 'number', header: 'Number', emphasis: 'primary', cell: (row) => formatPhoneForDisplay(row.e164) },
                { key: 'finding', header: 'State', cell: (row) => <NumberFindingBadge finding={row.finding} /> },
                {
                  key: 'capabilities',
                  header: 'Supports',
                  cell: (row) => row.carrier ? (['voice', 'sms', 'mms'] as const).filter((key) => row.carrier!.capabilities[key]).map((key) => key.toUpperCase()).join(', ') || '—' : '—',
                },
                { key: 'assignments', header: 'Assigned to', numeric: true, cell: (row) => row.assignments },
                { key: 'bought', header: 'Bought', cell: (row) => (row.carrier ? when(row.carrier.createdAt) : '—') },
              ]}
              actions={(row) => (
                <NumberRowActions organizationId={organizationId} numberSid={row.sid} e164={row.e164} finding={row.finding} assignments={row.assignments} />
              )}
            />
          )}
        </Card>
      ) : null}

      <Card as="section" className="flex flex-col gap-3">
        <SectionHeading>Recorded by GildOps</SectionHeading>
        <DataTable
          rows={bindings}
          rowKey={(row) => row.id}
          empty="No bindings."
          columns={[
            { key: 'provider', header: PROVIDER_LABEL, emphasis: 'primary', cell: (row) => row.providerKey },
            { key: 'status', header: 'Status', cell: (row) => row.status },
            { key: 'external', header: 'External account ID', cell: (row) => row.externalAccountId ? <CopyField value={row.externalAccountId} label="External account ID" size="small" mono masked /> : '—' },
            { key: 'verified', header: 'Last verified', cell: (row) => (row.lastVerifiedAt ? new Date(row.lastVerifiedAt).toLocaleString() : 'Not verified') },
            { key: 'error', header: 'Last error', cell: (row) => row.lastError ?? '—' },
          ]}
        />
        <DataTable
          rows={resources.map(providerResourceForDisplay)}
          rowKey={(row) => row.id}
          empty="No resources."
          columns={[
            { key: 'type', header: 'Resource', emphasis: 'primary', cell: (row) => row.e164 ? formatPhoneForDisplay(row.e164) : telephonyResourceLabel(row.resourceType) },
            { key: 'external', header: 'Identifier', cell: (row) => <CopyField value={row.externalId} label={`${telephonyResourceLabel(row.resourceType)} identifier`} size="small" mono masked /> },
            { key: 'status', header: 'Status', cell: (row) => resourceStatusLabel(row.status) },
            { key: 'verified', header: 'Last verified', cell: (row) => (row.lastVerifiedAt ? new Date(row.lastVerifiedAt).toLocaleString() : 'Not verified') },
          ]}
        />
      </Card>
    </AppPage>
  );
}

const FINDING: Record<NumberFinding, { label: string; tone: 'neutral' | 'success' | 'danger' }> = {
  ready: { label: 'Ready', tone: 'success' },
  callbacks_wrong: { label: 'Calls not reaching GildOps', tone: 'danger' },
  unregistered: { label: 'Not registered', tone: 'danger' },
  missing_at_carrier: { label: 'Missing at carrier', tone: 'danger' },
  released: { label: 'Released', tone: 'neutral' },
};

function NumberFindingBadge({ finding }: { finding: NumberFinding }) {
  return <Badge tone={FINDING[finding].tone}>{FINDING[finding].label}</Badge>;
}
