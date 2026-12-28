'use client';

import { useEffect, useId, useMemo, useRef, useState, useTransition, type ReactNode } from 'react';
import { ExternalLink, MoreHorizontal, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { CartesianChart } from '@/components/charts/charts';
import { Button, ButtonLink } from '@/components/controls/button';
import { ErrorText, FieldLabel, Hint, TextArea, TextInput } from '@/components/controls/inputs';
import { useUnsavedChanges } from '@/components/controls/use-unsaved-changes';
import { Badge, DefinitionList, Detail } from '@/components/display/data';
import { TableCell, TableHeaderCell, TableScroll } from '@/components/display/table';
import { CompactEmptyState, MetricTile, OperationalPanel } from '@/components/operational/primitives';
import { Pager } from '@/components/patterns/pager';
import { Disclosure } from '@/components/surfaces/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Table, TableBody, TableHeader, TableRow } from '@/components/ui/table';
import { CurrencyField } from '@/features/locale/locale-fields';
import type { ChartData, ChartValueFormat } from '@/lib/chart-model';
import {
  calculateForecast, draftFromAssumptions, draftFromOffering, draftMatchesForecast, emptyForecastDraft, hasAmounts, MAX_COMPETITORS, parseForecast, reviewedForecast, withoutAmounts,
  type ForecastDraft, type ForecastField, type ForecastMonth, type ForecastResults, type ForecastRevision, type ForecastSummary,
} from '@/lib/domain/pricing/forecasts';
import { formatMoney } from '@/lib/domain/work-items/consumption';
import { forecastHistoryAction, listForecastsAction, openForecastAction, saveForecastAction, type ForecastHistoryRow, type OpenedForecast } from './forecast-actions';
import { openOfferingAction } from './offering-actions';
import { OfferingList } from './offerings';

/**
 * Finance → Planning → Forecast (ADR-077): one set of assumptions beside a panel for each workspace it
 * touches (market, sales, work, costs, profit), all recalculated together over twelve months. Prices and
 * costs may start from a saved offering and stay editable. Saved as immutable revisions; nothing here
 * changes a lead, a job, a price, a subscription, an invoice or an expense.
 */

/** Where each panel's real records live, for the workspaces this member may open. */
export type ForecastLinks = Partial<Record<'sales' | 'work' | 'costs' | 'profit', { href: string; label: string }>>;

type Props = {
  organizationId: string; currency: string | null; links: ForecastLinks;
  /** Saved offerings may be read (the Offerings view with `cost.read`). */
  mayUseOfferings: boolean;
  mayManage: boolean;
  initial: OpenedForecast | null;
};
type DialogState = { kind: 'save' | 'open' | 'history' | 'offering' } | { kind: 'discard'; title: string; description: string; confirm: string; run: () => void };

const shortDate = (iso: string) => new Date(iso).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' });
const DISCARD_NOTE = 'Unsaved changes on screen are discarded.';
/** Ten-thousandths of a customer, to one decimal place: an average, so not always a whole number. */
const people = (value: number) => (value / 10_000).toLocaleString('en-CA', { maximumFractionDigits: 1 });
const hoursText = (value: number) => (value / 100).toLocaleString('en-CA', { maximumFractionDigits: 1 });
const draftOf = (revision: ForecastRevision) => draftFromAssumptions(revision.assumptions, revision.currency, revision.currencyDigits);
const isLink = (source: string) => /^https?:\/\/\S+$/i.test(source.trim());

export function ForecastWorkspace({ organizationId, currency, links, mayUseOfferings, mayManage, initial }: Props) {
  const id = useId();
  const [opened, setOpened] = useState<OpenedForecast | null>(initial);
  const [draft, setDraft] = useState<ForecastDraft>(() => (initial ? draftOf(initial.revision) : emptyForecastDraft(currency || 'CAD')));
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const menuTrigger = useRef<HTMLButtonElement>(null);

  const pristine = useMemo(() => JSON.stringify(emptyForecastDraft(draft.currency)), [draft.currency]);
  const dirty = opened ? !draftMatchesForecast(draft, opened.revision) : JSON.stringify(draft) !== pristine;
  useUnsavedChanges(dirty);

  const parsed = useMemo(() => parseForecast(draft), [draft]);
  const { results, error } = useMemo((): { results: ForecastResults | null; error: string | null } => {
    if (!parsed.assumptions) return { results: null, error: null };
    try {
      return { results: calculateForecast(parsed.assumptions), error: null };
    } catch (caught) {
      return { results: null, error: caught instanceof Error ? caught.message : 'These amounts cannot be calculated.' };
    }
  }, [parsed]);
  const money = (value: number | null) => (value === null ? 'Unknown' : formatMoney(value, draft.currency));

  // The address names the forecast and revision open, beside the Planning view.
  const forecast = opened?.forecast ?? null, revision = opened?.revision ?? null;
  useEffect(() => {
    const sync = () => {
      const url = new URL(window.location.href);
      if (forecast && revision) {
        url.searchParams.set('forecast', forecast.id);
        if (revision.revision === forecast.currentRevision) url.searchParams.delete('forecastRevision');
        else url.searchParams.set('forecastRevision', String(revision.revision));
      } else {
        url.searchParams.delete('forecast');
        url.searchParams.delete('forecastRevision');
      }
      if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url);
    };
    sync();
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [forecast, revision]);

  const close = () => setDialog(null);
  const show = (next: OpenedForecast) => { setOpened(next); setDraft(draftOf(next.revision)); close(); };
  const set = (patch: Partial<ForecastDraft>) => setDraft((previous) => ({ ...previous, ...patch }));
  const guarded = (title: string, confirm: string, run: () => void) => {
    if (!dirty) { run(); return; }
    setDialog({ kind: 'discard', title, description: DISCARD_NOTE, confirm, run });
  };
  const openRevision = async (forecastId: string, number?: number) => {
    const result = await openForecastAction({ organizationId, forecastId, revision: number });
    if (!result.ok) return result.error;
    show(result);
    return null;
  };
  const changeCurrency = (next: string) => {
    if (next === draft.currency) return;
    const run = () => { setDraft((previous) => withoutAmounts(previous, next)); close(); };
    if (!hasAmounts(draft)) { run(); return; }
    setDialog({ kind: 'discard', title: `Change currency to ${next}?`, description: `Every amount is in ${draft.currency} and will be cleared.`, confirm: 'Change currency', run });
  };

  /** What a figure says while assumptions are missing: what is still needed, never a zero. */
  const waiting = parsed.waiting.length ? `Enter ${new Intl.ListFormat('en-CA').format(parsed.waiting)}.` : error ?? 'Correct the highlighted assumptions.';
  const field = (key: ForecastField, label: string, options: { unit?: string; hint?: string; wide?: boolean } = {}) => {
    const wrong = parsed.errors[key];
    return (
      <div className={options.wide ? 'col-span-2 grid min-w-0 content-start gap-1' : 'grid min-w-0 content-start gap-1'}>
        <FieldLabel htmlFor={`${id}-${key}`}>{label}</FieldLabel>
        <div className="relative">
          <TextInput id={`${id}-${key}`} inputMode="decimal" autoComplete="off" value={draft[key]} className={options.unit ? 'pr-8 text-right tabular-nums' : 'text-right tabular-nums'}
            aria-invalid={wrong ? true : undefined} aria-describedby={wrong ? `${id}-${key}-error` : options.hint ? `${id}-${key}-hint` : undefined}
            onChange={(event) => set({ [key]: event.target.value })} />
          {options.unit ? <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted">{options.unit}</span> : null}
        </div>
        {options.hint ? <Hint id={`${id}-${key}-hint`} weight="subtle" className="text-xs">{options.hint}</Hint> : null}
        <ErrorText id={`${id}-${key}-error`} className="text-xs">{wrong}</ErrorText>
      </div>
    );
  };
  const group = (label: string, children: ReactNode) => (
    <div className="min-w-0 border-t border-border pt-4 first:border-t-0 first:pt-0">
      <fieldset className="grid min-w-0 grid-cols-2 gap-3">
        <legend className="mb-2 text-sm font-medium">{label}</legend>
        {children}
      </fieldset>
    </div>
  );
  // An amount taken from an offering stays editable; the hint says what it was changed from.
  const from = draft.offering;
  const changed = (key: 'oneTimePriceMinor' | 'monthlyPriceMinor') => {
    if (!from || !parsed.assumptions) return undefined;
    return (parsed.assumptions[key] ?? 0) === from[key] ? undefined : `Changed from ${money(from[key])}`;
  };

  const months = results?.months ?? [];
  const chart = (format: ChartValueFormat, series: { id: string; label: string; value: (m: ForecastMonth) => number | null; text: (value: number | null) => string }[]): ChartData => ({
    shape: 'time-series', period: '12 months', categoryLabel: 'Month', format,
    categories: months.map((m) => ({ key: String(m.month), label: `Month ${m.month}`, short: String(m.month) })),
    series: series.map((s) => ({ id: s.id, label: s.label, points: months.map((m) => ({ value: s.value(m), label: s.text(s.value(m)) })) })),
  });
  const link = (key: keyof ForecastLinks) => (links[key] ? { href: links[key].href, hrefLabel: links[key].label } : {});
  const empty = <CompactEmptyState>{waiting}</CompactEmptyState>;
  const a = parsed.assumptions;
  const yours = a?.monthlyPriceMinor ?? null;
  const prices = a?.competitors.map((c) => c.priceMinor) ?? [];
  const unknownNote = results?.missingCosts ? `${results.missingCosts} ${results.missingCosts === 1 ? 'cost is' : 'costs are'} missing` : undefined;
  const lastProfit = months.at(-1)?.profitMinor ?? null;
  const past = Boolean(forecast && revision && revision.revision !== forecast.currentRevision);
  const name = forecast?.name ?? 'New forecast';
  const savable = dirty && results !== null && !Object.keys(parsed.competitorErrors).length;

  return (
    <>
      <div className="@container/forecast flex min-w-0 flex-col gap-(--page-gap)">
        <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
          <div className="w-full min-w-0 sm:w-56"><CurrencyField id={`${id}-currency`} value={draft.currency} hint="Changing it clears amounts." onChange={changeCurrency} /></div>
          <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2 self-start sm:pt-[1.125rem]">
            <span className="min-w-0 max-w-72 truncate text-sm font-medium" data-testid="forecast-name" title={name}>{name}</span>
            {revision ? <Badge>{`Revision ${revision.revision}`}</Badge> : null}
            {past ? <Badge tone="warning">{`Revision ${forecast!.currentRevision} is current`}</Badge> : null}
            {dirty || !opened ? <Badge tone="warning">Not saved</Badge> : <Badge tone="success">Saved</Badge>}
            {mayManage ? <Button disabled={!savable} onClick={() => { setRequestId(crypto.randomUUID()); setDialog({ kind: 'save' }); }}>Save</Button> : null}
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button ref={menuTrigger} tone="secondary" size="small" aria-label="Forecast actions"><MoreHorizontal aria-hidden /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => guarded('Start a new forecast?', 'Discard and start new', () => { setOpened(null); setDraft(emptyForecastDraft(draft.currency)); close(); })}>New forecast</DropdownMenuItem>
                {opened && dirty ? <DropdownMenuItem onSelect={() => guarded(`Revert to revision ${opened.revision.revision}?`, 'Revert changes', () => show(opened))}>Revert changes</DropdownMenuItem> : null}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setDialog({ kind: 'open' })}>Open…</DropdownMenuItem>
                {opened ? <DropdownMenuItem onSelect={() => setDialog({ kind: 'history' })}>History…</DropdownMenuItem> : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <section aria-label="Forecast results" aria-live="polite" className="@container/metrics min-w-0">
          <div className="grid min-w-0 grid-cols-1 gap-3 @min-[24rem]/metrics:grid-cols-2 @min-[50rem]/metrics:grid-cols-4">
            <MetricTile label="Customers" value={<span data-testid="forecast-customers">{results ? people(results.customers) : '—'}</span>} detail="After 12 months" />
            <MetricTile label="Recurring revenue" value={<span data-testid="forecast-recurring">{results ? money(results.recurringMinor) : '—'}</span>} detail="In month 12" />
            <MetricTile label="Profit" value={<span data-testid="forecast-profit">{results ? money(lastProfit) : '—'}</span>} detail={unknownNote ?? 'In month 12'} />
            <MetricTile label="Profit over 12 months" value={<span data-testid="forecast-year-profit">{results ? money(results.yearProfitMinor) : '—'}</span>}
              detail={unknownNote ?? (results ? results.firstProfitableMonth ? `Profitable from month ${results.firstProfitableMonth}` : 'No profitable month' : undefined)} />
          </div>
        </section>

        <div className="grid min-w-0 items-start gap-(--page-gap) @min-[56rem]/forecast:grid-cols-[minmax(18rem,1fr)_2fr]">
          <OperationalPanel title="Assumptions" className="min-w-0">
            <div className="grid min-w-0 gap-4">
              {group('One customer', <>
                {mayUseOfferings ? (
                  <div className="col-span-2 flex min-w-0 flex-wrap items-center gap-2">
                    {from ? <span className="min-w-0 truncate text-sm">{`${from.name} · Revision ${from.revision}`}</span> : null}
                    <Button tone="secondary" size="small" onClick={() => setDialog({ kind: 'offering' })}>{from ? 'Change offering' : 'Use a saved offering'}</Button>
                    {from ? <Button tone="ghost" size="small" onClick={() => set({ offering: null })}>Unlink</Button> : null}
                  </div>
                ) : null}
                {field('oneTimePrice', 'One-time price', { hint: changed('oneTimePriceMinor') })}
                {field('oneTimeCost', 'One-time cost')}
                {field('monthlyPrice', 'Monthly price', { hint: changed('monthlyPriceMinor') })}
                {field('monthlyCost', 'Monthly cost')}
              </>)}
              {group('Customers', <>
                {field('startingCustomers', 'Customers today')}
                {field('leads', 'Leads a month')}
                {field('win', 'Leads won', { unit: '%' })}
                {field('leave', 'Leaving a month', { unit: '%' })}
              </>)}
              {group('Hours', <>
                {field('setupHours', 'Per new customer')}
                {field('monthlyHours', 'Per customer a month')}
                {field('availableHours', 'Available a month', { wide: true })}
              </>)}
              {group('Monthly spending', <>
                {field('marketing', 'Marketing')}
                {field('fixed', 'Fixed costs')}
              </>)}
              <Hint weight="subtle" className="text-xs">Leave a cost blank if you don’t know it. Enter 0 only when it costs nothing.</Hint>
            </div>
          </OperationalPanel>

          <div className="grid min-w-0 items-start gap-(--page-gap) @min-[80rem]/forecast:grid-cols-2">
            <OperationalPanel title="Profit" className="min-w-0 @min-[80rem]/forecast:col-span-2" {...link('profit')}>
              {results ? (
                <div className="grid min-w-0 gap-3">
                  <CartesianChart title="Revenue and costs by month" presentation="line" data={chart({ kind: 'money', currency: draft.currency }, [
                    { id: 'revenue', label: 'Revenue', value: (m) => m.recurringMinor + m.oneTimeMinor, text: money },
                    { id: 'costs', label: unknownNote ? 'Known costs' : 'Costs', value: (m) => m.costsMinor, text: money },
                  ])} />
                  <DefinitionList className="sm:grid-cols-[minmax(10rem,auto)_1fr] [&_dd]:tabular-nums">
                    <Detail label="Revenue over 12 months">{`${money(results.yearRevenueMinor)} · ${money(results.yearRecurringMinor)} recurring, ${money(results.yearOneTimeMinor)} one-time`}</Detail>
                    <Detail label="Costs over 12 months">{unknownNote ? `Unknown · ${money(results.yearCostsMinor)} known, ${unknownNote}` : money(results.yearCostsMinor)}</Detail>
                  </DefinitionList>
                </div>
              ) : empty}
            </OperationalPanel>

            <OperationalPanel title="Sales" className="min-w-0" {...link('sales')}>
              {results && a ? (
                <div className="grid min-w-0 gap-3">
                  <CartesianChart title="Customers by month" presentation="line" height="compact" data={chart({ kind: 'number' }, [
                    { id: 'customers', label: 'Customers', value: (m) => m.customers / 10_000, text: (value) => people((value ?? 0) * 10_000) },
                  ])} />
                  <DefinitionList className="sm:grid-cols-[minmax(9rem,auto)_1fr] [&_dd]:tabular-nums">
                    <Detail label="New a month">{`${people(months[0].new)} from ${a.leads.toLocaleString('en-CA')} leads`}</Detail>
                    <Detail label="Leaving in month 12">{people(months[11].left)}</Detail>
                  </DefinitionList>
                </div>
              ) : empty}
            </OperationalPanel>

            <OperationalPanel title="Work" className="min-w-0" {...link('work')}>
              {results && a ? (months[0].hours === null ? <CompactEmptyState>Enter hours per new customer and per customer a month.</CompactEmptyState> : (
                <div className="grid min-w-0 gap-3">
                  <CartesianChart title="Hours by month" presentation="bar" height="compact" data={chart({ kind: 'number' }, [
                    { id: 'hours', label: 'Hours needed', value: (m) => (m.hours ?? 0) / 100, text: (value) => hoursText((value ?? 0) * 100) },
                  ])} />
                  <DefinitionList className="sm:grid-cols-[minmax(9rem,auto)_1fr] [&_dd]:tabular-nums">
                    <Detail label="Needed in month 12">{hoursText(months[11].hours!)}</Detail>
                    <Detail label="Available">{a.availableHours === null ? 'Unknown' : results.firstMonthOverHours
                      ? <span className="text-warning">{`${hoursText(a.availableHours)} · not enough from month ${results.firstMonthOverHours}`}</span>
                      : `${hoursText(a.availableHours)} · enough for all 12 months`}</Detail>
                  </DefinitionList>
                </div>
              )) : empty}
            </OperationalPanel>

            <OperationalPanel title="Costs" className="min-w-0" {...link('costs')}>
              {results && a ? (
                <DefinitionList className="sm:grid-cols-[minmax(11rem,auto)_1fr] [&_dd]:tabular-nums">
                  <Detail label="Serving customers in month 12">{(a.monthlyPriceMinor !== null && a.monthlyCostMinor === null) || (a.oneTimePriceMinor !== null && a.oneTimeCostMinor === null) ? 'Unknown' : money(months[11].directMinor)}</Detail>
                  <Detail label="Marketing a month">{money(a.marketingMinor)}</Detail>
                  <Detail label="Fixed costs a month">{money(a.fixedMinor)}</Detail>
                  <Detail label="Cost to win a customer">{results.costToWinMinor === null ? a.marketingMinor === null ? 'Unknown' : 'No new customers' : money(results.costToWinMinor)}</Detail>
                </DefinitionList>
              ) : empty}
            </OperationalPanel>

            <OperationalPanel title="Market" className="min-w-0"
              action={draft.competitors.length < MAX_COMPETITORS ? (
                <Button tone="secondary" size="small" onClick={() => set({ competitors: [...draft.competitors, { key: crypto.randomUUID(), name: '', price: '', source: '' }] })}><Plus aria-hidden />Add price</Button>
              ) : undefined}>
              <div className="grid min-w-0 gap-3">
                <div className="grid gap-1">
                  <FieldLabel htmlFor={`${id}-niche`}>Niche</FieldLabel>
                  <TextInput id={`${id}-niche`} value={draft.niche} maxLength={120} autoComplete="off" onChange={(event) => set({ niche: event.target.value })} />
                </div>
                {prices.length ? (
                  <p className="m-0 text-sm tabular-nums" data-testid="market-range">
                    {Math.min(...prices) === Math.max(...prices) ? money(prices[0]) : `${money(Math.min(...prices))} to ${money(Math.max(...prices))}`}{' a month'}
                    {yours === null ? null : ` · yours is ${money(yours)}, below ${prices.filter((price) => price > yours).length} of ${prices.length}`}
                  </p>
                ) : null}
                {draft.competitors.length ? (
                  <ul className="m-0 grid list-none gap-3 p-0" aria-label="Competitor prices">
                    {draft.competitors.map((row, index) => {
                      const change = (patch: Partial<typeof row>) => set({ competitors: draft.competitors.map((c) => (c.key === row.key ? { ...c, ...patch } : c)) });
                      const label = row.name.trim() || `Competitor ${index + 1}`;
                      const blank = !row.name.trim() && !row.price.trim();
                      return (
                        <li key={row.key} className="grid min-w-0 gap-2 border-t border-border pt-3">
                          <div className="flex min-w-0 items-center gap-2">
                            <TextInput aria-label={`Name of competitor ${index + 1}`} placeholder="Competitor" value={row.name} maxLength={120} autoComplete="off" className="min-w-0 flex-1" onChange={(event) => change({ name: event.target.value })} />
                            <TextInput aria-label={`Monthly price of ${label}`} placeholder="Monthly" inputMode="decimal" autoComplete="off" value={row.price} className="w-24 shrink-0 text-right tabular-nums" onChange={(event) => change({ price: event.target.value })} />
                            <Button tone="ghost" size="tiny" aria-label={`Remove ${label}`} onClick={() => set({ competitors: draft.competitors.filter((c) => c.key !== row.key) })}><Trash2 aria-hidden /></Button>
                          </div>
                          <div className="flex min-w-0 items-center gap-2">
                            <TextInput aria-label={`Source of ${label}`} placeholder="Source link or note" value={row.source} maxLength={500} autoComplete="off" className="min-w-0 flex-1" onChange={(event) => change({ source: event.target.value })} />
                            {isLink(row.source) ? <ButtonLink tone="ghost" size="tiny" href={row.source.trim()} target="_blank" rel="noreferrer noopener" aria-label={`Open the source of ${label}`}><ExternalLink aria-hidden /></ButtonLink> : null}
                          </div>
                          {blank ? null : <ErrorText className="text-xs">{parsed.competitorErrors[row.key]}</ErrorText>}
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </div>
            </OperationalPanel>
          </div>
        </div>

        {results ? (
          <OperationalPanel title="Month by month" body="edge-to-edge" className="min-w-0">
            <TableScroll>
              <Table aria-label="Month by month">
                <TableHeader>
                  <TableRow>
                    <TableHeaderCell>Month</TableHeaderCell>
                    {['New', 'Left', 'Customers', 'Recurring', 'One-time', unknownNote ? 'Known costs' : 'Costs', 'Profit', 'Hours'].map((label) => <TableHeaderCell key={label} numeric>{label}</TableHeaderCell>)}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {months.map((m) => (
                    <TableRow key={m.month}>
                      <TableHeaderCell scope="row">{m.month}</TableHeaderCell>
                      <TableCell numeric>{people(m.new)}</TableCell>
                      <TableCell numeric>{people(m.left)}</TableCell>
                      <TableCell numeric>{people(m.customers)}</TableCell>
                      <TableCell numeric className="whitespace-nowrap">{money(m.recurringMinor)}</TableCell>
                      <TableCell numeric className="whitespace-nowrap">{money(m.oneTimeMinor)}</TableCell>
                      <TableCell numeric className="whitespace-nowrap">{money(m.costsMinor)}</TableCell>
                      <TableCell numeric className={(m.profitMinor ?? 0) < 0 ? 'whitespace-nowrap text-danger' : 'whitespace-nowrap'}>{money(m.profitMinor)}</TableCell>
                      <TableCell numeric>{m.hours === null ? '—' : hoursText(m.hours)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableScroll>
          </OperationalPanel>
        ) : null}

        <Disclosure summary="How this is calculated">
          <DefinitionList className="sm:grid-cols-[minmax(9rem,auto)_1fr]">
            <Detail label="New customers">Leads × leads won. An average, so it can be part of a customer.</Detail>
            <Detail label="Customers">Last month’s customers, less those who leave, plus the new ones. New customers pay from their first month.</Detail>
            <Detail label="Recurring revenue">Customers × monthly price. An annual price counts as one twelfth each month.</Detail>
            <Detail label="One-time revenue">New customers × one-time price.</Detail>
            <Detail label="Costs">Customers × monthly cost, new customers × one-time cost, marketing and fixed costs. Profit is unknown while a cost is blank.</Detail>
            <Detail label="Not included">Tax, loans, payroll and seasonal changes.</Detail>
          </DefinitionList>
        </Disclosure>
      </div>

      <Dialog open={dialog !== null} onOpenChange={(next) => { if (!next) close(); }}>
        {dialog ? (
          <DialogContent className={dialog.kind === 'open' || dialog.kind === 'offering' ? 'sm:max-w-2xl' : dialog.kind === 'history' ? 'sm:max-w-3xl' : undefined}
            onCloseAutoFocus={(event) => { event.preventDefault(); menuTrigger.current?.focus(); }}>
            {dialog.kind === 'save' && results ? <SaveForm organizationId={organizationId} opened={opened} draft={draft} results={results} requestId={requestId} onClose={close}
              onSaved={(next) => { show(next); toast.success(next.revision.revision === 1 ? `Saved ${next.forecast.name}` : `Saved revision ${next.revision.revision}`); }} /> : null}
            {dialog.kind === 'open' ? <>
              <DialogHeader><DialogTitle>Open forecast</DialogTitle></DialogHeader>
              <ForecastList organizationId={organizationId} onChoose={async (row) => {
                if (!dirty) return openRevision(row.id);
                guarded(`Open ${row.name}?`, 'Discard and open', () => { void openRevision(row.id).then((problem) => { if (problem) toast.error(problem); }); });
                return null;
              }} />
            </> : null}
            {dialog.kind === 'history' && forecast ? <>
              <DialogHeader><DialogTitle>{`History of ${forecast.name}`}</DialogTitle></DialogHeader>
              <ForecastHistory organizationId={organizationId} forecast={forecast} selected={revision?.revision}
                onOpen={(number) => guarded(`Open revision ${number}?`, `Discard and open revision ${number}`, () => { void openRevision(forecast.id, number).then((problem) => { if (problem) toast.error(problem); }); })} />
            </> : null}
            {dialog.kind === 'offering' ? <>
              <DialogHeader>
                <DialogTitle>Use a saved offering</DialogTitle>
                <DialogDescription>Its prices and costs for one customer replace those on screen.</DialogDescription>
              </DialogHeader>
              <OfferingList organizationId={organizationId} onChoose={async (row) => {
                const result = await openOfferingAction({ organizationId, offeringId: row.id });
                if (!result.ok) return result.error;
                if (result.revision.currency !== draft.currency) return `${row.name} is priced in ${result.revision.currency}, not ${draft.currency}.`;
                setDraft((previous) => draftFromOffering(previous, result.revision));
                close();
                return null;
              }} />
            </> : null}
            {dialog.kind === 'discard' ? <>
              <DialogHeader><DialogTitle>{dialog.title}</DialogTitle><DialogDescription>{dialog.description}</DialogDescription></DialogHeader>
              <DialogFooter>
                <Button tone="secondary" onClick={close}>Cancel</Button>
                <Button tone="danger" onClick={() => { const { run } = dialog; close(); run(); }}>{dialog.confirm}</Button>
              </DialogFooter>
            </> : null}
          </DialogContent>
        ) : null}
      </Dialog>
    </>
  );
}

function SaveForm({ organizationId, opened, draft, results, requestId, onClose, onSaved }: {
  organizationId: string; opened: OpenedForecast | null; draft: ForecastDraft; results: ForecastResults; requestId: string; onClose: () => void; onSaved: (next: OpenedForecast) => void;
}) {
  const [name, setName] = useState(opened?.forecast.name ?? '');
  const [rationale, setRationale] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <DialogHeader>
        <DialogTitle>{opened ? `Save revision ${opened.forecast.currentRevision + 1}` : 'Save forecast'}</DialogTitle>
        {opened && opened.revision.revision !== opened.forecast.currentRevision
          ? <DialogDescription>{`Started from revision ${opened.revision.revision}. Saves after revision ${opened.forecast.currentRevision}.`}</DialogDescription> : null}
      </DialogHeader>
      <form className="grid gap-3" onSubmit={(event) => {
        event.preventDefault();
        start(async () => {
          const result = await saveForecastAction({
            organizationId, forecastId: opened?.forecast.id ?? null, expectedRevision: opened?.forecast.currentRevision ?? null, requestId,
            name, draft, rationale: rationale || null, reviewed: reviewedForecast(results),
          });
          if (result.ok) onSaved(result); else setError(result.error);
        });
      }}>
        <div className="grid gap-1">
          <FieldLabel htmlFor="forecast-name">Name</FieldLabel>
          <TextInput id="forecast-name" value={name} maxLength={120} autoComplete="off" required onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="grid gap-1">
          <FieldLabel htmlFor="forecast-rationale">{opened ? 'What changed' : 'Note'}</FieldLabel>
          <TextArea id="forecast-rationale" value={rationale} rows={2} maxLength={2000} size="small" onChange={(event) => setRationale(event.target.value)} />
        </div>
        {error ? <ErrorText>{error}</ErrorText> : null}
        <DialogFooter>
          <Button type="button" tone="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={pending || !name.trim()}>{opened ? 'Save revision' : 'Save forecast'}</Button>
        </DialogFooter>
      </form>
    </>
  );
}

/** Saved forecasts a page at a time, most recently updated first, searched by name. */
function ForecastList({ organizationId, onChoose }: { organizationId: string; onChoose: (row: ForecastSummary) => Promise<string | null> }) {
  const [state, setState] = useState({ q: '', page: 1 });
  const [list, setList] = useState<{ rows: ForecastSummary[]; total: number; page: number; pageSize: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [answered, setAnswered] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const asked = JSON.stringify(state);
  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => {
      void listForecastsAction({ organizationId, q: state.q, page: state.page }).then((result) => {
        if (!current) return;
        setAnswered(asked);
        if (result.ok) { setList(result); setError(null); } else setError(result.error);
      });
    }, state.q ? 200 : 0);
    return () => { current = false; window.clearTimeout(timer); };
  }, [organizationId, state.q, state.page, asked]);
  return (
    <div className="grid min-w-0 gap-3">
      <div className="grid gap-1">
        <FieldLabel htmlFor="forecasts-search">Search</FieldLabel>
        <TextInput id="forecasts-search" type="search" value={state.q} autoComplete="off" onChange={(event) => setState({ q: event.target.value, page: 1 })} />
      </div>
      {error ? <ErrorText>{error}</ErrorText> : null}
      <TableScroll>
        <Table aria-label="Forecasts" aria-busy={answered !== asked}>
          <TableHeader><TableRow><TableHeaderCell>Forecast</TableHeaderCell><TableHeaderCell numeric>Revision</TableHeaderCell><TableHeaderCell>Updated</TableHeaderCell></TableRow></TableHeader>
          <TableBody>
            {list?.rows.length ? list.rows.map((row) => (
              <TableRow key={row.id}>
                <TableHeaderCell scope="row"><Button type="button" tone="text" size="small" className="h-auto whitespace-normal p-0 text-left" disabled={pending} onClick={() => start(async () => setError(await onChoose(row)))}>{row.name}</Button></TableHeaderCell>
                <TableCell numeric>{row.currentRevision}</TableCell>
                <TableCell>{shortDate(row.updatedAt)}</TableCell>
              </TableRow>
            )) : <TableRow><TableCell colSpan={3} className="py-6 text-center text-muted">{list ? (state.q.trim() ? 'No forecast matches.' : 'No saved forecasts yet.') : error ? '—' : 'Loading…'}</TableCell></TableRow>}
          </TableBody>
        </Table>
      </TableScroll>
      {list ? <Pager label="Forecasts pages" page={list.page} pageSize={list.pageSize} total={list.total} busy={answered !== asked} onPage={(page) => setState({ ...state, page })} /> : null}
    </div>
  );
}

/** One forecast's revisions a page at a time, newest first, with who saved each and where it ended. */
function ForecastHistory({ organizationId, forecast, selected, onOpen }: { organizationId: string; forecast: ForecastSummary; selected?: number; onOpen: (revision: number) => void }) {
  const [page, setPage] = useState(1);
  const [history, setHistory] = useState<{ rows: ForecastHistoryRow[]; total: number; page: number; pageSize: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [answered, setAnswered] = useState<number | null>(null);
  useEffect(() => {
    let current = true;
    void forecastHistoryAction({ organizationId, forecastId: forecast.id, page }).then((result) => {
      if (!current) return;
      setAnswered(page);
      if (result.ok) { setHistory(result); setError(null); } else setError(result.error);
    });
    return () => { current = false; };
  }, [organizationId, forecast.id, page]);
  return (
    <div className="grid min-w-0 gap-3">
      {error ? <ErrorText>{error}</ErrorText> : null}
      <TableScroll>
        <Table aria-label="Revisions" aria-busy={answered !== page}>
          <TableHeader>
            <TableRow>
              <TableHeaderCell numeric>Revision</TableHeaderCell><TableHeaderCell>Saved</TableHeaderCell><TableHeaderCell numeric>Customers</TableHeaderCell>
              <TableHeaderCell numeric>Profit over 12 months</TableHeaderCell><TableHeaderCell>What changed</TableHeaderCell><TableHeaderCell><span className="sr-only">Actions</span></TableHeaderCell>
            </TableRow>
          </TableHeader>
          <TableBody>
            {history?.rows.map((row) => (
              <TableRow key={row.revision} data-selected={row.revision === selected ? '' : undefined}>
                <TableCell numeric>{row.revision}</TableCell>
                <TableCell className="whitespace-normal">{`${row.author} · ${shortDate(row.createdAt)}`}</TableCell>
                <TableCell numeric>{people(row.results.customers)}</TableCell>
                <TableCell numeric className="whitespace-nowrap">{row.results.yearProfitMinor === null ? 'Unknown' : formatMoney(row.results.yearProfitMinor, row.currency)}</TableCell>
                <TableCell className="whitespace-normal">{row.rationale ?? '—'}</TableCell>
                <TableCell className="text-right">{row.revision === selected ? <Badge>Open</Badge> : <Button tone="secondary" size="small" aria-label={`Open revision ${row.revision}`} onClick={() => onOpen(row.revision)}>Open</Button>}</TableCell>
              </TableRow>
            )) ?? <TableRow><TableCell colSpan={6} className="py-6 text-center text-muted">{error ? '—' : 'Loading…'}</TableCell></TableRow>}
          </TableBody>
        </Table>
      </TableScroll>
      {history ? <Pager label="Revisions pages" page={history.page} pageSize={history.pageSize} total={history.total} busy={answered !== page} onPage={setPage} /> : null}
    </div>
  );
}
