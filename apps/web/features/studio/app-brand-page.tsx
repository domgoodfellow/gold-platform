import type { ReactNode } from 'react';
import { PageHeader } from '@/components/headers/page-header';
import { AppPage } from '@/components/layout/app-page';
import { ViewNav } from '@/components/navigation/view-nav';
import { workspaceAncestry } from '@/lib/navigation/workspaces';

const VIEWS = [
  { key: 'look', label: 'Look', path: 'studio/app' },
  { key: 'words', label: 'Words', path: 'studio/app/words' },
  { key: 'profile', label: 'Public profile', path: 'studio/app/profile' },
] as const;

/** Studio → App & brand: how the business looks, what it calls things and what it says about itself, each at its own address. */
export function AppBrandPage({ organizationId, view, children }: { organizationId: string; view: (typeof VIEWS)[number]['key']; children: ReactNode }) {
  return (
    <AppPage>
      <PageHeader title="App & brand" crumbs={workspaceAncestry(organizationId, 'studio-app')} />
      <ViewNav label="App & brand" current={view} views={VIEWS.map(({ key, label, path }) => ({ key, label, href: `/organizations/${organizationId}/${path}` }))} />
      {children}
    </AppPage>
  );
}
