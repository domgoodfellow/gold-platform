'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { Toaster } from 'sonner';
import { Button } from '@/components/controls/button';
import { ShellLayoutProvider } from '@/components/layout/shell-layout-context';
import type { SidebarPreferences } from '@/components/ui/sidebar-preferences';
import { PageDrawer, PageDrawerBody, PageDrawerContent, PageDrawerHeader, PageDrawerTitle, PageDrawerTrigger } from '@/components/panels/page-drawer';
import { VisualScope } from '@/components/ui/visual-scope';
import { NavigationSettingsView } from '@/features/account/navigation-settings-view';
import { OrganizationFrame } from '@/features/shell/org-shell';
import type { PersonalAppearancePreferences } from '@/lib/design-system';
import type { NavigationPreference } from '@/lib/navigation/layout-preference';
import { SAMPLE_ORGANIZATION_ID, sampleShellSections } from '@/lib/navigation/workspace-switcher';

/**
 * Development-only: the real organization shell (`OrganizationFrame`, so the real sidebar, header,
 * account menu, page drawer host and Agent rail) over a sample business with every workspace. No
 * sign-in, no database and no provider: the sidebar's pointer geometry, collapse, drawer hold and
 * account menu can be exercised in a browser in isolation (`tests/browser/design/sidebar-geometry.spec.ts`).
 * Its links point at the sample business, which this server never serves. `settings` draws the
 * Sidebar navigation section in the page, for looking at only: saving it needs a signed-in account.
 */
export function SidebarFixture({ navigation, appearance, shell, settings = false }: { navigation: NavigationPreference; appearance: PersonalAppearancePreferences; shell: SidebarPreferences; settings?: boolean }) {
  const sections = useMemo(() => sampleShellSections(), []);
  const [drawerOpen, setDrawerOpen] = useState(false);
  return (
    <VisualScope selection={appearance} className="min-h-full">
      <ShellLayoutProvider value={{ ...shell, preferenceScope: null }}>
        <OrganizationFrame
          organizationId={SAMPLE_ORGANIZATION_ID}
          name="Sample business"
          role="Owner"
          mark={<span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded bg-foreground text-sm font-semibold text-background">S</span>}
          organizations={[]}
          sections={sections}
          settings={[]}
          settingsSearch={[]}
          locked={false}
          email="operator@example.test"
          displayName="Sample operator"
          signOutAction={async () => {}}
          navigation={navigation}
          setupPending
          setupStatus={{ state: 'open', mayLaunch: true, ready: 3, total: 6, required: [{ key: 'domains', label: 'Domains', message: 'Choose a public address.' }] }}
          organizationActivity={<p className="p-4 text-sm">Sample activity.</p>}
          agent={null}
        >
          <FixturePage open={drawerOpen} setOpen={setDrawerOpen}>
            {settings ? <NavigationSettingsView preference={navigation} appearance={appearance} /> : null}
            {Array.from({ length: 40 }, (_, index) => <p key={index} className="py-2 text-sm">Row {index + 1}</p>)}
          </FixturePage>
        </OrganizationFrame>
        <Toaster />
      </ShellLayoutProvider>
    </VisualScope>
  );
}

function FixturePage({ open, setOpen, children }: { open: boolean; setOpen: (open: boolean) => void; children: ReactNode }) {
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Sidebar fixture</h1>
      <PageDrawer open={open} onOpenChange={setOpen} size="wide">
        <PageDrawerTrigger asChild>
          <Button type="button" tone="secondary" size="small">Open record</Button>
        </PageDrawerTrigger>
        <PageDrawerContent>
          <PageDrawerHeader>
            <PageDrawerTitle>Sample record</PageDrawerTitle>
          </PageDrawerHeader>
          <PageDrawerBody>
            <p className="text-sm">Record details.</p>
          </PageDrawerBody>
        </PageDrawerContent>
      </PageDrawer>
      {children}
    </div>
  );
}
