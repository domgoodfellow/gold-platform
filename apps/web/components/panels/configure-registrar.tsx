'use client';

import { useEffect, type ReactNode } from 'react';
import { SupportRegistrar } from './support-registrar';
import { useWorkspaceRail } from './workspace-right-rail';

/**
 * A page's Configure panel — the `configure` mode of the page-support rail. Shared by every
 * workspace with contextual configuration (Work, Schedule, Customers, Resources, Locations,
 * Assets, Automations): one component rather than a copy per page. A panel that would only
 * repeat a Settings form links to its owner through `settingsHref` instead.
 *
 * `openOnArrival` opens it once when a link asked for it (`?configure=1`, for example a row's Edit
 * that keeps its collection on screen). The parameter is then dropped from the address, so a
 * refresh or a later save does not open it again.
 */
export function ConfigureRegistrar({
  title,
  settingsHref,
  openOnArrival = false,
  children,
}: {
  title: string;
  settingsHref: string;
  openOnArrival?: boolean;
  children: ReactNode;
}) {
  const { setSupportMode } = useWorkspaceRail();
  useEffect(() => {
    if (!openOnArrival) return;
    setSupportMode('configure');
    const url = new URL(window.location.href);
    url.searchParams.delete('configure');
    window.history.replaceState(window.history.state, '', url);
  }, [openOnArrival, setSupportMode]);

  return (
    <SupportRegistrar mode="configure" title={title} href={settingsHref} hrefLabel="Full settings">
      {children}
    </SupportRegistrar>
  );
}
