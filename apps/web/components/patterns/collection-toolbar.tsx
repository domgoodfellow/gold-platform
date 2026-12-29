import Link from 'next/link';
import type { ReactNode } from 'react';
import { Rows3, Search, SlidersHorizontal, X } from 'lucide-react';
import { Button } from '../controls/button';
import { Card } from '../surfaces/card';
import { TextInput } from '../controls/inputs';
import { ViewNav, type ViewNavItem } from '../navigation/view-nav';
import { cx, FOCUS_RING } from '../class-names';

export type ActiveFilter = { key: string; label: ReactNode; removeHref: string };

/**
 * A collection's controls, organised by how often they are used: quick scopes and search first,
 * then sort and display, with the less frequent criteria inside a Filters panel. Everything is a
 * plain GET form, so the URL stays the one view model and the database stays the one filter
 * engine — counts and pagination agree with what is shown. Active filters are listed as removable
 * chips, with a reset that returns to the unfiltered collection.
 */
export function CollectionToolbar({ action, scopes, scopeLabel = 'Views', leading, search, hidden = {}, filters, filterCount = 0, sort, display, active = [], resetHref, className, viewId = 'collection', panel = false, actions }: {
  /** The collection's own path; submitting keeps the user here. */
  action: string;
  scopes?: readonly ViewNavItem[]; scopeLabel?: string;
  /** A selector that decides which collection is shown at all (a Work type), placed before search and submitted with it. */
  leading?: ReactNode;
  search?: { name: string; value?: string; label: string; placeholder?: string };
  /** Query parameters that must survive a submit (the current scope, for instance). */
  hidden?: Record<string, string | undefined>;
  filters?: ReactNode; filterCount?: number; sort?: ReactNode; display?: ReactNode;
  active?: ActiveFilter[]; resetHref?: string; className?: string;
  /** Unique per toolbar on the page; ties the View toggle to its panel. */
  viewId?: string;
  /**
   * The top of a panel that holds the collection (`CollectionPanel`): the scopes are underlined tabs along its
   * edge, and one bar holds search, Filters, View (sort and display, always folded) and `actions`.
   */
  panel?: boolean;
  /** The panel's main action, then its `PanelMenu`. Only with `panel`. */
  actions?: ReactNode;
}) {
  if (panel) return <div data-slot="collection-toolbar" data-panel="" className={cx('flex flex-col border-b border-border', className)}>
    {scopes?.length ? <ViewNav label={scopeLabel} items={scopes} variant="line" className="w-full gap-x-1 px-2" /> : null}
    <div className="relative flex flex-wrap items-start gap-2 p-3">
      <form key={formKey(hidden, search?.value, active)} method="get" action={action} role="search" className="flex min-w-0 flex-1 flex-wrap items-start gap-2 max-sm:contents sm:relative">
        {Object.entries(hidden).map(([name, value]) => value ? <input key={name} type="hidden" name={name} value={value} /> : null)}
        {leading ? <div className="min-w-0 basis-full sm:basis-auto">{leading}</div> : null}
        {search ? <SearchField search={search} className="max-sm:basis-full sm:max-w-md sm:flex-1" /> : null}
        {filters ? <Fold icon={<SlidersHorizontal aria-hidden className="size-4" />} label="Filters" count={filterCount} slot="filter-panel" className="sm:grid-cols-2 md:w-[min(34rem,100%)]" submit="Apply filters">{filters}</Fold> : null}
        {sort || display ? <Fold icon={<Rows3 aria-hidden className="size-4" />} label="View" slot="view-panel" className="sm:left-auto sm:w-72" submit="Apply">{sort}{display}</Fold> : null}
      </form>
      {actions ? <div data-slot="panel-actions" className="ml-auto flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
    {active.length ? <ActiveFilters active={active} resetHref={resetHref} className="px-3 pb-3" /> : null}
  </div>;
  return <div data-slot="collection-toolbar" className={cx('flex flex-col gap-3', className)}>
    {scopes?.length ? <ViewNav label={scopeLabel} items={scopes} className="max-sm:max-w-full max-sm:flex-nowrap max-sm:overflow-x-auto" /> : null}
    {/* Keyed by the current view: after a chip removes a filter in place, the form starts again from
        the URL rather than keeping the removed value in an untouched field and sending it back. */}
    <form key={formKey(hidden, search?.value, active)} method="get" action={action} role="search" className="relative flex flex-wrap items-start gap-2">
      {Object.entries(hidden).map(([name, value]) => value ? <input key={name} type="hidden" name={name} value={value} /> : null)}
      {leading ? <div className="min-w-0 basis-full sm:basis-auto">{leading}</div> : null}
      {search ? <SearchField search={search} className="basis-full sm:basis-auto sm:flex-1 lg:min-w-64" /> : null}
      {filters ? <details className="group" open={false}>
        <summary className={cx('flex min-h-[var(--control-height,2.25rem)] cursor-pointer list-none items-center gap-2 rounded-[var(--visual-radius,0.625rem)] border border-border bg-surface px-3 text-sm font-medium hover:bg-hover [&::-webkit-details-marker]:hidden', FOCUS_RING)}>
          <SlidersHorizontal aria-hidden className="size-4" />Filters{filterCount ? <span className="rounded-full bg-accent px-1.5 text-xs tabular-nums text-on-accent">{filterCount}</span> : null}
        </summary>
        <div data-slot="filter-panel" className="z-30 mt-2 grid w-full gap-3 rounded-[var(--visual-radius,0.625rem)] border border-border bg-popover p-4 shadow-[var(--visual-overlay-shadow)] sm:grid-cols-2 md:absolute md:left-0 md:w-[min(34rem,100%)]">
          {filters}
          <div className="flex justify-end gap-2 sm:col-span-2"><Button type="submit" size="small">Apply filters</Button></div>
        </div>
      </details> : null}
      {sort || display ? <>
        {/* One set of fields: inline on wide screens, behind a View toggle below them. The toggle is an
            unnamed checkbox, so it is never submitted and works without script. */}
        <input id={`${viewId}-view`} type="checkbox" className="peer sr-only lg:hidden" aria-controls={`${viewId}-panel`} />
        <label htmlFor={`${viewId}-view`} className={cx('flex min-h-[var(--control-height,2.25rem)] cursor-pointer items-center gap-2 rounded-[var(--visual-radius,0.625rem)] border border-border bg-surface px-3 text-sm font-medium hover:bg-hover peer-focus-visible:outline-2 peer-focus-visible:outline-solid peer-focus-visible:outline-[color:var(--focus-color)] lg:hidden')}><Rows3 aria-hidden className="size-4" />View</label>
        <div id={`${viewId}-panel`} data-slot="view-panel" className="hidden w-full flex-col gap-2 peer-checked:flex sm:flex-row sm:flex-wrap lg:flex lg:w-auto lg:flex-row">{sort}{display}</div>
      </> : null}
      <Button type="submit" tone="secondary">Apply</Button>
    </form>
    {active.length ? <ActiveFilters active={active} resetHref={resetHref} /> : null}
  </div>;
}

type ToolbarSearch = { name: string; value?: string; label: string; placeholder?: string };

/** A form starts again from the URL whenever the view it states changes. */
function formKey(hidden: Record<string, string | undefined>, search: string | undefined, active: ActiveFilter[]): string {
  return JSON.stringify([hidden, search ?? '', active.map(filter => filter.key + String(filter.removeHref))]);
}

function SearchField({ search, className }: { search: ToolbarSearch; className?: string }) {
  return <div className={cx('relative min-w-0', className)}>
    <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
    <TextInput type="search" name={search.name} defaultValue={search.value} aria-label={search.label} placeholder={search.placeholder ?? search.label} className="w-full pl-9" />
  </div>;
}

/** One folded group of the panel bar's fields, submitted with the rest of the form. */
function Fold({ icon, label, count = 0, slot, className, submit, children }: { icon: ReactNode; label: string; count?: number; slot: string; className?: string; submit: string; children: ReactNode }) {
  return <details className="group" name="collection-panel-fold">
    <summary className={cx('flex min-h-[var(--control-height,2.25rem)] cursor-pointer list-none items-center gap-2 rounded-[var(--visual-radius,0.625rem)] border border-border bg-surface px-3 text-sm font-medium hover:bg-hover max-sm:min-h-11 [&::-webkit-details-marker]:hidden', FOCUS_RING)}>
      {icon}<span className="max-sm:sr-only">{label}</span>{count ? <span className="rounded-full bg-accent px-1.5 text-xs tabular-nums text-on-accent">{count}</span> : null}
    </summary>
    <div data-slot={slot} className={cx('absolute inset-x-3 z-30 mt-2 grid gap-3 rounded-[var(--visual-radius,0.625rem)] border border-border bg-popover p-4 shadow-[var(--visual-overlay-shadow)] sm:inset-x-0 md:right-auto', className)}>
      {children}
      <div className="col-span-full flex justify-end"><Button type="submit" size="small">{submit}</Button></div>
    </div>
  </details>;
}

function ActiveFilters({ active, resetHref, className }: { active: ActiveFilter[]; resetHref?: string; className?: string }) {
  return <div className={cx('flex flex-wrap items-center gap-2', className)} aria-label="Active filters" role="group">
      {active.map(filter => <Link key={filter.key} href={filter.removeHref} className={cx('inline-flex items-center gap-1 rounded-full border border-border bg-secondary px-2.5 py-0.5 text-xs hover:bg-hover', FOCUS_RING)}>
        {filter.label}<X aria-hidden className="size-3" /><span className="sr-only">Remove filter</span></Link>)}
      {resetHref ? <Link href={resetHref} className={cx('text-xs font-medium text-accent-text underline underline-offset-4', FOCUS_RING)}>Reset</Link> : null}
  </div>;
}

/**
 * The panel a collection lives in: its bar (`CollectionToolbar panel`), a selection bar while rows are
 * ticked, the rows, and the page controls, on one card. The table inside gives up its own edge.
 * Not clipped, so a folded group of the bar can open over the rows and past the panel's end.
 */
export function CollectionPanel({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return <Card as="section" data-collection-panel="" aria-label={label} className={cx('overflow-visible p-0 py-0 gap-0 [&_:is(th,td):first-child]:pl-4 [&_:is(th,td):last-child]:pr-4 [&_[data-slot=table-select-all]]:pt-3', className)}>{children}</Card>;
}
