import { AppBrandPage } from '@/features/studio/app-brand-page';
import { BusinessProfileSettings } from '@/features/tenancy/business-profile-settings';
import { requireConfigurationTarget } from '@/lib/route/workspace-configuration';

export const dynamic = 'force-dynamic';

/**
 * The business's own words for records and its workspace page names, beside the sidebar they appear in:
 * the versioned business profile, the same record Setup edits. Changes no access, route or stored record name.
 */
export default async function StudioWordsPage({ params }: PageProps<'/organizations/[organizationId]/studio/app/words'>) {
  const { organizationId } = await params;
  await requireConfigurationTarget(organizationId, 'terminology');
  return (
    <AppBrandPage organizationId={organizationId} view="words">
      <BusinessProfileSettings organizationId={organizationId} />
    </AppBrandPage>
  );
}
