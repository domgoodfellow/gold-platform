'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { FormActions, FormError, FormField } from '@/components/controls/form';
import { SelectField } from '@/components/controls/select-field';
import { useOptionalSidebar } from '@/components/ui/sidebar';
import { useLocationNavigation } from '@/components/navigation/workspace-crumbs';
import { saveNavigationAction } from '@/features/account/navigation-actions';
import { NavigationLayoutChoice } from '@/features/account/navigation-layout-choice';
import { PersonalSetup } from '@/features/account/personal-setup';
import type { SidebarClosed } from '@/components/ui/sidebar-preferences';
import type { PersonalAppearancePreferences } from '@/lib/design-system';
import { DEFAULT_CHOICE_LAYOUTS, NAVIGATION_LAYOUTS, NAVIGATION_LAYOUT_LABELS, accountDefaultToSave, defaultChoice, isNavigationLayout, type NavigationLayout, type NavigationPreference, type SidebarRenderer } from '@/lib/navigation/layout-preference';

const FOLLOW_DEFAULT = 'default';

/**
 * Settings › Display › Sidebar navigation, the one place the sidebar's arrangement is chosen
 * (the account menu only opens Settings): the account's default (every browser and business) and
 * this browser's choice for this account, kept apart so it is plain which one a choice changes, and
 * what closing the sidebar leaves in this browser: its icons, or nothing. The
 * default shows what an account with none saved actually draws, the application default; choosing
 * that saves no layout. The samples are the person's own navigation, drawn by the real sidebar
 * renderer. The guided setup reopens here with the same controls; cancelling it keeps every saved choice.
 */
export function NavigationSettings({ preference, appearance, Navigation }: { preference: NavigationPreference; appearance: PersonalAppearancePreferences; Navigation?: SidebarRenderer }) {
  const projection = useLocationNavigation();
  const router = useRouter();
  const [saved, setSaved] = useState(preference);
  const [accountDefault, setAccountDefault] = useState<NavigationLayout>(defaultChoice(preference.accountDefault));
  const [browser, setBrowser] = useState<string>(preference.browserOverride ?? FOLLOW_DEFAULT);
  const sidebar = useOptionalSidebar();
  const savedClosed = sidebar?.closed ?? 'icons';
  const [closed, setClosed] = useState<SidebarClosed>(savedClosed);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const [guided, setGuided] = useState(false);
  const savedDefault = defaultChoice(saved.accountDefault);
  const savedBrowser = saved.browserOverride ?? FOLLOW_DEFAULT;
  const layoutDirty = accountDefault !== savedDefault || browser !== savedBrowser;
  const dirty = layoutDirty || closed !== savedClosed;

  function save() {
    setError(undefined);
    // Read and written by this browser alone, so it needs no account write.
    if (!layoutDirty) {
      sidebar?.setClosed(closed);
      toast.success('Navigation saved');
      return;
    }
    start(async () => {
      const result = await saveNavigationAction({
        ...(accountDefault !== savedDefault ? { accountDefault: accountDefaultToSave(accountDefault) } : {}),
        ...(browser !== savedBrowser ? { browserOverride: isNavigationLayout(browser) ? browser : null } : {}),
      }).catch(() => ({ ok: false as const, error: 'Unable to save your navigation. Your choices remain unsaved.' }));
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setSaved(result.preference);
      if (closed !== savedClosed) sidebar?.setClosed(closed);
      toast.success('Navigation saved');
      router.refresh();
    });
  }

  return (
    <section aria-labelledby="navigation-settings-heading" className="space-y-6 border-t border-border pt-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="navigation-settings-heading" className="text-lg font-semibold">Sidebar navigation</h2>
        <Button type="button" tone="secondary" size="small" onClick={() => setGuided(true)}>Open guided setup</Button>
      </div>
      <NavigationLayoutChoice
        legend="Default navigation"
        value={accountDefault}
        layouts={DEFAULT_CHOICE_LAYOUTS}
        onChange={(next) => { setAccountDefault(next); setError(undefined); }}
        Navigation={Navigation}
        sections={projection?.sections}
        organizationId={projection?.organizationId}
        disabled={pending}
      />
      <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
        <FormField id="navigation-browser-layout" label="This browser">
          {(props) => (
            <SelectField
              {...props}
              disabled={pending}
              value={browser}
              onValueChange={(next) => { setBrowser(next); setError(undefined); }}
              options={[
                { value: FOLLOW_DEFAULT, label: 'Use account default' },
                ...NAVIGATION_LAYOUTS.map((layout) => ({ value: layout, label: NAVIGATION_LAYOUT_LABELS[layout] })),
              ]}
            />
          )}
        </FormField>
        {sidebar ? (
          <FormField id="navigation-closed" label="When the sidebar is closed">
            {(props) => (
              <SelectField
                {...props}
                disabled={pending}
                value={closed}
                onValueChange={(next) => { setClosed(next as SidebarClosed); setError(undefined); }}
                options={[{ value: 'icons', label: 'Keep its icons' }, { value: 'hidden', label: 'Hide it completely' }]}
              />
            )}
          </FormField>
        ) : null}
      </div>
      {error ? <FormError>{error}</FormError> : null}
      <FormActions>
        <Button type="button" disabled={!dirty} loading={pending} onClick={save}>Save navigation</Button>
        <Button type="button" tone="secondary" disabled={!dirty || pending} onClick={() => { setAccountDefault(savedDefault); setBrowser(savedBrowser); setClosed(savedClosed); setError(undefined); }}>Discard navigation changes</Button>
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
