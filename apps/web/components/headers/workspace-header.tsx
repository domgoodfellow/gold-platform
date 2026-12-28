'use client';

import type { ReactNode } from 'react';
import { Separator } from '@/components/ui/separator';
import { SidebarTrigger } from '@/components/ui/sidebar';
import { WorkspaceCrumbSlot } from '../navigation/workspace-crumbs';
import { AgentTrigger } from '../panels/workspace-right-rail';

/**
 * The application bar: the navigation toggle, where the person is, and Agent. Nothing else belongs
 * here. Every further control takes its width from the page's name, which on a phone is what the bar
 * is for. Setup, Activity and Help are in the account menu; Team and Connections are in Settings.
 */
export function WorkspaceHeader({
  navigationTrigger = false,
  context,
  beforeAgent,
  agent = true,
}: {
  navigationTrigger?: boolean;
  context?: ReactNode;
  /** A state the whole session is in (development's hosted-data badge), never a shortcut. */
  beforeAgent?: ReactNode;
  /** False where Agent has nothing to answer with: a locked business's recovery. */
  agent?: boolean;
}) {
  return (
    <header className="sticky top-0 z-20 flex h-(--header-height) shrink-0 items-center gap-3 border-b border-border bg-background px-4 sm:px-6">
      {navigationTrigger ? (
        <>
          {/* A phone's Menu opens from the right, so its control is at that edge. */}
          <SidebarTrigger className="shrink-0 order-last md:order-none md:-ml-2" />
          <Separator orientation="vertical" className="hidden data-[orientation=vertical]:h-4 data-[orientation=vertical]:self-center md:block" />
        </>
      ) : null}
      {context}
      <WorkspaceCrumbSlot />
      <span className="hidden flex-1 md:block" />
      {beforeAgent}
      {agent ? <AgentTrigger /> : null}
    </header>
  );
}
