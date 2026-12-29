import { getBusinessProfile, RENAMABLE_PAGES } from '@/lib/domain/tenancy/business-profile';
import { loadConfigurationContext } from '@/lib/route/workspace-configuration';
import { projectShell } from '@/lib/navigation/shell';
import { BusinessProfileForm, type RenamablePage } from './business-profile-form';

/** The words editor over the pages this person's own sidebar shows, so every name offered is one they can see change. */
export async function BusinessProfileSettings({ organizationId, embedded = false }: { organizationId: string; embedded?: boolean }) {
  const { db, organization, gate } = await loadConfigurationContext(organizationId);
  if (!organization.capabilities.includes('organization.manage')) return null;
  const profile = await getBusinessProfile(db, organizationId);
  const sections = projectShell({ organizationId, ...gate });
  const pages: RenamablePage[] = sections.flatMap((section) => section.items.flatMap((item) => item.destinations
    ? item.destinations.map((page) => ({ key: page.key, label: page.label, workspace: item.label }))
    : [{ key: item.key, label: item.label, workspace: 'Everywhere' }]))
    .filter((page) => RENAMABLE_PAGES.has(page.key));
  return <BusinessProfileForm organizationId={organizationId} profile={profile} pages={pages} sections={sections} embedded={embedded} />;
}
