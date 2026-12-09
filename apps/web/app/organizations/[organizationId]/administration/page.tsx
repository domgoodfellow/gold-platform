import { platformParams } from '@/lib/route/platform';
import { PlatformOverview } from '@/features/administration/platform-overview';
import { administrationDashboard } from '@/lib/application/administration/platform-overview';
import { requirePlatformScope } from '@/lib/route/platform';

export const dynamic = 'force-dynamic';

export default async function PlatformPage({ params }: PageProps<'/organizations/[organizationId]/administration'>) {
  const { organizationId: goldId } = await platformParams(params);
  const { db, permissions, organization } = await requirePlatformScope(goldId);
  const data = await administrationDashboard(db, permissions, organization.id);
  return <PlatformOverview goldId={goldId} {...data} />;
}
