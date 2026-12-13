'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { FormActions, FormError, FormField } from '@/components/controls/form';
import { SelectField } from '@/components/controls/select-field';
import { useLocationNavigation } from '@/components/navigation/workspace-crumbs';
import { saveNavigationAction } from '@/features/account/navigation-actions';
import { NavigationLayoutChoice } from '@/features/account/navigation-layout-choice';
import { PersonalSetup } from '@/features/account/personal-setup';
import type { PersonalAppearancePreferences } from '@/lib/design-system';
import { ACCOUNT_DEFAULT_LAYOUTS, NAVIGATION_LAYOUTS, NAVIGATION_LAYOUT_LABELS, isAccountDefaultLayout, isNavigationLayout, type AccountDefaultLayout, type NavigationPreference, type SidebarRenderer } from '@/lib/navigation/layout-preference';

/** What the account-default choice shows for an account that has saved none: the established layout. */
const ACCOUNT_FALLBACK: AccountDefaultLayout = 'contextual';

const FOLLOW_DEFAULT = 'default';

/**
 * Settings › Appearance › Navigation: the account's default layout (every browser and business)
 * and this browser's layout for this account, kept apart so it is plain which one a choice changes.
 * The samples are the person's own navigation, drawn by the real sidebar renderer. The guided setup
 * reopens here with the same controls; cancelling it keeps every saved choice.
 */
export function NavigationSettings({ preference, appearance, Navigation }: { preference: NavigationPreference; appearance: PersonalAppearancePreferences; Navigation?: SidebarRenderer }) {
  const projection = useLocationNavigation();
  const router = useRouter();
  const [saved, setSaved] = useState(preference);
  const [accountDefault, setAccountDefault] = useState<AccountDefaultLayout>(preference.accountDefault ?? ACCOUNT_FALLBACK);
  const [browser, setBrowser] = useState<string>(preference.browserOverride ?? FOLLOW_DEFAULT);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const [guided, setGuided] = useState(false);
  const savedDefault = saved.accountDefault ?? ACCOUNT_FALLBACK;
  const savedBrowser = saved.browserOverride ?? FOLLOW_DEFAULT;
  const dirty = accountDefault !== savedDefault || browser !== savedBrowser;

  function save() {
    setError(undefined);
    start(async () => {
      const result = await saveNavigationAction({
        ...(accountDefault !== savedDefault ? { accountDefault } : {}),
        ...(browser !== savedBrowser ? { browserOverride: isNavigationLayout(browser) ? browser : null } : {}),
      }).catch(() => ({ ok: false as const, error: 'Unable to save your navigation. Your choices remain unsaved.' }));
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setSaved(result.preference);
      toast.success('Navigation saved');
      router.refresh();
    });
  }

  return (
    <section aria-labelledby="navigation-settings-heading" className="space-y-6 border-t border-border pt-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="navigation-settings-heading" className="text-lg font-semibold">Navigation</h2>
        <Button type="button" tone="secondary" size="small" onClick={() => setGuided(true)}>Open guided setup</Button>
      </div>
      <NavigationLayoutChoice
        legend="My default layout"
        value={accountDefault}
        layouts={ACCOUNT_DEFAULT_LAYOUTS}
        onChange={(next) => { if (isAccountDefaultLayout(next)) setAccountDefault(next); setError(undefined); }}
        Navigation={Navigation}
        sections={projection?.sections}
        organizationId={projection?.organizationId}
        disabled={pending}
      />
      <div className="max-w-sm">
        <FormField id="navigation-browser-layout" label="Layout in this browser" hint="Overrides your default on this browser only.">
          {(props) => (
            <SelectField
              {...props}
              disabled={pending}
              value={browser}
              onValueChange={(next) => { setBrowser(next); setError(undefined); }}
              options={[
                { value: FOLLOW_DEFAULT, label: 'Use my default' },
                ...NAVIGATION_LAYOUTS.map((layout) => ({ value: layout, label: NAVIGATION_LAYOUT_LABELS[layout] })),
              ]}
            />
          )}
        </FormField>
      </div>
      {error ? <FormError>{error}</FormError> : null}
      <FormActions>
        <Button type="button" disabled={!dirty} loading={pending} onClick={save}>Save navigation</Button>
        <Button type="button" tone="secondary" disabled={!dirty || pending} onClick={() => { setAccountDefault(savedDefault); setBrowser(savedBrowser); setError(undefined); }}>Discard navigation changes</Button>
      </FormActions>
      <PersonalSetup
        key={guided ? 'open' : 'closed'}
        mode="replay"
        open={guided}
        onOpenChange={setGuided}
        Navigation={Navigation}
        sections={projection?.sections}
        organizationId={projection?.organizationId}
        navigation={saved}
        appearance={appearance}
      />
    </section>
  );
}
