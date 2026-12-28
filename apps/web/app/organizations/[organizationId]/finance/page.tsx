import { WorkspaceConfigure } from '@/features/settings/workspace-configure';
import { FinanceHome } from '@/features/finance/home/finance-home';
import { loadFinanceOperating } from '@/lib/application/finance/operating';
import { todayInZone } from '@/lib/domain/scheduling/window';
import { loadConfigurationContext } from '@/lib/route/workspace-configuration';
import { requireOrganization } from '@/lib/route/organization';
import { readDashboardLayout } from '@/lib/domain/preferences/dashboard-layouts';
import { FINANCE_WIDGETS, financeDashboardAccess } from '@/lib/application/finance/dashboard-widgets';

export const dynamic = 'force-dynamic';
export default async function FinancePage({ params, searchParams }: PageProps<'/organizations/[organizationId]/finance'>) {
  const { organizationId } = await params;
  const query = await searchParams;
  await requireOrganization(organizationId);
  const { db, organization, gate } = await loadConfigurationContext(organizationId);
  const today = todayInZone(organization.timezone);
  // What the Dashboard reads follows the Features this business holds, the resolver its navigation, pages and commands use.
  const access = financeDashboardAccess({ features: gate.featureAvailability, capabilities: organization.capabilities });
  // The layout is this person's presentation only; it is read beside the data, never instead of a permission check.
  const [data, layout] = await Promise.all([
    loadFinanceOperating(db, { organizationId, today, timezone: organization.timezone, month: typeof query.month === 'string' ? query.month : undefined, access }),
    readDashboardLayout(db, { organizationId, workspace: 'finance', registry: FINANCE_WIDGETS }),
  ]);
  return <FinanceHome organizationId={organizationId} today={today} timezone={organization.timezone} data={data} capabilities={organization.capabilities} layout={layout} configure={<WorkspaceConfigure organizationId={organizationId} workspace="finance" size="small" compact />} />;
}
