import { SettingsPageHeader } from '@/features/settings/settings-page-frame';
import { PersonalSettingsShell } from '@/features/account/personal-settings-shell';
import { AccountSectionNav } from '@/features/account/account-section-nav';
import { DisplayPreferences } from '@/features/appearance/appearance-editor';
import { NavigationSettingsView } from '@/features/account/navigation-settings-view';
import { getAccountPreferences } from '@/lib/domain/identity/appearance';
import { readNavigationPreference } from '@/lib/route/navigation-layout';
import { getDb } from '@/lib/db/server';

export const dynamic = 'force-dynamic';

/** Personal settings → Display: comfort and the sidebar's arrangement. How the app looks is the business's, in Studio (ADR-081). */
export default async function DisplayPage({ searchParams }: PageProps<'/settings/account/display'>) {
  const { org } = await searchParams;
  const { accountId, appearance, navigationLayout } = await getAccountPreferences(await getDb());
  const navigation = await readNavigationPreference(accountId, navigationLayout);
  // Keyed by what is saved, so a save from the guided setup redraws the navigation choices from the new values.
  const savedKey = JSON.stringify(navigation);
  return <PersonalSettingsShell returnOrganizationId={typeof org === 'string' ? org : undefined}>
    {({ organizationId }) => <div className="space-y-6"><SettingsPageHeader title="Display" />
      {!organizationId && <AccountSectionNav organizationId={organizationId} />}
      <DisplayPreferences saved={appearance} inheritLabel={organizationId ? 'Same as business' : undefined} />
      <NavigationSettingsView key={savedKey} preference={navigation} appearance={appearance} />
    </div>}
  </PersonalSettingsShell>;
}
