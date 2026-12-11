import { AppPage } from '@/components/layout/app-page';
import { CollectionHeader } from '@/components/patterns/collection-header';
import { ApplyNavigationLayout } from '@/features/studio/interface/navigation-experiment';
import { NavigationExperimentView } from '@/features/studio/interface/navigation-experiment-view';
import { INTERFACE_DESIGN_CAPABILITY } from '@/lib/interface-design';
import { areaHref, workspaceLabel } from '@/lib/navigation/workspaces';
import { readNavigationPreference } from '@/lib/route/navigation-layout';
import { requirePlatformArea } from '@/lib/route/platform';
import { getAccountPreferences } from '@/lib/domain/identity/appearance';
import { getDb } from '@/lib/db/server';

export const dynamic = 'force-dynamic';

/**
 * Studio → Interface design → Navigation: GildOps staff compare the sidebar arrangements over the
 * real projection at any address and width, and set one as their layout in this browser — the same
 * personal override Settings › Appearance writes (ADR-063). The guard is the Platform one:
 * GildOps' operating organization, membership of it, and the interface-design permission read live
 * from the person's own staff row. Anybody else, including a business's owner, gets not-found.
 */
export default async function NavigationExperimentPage({ params }: PageProps<'/organizations/[organizationId]/studio/interface/navigation'>) {
  const { organizationId } = await params;
  await requirePlatformArea(organizationId, INTERFACE_DESIGN_CAPABILITY);
  const { accountId, navigationLayout } = await getAccountPreferences(await getDb());
  const applied = (await readNavigationPreference(accountId, navigationLayout)).layout;
  return (
    <AppPage>
      <CollectionHeader
        title="Navigation"
        crumbs={[{ label: workspaceLabel('studio'), href: areaHref(organizationId, 'studio') }, { label: 'Interface design' }]}
        actions={<ApplyNavigationLayout applied={applied} />}
      />
      <NavigationExperimentView organizationId={organizationId} applied={applied} />
    </AppPage>
  );
}
