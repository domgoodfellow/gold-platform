import { AppPage } from '@/components/layout/app-page';
import { PageHeader } from '@/components/headers/page-header';
import { NavigationExperimentView } from '@/features/administration/navigation-design/navigation-experiment-view';
import { platformAncestry } from '@/lib/navigation/administration';
import { readNavigationPreference } from '@/lib/route/navigation-layout';
import { platformParams, requirePlatformArea } from '@/lib/route/platform';
import { getAccountPreferences } from '@/lib/domain/identity/appearance';
import { getDb } from '@/lib/db/server';

export const dynamic = 'force-dynamic';

/**
 * Administration → Developer → Navigation design: GildOps staff compare every sidebar layout over the
 * real projection at any address and width, and set one as their layout in this browser — the same
 * personal override Settings › Appearance writes (ADR-063, ADR-064). The guard is the Platform one:
 * GildOps' operating organization, membership of it, and the interface-design permission read live
 * from the person's own staff row. Anybody else, including a business's owner, gets not-found.
 */
export default async function NavigationDesignPage({ params }: PageProps<'/organizations/[organizationId]/administration/developer/navigation'>) {
  const { organizationId } = await platformParams(params);
  // Like every Administration page, it names the permission its registry entry requires (`INTERFACE_DESIGN_CAPABILITY`).
  await requirePlatformArea(organizationId, 'platform.developer');
  const { accountId, navigationLayout } = await getAccountPreferences(await getDb());
  const applied = (await readNavigationPreference(accountId, navigationLayout)).layout;
  return (
    <AppPage>
      <PageHeader title="Navigation design" crumbs={platformAncestry(organizationId, 'navigation-design')} />
      <NavigationExperimentView organizationId={organizationId} applied={applied} />
    </AppPage>
  );
}
