import { platformParams } from '@/lib/route/platform';
import { requirePlatformArea } from '@/lib/route/platform';
import { platformHref } from '@/lib/navigation/administration';
import { redirect } from 'next/navigation';
import { AppPage } from '@/components/layout/app-page';
import { SectionHeading } from '@/components/surfaces/section';
import { DataTable } from '@/components/display/table';
import { getDb } from '@/lib/db/server';
import { getTenant, listFailures } from '@/lib/domain/platform/tenants';
import { listProviderSyncFailures } from '@/lib/domain/commercial/usage';
import { TenantWorkspaceHeader } from '@/features/administration/tenant-workspace';
import { Card } from '@/components/surfaces/card';

export const dynamic = 'force-dynamic';
export default async function TenantFailures({ params }: PageProps<'/organizations/[organizationId]/administration/organizations/[targetOrganizationId]/failures'>) {
  const { organizationId: goldId, targetOrganizationId: organizationId } = await platformParams(params);
  const permissions = await requirePlatformArea(goldId, 'platform.organizations'); const db = await getDb(); const tenant = await getTenant(db, organizationId); if (!tenant) redirect(platformHref(goldId, 'organizations'));
  const [failures, syncFailures] = await Promise.all([listFailures(db), listProviderSyncFailures(db, { organizationId })]); const tenantFailures = failures.filter((failure) => failure.organizationId === organizationId);
  return <AppPage><TenantWorkspaceHeader permissions={permissions} goldId={goldId} id={organizationId} name={tenant.name} currency={tenant.currency} /><Card as="section"><SectionHeading>Operational failures</SectionHeading><div className="mt-4"><DataTable rows={tenantFailures} rowKey={(row) => `${row.occurredAt}-${row.subject}`} empty="No platform failures for this business." columns={[{ key: 'kind', header: 'Kind', emphasis: 'primary', cell: (row) => row.kind }, { key: 'subject', header: 'Subject', cell: (row) => row.subject || '—' }, { key: 'detail', header: 'Detail', cell: (row) => row.detail || '—' }, { key: 'occurred', header: 'Occurred', cell: (row) => new Date(row.occurredAt).toLocaleString() }]} /></div></Card><Card as="section"><SectionHeading>Reconciliation failures</SectionHeading><div className="mt-4"><DataTable rows={syncFailures} rowKey={(row) => row.id} empty="No reconciliation failures." columns={[{ key: 'meter', header: 'Meter', emphasis: 'primary', cell: (row) => row.meterId ?? '—' }, { key: 'detail', header: 'Detail', cell: (row) => row.detail }, { key: 'occurred', header: 'Occurred', cell: (row) => new Date(row.occurredAt).toLocaleString() }]} /></div></Card></AppPage>;
}
