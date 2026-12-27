import { WorkspaceConfigure } from '@/features/settings/workspace-configure';
import { StudioHome } from '@/features/studio/studio-home';
import { studioOverview } from '@/lib/application/studio/studio-overview';
import { requireOrganization } from '@/lib/route/organization';

export const dynamic = 'force-dynamic';

export default async function StudioPage({ params }: PageProps<'/organizations/[organizationId]/studio'>) {
  const { organizationId } = await params;
  const { db, organization } = await requireOrganization(organizationId);
  const mayManage = organization.capabilities.includes('organization.manage');
  const overview = await studioOverview(db, { organizationId, slug: organization.slug, organizationName: organization.name, mayManageWebsite: mayManage, mayEditWebsite: organization.capabilities.includes('website.edit') });
  return <StudioHome organizationId={organizationId} organizationName={organization.name} timezone={organization.timezone} capabilities={organization.capabilities} overview={overview} configure={<WorkspaceConfigure organizationId={organizationId} workspace="studio" />} />;
}
