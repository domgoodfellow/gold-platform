import { BrandEditor } from '@/features/branding/brand-editor';
import { AppBrandPage } from '@/features/studio/app-brand-page';
import { getAppStyle, getBrand, logoUrl } from '@/lib/domain/branding/brand';
import { requireOrganization } from '@/lib/route/organization';

export const dynamic = 'force-dynamic';

/** The one look a business has: its app's style, and the logo, colours and typefaces it shares with what customers see. */
export default async function StudioAppPage({ params }: PageProps<'/organizations/[organizationId]/studio/app'>) {
  const { organizationId } = await params;
  const { db, organization } = await requireOrganization(organizationId);
  const [brand, appStyle] = await Promise.all([getBrand(db, { organizationId }), getAppStyle(db, { organizationId })]);
  return (
    <AppBrandPage organizationId={organizationId} view="look">
      <BrandEditor
        organizationId={organizationId} brand={brand} appStyle={appStyle} name={organization.name}
        logoUrl={brand.logoPath ? logoUrl(db, brand.logoPath) : null}
        readOnly={!organization.capabilities.includes('organization.manage')}
      />
    </AppBrandPage>
  );
}
