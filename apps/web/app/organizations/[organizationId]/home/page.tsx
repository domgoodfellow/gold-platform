import { redirect } from 'next/navigation';
import { HomeDashboard } from '@/features/home/home-dashboard';
import { resolveDashboardView } from '@/lib/application/home/dashboard-view';
import { loadHome } from '@/lib/application/home/load';
import { requireOrganization } from '@/lib/route/organization';

export const dynamic = 'force-dynamic';

/** Setup status is the organization header's control while the business is in SETUP, not a Home banner. */
export default async function HomePage({ params, searchParams }: PageProps<'/organizations/[organizationId]/home'>) {
  const { organizationId } = await params;
  const { db, organization } = await requireOrganization(organizationId);
  const query = await searchParams;
  // `?view=crm` names a business area's Dashboard detail view (ADR-064): its own page, when this person may open it.
  if (query.view !== undefined) {
    const detail = await resolveDashboardView(db, { organizationId, capabilities: organization.capabilities, view: query.view });
    if (detail) redirect(detail);
  }
  const data = await loadHome(db, organization, query);
  return <HomeDashboard key={`${organizationId}:${data.query.scope}:${data.query.attention}`} data={data} />;
}
