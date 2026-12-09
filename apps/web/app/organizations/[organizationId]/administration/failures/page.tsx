import { platformParams } from '@/lib/route/platform';
import { requirePlatformArea } from '@/lib/route/platform';
import { platformAncestry, platformHref } from '@/lib/navigation/administration';
import Link from 'next/link';
import { AppPage } from '@/components/layout/app-page';
import { SectionHeading } from '@/components/surfaces/section';
import { PageHeader } from '@/components/headers/page-header';
import { DataTable } from '@/components/display/table';
import { getDb } from '@/lib/db/server';
import { listProviderSyncFailures } from '@/lib/domain/commercial/usage';
import { listFailures, listTenants } from '@/lib/domain/platform/tenants';
import { PLATFORM_PROCESSES } from '@/features/administration/operations/platform-processes';
import { failureKindLabel } from '@/features/administration/providers/labels';
import { Card } from '@/components/surfaces/card';

export default async function FailuresPage({ params }: PageProps<'/organizations/[organizationId]/administration/failures'>) {
  const { organizationId: goldId } = await platformParams(params);
  const permissions = await requirePlatformArea(goldId, 'platform.health');
  const db = await getDb();
  const [{ tenants }, failures, syncFailures] = await Promise.all([listTenants(db), listFailures(db), listProviderSyncFailures(db)]);
  const names = new Map(tenants.map((tenant) => [tenant.id, tenant.name]));
  const organizationLink = (id: string | null) => id ? permissions.has('platform.organizations') ? <Link href={platformHref(goldId, `organizations/${id}/failures`)} className="underline underline-offset-4">{names.get(id) ?? id}</Link> : names.get(id) ?? id : 'Platform-wide';
  return <AppPage><PageHeader title="Failures" crumbs={platformAncestry(goldId, 'failures')} /><Card as="section"><SectionHeading>Operational failures</SectionHeading><div className="mt-3"><DataTable rows={failures} rowKey={(row) => `${row.organizationId}-${row.occurredAt}-${row.subject}`} empty="No operational failures recorded." columns={[{ key: 'organization', header: 'Organization', emphasis: 'primary', cell: (row) => organizationLink(row.organizationId) }, { key: 'kind', header: 'Kind', cell: (row) => failureKindLabel(row.kind) }, { key: 'subject', header: 'Subject', cell: (row) => row.subject || '—' }, { key: 'occurred', header: 'Occurred', cell: (row) => new Date(row.occurredAt).toLocaleString() }, { key: 'detail', header: 'Detail', visibility: 'card-only', cell: (row) => row.detail || '—' }]} /></div></Card><Card as="section"><SectionHeading>Reconciliation failures</SectionHeading><div className="mt-3"><DataTable rows={syncFailures} rowKey={(row) => row.id} empty="No reconciliation failures recorded." columns={[{ key: 'organization', header: 'Organization', emphasis: 'primary', cell: (row) => organizationLink(row.organizationId) }, { key: 'meter', header: 'Meter', cell: (row) => row.meterId ?? '—' }, { key: 'occurred', header: 'Occurred', cell: (row) => new Date(row.occurredAt).toLocaleString() }, { key: 'detail', header: 'Detail', cell: (row) => row.detail }]} /></div></Card><Card as="section"><SectionHeading>Scheduled work and callbacks</SectionHeading><div className="mt-3"><DataTable rows={[...PLATFORM_PROCESSES]} rowKey={(row) => row.entry} empty="None." columns={[{ key: 'name', header: 'Process', emphasis: 'primary', cell: (row) => row.name }, { key: 'runs', header: 'Runs', cell: (row) => row.runs }, { key: 'entry', header: 'Entry', cell: (row) => <code className="text-xs">{row.entry}</code> }, { key: 'does', header: 'Does', visibility: 'card-only', cell: (row) => row.does }]} /></div></Card></AppPage>;
}
