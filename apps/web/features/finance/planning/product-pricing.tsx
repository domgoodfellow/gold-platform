'use client';

import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Check, RotateCcw } from 'lucide-react';
import { Button } from '@/components/controls/button';
import { ErrorText, FieldLabel, Hint, TextArea, TextInput } from '@/components/controls/inputs';
import { SelectField } from '@/components/controls/select-field';
import { useUnsavedChanges } from '@/components/controls/use-unsaved-changes';
import { LabeledBars, LabeledBarsLegend } from '@/components/charts/labeled-bars';
import { cx, FOCUS_RING } from '@/components/class-names';
import { Badge, DefinitionList, Detail } from '@/components/display/data';
import { TableCell, TableHeaderCell, TableScroll } from '@/components/display/table';
import { MetricTile, OperationalPanel } from '@/components/operational/primitives';
import { Disclosure } from '@/components/surfaces/card';
import { Table, TableBody, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { CurrencyField } from '@/features/locale/locale-fields';
import type { ChartData } from '@/lib/chart-model';
import type { PriceBookItem } from '@/lib/domain/pricing/price-book';
import {
  COST_FIELDS, compareStrategies, emptyPricingDraft, STRATEGIES, strategyInsight, typedAmounts,
  type PlanningResult, type PricingDraft, type StrategyKey,
} from '@/lib/domain/pricing/planning';
import { formatMoney } from '@/lib/domain/work-items/consumption';

/**
 * Finance → Planning → Product pricing: one service's estimated delivery cost, priced at three
 * target margins side by side. Every figure is the pricing planner's own calculation
 * (`calculatePricingScenario`), once per margin; nothing here adds or rounds. Compact assumptions sit
 * beside the results (price build-up, strategy comparison, how it is calculated), which stay in
 * reach while editing. Choosing a strategy is the only thing that changes the selection. Leaving
 * with changes asks first. Catalog prices, quotes and invoices are never changed.
 */

export type ProductPricingProps = {
  currency: string | null;
  items: PriceBookItem[];
  /** What one estimate prices ("setup", "visit"); the catalog item's unit when compared, else "unit". */
  unit?: string;
  /** A draft to start from (a saved revision); otherwise an empty one in the trading currency. */
  draft?: PricingDraft;
  onDraftChange?: (draft: PricingDraft) => void;
  /** Whether this draft differs from what it started from; defaults to differing from an empty draft. */
  dirty?: boolean;
  /** Replaces the scratch toolbar's status and Clear, for a saved scenario's own actions. */
  toolbarEnd?: ReactNode;
};

export function ProductPricing(props: ProductPricingProps) {
  const initial = props.currency ?? '';
  const [own, setOwn] = useState<PricingDraft>(() => props.draft ?? emptyPricingDraft(initial));
  const draft = props.draft ?? own;
  const setDraft = (update: (previous: PricingDraft) => PricingDraft) => {
    const next = update(draft);
    if (props.onDraftChange) props.onDraftChange(next);
    else setOwn(next);
  };
  const dirty = props.dirty ?? JSON.stringify(draft) !== JSON.stringify(emptyPricingDraft(initial));
  useUnsavedChanges(props.onDraftChange ? false : dirty);
  return <PricingEditor {...props} draft={draft} setDraft={setDraft} dirty={dirty} initial={initial} />;
}

type Pending = { title: string; description: string; confirm: string; apply: () => void } | null;

function PricingEditor({ items, unit: givenUnit, draft, setDraft, dirty, initial, toolbarEnd }: ProductPricingProps & {
  draft: PricingDraft; setDraft: (update: (previous: PricingDraft) => PricingDraft) => void; dirty: boolean; initial: string;
}) {
  const id = useId();
  const [pending, setPending] = useState<Pending>(null);
  const { scenario: s, margins, selected, catalogId } = draft;
  const item = items.find((candidate) => candidate.id === catalogId);
  const unit = givenUnit || item?.unit || 'unit';
  const results = compareStrategies(s, STRATEGIES.map((strategy) => margins[strategy.key]), item);
  const byKey = Object.fromEntries(STRATEGIES.map((strategy, index) => [strategy.key, results[index].result])) as Record<StrategyKey, PlanningResult>;
  const current = byKey[selected];
  const currentStrategy = STRATEGIES.find((strategy) => strategy.key === selected)!;
  // Cost errors are the same for every strategy; each margin's own error belongs to its own field.
  const errors = current.errors;
  const money = (value: number | null) => (value === null ? 'Unknown' : formatMoney(value, s.currency));
  const marginText = (result: PlanningResult) => result.estimatedMarginPercent === null
    ? result.suggestedPriceMinor === 0 ? 'Not defined' : 'Unknown'
    : `${result.estimatedMarginPercent.toLocaleString('en-CA', { maximumFractionDigits: 2 })}%`;
  const shown = (value: string, error: string | undefined) => (value.trim() ? error : undefined);
  const set = (patch: Partial<PricingDraft['scenario']>) => setDraft((previous) => ({ ...previous, scenario: { ...previous.scenario, ...patch } }));
  const choose = (key: StrategyKey) => setDraft((previous) => (previous.selected === key ? previous : { ...previous, selected: key }));

  const typed = typedAmounts(s);
  const changeCurrency = (next: string) => {
    if (next === s.currency) return;
    const apply = () => setDraft((previous) => ({ ...previous, scenario: { ...emptyPricingDraft(next).scenario, laborQuantity: previous.scenario.laborQuantity, zeroCostNote: previous.scenario.zeroCostNote } }));
    if (!typed.length) { apply(); return; }
    setPending({
      title: `Change currency to ${next}?`,
      description: `${list(typed)} ${typed.length === 1 ? 'is' : 'are'} in ${s.currency} and will be cleared. Labor hours, target margins and the zero-cost note stay.`,
      confirm: 'Change currency',
      apply,
    });
  };
  const clear = () => setPending({
    title: 'Clear this estimate?',
    description: 'Every amount, the labor hours, the three target margins, the zero-cost note and the catalog comparison will be cleared.',
    confirm: 'Clear estimate',
    apply: () => setDraft(() => emptyPricingDraft(initial)),
  });

  const zeroApplies = current.costPartsMinor
    ? Object.values(current.costPartsMinor).some((value) => value === 0)
    : COST_FIELDS.some(([key]) => /^0*(\.0*)?$/.test(s[key].amount.trim()) && s[key].amount.trim() !== '') || /^0*(\.0*)?$/.test(s.laborQuantity.trim()) && s.laborQuantity.trim() !== '';

  const chart: ChartData = {
    shape: 'composition',
    categoryLabel: 'Strategy',
    period: `One ${unit}, before tax`,
    format: { kind: 'money', currency: s.currency || 'CAD' },
    categories: STRATEGIES.map((strategy) => ({ key: strategy.key, label: strategy.label })),
    series: [
      { id: 'cost', label: 'Estimated cost', points: STRATEGIES.map((strategy) => ({ value: byKey[strategy.key].suggestedPriceMinor === null ? null : byKey[strategy.key].estimatedCostMinor, label: money(byKey[strategy.key].estimatedCostMinor) })) },
      { id: 'profit', label: 'Gross profit', points: STRATEGIES.map((strategy) => ({ value: byKey[strategy.key].estimatedProfitMinor, label: money(byKey[strategy.key].estimatedProfitMinor) })) },
    ],
  };
  const priced = results.some(({ result }) => result.suggestedPriceMinor !== null);
  const insight = strategyInsight(byKey, selected, unit, s.currency);

  return (
    <div className="@container/pricing flex min-w-0 flex-col gap-(--page-gap)">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <div className="w-full min-w-0 sm:w-56">
          <CurrencyField id={`${id}-currency`} value={s.currency} hint="Changing it clears amounts." onChange={changeCurrency} />
          {s.currency ? <ErrorText>{errors.currency}</ErrorText> : null}
        </div>
        <div className="flex w-full min-w-0 flex-col gap-1 sm:w-72">
          <FieldLabel htmlFor={`${id}-catalog`}>Compare with catalog item</FieldLabel>
          <SelectField id={`${id}-catalog`} value={catalogId} onValueChange={(next) => setDraft((previous) => ({ ...previous, catalogId: next }))}
            options={[{ value: '', label: items.length ? 'No comparison' : 'No catalog items' }, ...items.map((option) => ({ value: option.id, label: `${option.name} · ${option.unit} · ${option.currency}` }))]} />
          {item ? <Hint weight="subtle" className="text-xs">{`Catalog ${formatMoney(item.unitAmountMinor, item.currency)} per ${item.unit}. Estimate one ${item.unit}.`}</Hint> : null}
        </div>
        {/* Level with the controls, not the hints: the fields' labels and their gap put the controls 1.125rem down. */}
        <div className="ml-auto flex items-center gap-2 self-start sm:pt-[1.125rem]">
          {toolbarEnd ?? (dirty ? <><Badge>Not saved</Badge><Button tone="secondary" onClick={clear}><RotateCcw aria-hidden />Clear</Button></> : null)}
        </div>
      </div>

      <section aria-label={`${currentStrategy.label} strategy`} aria-live="polite" className="@container/metrics min-w-0">
        <div className="grid min-w-0 grid-cols-1 gap-3 @min-[24rem]/metrics:grid-cols-2 @min-[50rem]/metrics:grid-cols-4">
          <MetricTile label="Estimated cost" value={money(current.estimatedCostMinor)} detail={`Per ${unit}, before tax`} />
          <MetricTile label="Suggested price" value={<span data-testid="suggested-price">{money(current.suggestedPriceMinor)}</span>} detail={`${currentStrategy.label} · ${margins[selected] ? `${margins[selected]}% target` : 'no target'}`} />
          <MetricTile label="Gross profit" value={money(current.estimatedProfitMinor)} detail="Before overhead" />
          <MetricTile label="Gross margin" value={marginText(current)} detail="On the rounded price" />
        </div>
        {current.comparisonIssue ? <p className="mt-2 text-sm text-warning">{current.comparisonIssue}</p> : null}
      </section>

      <div className="grid min-w-0 items-start gap-(--page-gap) @min-[56rem]/pricing:grid-cols-[minmax(17rem,1fr)_minmax(0,2fr)]">
        <OperationalPanel title="Assumptions" className="min-w-0">
          <div className="flex flex-col gap-4">
            <fieldset className="grid min-w-0 gap-2">
              <legend className="sr-only">Labor</legend>
              <div className="grid min-w-0 grid-cols-2 gap-3">
                <NumberField id={`${id}-laborQuantity`} label="Labor hours" value={s.laborQuantity} error={shown(s.laborQuantity, errors.laborQuantity)} onChange={(laborQuantity) => set({ laborQuantity })} />
                <NumberField id={`${id}-laborRate`} label="Cost per hour" value={s.laborRate.amount} error={shown(s.laborRate.amount, errors.laborRate)} onChange={(amount) => set({ laborRate: { amount, currency: s.currency } })} />
              </div>
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="text-muted">Labor cost</span>
                <span className="font-medium tabular-nums" data-testid="labor-subtotal">{money(current.costPartsMinor?.labor ?? null)}</span>
              </div>
            </fieldset>
            <fieldset className="grid min-w-0 gap-2 border-t border-border pt-4">
              <legend className="sr-only">Other costs</legend>
              {COST_FIELDS.filter(([key]) => key !== 'laborRate').map(([key, label]) => (
                <NumberField key={key} id={`${id}-${key}`} label={label} inline value={s[key].amount} error={shown(s[key].amount, errors[key])} onChange={(amount) => set({ [key]: { amount, currency: s.currency } })} />
              ))}
              {zeroApplies || s.zeroCostNote ? (
                <div className="grid min-w-0 gap-1 pt-1">
                  <FieldLabel htmlFor={`${id}-note`}>Why is a cost zero?</FieldLabel>
                  <TextArea id={`${id}-note`} value={s.zeroCostNote} rows={2} maxLength={500} size="small"
                    aria-invalid={errors.zeroCostNote ? true : undefined} aria-describedby={errors.zeroCostNote ? `${id}-note-error` : undefined}
                    onChange={(event) => set({ zeroCostNote: event.target.value })} />
                  <ErrorText id={`${id}-note-error`}>{errors.zeroCostNote}</ErrorText>
                </div>
              ) : null}
            </fieldset>
            <div className="border-t border-border pt-4">
            <fieldset className="grid min-w-0 gap-2">
              <legend className="mb-2 text-sm font-medium">Target gross margin (%)</legend>
              <div className="grid min-w-0 grid-cols-3 gap-2">
                {STRATEGIES.map((strategy) => {
                  const error = shown(margins[strategy.key], byKey[strategy.key].errors.targetMargin);
                  return (
                    <div key={strategy.key} className="grid min-w-0 content-start gap-1">
                      <FieldLabel htmlFor={`${id}-margin-${strategy.key}`} className="text-xs">{strategy.label}</FieldLabel>
                      <TextInput id={`${id}-margin-${strategy.key}`} aria-label={`${strategy.label} target margin (%)`} inputMode="decimal" autoComplete="off" value={margins[strategy.key]} className="text-right tabular-nums"
                        aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-margin-${strategy.key}-error` : undefined}
                        onChange={(event) => setDraft((previous) => ({ ...previous, margins: { ...previous.margins, [strategy.key]: event.target.value } }))} />
                      <ErrorText id={`${id}-margin-${strategy.key}-error`} className="text-xs">{error}</ErrorText>
                    </div>
                  );
                })}
              </div>
            </fieldset>
            </div>
          </div>
        </OperationalPanel>

        <div className="flex min-w-0 flex-col gap-(--page-gap)">
          <OperationalPanel title="Price build-up" action={priced ? <LabeledBarsLegend data={chart} /> : undefined} className="min-w-0">
            {priced ? (
              <div className="flex flex-col gap-2">
                <LabeledBars title="Price build-up" data={chart} selected={selected} onSelect={(key) => choose(key as StrategyKey)}
                  total={(row) => money(byKey[STRATEGIES[row].key].suggestedPriceMinor)}
                  describe={(row) => {
                    const result = byKey[STRATEGIES[row].key];
                    return `${STRATEGIES[row].label}: price ${money(result.suggestedPriceMinor)}, estimated cost ${money(result.estimatedCostMinor)}, gross profit ${money(result.estimatedProfitMinor)}`;
                  }}
                  missing={(row) => byKey[STRATEGIES[row].key].errors.targetMargin ? 'Target margin needed' : 'Unknown'} />
                {insight ? <p className="m-0 px-2 text-sm text-muted" data-testid="strategy-insight">{insight}</p> : null}
              </div>
            ) : <p className="m-0 py-6 text-center text-sm text-muted">{current.estimatedCostMinor === null ? 'Unknown until every cost is entered.' : 'Enter a target margin to price this cost.'}</p>}
          </OperationalPanel>

          <StrategyComparison results={byKey} margins={margins} selected={selected} money={money} marginText={marginText} catalog={Boolean(item)} onSelect={choose} />

          <Disclosure summary="How this is calculated">
            <DefinitionList className="sm:grid-cols-[minmax(9rem,auto)_1fr] [&_dd]:tabular-nums">
              <Detail label="Labor">{current.costPartsMinor === null ? 'Unknown' : `${s.laborQuantity} h × ${money(Number(current.laborRateMinor))} = ${money(current.costPartsMinor.labor)}, rounded half up once`}</Detail>
              {current.costPartsMinor ? COST_FIELDS.filter(([key]) => key !== 'laborRate').map(([key, label]) => {
                const part = current.costPartsMinor![key as 'materials' | 'supplier' | 'other'];
                return <Detail key={key} label={label}>{part === 0 ? `${money(0)} · zero: ${s.zeroCostNote.trim()}` : money(part)}</Detail>;
              }) : null}
              <Detail label="Estimated cost">{current.estimatedCostMinor === null ? 'Unknown while a cost is missing' : `Labor + materials + suppliers + other = ${money(current.estimatedCostMinor)}`}</Detail>
              <Detail label="Suggested price">{current.suggestedPriceMinor === null ? 'Unknown' : `Cost ÷ (1 − ${margins[selected]}%) = ${money(current.suggestedPriceMinor)}, rounded up to the smallest unit so the margin holds`}</Detail>
              <Detail label="Gross profit">{current.estimatedProfitMinor === null ? 'Unknown' : `Price − cost = ${money(current.estimatedProfitMinor)}`}</Detail>
              <Detail label="Gross margin">{`Profit ÷ price = ${marginText(current)}. Margin is on price, not markup on cost.`}</Detail>
              <Detail label="Scope">Estimates only. Catalog prices, quotes and invoices are unchanged, and nothing here is a recorded result.</Detail>
            </DefinitionList>
          </Disclosure>
        </div>
      </div>

      <Dialog open={pending !== null} onOpenChange={(open) => { if (!open) setPending(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{pending?.title}</DialogTitle>
            <DialogDescription>{pending?.description}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button tone="secondary" onClick={() => setPending(null)}>Keep editing</Button>
            <Button tone="danger" onClick={() => { pending?.apply(); setPending(null); }}>{pending?.confirm}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? '');

/** A decimal field: blank is unknown, zero is a stated zero. `inline` sets a short row (label left, field right). */
function NumberField({ id, label, value, error, onChange, inline = false }: { id: string; label: string; value: string; error?: string; onChange: (value: string) => void; inline?: boolean }) {
  const input = (
    <TextInput id={id} inputMode="decimal" autoComplete="off" value={value} className={cx('text-right tabular-nums', inline && 'w-32 shrink-0')}
      aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined} onChange={(event) => onChange(event.target.value)} />
  );
  return (
    <div className="grid min-w-0 gap-1">
      {inline ? (
        <div className="flex min-w-0 items-center justify-between gap-3">
          <FieldLabel htmlFor={id} className="min-w-0">{label}</FieldLabel>
          {input}
        </div>
      ) : <><FieldLabel htmlFor={id}>{label}</FieldLabel>{input}</>}
      <ErrorText id={`${id}-error`}>{error}</ErrorText>
    </div>
  );
}

/**
 * The three strategies as compact rows: target, price, gross profit and actual margin. Choosing a
 * row (its button, or arrow keys between them) makes it the summary, the marked bar and the formula.
 */
function StrategyComparison({ results, margins, selected, onSelect, money, marginText, catalog }: {
  results: Record<StrategyKey, PlanningResult>; margins: Record<StrategyKey, string>; selected: StrategyKey; onSelect: (key: StrategyKey) => void;
  money: (value: number | null) => string; marginText: (result: PlanningResult) => string; catalog: boolean;
}) {
  const move = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = STRATEGIES[(index + step + STRATEGIES.length) % STRATEGIES.length].key;
    onSelect(next);
    (event.currentTarget.closest('tbody')?.querySelectorAll('button')[(index + step + STRATEGIES.length) % STRATEGIES.length] as HTMLButtonElement | undefined)?.focus();
  };
  return (
    <OperationalPanel title="Strategy comparison" body="edge-to-edge">
      <TableScroll>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHeaderCell className="pl-4">Strategy</TableHeaderCell>
              <TableHeaderCell numeric>Target</TableHeaderCell>
              <TableHeaderCell numeric>Price</TableHeaderCell>
              <TableHeaderCell numeric>Gross profit</TableHeaderCell>
              <TableHeaderCell numeric>Margin</TableHeaderCell>
              {catalog ? <TableHeaderCell numeric>Difference from catalog</TableHeaderCell> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {STRATEGIES.map((strategy, index) => {
              const result = results[strategy.key];
              const chosen = selected === strategy.key;
              return (
                <TableRow key={strategy.key} data-state={chosen ? 'selected' : undefined} className={cx(chosen && 'bg-selected')}>
                  <TableHeaderCell scope="row" className="pl-2">
                    <button type="button" aria-pressed={chosen} tabIndex={chosen ? 0 : -1} onClick={() => onSelect(strategy.key)} onKeyDown={(event) => move(event, index)}
                      className={cx('flex items-center gap-1.5 rounded px-2 py-1 text-left', chosen ? 'font-semibold text-foreground' : 'font-normal text-accent-text hover:underline', FOCUS_RING)}>
                      <Check aria-hidden className={cx('size-3.5 shrink-0', chosen ? 'opacity-100' : 'opacity-0')} />
                      {strategy.label}
                    </button>
                  </TableHeaderCell>
                  <TableCell numeric>{margins[strategy.key] ? `${margins[strategy.key]}%` : 'Unknown'}</TableCell>
                  <TableCell numeric className="font-semibold">{money(result.suggestedPriceMinor)}</TableCell>
                  <TableCell numeric>{money(result.estimatedProfitMinor)}</TableCell>
                  <TableCell numeric>{marginText(result)}</TableCell>
                  {catalog ? <TableCell numeric>{result.comparisonIssue ? 'Not comparable' : money(result.catalogDifferenceMinor)}</TableCell> : null}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableScroll>
    </OperationalPanel>
  );
}
