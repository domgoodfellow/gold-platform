'use client';

import { Check } from 'lucide-react';
import type { KeyboardEvent } from 'react';
import { cx, FOCUS_RING } from '../class-names';
import type { ChartData } from '@/lib/chart-model';

/**
 * Labeled bars: one row per category, its parts stacked from a shared zero baseline and its total
 * written at the end of the row, so no value has to be read off an axis. The chart family's
 * composition presentation for a few categories compared at a glance (a price's cost and profit, a
 * cost per usage level), drawn from the same `ChartData`.
 *
 * Parts are told apart by tone and a separating edge, never by colour alone: the first series is
 * the neutral tone, the second the restrained accent. A row with an unknown or negative part draws
 * no bar and shows its `missing` text instead, so an unknown value never looks like zero.
 *
 * With `onSelect` each row is a button in one radio-like group: arrow keys move, the selected row
 * carries a check mark, a tint and `aria-pressed`, and selection is announced by the caller's live
 * region. The exact figures belong in the page's table beside it.
 */
const TONES = ['var(--chart-neutral, color-mix(in srgb, var(--foreground) 42%, var(--surface, var(--background))))', 'var(--accent-indicator, var(--accent))'] as const;
export const labeledBarTone = (series: number) => TONES[Math.min(series, TONES.length - 1)];

export function LabeledBarsLegend({ data }: { data: Pick<ChartData, 'series'> }) {
  return (
    <ul className="m-0 flex list-none flex-wrap items-center gap-x-4 gap-y-1 p-0 text-xs text-muted" aria-hidden>
      {data.series.map((series, index) => (
        <li key={series.id} className="flex items-center gap-1.5">
          <span className="inline-block size-2.5 rounded-[2px]" style={{ background: labeledBarTone(index), boxShadow: index ? 'inset 0 0 0 1px var(--surface, var(--background))' : undefined }} />
          {series.label}
        </li>
      ))}
    </ul>
  );
}

export function LabeledBars({ title, data, total, describe, missing, selected, onSelect }: {
  title: string;
  data: ChartData;
  /** The figure written at the end of each row (a price, a cost). */
  total: (row: number) => string;
  /** The full reading of a row for assistive technology. */
  describe: (row: number) => string;
  /** What a row without a bar shows instead. */
  missing?: (row: number) => string;
  selected?: string;
  onSelect?: (key: string) => void;
}) {
  const parts = (row: number) => data.series.map((series) => series.points[row]?.value ?? null);
  const drawable = (row: number) => parts(row).every((value) => value !== null && value >= 0);
  const sum = (row: number) => parts(row).reduce<number>((total, value) => total + (value ?? 0), 0);
  const max = Math.max(0, ...data.categories.map((_, row) => (drawable(row) ? sum(row) : 0)));
  const keys = data.categories.map((category) => category.key);

  const move = (event: KeyboardEvent<HTMLButtonElement>, row: number) => {
    const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0;
    if (!step || !onSelect) return;
    event.preventDefault();
    const next = (row + step + keys.length) % keys.length;
    onSelect(keys[next]);
    (event.currentTarget.parentElement?.parentElement?.querySelectorAll('button')[next] as HTMLButtonElement | undefined)?.focus();
  };

  return (
    <ul role={onSelect ? 'group' : 'list'} aria-label={title} data-slot="labeled-bars" className="m-0 grid list-none gap-1 p-0">
      {data.categories.map((category, row) => {
        const chosen = selected === category.key;
        const content = (
          <>
            <span className={cx('flex min-w-0 items-center gap-1.5 truncate text-sm', chosen ? 'font-semibold text-foreground' : 'text-foreground')}>
              {onSelect ? <Check aria-hidden className={cx('size-3.5 shrink-0', chosen ? 'opacity-100' : 'opacity-0')} /> : null}
              <span className="truncate">{category.label}</span>
            </span>
            {drawable(row) ? (
              <span aria-hidden className="flex h-4 min-w-0 overflow-hidden rounded-sm bg-[color-mix(in_srgb,var(--foreground)_6%,transparent)]">
                {parts(row).map((value, series) => (max > 0 && (value ?? 0) > 0 ? (
                  <span key={series} className="h-full" style={{ width: `${((value ?? 0) / max) * 100}%`, background: labeledBarTone(series), boxShadow: series ? 'inset 1px 0 0 var(--surface, var(--background))' : undefined }} />
                ) : null))}
              </span>
            ) : <span className="min-w-0 truncate text-xs text-muted">{missing?.(row) ?? 'Unknown'}</span>}
            <span className={cx('text-right text-sm tabular-nums', chosen ? 'font-semibold' : 'font-medium')}>{total(row)}</span>
          </>
        );
        const grid = 'grid w-full grid-cols-[minmax(5.5rem,8rem)_minmax(0,1fr)_minmax(5.5rem,auto)] items-center gap-3 rounded-sm px-2 py-1.5 text-left';
        return (
          <li key={category.key}>
            {onSelect ? (
              <button type="button" aria-pressed={chosen} aria-label={describe(row)} tabIndex={chosen || (!selected && row === 0) ? 0 : -1}
                onClick={() => onSelect(category.key)} onKeyDown={(event) => move(event, row)}
                className={cx(grid, 'cursor-pointer hover:bg-secondary', chosen && 'bg-selected', FOCUS_RING)}>
                {content}
              </button>
            ) : <div className={grid} aria-label={describe(row)} role="group">{content}</div>}
          </li>
        );
      })}
    </ul>
  );
}
