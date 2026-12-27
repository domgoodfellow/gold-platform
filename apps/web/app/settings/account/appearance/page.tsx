import { SettingsPageHeader } from '@/features/settings/settings-page-frame';
import { PersonalSettingsShell } from '@/features/account/personal-settings-shell';
import { AccountSectionNav } from '@/features/account/account-section-nav';
import { AppearanceEditor } from '@/features/appearance/appearance-editor';
import { NavigationSettingsView } from '@/features/account/navigation-settings-view';
import { getAccountPreferences } from '@/lib/domain/identity/appearance';
import { readNavigationPreference } from '@/lib/route/navigation-layout';
import { getAppStyle } from '@/lib/domain/branding/brand';
import { requireOrganization } from '@/lib/route/organization';
import type { PersonalAppearancePreferences } from '@/lib/design-system';
import { getDb } from '@/lib/db/server';

export const dynamic = 'force-dynamic';

/** A member's own appearance, over how their business's app looks. */
async function BusinessAppearance({ organizationId, saved }: { organizationId: string; saved: PersonalAppearancePreferences }) {
  const { db, organization } = await requireOrganization(organizationId);
  return <AppearanceEditor saved={saved} business={{ name: organization.name, style: await getAppStyle(db, { organizationId }) }} />;
}

export default async function AppearancePage({ searchParams }: PageProps<'/settings/account/appearance'>) {
  const { org } = await searchParams;
  const { accountId, appearance, navigationLayout } = await getAccountPreferences(await getDb());
  const navigation = await readNavigationPreference(accountId, navigationLayout);
  // Keyed by what is saved, so a save from the guided setup redraws the navigation choices from the new values.
  const savedKey = JSON.stringify(navigation);
  return <PersonalSettingsShell returnOrganizationId={typeof org === 'string' ? org : undefined}>
    {({ organizationId }) => <div className="space-y-6"><SettingsPageHeader title="Appearance" />
      {!organizationId && <AccountSectionNav organizationId={organizationId} />}
      {organizationId ? <BusinessAppearance organizationId={organizationId} saved={appearance} /> : <AppearanceEditor saved={appearance} />}
      <NavigationSettingsView key={savedKey} preference={navigation} appearance={appearance} />
    </div>}
  </PersonalSettingsShell>;
}
