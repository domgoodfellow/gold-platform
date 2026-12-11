'use client';

import { OrgNav } from '@/features/shell/org-shell';
import { NavigationSettings } from '@/features/account/navigation-settings';
import type { PersonalAppearancePreferences } from '@/lib/design-system';
import type { NavigationPreference } from '@/lib/navigation/layout-preference';

/** The route hands the settings the shell's own renderer, so the samples are the sidebar itself. */
export function NavigationSettingsView({ preference, appearance }: { preference: NavigationPreference; appearance: PersonalAppearancePreferences }) {
  return <NavigationSettings preference={preference} appearance={appearance} Navigation={OrgNav} />;
}
