'use client';

import Link from 'next/link';
import { CircleAlert, History } from 'lucide-react';
import { OperationalPanel, StatePill } from '@/components/operational/primitives';
import { ButtonLink, Button } from '@/components/controls/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cx, FOCUS_RING } from '@/components/class-names';
import { navIcon } from '@/components/navigation/navigation-icons';
import { useOptionalWorkspaceRail } from '@/components/panels/workspace-right-rail';
import type { BusinessAreaSummary } from '@/lib/application/home/business-area-summaries';
import type { WidgetDefinition } from '@/lib/dashboard-layout';

/** The widget id an area card takes on Home's shared grid. */
export const areaWidgetId = (area: Pick<BusinessAreaSummary, 'key'>) => `area:${area.key}`;

/**
 * Three across on a wide Dashboard, two at intermediate widths, one on a phone: the shared grid's
 * own spans. A person may hide a card, move it and widen it; Needs attention stays independent of it.
 */
export function areaWidgetDefinition(area: BusinessAreaSummary): WidgetDefinition {
  return { id: areaWidgetId(area), label: area.label, spans: [4, 6, 12], defaultSpan: 4, heights: ['standard'], defaultHeight: 'standard', hideable: true };
}

/** The business areas whose history organization Activity can narrow to (`ACTIVITY_AREAS`). */
const ACTIVITY_AREA: Readonly<Record<string, string>> = { 'workspace-crm': 'crm', 'workspace-field': 'work', 'workspace-finance': 'finance' };

// Alignment is set per row: `cx` joins classes and resolves no conflict between two of the same kind.
const ROW = 'flex min-h-9 gap-3 rounded px-1 -mx-1 text-sm hover:bg-hover md:min-h-7';

/** Organization Activity narrowed to this business area, where Activity can narrow to it and is offered here. */
function AreaActivity({ area }: { area: BusinessAreaSummary }) {
  const rail = useOptionalWorkspaceRail();
  const filter = ACTIVITY_AREA[area.key];
  if (!filter || !rail?.organizationActivity) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" tone="ghost" size="small" aria-label={`${area.label} activity`} onClick={() => rail.openActivity({ label: area.label, area: filter })} className="-my-1 size-8 p-0">
          <History aria-hidden className="size-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>Activity</TooltipContent>
    </Tooltip>
  );
}

/**
 * One workspace at a glance: its current figures, what in it needs attention, its warnings and the
 * one next step its reads point to. The title is the way into the business area's Dashboard detail
 * view (or, for a member who may only configure it, that configuration). Every part is its own link,
 * so nothing interactive is nested inside another control. A failed source says so and shows no
 * figure; a zero is shown as 0.
 */
export function BusinessAreaCard({ area }: { area: BusinessAreaSummary }) {
  const Icon = navIcon(area.key);
  const pill = area.condition === 'attention' ? <StatePill tone="warning">Needs attention</StatePill>
    : area.condition === 'setup' ? <StatePill>Needs setup</StatePill>
    : null;
  const body = area.state === 'unavailable' || area.figures.length > 0 || area.exceptions.length > 0 || area.statuses.length > 0 || area.action !== null || area.shortcuts.length > 0;
  const panel = { density: 'compact' as const, title: area.label, titleHref: area.href, icon: Icon, meta: pill, action: <AreaActivity area={area} /> };
  // A workspace with nothing more to say than its name: its heading and way in, never an empty frame.
  if (!body) {
    return (
      <div data-business-area={area.key} data-condition={area.condition} className="h-full">
        <OperationalPanel {...panel} body="none" className="h-full" />
      </div>
    );
  }
  const footer = area.action !== null || area.shortcuts.length > 0;
  return (
    <OperationalPanel {...panel} fill className="h-full">
      <div data-business-area={area.key} data-condition={area.condition} className="flex flex-1 flex-col gap-2">
        {area.state === 'unavailable' ? <p role="status" className="text-xs text-muted">Couldn&apos;t load.</p> : null}
        {area.figures.length ? (
          <ul aria-label={`${area.label} figures`} className="grid gap-0.5">
            {area.figures.map((figure) => (
              <li key={figure.key}>
                <Link href={figure.href} title={figure.definition} className={cx(ROW, 'items-baseline justify-between', FOCUS_RING)}>
                  <span className="min-w-0 truncate text-muted">{figure.label}</span>
                  <span className="shrink-0 font-semibold tabular-nums">{figure.value}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
        {area.exceptions.length ? (
          <ul aria-label={`${area.label} needs attention`} className="grid gap-0.5">
            {area.exceptions.map((exception) => (
              <li key={exception.key}>
                <Link href={exception.href} className={cx(ROW, 'items-center', FOCUS_RING)}>
                  <CircleAlert role="img" aria-label="Needs attention" className="size-3.5 shrink-0 text-warning" />
                  <span className="min-w-0 flex-1 truncate">{exception.label}</span>
                  <span className="shrink-0 font-semibold tabular-nums">{exception.total}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
        {area.statuses.map((status) => (
          <Link key={status.key} href={status.href} data-area-status={status.key} className={cx(ROW, 'items-start', !status.warning && 'text-muted', FOCUS_RING)}>
            {status.warning ? <CircleAlert role="img" aria-label="Needs attention" className="mt-0.5 size-3.5 shrink-0 text-warning" /> : null}
            <span className="grid min-w-0">
              <span className="truncate">{status.label}</span>
              {status.warning ? <span className="break-words text-xs text-muted">{status.detail}</span> : null}
            </span>
          </Link>
        ))}
        {footer ? (
          <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-2">
            {area.action ? <ButtonLink tone="secondary" size="small" href={area.action.href} data-area-action={area.action.key}>{area.action.label}</ButtonLink> : null}
            {area.shortcuts.length ? (
              <nav aria-label={`${area.label} pages`} className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                {area.shortcuts.map((page) => (
                  <Link key={page.key} href={page.href} className={cx('inline-flex min-h-9 items-center font-medium text-accent-text hover:underline md:min-h-6', FOCUS_RING)}>{page.label}</Link>
                ))}
              </nav>
            ) : null}
          </div>
        ) : null}
      </div>
    </OperationalPanel>
  );
}
