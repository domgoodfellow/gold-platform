import { BrandEditor } from '@/features/branding/brand-editor';
import { SettingsPageFrame, SettingsPageHeader } from '@/features/settings/settings-page-frame';
import { getAppStyle, getBrand, logoUrl } from '@/lib/domain/branding/brand';
import { requireOrganization } from '@/lib/route/organization';

export const dynamic = 'force-dynamic';

/**
 * How this business looks: logo, brand colours, lettering and its app's own style (Studio's App & brand
 * draws the same editor). What it says about itself
 * lives in Public profile and where it is reached in Domains, each under its own owner.
 */
export default async function BrandingSettingsPage({
  params,
}: PageProps<'/organizations/[organizationId]/settings/branding'>) {
  const { organizationId } = await params;
  const { db, organization } = await requireOrganization(organizationId);
  const [brand, appStyle] = await Promise.all([getBrand(db, { organizationId }), getAppStyle(db, { organizationId })]);
  const mayManage = organization.capabilities.includes('organization.manage');

  return (
    <SettingsPageFrame width="fluid">
      <SettingsPageHeader
        title="Branding"
      />
      <BrandEditor
        organizationId={organizationId}
        brand={brand}
        appStyle={appStyle}
        logoUrl={brand.logoPath ? logoUrl(db, brand.logoPath) : null}
        name={organization.name}
        readOnly={!mayManage}
      />
    </SettingsPageFrame>
  );
}
