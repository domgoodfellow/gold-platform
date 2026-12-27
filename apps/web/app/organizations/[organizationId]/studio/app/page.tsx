import { AppPage } from '@/components/layout/app-page';
import { PageHeader } from '@/components/headers/page-header';
import { BrandEditor } from '@/features/branding/brand-editor';
import { getAppStyle, getBrand, logoUrl } from '@/lib/domain/branding/brand';
import { workspaceAncestry } from '@/lib/navigation/workspaces';
import { requireOrganization } from '@/lib/route/organization';

export const dynamic = 'force-dynamic';

/** The business's own version of the app, and the brand it shares with what customers see. The editor is Branding's. */
export default async function StudioAppPage({ params }: PageProps<'/organizations/[organizationId]/studio/app'>) {
  const { organizationId } = await params;
  const { db, organization } = await requireOrganization(organizationId);
  const [brand, appStyle] = await Promise.all([getBrand(db, { organizationId }), getAppStyle(db, { organizationId })]);
  return (
    <AppPage>
      <PageHeader title="App & brand" crumbs={workspaceAncestry(organizationId, 'studio-app')} />
      <BrandEditor
        organizationId={organizationId} brand={brand} appStyle={appStyle} name={organization.name}
        logoUrl={brand.logoPath ? logoUrl(db, brand.logoPath) : null}
        readOnly={!organization.capabilities.includes('organization.manage')}
      />
    </AppPage>
  );
}
