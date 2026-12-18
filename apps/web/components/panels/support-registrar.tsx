'use client';

import { useEffect, type ReactNode } from 'react';
import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { DRAWER_ICON_BUTTON } from '../layout/workspace-geometry';
import { cx, FOCUS_RING } from '../class-names';
import type { DrawerSize } from './drawer-geometry';
import {
  PageDrawer,
  PageDrawerContent,
  PageDrawerHeader,
  PageDrawerTitle,
  usePageDrawerLeave,
} from './page-drawer';
import { useWorkspaceRail, type ActivityFilter, type SupportMode } from './workspace-right-rail';

/**
 * One page-support mode's content, opened by that page's `SupportTrigger`. `children` is
 * server-rendered JSX handed down as a prop, so the same markup, the same server actions and the
 * same validation run whether it is opened from here or from its own full page.
 *
 * Every mode is this one component over the one `PageDrawer`, keyed by `supportMode` — which holds
 * a single value, so a page registering Activity, Insights and Configure never has two open, and
 * switching between them reuses the rail rather than stacking a drawer on a drawer. A form in the
 * open mode that holds unsaved input is asked about before another mode replaces it, or its own
 * trigger closes it.
 *
 * `href` is the full-page owner of the same subject: Settings for Configure, Insights for
 * Insights. A rail is a summary of somewhere, never a second copy of it.
 */
export function SupportRegistrar({
  mode,
  title,
  href,
  hrefLabel,
  size,
  resizable,
  expandable,
  widthKey,
  activityContext,
  children,
}: {
  mode: SupportMode;
  title: string;
  href?: string;
  hrefLabel?: string;
  size?: DrawerSize;
  resizable?: boolean;
  expandable?: boolean;
  widthKey?: string;
  /** Opens the shell's one Activity feed at this scope, when available. */
  activityContext?: ActivityFilter;
  children: ReactNode;
}) {
  const { supportMode, setSupportMode, registerActivityContext } = useWorkspaceRail();
  const contextKey = JSON.stringify(activityContext);
  useEffect(() => {
    if (mode !== 'activity' || !contextKey) return;
    return registerActivityContext(JSON.parse(contextKey) as ActivityFilter);
  }, [mode, contextKey, registerActivityContext]);

  // Leaving the page closes its drawer, so the next page never opens with one already showing.
  // Functional, so a registrar unmounting for another mode cannot close the mode now open.
  useEffect(
    () => () => setSupportMode((current) => (current === mode ? null : current)),
    [mode, setSupportMode],
  );

  return (
    <PageDrawer open={supportMode === mode} onOpenChange={(open) => setSupportMode(open ? mode : null)} size={size} resizable={resizable ?? true} expandable={expandable ?? true} widthKey={widthKey ?? `support.${mode}`} phone="fullscreen">
      <SupportGuard mode={mode} />
      <PageDrawerContent>
        <PageDrawerHeader
          actions={href ? (
            <TooltipProvider><Tooltip>
              <TooltipTrigger asChild>
                <Link href={href} aria-label={hrefLabel ?? 'Open full page'}
                  className={cx('flex shrink-0 items-center justify-center rounded text-muted hover:bg-hover hover:text-foreground', DRAWER_ICON_BUTTON, FOCUS_RING)}>
                  <ExternalLink aria-hidden className="size-4" />
                </Link>
              </TooltipTrigger>
              <TooltipContent>{hrefLabel ?? 'Open full page'}</TooltipContent>
            </Tooltip></TooltipProvider>
          ) : null}
        >
          <PageDrawerTitle className="truncate">{title}</PageDrawerTitle>
        </PageDrawerHeader>
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      </PageDrawerContent>
    </PageDrawer>
  );
}

/** Lets this mode's drawer protect its unsaved input when the rail is asked to show another mode or none. */
function SupportGuard({ mode }: { mode: SupportMode }) {
  const { registerSupportGuard } = useWorkspaceRail();
  const leave = usePageDrawerLeave();
  useEffect(() => registerSupportGuard(mode, leave), [mode, leave, registerSupportGuard]);
  return null;
}
