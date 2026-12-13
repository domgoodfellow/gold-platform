'use client';

import Link from 'next/link';
import { CircleAlert } from 'lucide-react';
import { OperationalPanel } from '@/components/operational/primitives';
import { cx, FOCUS_RING } from '@/components/class-names';
import { navIcon } from '@/components/navigation/navigation-icons';
import type { BusinessAreaSummary } from '@/lib/application/home/business-area-summaries';
import type { WidgetDefinition } from '@/lib/dashboard-layout';

/** The widget id an area card takes on Home's shared grid. */
export const areaWidgetId = (area: Pick<BusinessAreaSummary, 'key'>) => `area:${area.key}`;

/** Three across on a wide Dashboard, two at intermediate widths, one on a phone: the shared grid's own spans. */
export function areaWidgetDefinition(area: BusinessAreaSummary): WidgetDefinition {
  return { id: areaWidgetId(area), label: area.label, spans: [4, 6, 12], defaultSpan: 4, heights: ['standard'], defaultHeight: 'standard', hideable: false };
}

// Alignment is set per row: `cx` joins classes and resolves no conflict between two of the same kind.
const ROW = 'flex min-h-9 gap-3 rounded px-1 -mx-1 text-sm hover:bg-hover md:min-h-7';

/**
 * One workspace at a glance: its current figures, what in it needs attention, and its most-used
 * pages. Every part is its own link (the overview, each figure's filtered view, each page), so nothing
 * interactive is nested inside another control. A failed source says so and shows no figure; a zero
 * is shown as 0.
 */
export function BusinessAreaCard({ area }: { area: BusinessAreaSummary }) {
  const Icon = navIcon(area.key);
  const showsStatus = Boolean(area.status && !area.exceptions.length);
  const summarized = area.state === 'unavailable' || area.figures.length > 0 || area.exceptions.length > 0 || showsStatus;
  // A workspace whose overview is all this person may open there: its heading and Overview link, never an empty frame.
  if (!summarized && !area.shortcuts.length) {
    return (
      <div data-business-area={area.key} className="h-full">
        <OperationalPanel density="compact" title={area.label} icon={Icon} href={area.overviewHref ?? undefined} hrefLabel="Overview" body="none" className="h-full" />
      </div>
    );
  }
  return (
    <OperationalPanel density="compact" title={area.label} icon={Icon} href={area.overviewHref ?? undefined} hrefLabel="Overview" className="h-full">
      <div data-business-area={area.key} className="flex h-full flex-col gap-2">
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
        {showsStatus && area.status ? (
          <Link href={area.status.href} className={cx(ROW, 'items-start', !area.status.warning && 'text-muted', FOCUS_RING)}>
            {area.status.warning ? <CircleAlert role="img" aria-label="Needs attention" className="mt-0.5 size-3.5 shrink-0 text-warning" /> : null}
            <span className="grid min-w-0">
              <span className="truncate">{area.status.label}</span>
              {area.status.warning ? <span className="break-words text-xs text-muted">{area.status.detail}</span> : null}
            </span>
          </Link>
        ) : null}
        {area.shortcuts.length ? (
          <nav aria-label={`${area.label} pages`} className={cx('mt-auto flex flex-wrap gap-x-3 gap-y-1 text-xs', summarized && 'border-t border-border pt-2')}>
            {area.shortcuts.map((page) => (
              <Link key={page.key} href={page.href} className={cx('inline-flex min-h-9 items-center font-medium text-accent-text hover:underline md:min-h-6', FOCUS_RING)}>{page.label}</Link>
            ))}
          </nav>
        ) : null}
      </div>
    </OperationalPanel>
  );
}
