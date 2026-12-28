'use client';

import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, useTransition, type ReactNode } from 'react';
import { MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { ErrorText, FieldLabel, Hint, TextArea, TextInput } from '@/components/controls/inputs';
import { SelectField } from '@/components/controls/select-field';
import { useUnsavedChanges } from '@/components/controls/use-unsaved-changes';
import { LabeledBars, LabeledBarsLegend } from '@/components/charts/labeled-bars';
import { Badge, DefinitionList, Detail } from '@/components/display/data';
import { TableCell, TableHeaderCell, TableScroll } from '@/components/display/table';
import { MetricTile, OperationalPanel, CompactEmptyState } from '@/components/operational/primitives';
import { PageDrawer, PageDrawerActions, PageDrawerBody, PageDrawerClose, PageDrawerContent, PageDrawerFooter, PageDrawerHeader, PageDrawerTitle, usePageDrawerUnsavedChanges } from '@/components/panels/page-drawer';
import { Pager } from '@/components/patterns/pager';
import { Disclosure } from '@/components/surfaces/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Table, TableBody, TableHeader, TableRow } from '@/components/ui/table';
import { CurrencyField } from '@/features/locale/locale-fields';
import type { ChartData } from '@/lib/chart-model';
import { currencyPrecision } from '@/lib/domain/finance/calculations';
import {
  allowanceUnits, calculateOffering, counted, draftMatchesOfferingRevision, emptyComponent, emptyOfferingDraft, parseComponent, parseOffering, reviewedOfferingFigures, revisionDraftOf,
  type AllowanceBasis, type ComponentDraft, type ComponentField, type OfferingDraft, type OfferingResults, type OfferingSummary, type RecurringInterval, type ScenarioUse,
} from '@/lib/domain/pricing/offerings';
import type { PricingScenarioSummary } from '@/lib/domain/pricing/scenarios';
import { formatMoney } from '@/lib/domain/work-items/consumption';
import { listOfferingsAction, offeringHistoryAction, openOfferingAction, saveOfferingAction, type OfferingHistoryRow, type OpenedOffering } from './offering-actions';
import { openScenarioAction } from './scenario-actions';
import { ScenarioList, type ScenarioListState } from './pricing-scenarios';

/**
 * Finance → Planning → Offerings (ADR-074): compose an offering from catalog items and planning
 * components, each with its quantity, one-time, monthly or annual price, usage with included units
 * and a price per unit beyond them, and its direct costs, then read one-time revenue, monthly
 * revenue, monthly direct costs and gross margin. Components are independent: each is added, made
 * optional or removed on its own, so one channel never requires another.
 *
 * For a member with `cost.read` an offering can be saved and reopened as immutable revisions (with
 * `price.manage` to save) and a component can take its one-time cost from a saved pricing scenario
 * revision. Without `cost.read` the simulation is unsaved and reads no saved offering or scenario.
 * Nothing here changes a catalog price, a subscription or an entitlement, and nothing is provisioned.
 */

/** A catalog price a component can start from, in the business's catalog. */
export type CatalogOption = {
  key: string;
  itemId: string;
  name: string;
  unit: string;
  currency: string;
  kind: 'one_time' | 'recurring';
  amountMinor: number;
  interval: RecurringInterval | null;
  /** The item's expected direct cost per unit, read only for `cost.read`. */
  expectedCostMinor: number | null;
};

type Props = {
  organizationId: string;
  currency: string | null;
  catalog: CatalogOption[];
  /** `cost.read`: saved offerings and pricing scenarios may be read. */
  mayRead: boolean;
  /** `price.manage` with `cost.read`: offerings may be saved. */
  mayManage: boolean;
  initial: OpenedOffering | null;
};

type DialogKind = 'save' | 'open' | 'history' | 'discard';
type Discard = { title: string; description?: string; confirm: string; run: () => void };

const shortDate = (iso: string) => new Date(iso).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' });
const newKey = () => `c${crypto.randomUUID().replaceAll('-', '').slice(0, 16)}`;
const DISCARD_NOTE = 'Unsaved changes on screen are discarded.';
const INTERVAL_WORD: Record<RecurringInterval, string> = { month: 'month', year: 'year' };

/** A per-unit price in millionths of a minor unit, shown in the currency with the decimals it needs. */
function microsMoney(micros: number, currency: string): string {
  const digits = currencyPrecision(currency) ?? 2;
  try {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: Math.min(20, digits + 6) }).format(micros / 10 ** (digits + 6));
  } catch {
    return `${micros} µ${currency}`;
  }
}

const ReturnFocus = createContext<(event: Event) => void>(() => {});
function OfferingDialog({ className, children, onClose }: { className?: string; children: ReactNode; onClose: () => void }) {
  const returnFocus = useContext(ReturnFocus);
  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className={className} onCloseAutoFocus={returnFocus}>{children}</DialogContent>
    </Dialog>
  );
}

export function OfferingWorkspace({ organizationId, currency, catalog, mayRead, mayManage, initial }: Props) {
  const fallback = currency || 'CAD';
  const [opened, setOpened] = useState<OpenedOffering | null>(initial);
  const [draft, setDraft] = useState<OfferingDraft>(() => (initial ? revisionDraftOf(initial.revision) : emptyOfferingDraft(fallback)));
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const [discard, setDiscard] = useState<Discard | null>(null);
  const [editing, setEditing] = useState<{ component: ComponentDraft; adding: boolean } | null>(null);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const returnFocus = useMemo(() => (event: Event) => { event.preventDefault(); menuTrigger.current?.focus(); }, []);
  const id = useId();

  const dirty = opened ? !draftMatchesOfferingRevision(draft, opened.revision) : draft.components.length > 0;
  useUnsavedChanges(dirty);

  const parsed = useMemo(() => parseOffering(draft), [draft]);
  const calculation = useMemo(() => {
    try {
      return { results: calculateOffering(parsed.components), error: null };
    } catch (error) {
      return { results: null, error: error instanceof Error ? error.message : 'These amounts cannot be calculated.' };
    }
  }, [parsed]);
  const results = calculation.results;
  const money = (value: number | null) => (value === null ? 'Unknown' : formatMoney(value, draft.currency));

  // The address names the offering and revision open, beside the Planning view.
  const offering = opened?.offering ?? null;
  const revision = opened?.revision ?? null;
  useEffect(() => {
    const sync = () => {
      const url = new URL(window.location.href);
      if (offering && revision) {
        url.searchParams.set('offering', offering.id);
        if (revision.revision === offering.currentRevision) url.searchParams.delete('offeringRevision');
        else url.searchParams.set('offeringRevision', String(revision.revision));
      } else {
        url.searchParams.delete('offering');
        url.searchParams.delete('offeringRevision');
      }
      if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url);
    };
    sync();
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [offering, revision]);

  const show = (next: OpenedOffering) => { setOpened(next); setDraft(revisionDraftOf(next.revision)); };
  const close = () => setDialog(null);
  const open = (kind: DialogKind) => { setRequestId(crypto.randomUUID()); setDialog(kind); };
  const guarded = (ask: Omit<Discard, 'run'>, run: () => void) => {
    if (!dirty) { run(); return; }
    setDiscard({ ...ask, run });
    setDialog('discard');
  };
  const openRevision = async (offeringId: string, number?: number) => {
    const result = await openOfferingAction({ organizationId, offeringId, revision: number });
    if (!result.ok) return result.error;
    show(result); close();
    return null;
  };

  const setComponent = (key: string, patch: Partial<ComponentDraft>) => setDraft((previous) => ({ ...previous, components: previous.components.map((c) => (c.key === key ? { ...c, ...patch } : c)) }));
  const remove = (key: string) => setDraft((previous) => ({ ...previous, components: previous.components.filter((c) => c.key !== key) }));
  const commit = (component: ComponentDraft) => {
    setDraft((previous) => (previous.components.some((c) => c.key === component.key)
      ? { ...previous, components: previous.components.map((c) => (c.key === component.key ? component : c)) }
      : { ...previous, components: [...previous.components, component] }));
    setEditing(null);
  };
  const changeCurrency = (next: string) => {
    if (next === draft.currency) return;
    const apply = () => setDraft({ currency: next, components: [] });
    if (!draft.components.length) { apply(); return; }
    setDiscard({ title: `Change currency to ${next}?`, description: `Every component is in ${draft.currency} and will be removed.`, confirm: 'Change currency', run: apply });
    setDialog('discard');
  };

  const shown = draft.components;
  const lines = new Map((results?.lines ?? []).map((line) => [line.key, line]));
  const usageRows = shown.filter((c) => c.usage && parsed.components.some((p) => p.key === c.key && counted(p)));
  const chartRows = parsed.components.filter(counted).filter((c) => (lines.get(c.key)?.feesMinor ?? 0) + (lines.get(c.key)?.usageMinor ?? 0) > 0 || (lines.get(c.key)?.monthlyCostKnownMinor ?? 0) > 0);
  const chart: ChartData = {
    shape: 'composition',
    categoryLabel: 'Component',
    period: 'One month',
    format: { kind: 'money', currency: draft.currency },
    categories: chartRows.map((c) => ({ key: c.key, label: c.name })),
    series: [
      { id: 'cost', label: 'Direct cost', points: chartRows.map((c) => { const line = lines.get(c.key)!; return { value: line.monthlyCostMinor, label: money(line.monthlyCostMinor) }; }) },
      { id: 'profit', label: 'Gross profit', points: chartRows.map((c) => {
        const line = lines.get(c.key)!;
        const profit = line.monthlyCostMinor === null ? null : line.feesMinor + line.usageMinor - line.monthlyCostMinor;
        return { value: profit, label: money(profit) };
      }) },
    ],
  };
  const lineRevenue = (key: string) => { const line = lines.get(key); return line ? line.feesMinor + line.usageMinor : null; };

  const marginText = (r: OfferingResults | null) => (r === null ? 'Unknown' : r.marginPercent === null
    ? r.monthlyRevenueMinor === 0 && r.monthlyMissingCosts === 0 ? 'Not defined' : 'Unknown'
    : `${r.marginPercent.toLocaleString('en-CA', { maximumFractionDigits: 2 })}%`);
  const costValue = (r: OfferingResults | null) => (r === null ? 'Unknown' : r.monthlyCostMinor === null ? 'Unknown' : money(r.monthlyCostMinor));
  const costDetail = (r: OfferingResults | null) => (r && r.monthlyMissingCosts
    ? `${money(r.monthlyCostKnownMinor)} known · ${r.monthlyMissingCosts} missing`
    : r && r.monthlyCostMinor === 0 && parsed.components.some(counted) ? 'Confirmed zero' : undefined);

  const name = offering?.name ?? 'New offering';
  const past = Boolean(offering && revision && revision.revision !== offering.currentRevision);

  return (
    <ReturnFocus.Provider value={returnFocus}>
      <div className="@container/offering flex min-w-0 flex-col gap-(--page-gap)">
        <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
          <div className="w-full min-w-0 sm:w-56">
            <CurrencyField id={`${id}-currency`} value={draft.currency} hint="Changing it removes components." onChange={changeCurrency} />
          </div>
          <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2 self-start sm:pt-[1.125rem]">
            <span className="min-w-0 max-w-72 truncate text-sm font-medium" data-testid="offering-name" title={name}>{name}</span>
            {revision ? <Badge>{`Revision ${revision.revision}`}</Badge> : null}
            {past ? <Badge tone="warning">{`Revision ${offering!.currentRevision} is current`}</Badge> : null}
            {dirty || !opened ? <Badge tone="warning">Not saved</Badge> : <Badge tone="success">Saved</Badge>}
            {mayManage ? (
              <Button disabled={!dirty || !parsed.complete || !shown.length || !results} onClick={() => open('save')}>Save</Button>
            ) : null}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button ref={menuTrigger} tone="secondary" size="small" aria-label="Offering actions"><MoreHorizontal aria-hidden /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => guarded({ title: 'Start a new offering?', description: DISCARD_NOTE, confirm: 'Discard and start new' }, () => { setOpened(null); setDraft(emptyOfferingDraft(draft.currency)); close(); })}>New offering</DropdownMenuItem>
                {opened && dirty ? (
                  <DropdownMenuItem onSelect={() => guarded({ title: `Revert to revision ${opened.revision.revision}?`, description: `${DISCARD_NOTE} Nothing is saved.`, confirm: 'Revert changes' },
                    () => { setDraft(revisionDraftOf(opened.revision)); close(); toast.success(`Reverted to revision ${opened.revision.revision}`); })}>Revert changes</DropdownMenuItem>
                ) : null}
                {mayRead ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => open('open')}>Open…</DropdownMenuItem>
                    {opened ? <DropdownMenuItem onSelect={() => open('history')}>History…</DropdownMenuItem> : null}
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <section aria-label="Offering results" aria-live="polite" className="@container/metrics min-w-0">
          <div className="grid min-w-0 grid-cols-1 gap-3 @min-[24rem]/metrics:grid-cols-2 @min-[50rem]/metrics:grid-cols-4">
            <MetricTile label="One-time revenue" value={<span data-testid="one-time-revenue">{money(results?.oneTimeRevenueMinor ?? null)}</span>} detail="Charged once, before tax" />
            <MetricTile label="Projected monthly revenue" value={<span data-testid="monthly-revenue">{money(results?.monthlyRevenueMinor ?? null)}</span>}
              detail={results ? `${money(results.monthlyFeesMinor)} recurring base · ${money(results.monthlyUsageMinor)} estimated usage` : undefined} />
            <MetricTile label="Monthly direct costs" value={<span data-testid="monthly-cost">{costValue(results)}</span>} detail={costDetail(results)} />
            <MetricTile label="Gross margin" value={<span data-testid="gross-margin">{marginText(results)}</span>} detail="On projected monthly revenue" />
          </div>
          {calculation.error ? <p className="mt-2 text-sm text-warning">{calculation.error}</p> : null}
        </section>

        <OperationalPanel title="Components" count={shown.length} body="edge-to-edge" className="min-w-0"
          action={<Button tone="secondary" size="small" onClick={() => setEditing({ component: emptyComponent(newKey()), adding: true })}><Plus aria-hidden />Add component</Button>}>
          {shown.length ? (
            <TableScroll>
              <Table aria-label="Components">
                <TableHeader>
                  <TableRow>
                    <TableHeaderCell>Component</TableHeaderCell>
                    <TableHeaderCell>Included</TableHeaderCell>
                    <TableHeaderCell numeric>Qty</TableHeaderCell>
                    <TableHeaderCell numeric>One-time</TableHeaderCell>
                    <TableHeaderCell numeric>Recurring</TableHeaderCell>
                    <TableHeaderCell numeric>Usage</TableHeaderCell>
                    <TableHeaderCell numeric>Monthly revenue</TableHeaderCell>
                    <TableHeaderCell numeric>Monthly cost</TableHeaderCell>
                    <TableHeaderCell><span className="sr-only">Actions</span></TableHeaderCell>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map((c) => {
                    const errors = parsed.errors[c.key];
                    const line = lines.get(c.key);
                    const taking = c.inclusion === 'included' || c.selected;
                    const component = parsed.components.find((p) => p.key === c.key);
                    // A one-time-only line has no monthly figures, which is not the same as zero.
                    const monthlyPart = Boolean(component && (component.recurringMinor !== null || component.usage || component.monthlyCostMinor !== null));
                    return (
                      <TableRow key={c.key} data-component={c.name} className={taking ? undefined : 'text-muted'}>
                        <TableHeaderCell scope="row" className="min-w-44 whitespace-normal">
                          <span className="block font-medium">{c.name || 'Unnamed'}</span>
                          <span className="block text-xs font-normal text-muted">
                            {[c.source === 'catalog' ? 'Catalog' : 'Custom', c.scenario ? `${c.scenario.name} · Revision ${c.scenario.revision}` : null].filter(Boolean).join(' · ')}
                          </span>
                          {errors ? <ErrorText className="text-xs">{Object.values(errors)[0]}</ErrorText> : null}
                        </TableHeaderCell>
                        <TableCell className="whitespace-nowrap">
                          {c.inclusion === 'included' ? 'Included' : (
                            <div className="flex items-center gap-2">
                              <Checkbox id={`${id}-take-${c.key}`} checked={c.selected} onCheckedChange={(next) => setComponent(c.key, { selected: next === true })} />
                              <FieldLabel htmlFor={`${id}-take-${c.key}`} className="font-normal">Optional</FieldLabel>
                            </div>
                          )}
                        </TableCell>
                        <TableCell numeric>
                          <TextInput aria-label={`Quantity of ${c.name || 'component'}`} inputMode="numeric" autoComplete="off" value={c.quantity} className="ml-auto h-8 w-16 text-right tabular-nums"
                            aria-invalid={errors?.quantity ? true : undefined} onChange={(event) => setComponent(c.key, { quantity: event.target.value })} />
                        </TableCell>
                        <TableCell numeric className="whitespace-nowrap">{component?.oneTimeMinor != null ? money(component.oneTimeMinor) : '—'}</TableCell>
                        <TableCell numeric className="whitespace-nowrap">{component?.recurringMinor != null ? `${money(component.recurringMinor)} / ${INTERVAL_WORD[component.recurringInterval ?? 'month']}` : '—'}</TableCell>
                        <TableCell numeric className="whitespace-nowrap">{component?.usage ? `${microsMoney(component.usage.rateMicros, draft.currency)} / ${component.usage.unit}` : '—'}</TableCell>
                        <TableCell numeric className="whitespace-nowrap">{taking && line && monthlyPart ? money(lineRevenue(c.key)) : '—'}</TableCell>
                        <TableCell numeric className="whitespace-nowrap">
                          {!taking || !line || !monthlyPart ? '—' : line.monthlyCostMinor === null
                            ? 'Unknown'
                            : line.monthlyCostMinor === 0 && (component?.monthlyCostMinor === 0 || component?.usageCostMicros === 0) ? 'Confirmed zero' : money(line.monthlyCostMinor)}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-right">
                          <Button tone="ghost" size="tiny" aria-label={`Edit ${c.name || 'component'}`} onClick={() => setEditing({ component: c, adding: false })}><Pencil aria-hidden /></Button>
                          <Button tone="ghost" size="tiny" aria-label={`Remove ${c.name || 'component'}`} onClick={() => remove(c.key)}><Trash2 aria-hidden /></Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableScroll>
          ) : <CompactEmptyState>Add catalog items or planning components to simulate an offering.</CompactEmptyState>}
        </OperationalPanel>

        <div className="grid min-w-0 items-start gap-(--page-gap) @min-[56rem]/offering:grid-cols-2">
          <OperationalPanel title="Usage assumptions" body={usageRows.length ? 'edge-to-edge' : undefined} className="min-w-0">
            {usageRows.length ? (
              <TableScroll>
                <Table aria-label="Usage assumptions">
                  <TableHeader>
                    <TableRow>
                      <TableHeaderCell>Usage</TableHeaderCell>
                      <TableHeaderCell numeric>Expected a month</TableHeaderCell>
                      <TableHeaderCell numeric>Included</TableHeaderCell>
                      <TableHeaderCell numeric>Billed</TableHeaderCell>
                      <TableHeaderCell numeric>Revenue</TableHeaderCell>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {usageRows.map((c) => {
                      const line = lines.get(c.key);
                      return (
                        <TableRow key={c.key}>
                          <TableHeaderCell scope="row" className="whitespace-normal">{`${c.name} · ${c.usage!.unit}`}</TableHeaderCell>
                          <TableCell numeric>
                            <TextInput aria-label={`Expected ${c.usage!.unit} a month for ${c.name}`} inputMode="numeric" autoComplete="off" value={c.usage!.expected} className="ml-auto h-8 w-24 text-right tabular-nums"
                              aria-invalid={parsed.errors[c.key]?.expected ? true : undefined}
                              onChange={(event) => setComponent(c.key, { usage: { ...c.usage!, expected: event.target.value } })} />
                          </TableCell>
                          <TableCell numeric>
                            {(() => {
                              const read = parsed.components.find((p) => p.key === c.key);
                              const total = read ? allowanceUnits(read) : 0;
                              return read?.usage?.allowance === 'per_unit' && read.quantity > 1
                                ? <>{total.toLocaleString('en-CA')}<span className="block text-xs text-muted">{`${read.usage.includedUnits.toLocaleString('en-CA')} × ${read.quantity.toLocaleString('en-CA')}`}</span></>
                                : total.toLocaleString('en-CA');
                            })()}
                          </TableCell>
                          <TableCell numeric>{line ? line.billableUnits.toLocaleString('en-CA') : '—'}</TableCell>
                          <TableCell numeric className="whitespace-nowrap">{line ? money(line.usageMinor) : '—'}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableScroll>
            ) : <p className="m-0 text-sm text-muted">No usage-based component yet.</p>}
          </OperationalPanel>

          <OperationalPanel title="Projected results" className="min-w-0">
            <DefinitionList className="sm:grid-cols-[minmax(10rem,auto)_1fr] [&_dd]:tabular-nums">
              <Detail label="One-time revenue">{money(results?.oneTimeRevenueMinor ?? null)}</Detail>
              <Detail label="One-time direct costs">{results ? (results.oneTimeMissingCosts ? `Unknown · ${money(results.oneTimeCostKnownMinor)} known, ${results.oneTimeMissingCosts} missing` : money(results.oneTimeCostMinor)) : 'Unknown'}</Detail>
              <Detail label="Monthly recurring base"><span data-testid="recurring-base">{money(results?.monthlyFeesMinor ?? null)}</span></Detail>
              <Detail label="Estimated usage revenue"><span data-testid="usage-revenue">{money(results?.monthlyUsageMinor ?? null)}</span></Detail>
              <Detail label="Projected monthly revenue">{money(results?.monthlyRevenueMinor ?? null)}</Detail>
              <Detail label="Monthly direct costs">{costValue(results)}</Detail>
              <Detail label="Monthly gross profit">{money(results?.monthlyProfitMinor ?? null)}</Detail>
              <Detail label="Gross margin">{marginText(results)}</Detail>
              <Detail label="First 12 months">{results ? money(results.oneTimeRevenueMinor + 12 * results.monthlyRevenueMinor) : 'Unknown'}</Detail>
            </DefinitionList>
          </OperationalPanel>
        </div>

        <OperationalPanel title="Revenue and cost by component" action={chartRows.length ? <LabeledBarsLegend data={chart} /> : undefined} className="min-w-0">
          {chartRows.length ? (
            <LabeledBars title="Revenue and cost by component" data={chart}
              total={(row) => money(lineRevenue(chartRows[row].key))}
              describe={(row) => {
                const line = lines.get(chartRows[row].key)!;
                return `${chartRows[row].name}: monthly revenue ${money(line.feesMinor + line.usageMinor)}, direct cost ${money(line.monthlyCostMinor)}`;
              }}
              missing={(row) => (lines.get(chartRows[row].key)!.monthlyCostMinor === null ? 'Cost unknown' : 'Below cost')} />
          ) : <p className="m-0 py-6 text-center text-sm text-muted">Monthly figures appear once a component has a recurring price, usage or a monthly cost.</p>}
        </OperationalPanel>

        <Disclosure summary="How this is calculated">
          <DefinitionList className="sm:grid-cols-[minmax(9rem,auto)_1fr]">
            <Detail label="Counted">Included components, and optional ones while ticked. Components are independent: none requires another.</Detail>
            <Detail label="One-time">Quantity × one-time price. One-time revenue is never part of monthly revenue.</Detail>
            <Detail label="Recurring base">Quantity × monthly price, or quantity × annual price ÷ 12, rounded half up.</Detail>
            <Detail label="Estimated usage">(Expected − included) × price per unit, never below zero, rounded half up once. Included units are shared across the component, or per unit purchased (× quantity). With nothing included, every unit is billed.</Detail>
            <Detail label="Projected monthly">Recurring base + estimated usage.</Detail>
            <Detail label="Direct costs">Quantity × monthly cost, plus expected units × usage cost. Blank is unknown, 0 is a confirmed zero; each price needs its cost.</Detail>
            <Detail label="Gross margin">(Monthly revenue − monthly direct costs) ÷ monthly revenue. Stated only when every cost is known.</Detail>
            <Detail label="Scope">A simulation. Catalog prices, subscriptions and what customers can use are unchanged, and nothing is provisioned.</Detail>
          </DefinitionList>
        </Disclosure>
      </div>

      <ComponentDrawer editing={editing} currency={draft.currency} catalog={catalog.filter((option) => option.currency === draft.currency)} organizationId={organizationId}
        mayReadScenarios={mayRead} onClose={() => setEditing(null)} onCommit={commit} />

      {dialog === 'save' && results ? (
        <SaveDialog organizationId={organizationId} opened={opened} draft={draft} results={results} requestId={requestId} onClose={close}
          onSaved={(next) => { show(next); close(); toast.success(next.revision.revision === 1 ? `Saved ${next.offering.name}` : `Saved revision ${next.revision.revision}`); }} />
      ) : null}
      {dialog === 'open' ? (
        <OfferingDialog className="sm:max-w-2xl" onClose={close}>
          <DialogHeader><DialogTitle>Open offering</DialogTitle></DialogHeader>
          <OfferingList organizationId={organizationId}
            onChoose={async (row) => {
              if (!dirty) return openRevision(row.id);
              setDiscard({ title: `Open ${row.name}?`, description: DISCARD_NOTE, confirm: 'Discard and open', run: () => { void openRevision(row.id); } });
              setDialog('discard');
              return null;
            }} />
        </OfferingDialog>
      ) : null}
      {dialog === 'history' && offering ? (
        <OfferingDialog className="sm:max-w-3xl" onClose={close}>
          <DialogHeader><DialogTitle>{`History of ${offering.name}`}</DialogTitle></DialogHeader>
          <OfferingHistory organizationId={organizationId} offering={offering} selected={revision?.revision} money={(value) => formatMoney(value, draft.currency)}
            onOpen={(number) => guarded({ title: `Open revision ${number}?`, description: DISCARD_NOTE, confirm: `Discard and open revision ${number}` }, () => { void openRevision(offering.id, number); })} />
        </OfferingDialog>
      ) : null}
      {dialog === 'discard' && discard ? (
        <OfferingDialog onClose={() => { setDiscard(null); close(); }}>
          <DialogHeader>
            <DialogTitle>{discard.title}</DialogTitle>
            <DialogDescription>{discard.description ?? DISCARD_NOTE}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button tone="secondary" onClick={() => { setDiscard(null); close(); }}>Cancel</Button>
            <Button tone="danger" onClick={() => { const run = discard.run; setDiscard(null); close(); run(); }}>{discard.confirm}</Button>
          </DialogFooter>
        </OfferingDialog>
      ) : null}
    </ReturnFocus.Provider>
  );
}

/** Adds or edits one component in the shared page drawer; nothing reaches the offering until Done. */
function ComponentDrawer({ editing, currency, catalog, organizationId, mayReadScenarios, onClose, onCommit }: {
  editing: { component: ComponentDraft; adding: boolean } | null; currency: string; catalog: CatalogOption[]; organizationId: string; mayReadScenarios: boolean;
  onClose: () => void; onCommit: (component: ComponentDraft) => void;
}) {
  const formId = useId();
  // The drawer places its header and footer only as its own direct children.
  return (
    <PageDrawer widthKey="finance.offering.component" open={editing !== null} onOpenChange={(next) => { if (!next) onClose(); }} size="standard" phone="fullscreen">
      <PageDrawerContent>
        <PageDrawerHeader><PageDrawerTitle>{!editing || editing.adding ? 'Add component' : `Edit ${editing.component.name || 'component'}`}</PageDrawerTitle></PageDrawerHeader>
        <PageDrawerBody>
          {editing ? <ComponentForm key={editing.component.key} formId={formId} start={editing.component} currency={currency} catalog={catalog}
            organizationId={organizationId} mayReadScenarios={mayReadScenarios} onCommit={onCommit} /> : null}
        </PageDrawerBody>
        <PageDrawerFooter>
          <PageDrawerActions
            secondary={<PageDrawerClose asChild><Button type="button" tone="secondary">Cancel</Button></PageDrawerClose>}
            primary={<Button type="submit" form={formId}>{!editing || editing.adding ? 'Add component' : 'Update component'}</Button>} />
        </PageDrawerFooter>
      </PageDrawerContent>
    </PageDrawer>
  );
}

function ComponentForm({ formId, start, currency, catalog, organizationId, mayReadScenarios, onCommit }: {
  formId: string; start: ComponentDraft; currency: string; catalog: CatalogOption[]; organizationId: string; mayReadScenarios: boolean;
  onCommit: (component: ComponentDraft) => void;
}) {
  const id = useId();
  const [c, setC] = useState<ComponentDraft>(start);
  const [tried, setTried] = useState(false);
  const [picking, setPicking] = useState(false);
  const [pickUse, setPickUse] = useState<ScenarioUse>('cost');
  const [scenarioList, setScenarioList] = useState<ScenarioListState>({ q: '', archived: false, page: 1 });
  const parsed = parseComponent(c, currency);
  // Closing the drawer with something typed asks first, as every drawer form does.
  usePageDrawerUnsavedChanges(JSON.stringify(c) !== JSON.stringify(start));
  const error = (field: ComponentField) => (tried ? parsed.errors[field] : undefined);
  const set = (patch: Partial<ComponentDraft>) => setC((previous) => ({ ...previous, ...patch }));
  const digits = currencyPrecision(currency) ?? 2;
  const text = (minor: number) => (minor / 10 ** digits).toFixed(digits);

  const fromCatalog = (key: string) => {
    const option = catalog.find((candidate) => candidate.key === key);
    if (!option) { set({ source: 'custom', catalogItemId: '' }); return; }
    set({
      source: 'catalog', catalogItemId: option.itemId, name: option.name,
      oneTime: option.kind === 'one_time' ? text(option.amountMinor) : '',
      recurring: option.kind === 'recurring' ? text(option.amountMinor) : '', interval: option.interval ?? 'month',
      oneTimeCost: option.kind === 'one_time' && option.expectedCostMinor !== null ? text(option.expectedCostMinor) : c.oneTimeCost,
      monthlyCost: option.kind === 'recurring' && option.expectedCostMinor !== null ? text(option.expectedCostMinor) : c.monthlyCost,
    });
  };
  const chosenCatalog = catalog.find((option) => option.itemId === c.catalogItemId && (option.kind === 'one_time' || option.interval === c.interval));

  const field = (key: keyof ComponentDraft & ComponentField, label: string, hint?: string) => (
    <div className="grid min-w-0 content-start gap-1">
      <FieldLabel htmlFor={`${id}-${key}`}>{label}</FieldLabel>
      <TextInput id={`${id}-${key}`} inputMode="decimal" autoComplete="off" value={c[key] as string} className="text-right tabular-nums"
        aria-invalid={error(key) ? true : undefined} aria-describedby={error(key) ? `${id}-${key}-error` : undefined} onChange={(event) => set({ [key]: event.target.value })} />
      {hint ? <Hint weight="subtle" className="text-xs">{hint}</Hint> : null}
      <ErrorText id={`${id}-${key}-error`} className="text-xs">{error(key)}</ErrorText>
    </div>
  );
  const usageField = (key: 'unit' | 'included' | 'rate' | 'expected', errorKey: ComponentField, label: string, hint?: string) => (
    <div className="grid min-w-0 content-start gap-1">
      <FieldLabel htmlFor={`${id}-usage-${key}`}>{label}</FieldLabel>
      <TextInput id={`${id}-usage-${key}`} inputMode={key === 'unit' ? 'text' : 'decimal'} autoComplete="off" value={c.usage![key]} className={key === 'unit' ? undefined : 'text-right tabular-nums'}
        aria-invalid={error(errorKey) ? true : undefined} aria-describedby={error(errorKey) ? `${id}-usage-${key}-error` : undefined}
        onChange={(event) => set({ usage: { ...c.usage!, [key]: event.target.value } })} />
      {hint ? <Hint weight="subtle" className="text-xs">{hint}</Hint> : null}
      <ErrorText id={`${id}-usage-${key}-error`} className="text-xs">{error(errorKey)}</ErrorText>
    </div>
  );

  const suggested = c.scenario?.use === 'cost_and_price' ? c.scenario.priceMinor : null;
  // A suggested price imported from a scenario stays editable; the hint says where it came from and whether it was changed.
  const priceHint = suggested === null ? undefined
    : parseComponent(c, currency).component?.oneTimeMinor === suggested ? `Suggested price from ${c.scenario!.name} · Revision ${c.scenario!.revision}`
      : `Changed from the suggested ${formatMoney(suggested, currency)}`;
  const takeFromScenario = (use: ScenarioUse) => {
    if (!c.scenario) return;
    set({ scenario: { ...c.scenario, use }, ...(use === 'cost_and_price' && c.scenario.priceMinor !== null ? { oneTime: text(c.scenario.priceMinor) } : {}) });
  };
  const useOptions = [{ value: 'cost', label: 'Estimated cost only' }, { value: 'cost_and_price', label: 'Estimated cost and suggested price' }];

  const done = () => {
    setTried(true);
    if (Object.keys(parsed.errors).length) return;
    onCommit(c);
  };

  return (
    <form id={formId} className="flex flex-col gap-5" onSubmit={(event) => { event.preventDefault(); done(); }}>
      <div className="grid gap-1">
        <FieldLabel htmlFor={`${id}-source`}>Start from</FieldLabel>
        <SelectField id={`${id}-source`} value={c.source === 'catalog' ? chosenCatalog?.key ?? '' : ''} onValueChange={fromCatalog}
          options={[{ value: '', label: 'Custom component' }, ...catalog.map((option) => ({
            value: option.key,
            label: `${option.name} · ${formatMoney(option.amountMinor, option.currency)}${option.kind === 'recurring' ? ` / ${INTERVAL_WORD[option.interval!]}` : ''}`,
          }))]} />
        {c.source === 'catalog' ? <Hint weight="subtle" className="text-xs">The catalog is unchanged.</Hint> : null}
      </div>
      <div className="grid gap-1">
        <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
        <TextInput id={`${id}-name`} value={c.name} maxLength={120} autoComplete="off" aria-invalid={error('name') ? true : undefined} onChange={(event) => set({ name: event.target.value })} />
        <ErrorText className="text-xs">{error('name')}</ErrorText>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="grid content-start gap-1">
          <FieldLabel htmlFor={`${id}-inclusion`}>In the offering</FieldLabel>
          <SelectField id={`${id}-inclusion`} value={c.inclusion} onValueChange={(value) => set({ inclusion: value as ComponentDraft['inclusion'], selected: true })}
            options={[{ value: 'included', label: 'Included' }, { value: 'optional', label: 'Optional' }]} />
        </div>
        {field('quantity', 'Quantity')}
      </div>

      <fieldset className="grid gap-3 border-t border-border pt-4">
        <legend className="mb-1 text-sm font-medium">Price</legend>
        <div className="grid grid-cols-2 gap-3">
          {field('oneTime', 'One-time price', priceHint)}
          <span />
          {field('recurring', 'Recurring price')}
          <div className="grid content-start gap-1">
            <FieldLabel htmlFor={`${id}-interval`}>Billed</FieldLabel>
            <SelectField id={`${id}-interval`} value={c.interval} onValueChange={(value) => set({ interval: value as RecurringInterval })}
              options={[{ value: 'month', label: 'Monthly' }, { value: 'year', label: 'Annually' }]} />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Checkbox id={`${id}-usage`} checked={c.usage !== null} onCheckedChange={(next) => set({ usage: next === true ? { unit: '', included: '0', allowance: 'shared', rate: '', expected: '0' } : null, usageCost: next === true ? c.usageCost : '' })} />
          <FieldLabel htmlFor={`${id}-usage`} className="font-normal">Usage-based price</FieldLabel>
        </div>
        {c.usage ? (
          <div className="grid grid-cols-2 gap-3">
            {usageField('unit', 'usageUnit', 'Unit', 'For example segment, minute or chat')}
            {usageField('rate', 'rate', 'Price per unit', 'Beyond the included units')}
            {usageField('included', 'included', 'Included a month', '0 for pay as you go')}
            {usageField('expected', 'expected', 'Expected a month')}
            {Number(c.quantity) > 1 || c.usage.allowance === 'per_unit' ? (
              <div className="col-span-2 grid content-start gap-1">
                <FieldLabel htmlFor={`${id}-allowance`}>Allowance basis</FieldLabel>
                <SelectField id={`${id}-allowance`} value={c.usage.allowance} onValueChange={(value) => set({ usage: { ...c.usage!, allowance: value as AllowanceBasis } })}
                  options={[{ value: 'shared', label: 'Shared across the component' }, { value: 'per_unit', label: 'Per unit purchased' }]} />
              </div>
            ) : null}
          </div>
        ) : null}
        <ErrorText className="text-xs">{error('price')}</ErrorText>
      </fieldset>

      <fieldset className="grid gap-3 border-t border-border pt-4">
        <legend className="mb-1 text-sm font-medium">Direct costs per unit</legend>
        <Hint weight="subtle" className="-mt-1 text-xs">Blank is unknown; 0 is a confirmed zero.</Hint>
        <div className="grid grid-cols-2 gap-3">
          {c.scenario ? (
            <div className="grid content-start gap-1">
              <span className="text-sm font-medium">One-time cost</span>
              <span className="text-sm tabular-nums">{formatMoney(c.scenario.costMinor, currency)}</span>
              <Hint weight="subtle" className="text-xs">{`From ${c.scenario.name} · Revision ${c.scenario.revision}`}</Hint>
              <Button type="button" tone="text" size="small" className="w-fit p-0" onClick={() => set({ scenario: null })}>Enter instead</Button>
            </div>
          ) : field('oneTimeCost', 'One-time cost')}
          {c.scenario ? (
            <div className="grid content-start gap-1">
              <FieldLabel htmlFor={`${id}-scenario-use`}>From the scenario</FieldLabel>
              <SelectField id={`${id}-scenario-use`} value={c.scenario.use} onValueChange={(value) => takeFromScenario(value as ScenarioUse)} options={useOptions} />
            </div>
          ) : null}
          {field('monthlyCost', 'Monthly cost')}
          {c.usage ? field('usageCost', 'Cost per usage unit') : null}
        </div>
        {mayReadScenarios && !c.scenario ? (
          picking ? (
            <div className="grid gap-2">
              <div className="grid gap-1 sm:w-1/2">
                <FieldLabel htmlFor={`${id}-pick-use`}>From the scenario</FieldLabel>
                <SelectField id={`${id}-pick-use`} value={pickUse} onValueChange={(value) => setPickUse(value as ScenarioUse)} options={useOptions} />
              </div>
              <ScenarioList organizationId={organizationId} state={scenarioList} onState={setScenarioList} label="Pricing scenarios to use"
                onChoose={async (row: PricingScenarioSummary) => {
                  const result = await openScenarioAction({ organizationId, scenarioId: row.id });
                  if (!result.ok) return result.error;
                  if (result.revision.currency !== currency) return `${row.name} is priced in ${result.revision.currency}, not ${currency}.`;
                  const strategy = result.revision.selected;
                  const priceMinor = result.revision.results.strategies[strategy].priceMinor;
                  set({
                    scenario: { scenarioId: row.id, revision: result.revision.revision, name: row.name, costMinor: result.revision.results.costMinor, use: pickUse, strategy, priceMinor },
                    oneTimeCost: '', ...(pickUse === 'cost_and_price' ? { oneTime: text(priceMinor) } : {}),
                  });
                  setPicking(false);
                  return null;
                }} />
              <Button type="button" tone="secondary" size="small" className="w-fit" onClick={() => setPicking(false)}>Cancel</Button>
            </div>
          ) : <Button type="button" tone="secondary" size="small" className="w-fit" onClick={() => setPicking(true)}>Use a pricing scenario</Button>
        ) : null}
      </fieldset>
    </form>
  );
}

function SaveDialog({ organizationId, opened, draft, results, requestId, onClose, onSaved }: {
  organizationId: string; opened: OpenedOffering | null; draft: OfferingDraft; results: OfferingResults; requestId: string;
  onClose: () => void; onSaved: (next: OpenedOffering) => void;
}) {
  const [name, setName] = useState(opened?.offering.name ?? '');
  const [rationale, setRationale] = useState('');
  const [error, setError] = useState<{ message: string; current?: number | null } | null>(null);
  const [pending, start] = useTransition();
  const next = opened ? opened.offering.currentRevision + 1 : 1;
  return (
    <OfferingDialog onClose={onClose}>
      <DialogHeader>
        <DialogTitle>{opened ? `Save revision ${next}` : 'Save offering'}</DialogTitle>
        {opened && opened.revision.revision !== opened.offering.currentRevision
          ? <DialogDescription>{`Started from revision ${opened.revision.revision}. Saves after revision ${opened.offering.currentRevision}.`}</DialogDescription> : null}
      </DialogHeader>
      <form className="grid gap-3" onSubmit={(event) => {
        event.preventDefault();
        start(async () => {
          const result = await saveOfferingAction({
            organizationId, offeringId: opened?.offering.id ?? null, expectedRevision: opened?.offering.currentRevision ?? null, requestId,
            name, draft, rationale: rationale || null, reviewed: reviewedOfferingFigures(results),
          });
          if (result.ok) onSaved(result); else setError({ message: result.error, current: result.currentRevision });
        });
      }}>
        <div className="grid gap-1">
          <FieldLabel htmlFor="offering-name">Name</FieldLabel>
          <TextInput id="offering-name" value={name} maxLength={120} autoComplete="off" required onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="grid gap-1">
          <FieldLabel htmlFor="offering-rationale">{opened ? 'What changed' : 'Note'}</FieldLabel>
          <TextArea id="offering-rationale" value={rationale} rows={2} maxLength={2000} size="small" onChange={(event) => setRationale(event.target.value)} />
        </div>
        {error ? <ErrorText>{error.message}</ErrorText> : null}
        <DialogFooter>
          <Button type="button" tone="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={pending || !name.trim()}>{opened ? 'Save revision' : 'Save offering'}</Button>
        </DialogFooter>
      </form>
    </OfferingDialog>
  );
}

type OfferingPage = { rows: OfferingSummary[]; total: number; page: number; pageSize: number };

/** Saved offerings a page at a time, most recently updated first, searched by name across every offering this member may read. */
export function OfferingList({ organizationId, onChoose }: { organizationId: string; onChoose: (row: OfferingSummary) => Promise<string | null> }) {
  const [state, setState] = useState({ q: '', page: 1 });
  const [list, setList] = useState<OfferingPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const asked = JSON.stringify([state.q, state.page]);
  const [answered, setAnswered] = useState<string | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => {
      void listOfferingsAction({ organizationId, q: state.q, page: state.page }).then((result) => {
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
        <FieldLabel htmlFor="offerings-search">Search</FieldLabel>
        <TextInput id="offerings-search" type="search" value={state.q} autoComplete="off" onChange={(event) => setState({ q: event.target.value, page: 1 })} />
      </div>
      {error ? <ErrorText>{error}</ErrorText> : null}
      <TableScroll>
        <Table aria-label="Offerings" aria-busy={answered !== asked}>
          <TableHeader>
            <TableRow>
              <TableHeaderCell>Offering</TableHeaderCell>
              <TableHeaderCell numeric>Revision</TableHeaderCell>
              <TableHeaderCell>Updated</TableHeaderCell>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list?.rows.length ? list.rows.map((row) => (
              <TableRow key={row.id}>
                <TableHeaderCell scope="row">
                  <Button type="button" tone="text" size="small" className="h-auto whitespace-normal p-0 text-left" disabled={pending}
                    onClick={() => start(async () => setError(await onChoose(row)))}>{row.name}</Button>
                </TableHeaderCell>
                <TableCell numeric>{row.currentRevision}</TableCell>
                <TableCell>{shortDate(row.updatedAt)}</TableCell>
              </TableRow>
            )) : (
              <TableRow><TableCell colSpan={3} className="py-6 text-center text-muted">{list ? (state.q.trim() ? 'No offering matches.' : 'No saved offerings yet.') : 'Loading…'}</TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </TableScroll>
      {list ? <Pager label="Offerings pages" page={list.page} pageSize={list.pageSize} total={list.total} busy={answered !== asked} onPage={(page) => setState({ ...state, page })} /> : null}
    </div>
  );
}

/** One offering's revisions a page at a time, newest first, with who saved each and its headline figures. */
function OfferingHistory({ organizationId, offering, selected, money, onOpen }: {
  organizationId: string; offering: OfferingSummary; selected?: number; money: (value: number) => string; onOpen: (revision: number) => void;
}) {
  const [page, setPage] = useState(1);
  const [history, setHistory] = useState<{ rows: OfferingHistoryRow[]; total: number; page: number; pageSize: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const asked = `${offering.id}:${page}`;
  const [answered, setAnswered] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void offeringHistoryAction({ organizationId, offeringId: offering.id, page }).then((result) => {
      if (!current) return;
      setAnswered(asked);
      if (result.ok) { setHistory(result); setError(null); } else setError(result.error);
    });
    return () => { current = false; };
  }, [organizationId, offering.id, page, asked]);
  return (
    <div className="grid min-w-0 gap-3">
      {error ? <ErrorText>{error}</ErrorText> : null}
      <TableScroll>
        <Table aria-label="Revisions" aria-busy={answered !== asked}>
          <TableHeader>
            <TableRow>
              <TableHeaderCell numeric>Revision</TableHeaderCell>
              <TableHeaderCell>Saved</TableHeaderCell>
              <TableHeaderCell numeric>Projected monthly revenue</TableHeaderCell>
              <TableHeaderCell numeric>Gross margin</TableHeaderCell>
              <TableHeaderCell>What changed</TableHeaderCell>
              <TableHeaderCell><span className="sr-only">Actions</span></TableHeaderCell>
            </TableRow>
          </TableHeader>
          <TableBody>
            {history?.rows.map((row) => (
              <TableRow key={row.revision} data-selected={row.revision === selected ? '' : undefined}>
                <TableCell numeric>{row.revision}</TableCell>
                <TableCell className="whitespace-normal">{`${row.author} · ${shortDate(row.createdAt)}`}</TableCell>
                <TableCell numeric className="whitespace-nowrap">{money(row.results.monthlyRevenueMinor)}</TableCell>
                <TableCell numeric>{row.results.marginPercent === null ? 'Unknown' : `${row.results.marginPercent.toLocaleString('en-CA', { maximumFractionDigits: 2 })}%`}</TableCell>
                <TableCell className="whitespace-normal">{row.rationale ?? '—'}</TableCell>
                <TableCell className="text-right">
                  {row.revision === selected ? <Badge>Open</Badge> : <Button tone="secondary" size="small" aria-label={`Open revision ${row.revision}`} onClick={() => onOpen(row.revision)}>Open</Button>}
                </TableCell>
              </TableRow>
            )) ?? <TableRow><TableCell colSpan={6} className="py-6 text-center text-muted">Loading…</TableCell></TableRow>}
          </TableBody>
        </Table>
      </TableScroll>
      {history ? <Pager label="Revisions pages" page={history.page} pageSize={history.pageSize} total={history.total} busy={answered !== asked} onPage={setPage} /> : null}
    </div>
  );
}
