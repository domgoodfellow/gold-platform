'use client';

import { useState, type MouseEvent, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { tabListStyles, tabTriggerStyles } from '@/components/ui/tab-styles';
import { PLANNING_VIEW_LABEL, type PlanningView } from '@/lib/application/finance/planning';

/**
 * Planning's views, each mounted once for the whole visit and shown one at a time, so switching
 * never discards what is typed in the other. The view is kept in the address (`?view=`) without a
 * navigation: a reload, a shared link or Back opens the same view. With one view there is nothing to
 * switch, so no switcher is drawn. Each view's own actions sit beside the switcher.
 */
export function PlanningViews({ initial, panels, actions = {} }: { initial: PlanningView; panels: Partial<Record<PlanningView, ReactNode>>; actions?: Partial<Record<PlanningView, ReactNode>> }) {
  const offered = (Object.keys(PLANNING_VIEW_LABEL) as PlanningView[]).filter((view) => panels[view] !== undefined);
  const params = useSearchParams();
  const fromAddress = params.get('view') as PlanningView | null;
  const [view, setView] = useState<PlanningView>(initial);
  // Back and Forward between views change the address only; follow it while rendering.
  const [followedAddress, setFollowedAddress] = useState(fromAddress);
  if (fromAddress !== followedAddress) {
    setFollowedAddress(fromAddress);
    if (fromAddress && offered.includes(fromAddress)) setView(fromAddress);
  }

  const choose = (event: MouseEvent<HTMLAnchorElement>, next: PlanningView) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (next === view) return;
    const url = new URL(window.location.href);
    url.searchParams.set('view', next);
    window.history.pushState(null, '', url);
    setView(next);
  };
  const href = (next: PlanningView) => {
    const query = new URLSearchParams(params.toString());
    query.set('view', next);
    return `?${query.toString()}`;
  };

  return (
    <>
      {offered.length > 1 || actions[view] ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {offered.length > 1 ? (
            <nav aria-label="Planning" data-slot="tabs-list" data-variant="segmented" className={tabListStyles('segmented')}>
              {offered.map((key) => (
                <a key={key} href={href(key)} data-slot="tabs-trigger" data-in-place aria-current={key === view ? 'page' : undefined} onClick={(event) => choose(event, key)}
                  className={tabTriggerStyles}>
                  {PLANNING_VIEW_LABEL[key]}
                </a>
              ))}
            </nav>
          ) : <span />}
          {actions[view] ? <div className="flex flex-wrap gap-2">{actions[view]}</div> : null}
        </div>
      ) : null}
      {offered.map((key) => (
        <div key={key} hidden={key !== view} className="min-w-0">{panels[key]}</div>
      ))}
    </>
  );
}
