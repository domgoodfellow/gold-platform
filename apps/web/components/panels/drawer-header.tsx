'use client';

import type { ReactNode } from 'react';
import { Maximize2, Minimize2, XIcon } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cx, FOCUS_RING } from '../class-names';
import { DRAWER_HEADER, DRAWER_ICON_BUTTON } from '../layout/workspace-geometry';

export function HeaderIconButton({ label, tooltip, onClick, pressed, children }: { label: string; tooltip: string; onClick: () => void; pressed?: boolean; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-pressed={pressed}
          onClick={onClick}
          className={cx('flex shrink-0 items-center justify-center rounded text-muted hover:bg-hover hover:text-foreground', DRAWER_ICON_BUTTON, FOCUS_RING)}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The header row every drawer shares: Back when there is somewhere to go back to, the title area,
 * contextual actions, Expand where offered, and Close at the far right.
 */
export function DrawerHeaderBar({ back, status, actions, inline = false, className, children, requestClose, expandable, expanded, setExpanded }: { back?: ReactNode; status?: ReactNode; actions?: ReactNode; inline?: boolean; className?: string; children?: ReactNode; requestClose: () => void; expandable?: boolean; expanded?: boolean; setExpanded: (expanded: boolean) => void }) {
  return (
    <TooltipProvider delayDuration={300}>
      <div data-drawer-header="" className={cx('flex items-center gap-2', DRAWER_HEADER, back ? 'pl-2' : undefined, className)}>
        {back}
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <div className={cx('min-w-0', inline ? 'flex flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1' : 'flex flex-col justify-center gap-0.5')}>{children}</div>
          {status ? <div data-drawer-status="" className="flex shrink-0 items-center">{status}</div> : null}
        </div>
        {/* The trailing controls sit as one tight group: contextual actions, Expand, then Close at the edge. */}
        <div data-drawer-controls="" className="flex shrink-0 items-center gap-1">
          {actions ? <div data-drawer-actions="" className="flex items-center gap-1">{actions}</div> : null}
          {expandable ? (
            <HeaderIconButton label={expanded ? 'Restore panel size' : 'Expand panel'} tooltip={expanded ? 'Restore' : 'Expand'} pressed={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? <Minimize2 aria-hidden className="size-4" /> : <Maximize2 aria-hidden className="size-4" />}
            </HeaderIconButton>
          ) : null}
          <HeaderIconButton label="Close" tooltip="Close" onClick={() => requestClose()}>
            <XIcon aria-hidden className="size-4" />
          </HeaderIconButton>
        </div>
      </div>
    </TooltipProvider>
  );
}

