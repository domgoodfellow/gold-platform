import { Hint } from '@/components/controls/inputs';
import { ProfileForm } from '@/features/public-profile/profile-form';
import { AppBrandPage } from '@/features/studio/app-brand-page';
import { publicProfile } from '@/lib/domain/tenancy/profile';
import { requireOrganization } from '@/lib/route/organization';
import { updateProfileAction } from '@/features/settings/organization-actions';
import { Card } from '@/components/surfaces/card';

export const dynamic = 'force-dynamic';

/** What the business says about itself: read by its website footer, booking page and portal. */
export default async function StudioPublicProfilePage({
  params,
}: PageProps<'/organizations/[organizationId]/studio/app/profile'>) {
  const { organizationId } = await params;
  const { db, organization } = await requireOrganization(organizationId);
  const profile = await publicProfile(db, { organizationId, fallbackName: organization.name });
  const mayManage = organization.capabilities.includes('organization.manage');

  return (
    <AppBrandPage organizationId={organizationId} view="profile">
      {mayManage ? (
        <div className="max-w-xl">
          <ProfileForm organizationId={organizationId} profile={profile} action={updateProfileAction} />
        </div>
      ) : (
        <Card><Hint>
          Your role, {organization.role}, cannot change what this business says about itself.
        </Hint></Card>
      )}
    </AppBrandPage>
  );
}
