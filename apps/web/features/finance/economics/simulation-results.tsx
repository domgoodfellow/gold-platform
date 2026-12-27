'use client';

import type { ReactNode } from 'react';
import { ChartStateMessage } from '@/components/charts/charts';
import { LabeledBars } from '@/components/charts/labeled-bars';
import { cx, FOCUS_RING } from '@/components/class-names';
import { DataTable, TableCell, TableHeaderCell, TableScroll } from '@/components/display/table';
import { Badge, DefinitionList, Detail } from '@/components/display/data';
import { MetricTile, OperationalPanel, type StatusTone } from '@/components/operational/primitives';
import { Disclosure } from '@/components/surfaces/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Table, TableBody, TableHeader, TableRow } from '@/components/ui/table';
import type { ChartData } from '@/lib/chart-model';
import { formatMoney } from '@/lib/domain/work-items/consumption';
import { knownCost, type CostFigure, type MeterEconomics, type MissingCost, type PackageEconomicsResult, type PackageEconomicsStatus, type RevenueFigure, type SimulationProfile } from '@/lib/domain/commercial/package-economics';

/** Presentation of one package simulation. Every figure comes from the calculation; nothing here adds or rounds. */

export const PROFILE_LABEL: Record<SimulationProfile, string> = { low: 'Low', expected: 'Expected', heavy: 'Heavy', max_allowance: 'Max allowance', custom: 'Custom' };

const STATUS: Record<PackageEconomicsStatus, { label: string; tone: StatusTone }> = {
  healthy: { label: 'At or above target', tone: 'success' },
  below_target: { label: 'Below target', tone: 'warning' },
  below_warning: { label: 'Below warning level', tone: 'warning' },
  below_floor: { label: 'Below floor', tone: 'danger' },
  no_target: { label: 'No margin target', tone: 'neutral' },
  no_revenue: { label: 'No revenue', tone: 'neutral' },
  incomplete_cost_data: { label: 'Incomplete', tone: 'warning' },
  no_usage_assumptions: { label: 'No usage', tone: 'neutral' },
};

export function StatusPill({ status }: { status: PackageEconomicsStatus }) {
  const { label, tone } = STATUS[status];
  return <Badge tone={tone === 'accent' ? 'neutral' : tone}>{label}</Badge>;
}

export const percent = (value: number | null) => (value === null ? '—' : `${(value * 100).toFixed(1)}%`);
const money = (amount: number | null, currency: string) => (amount === null ? '—' : formatMoney(amount, currency));
const complete = (result: PackageEconomicsResult) => result.unknownCosts.length === 0 && result.unknownRevenue.length === 0;

const BYTES_PER_GB = 1_000_000_000;
/** A quantity in the unit a person plans in: storage in gigabytes, everything else as recorded. */
export function formatQuantity(quantity: number, unit: string): string {
  if (unit === 'byte') return `${(quantity / BYTES_PER_GB).toLocaleString('en-CA', { maximumFractionDigits: 2 })} GB`;
  const shown = unit === 'minute' ? 'min' : quantity === 1 || !/^[a-z]+$/.test(unit) || unit.endsWith('s') ? unit : `${unit}s`;
  return `${quantity.toLocaleString('en-CA', { maximumFractionDigits: 2 })} ${shown}`;
}
export const quantityToInput = (quantity: number, unit: string) => String(unit === 'byte' ? Number((quantity / BYTES_PER_GB).toFixed(4)) : Number(quantity.toFixed(4)));
export const quantityFromInput = (value: number, unit: string) => (unit === 'byte' ? value * BYTES_PER_GB : value);
export const inputUnit = (unit: string) => (unit === 'byte' ? 'GB' : unit === 'minute' ? 'min' : unit);

/** A direct-cost figure as one value and its scope, read the same way in every component. */
export function costText(figure: CostFigure, currency: string): { value: string; detail: string } {
  switch (figure.state) {
    case 'zero': return { value: formatMoney(0, currency), detail: 'Confirmed zero' };
    case 'complete': return { value: formatMoney(figure.amountMinor, currency), detail: 'Modeled costs' };
    case 'partial': return { value: 'Unknown', detail: `${formatMoney(figure.knownMinor, currency)} known · ${missingCount(figure.missing)}` };
    case 'unknown': return { value: 'Unknown', detail: missingCount(figure.missing) };
    case 'not_applicable': return { value: '—', detail: 'No cost modeled' };
  }
}

/** Monthly revenue as one value and its scope. A known part is kept visible; the whole is not stated. */
export function revenueText(figure: RevenueFigure, currency: string): { value: string; detail: string } {
  if (figure.state === 'complete') return { value: formatMoney(figure.amountMinor, currency), detail: 'Per month' };
  if (figure.state === 'partial') return { value: 'Unknown', detail: `${formatMoney(figure.knownMinor, currency)} known · ${figure.missing.length === 1 ? '1 price missing' : `${figure.missing.length} prices missing`}` };
  return { value: 'Unknown', detail: 'No price' };
}

const missingCount = (missing: MissingCost[]) => {
  const rates = missing.filter((item) => item.kind !== 'cost_model' && item.kind !== 'scenario_cost').length;
  const other = missing.length - rates;
  return [rates ? (rates === 1 ? '1 missing rate' : `${rates} missing rates`) : null, other ? (other === 1 ? '1 missing cost' : `${other} missing costs`) : null].filter(Boolean).join(', ');
};

const MISSING_ACTION: Partial<Record<MissingCost['kind'], { label: string; view: string }>> = {
  supplier_rate: { label: 'Add supplier rate', view: '?view=coverage' },
  cost_model: { label: 'Choose supplier', view: '?view=coverage' },
  infrastructure_rate: { label: 'Record infrastructure cost', view: '?view=infrastructure' },
};

/**
 * Why a margin cannot be stated, each missing price or cost against what it affects, with the one
 * place to record it for a member who may. It stays until the missing input is recorded.
 */
export function IncompleteNotice({ result, organizationId, mayManageCosts }: { result: PackageEconomicsResult; organizationId?: string; mayManageCosts?: boolean }) {
  if (complete(result)) return null;
  const actions = [...new Set(result.missingCosts.map((item) => item.kind))].flatMap((kind) => (MISSING_ACTION[kind] ? [MISSING_ACTION[kind]] : []));
  return (
    <Alert variant="warning">
      <AlertTitle>Margin cannot be stated</AlertTitle>
      <AlertDescription>
        <ul className="list-disc pl-4">
          {result.unknownRevenue.map((item) => <li key={item}>{item}</li>)}
          {result.missingCosts.map((item) => <li key={item.text}>{item.text}</li>)}
        </ul>
        {organizationId && mayManageCosts && actions.length ? (
          <span className="mt-2 flex flex-wrap gap-3">
            {actions.map((action) => <a key={action.label} className="font-medium text-accent-text underline-offset-4 hover:underline" href={`/organizations/${organizationId}/finance/costs${action.view}`}>{action.label}</a>)}
          </span>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

/** The margin's reading against its target: only once every input is known. */
function marginDetail(result: PackageEconomicsResult): string {
  if (!complete(result)) return 'Incomplete';
  if (result.grossMargin === null) return 'No revenue';
  if (result.targetMargin === null) return 'No target';
  return result.grossMargin >= result.targetMargin ? `Meets ${percent(result.targetMargin)} target` : `Below ${percent(result.targetMargin)} target`;
}

export function HeadlineMetrics({ result }: { result: PackageEconomicsResult }) {
  const { currency } = result;
  const revenue = revenueText(result.revenue, currency);
  const costs = costText(result.directCosts, currency);
  const loss = result.grossContributionMinor !== null && result.grossContributionMinor < 0;
  return (
    <div className="@container min-w-0">
      <div className="grid min-w-0 grid-cols-1 gap-3 @min-[26rem]:grid-cols-2 @min-[54rem]:grid-cols-4">
        <MetricTile label="Monthly revenue" value={revenue.value} detail={revenue.detail} />
        <MetricTile label="Direct costs" value={costs.value} detail={costs.detail} />
        <MetricTile label="Contribution" value={money(result.grossContributionMinor, currency)} detail={complete(result) ? (loss ? 'Loss per month' : 'Per month') : 'Incomplete'} emphasis={loss ? 'danger' : undefined} />
        <MetricTile label="Gross margin" value={percent(result.grossMargin)} detail={marginDetail(result)} emphasis={result.status === 'below_floor' ? 'danger' : result.status === 'below_target' || result.status === 'below_warning' ? 'warning' : undefined} />
      </div>
    </div>
  );
}

const priceLabel = (result: PackageEconomicsResult) => (result.candidateAmountMinor === null ? 'No price' : formatMoney(result.candidateAmountMinor, result.currency));

/**
 * What the simulated price is as contracted, and what analysis reads it as: an annual price's monthly
 * equivalent (any rounding left over named), the cash it brings in the first year, and a one-time fee
 * kept out of monthly revenue. Shown whenever there is an annual price or a one-time fee to explain.
 */
export function BillingBasis({ result }: { result: PackageEconomicsResult }) {
  const { billing, currency } = result;
  if (!billing && result.oneTimeFeeMinor === null) return null;
  if (billing?.interval === 'month' && result.oneTimeFeeMinor === null) return null;
  const cash = billing?.firstYearCashMinor ?? [];
  return (
    <OperationalPanel title="Billing basis" density="compact">
      <DefinitionList className="sm:grid-cols-[minmax(10rem,auto)_1fr] [&_dd]:tabular-nums">
        {billing ? <Detail label="Contracted price">{`${formatMoney(billing.contractedMinor, currency)} ${billing.interval === 'year' ? 'per year' : 'per month'}`}</Detail> : null}
        {billing?.interval === 'year' ? <Detail label="Monthly equivalent">{`${formatMoney(billing.monthlyEquivalentMinor!, currency)}${billing.roundingResidualMinor ? ` · twelve months leave ${formatMoney(billing.roundingResidualMinor, currency)} by rounding` : ''}`}</Detail> : null}
        {billing ? <Detail label="Cash in the first year">{billing.interval === 'year'
          ? `${formatMoney(cash[0], currency)} in month 1, nothing in months 2 to 12`
          : `${formatMoney(cash[0], currency)} in each of 12 months`}</Detail> : null}
        {result.oneTimeFeeMinor !== null ? <Detail label="One-time fee">{`${formatMoney(result.oneTimeFeeMinor, currency)} · not part of monthly revenue`}</Detail> : null}
      </DefinitionList>
    </OperationalPanel>
  );
}

/** A figure in a table cell: the value, and its scope only when the value alone would mislead. */
function FigureCell({ value, detail }: { value: string; detail: string }) {
  return value === 'Unknown' ? <span>{value}<span className="block text-xs text-muted">{detail}</span></span> : <>{value}</>;
}

/**
 * Candidate prices side by side at the same usage and basis; choosing a column makes it the
 * simulated price. With one candidate the headline figures already say everything, so nothing is drawn.
 */
export function CandidateComparison({ comparisons, selected, onSelect, disabled }: { comparisons: PackageEconomicsResult[]; selected: number | null; onSelect: (amountMinor: number | null) => void; disabled: boolean }) {
  if (comparisons.length < 2) return null;
  const rows: { label: string; value: (result: PackageEconomicsResult) => ReactNode }[] = [
    { label: 'Monthly revenue', value: (result) => <FigureCell {...revenueText(result.revenue, result.currency)} /> },
    { label: 'Direct costs', value: (result) => <FigureCell {...costText(result.directCosts, result.currency)} /> },
    { label: 'Contribution', value: (result) => money(result.grossContributionMinor, result.currency) },
    { label: 'Gross margin', value: (result) => percent(result.grossMargin) },
    { label: 'Status', value: (result) => <StatusPill status={result.status} /> },
  ];
  const isSelected = (result: PackageEconomicsResult) => result.candidateAmountMinor === selected;
  return (
    <OperationalPanel title="Candidate prices" body="edge-to-edge">
      <TableScroll>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHeaderCell className="pl-4"><span className="sr-only">Measure</span></TableHeaderCell>
              {comparisons.map((result) => (
                <TableHeaderCell key={String(result.candidateAmountMinor)} numeric className={cx(isSelected(result) && 'bg-selected')}>
                  <button type="button" aria-pressed={isSelected(result)} disabled={disabled} onClick={() => onSelect(result.candidateAmountMinor)}
                    className={cx('rounded px-1 tabular-nums underline-offset-4 hover:underline disabled:opacity-60', isSelected(result) ? 'font-semibold text-foreground' : 'text-accent-text', FOCUS_RING)}>
                    {priceLabel(result)}
                  </button>
                  {isSelected(result) ? <span className="block text-xs font-normal text-muted">Selected</span> : null}
                </TableHeaderCell>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.label}>
                <TableHeaderCell scope="row" className="pl-4 font-normal text-muted">{row.label}</TableHeaderCell>
                {comparisons.map((result) => <TableCell key={String(result.candidateAmountMinor)} numeric className={cx(isSelected(result) && 'bg-secondary font-medium')}>{row.value(result)}</TableCell>)}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableScroll>
    </OperationalPanel>
  );
}

/**
 * The selected price under each usage profile. The price is fixed, so what changes with usage is the
 * direct cost: the chart draws that alone, as labeled bars from a shared zero, and one sentence says
 * how far it moves from Expected to Max allowance. The table holds every exact figure. A profile
 * whose cost is not known draws no bar and says why; nothing missing is drawn as zero.
 */
export function UsageSensitivity({ sensitivity, selected, onSelect }: { sensitivity: PackageEconomicsResult[]; selected: SimulationProfile; onSelect?: (profile: SimulationProfile) => void }) {
  const first = sensitivity[0];
  if (!first) return null;
  const usage = first.meters.filter((meter) => meter.kind !== 'standing' && (meter.meterId || meter.kind === 'storage'));
  const { currency } = first;
  const chart: ChartData = {
    shape: 'categorical',
    categoryLabel: 'Usage',
    period: 'Per month, at current rates',
    format: { kind: 'money', currency },
    categories: sensitivity.map((result) => ({ key: result.profile, label: PROFILE_LABEL[result.profile] })),
    series: [{ id: 'cost', label: 'Direct costs', points: sensitivity.map((result) => ({ value: knownCost(result.directCosts), label: costText(result.directCosts, currency).value })) }],
  };
  const expected = sensitivity.find((result) => result.profile === 'expected');
  const max = sensitivity.find((result) => result.profile === 'max_allowance');
  const everyCost = sensitivity.every((result) => knownCost(result.directCosts) !== null);
  return (
    <OperationalPanel title="Usage sensitivity" body="edge-to-edge">
      <div className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium">Direct costs by usage</h3>
          <span className="text-xs text-muted">{`Per month · ${currency}`}</span>
        </div>
        {everyCost ? (
          <LabeledBars title="Direct costs by usage" data={chart}
            total={(row) => costText(sensitivity[row].directCosts, currency).value}
            describe={(row) => `${PROFILE_LABEL[sensitivity[row].profile]} usage: direct costs ${costText(sensitivity[row].directCosts, currency).value}`}
            selected={selected} onSelect={onSelect ? (key) => onSelect(key as SimulationProfile) : undefined} />
        ) : (
          // The chart's own incomplete state, in the shared chart grammar; which inputs are missing and where to record them is the notice above the figures.
          <ChartStateMessage state={{ status: 'unavailable', message: `Incomplete cost estimate. Add ${describeMissing(sensitivity)} to compare costs across usage.` }} />
        )}
        {expected && max && everyCost ? <p className="m-0 text-sm text-muted">{changeSentence(expected, max)}</p> : null}
      </div>
      <TableScroll>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHeaderCell className="pl-4">Usage</TableHeaderCell>
              {usage.length ? <TableHeaderCell numeric>{usage.length === 1 ? usage[0].label : 'Quantities'}</TableHeaderCell> : null}
              <TableHeaderCell numeric>Revenue</TableHeaderCell>
              <TableHeaderCell numeric>Direct costs</TableHeaderCell>
              <TableHeaderCell numeric>Contribution</TableHeaderCell>
              <TableHeaderCell numeric>Margin</TableHeaderCell>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sensitivity.map((result) => {
              const current = result.profile === selected;
              return (
                <TableRow key={result.profile} aria-current={current ? 'true' : undefined} data-state={current ? 'selected' : undefined}>
                  <TableHeaderCell scope="row" className={cx('pl-4', current ? 'font-semibold' : 'font-normal')}>{PROFILE_LABEL[result.profile]}{current ? <span className="sr-only"> (selected)</span> : null}</TableHeaderCell>
                  {usage.length ? <TableCell numeric>{usage.map((meter) => {
                    const row = result.meters.find((item) => item.allowanceKey === meter.allowanceKey);
                    return <span key={meter.allowanceKey} className="block whitespace-nowrap">{row ? formatQuantity(row.expectedQuantity, row.unit) : '—'}{usage.length > 1 ? <span className="sr-only"> {meter.label}</span> : null}</span>;
                  })}</TableCell> : null}
                  <TableCell numeric><FigureCell {...revenueText(result.revenue, currency)} /></TableCell>
                  <TableCell numeric><FigureCell {...costText(result.directCosts, currency)} /></TableCell>
                  <TableCell numeric className={cx((result.grossContributionMinor ?? 0) < 0 && 'text-danger')}>{money(result.grossContributionMinor, currency)}</TableCell>
                  <TableCell numeric>{percent(result.grossMargin)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableScroll>
    </OperationalPanel>
  );
}

/** The missing inputs across every profile, in a phrase: "the missing storage rate". */
function describeMissing(sensitivity: PackageEconomicsResult[]): string {
  const missing = new Map<string, MissingCost>();
  for (const result of sensitivity) for (const item of result.missingCosts) missing.set(item.text, item);
  const names = [...missing.values()].map((item) => `${item.allowance.toLowerCase()} ${item.kind === 'exchange_rate' ? 'exchange rate' : item.kind === 'cost_model' ? 'cost model' : item.kind === 'scenario_cost' ? 'cost' : 'rate'}`);
  const unique = [...new Set(names)];
  return `the missing ${unique.length > 1 ? `${unique.slice(0, -1).join(', ')} and ${unique.at(-1)}` : unique[0] ?? 'rates'}`;
}

/** How much more Max allowance costs than Expected, in words; contribution only when both are stated. Only drawn when both costs are known. */
function changeSentence(expected: PackageEconomicsResult, max: PackageEconomicsResult): string {
  const difference = (knownCost(max.directCosts) ?? 0) - (knownCost(expected.directCosts) ?? 0);
  if (difference === 0) return 'Direct costs are the same at expected and maximum usage.';
  const amount = formatMoney(Math.abs(difference), expected.currency);
  if (expected.grossContributionMinor !== null && max.grossContributionMinor !== null) {
    return difference > 0 ? `At maximum usage, contribution falls by ${amount} compared with expected usage.` : `At maximum usage, contribution rises by ${amount} compared with expected usage.`;
  }
  return difference > 0 ? `Maximum usage adds ${amount} in direct costs over expected usage.` : `Maximum usage costs ${amount} less than expected usage.`;
}

/** One allowance's direct cost, in the same reading as the totals; conversions named beneath. */
function costCell(row: MeterEconomics, currency: string): ReactNode {
  const { cost } = row;
  if (cost.state === 'not_applicable') return <span>—<span className="block text-xs text-muted">Not modeled</span></span>;
  if (cost.state === 'unknown') return <span>Unknown<span className="block text-xs text-muted">{cost.missing.map((item) => item.text.replace(`${item.allowance}: `, '')).join('; ')}</span></span>;
  if (cost.state === 'partial') return <span>{`${formatMoney(cost.knownMinor, currency)} known`}<span className="block text-xs text-muted">{cost.missing.map((item) => item.text.replace(`${item.allowance}: `, '')).join('; ')}</span></span>;
  const amount = formatMoney(cost.state === 'zero' ? 0 : cost.amountMinor, currency);
  const converted = row.conversions.map((item) => `from ${item.currency} at ${item.rate}`).join(', ');
  const note = cost.state === 'zero' && row.expectedQuantity > 0 ? 'Zero rate' : converted;
  return note ? <span>{amount}<span className="block text-xs text-muted">{note}</span></span> : amount;
}

/** Usage past the allowance and what it is charged; null when there is none. */
function beyondIncluded(row: MeterEconomics, currency: string): ReactNode | null {
  if (row.overageQuantity <= 0) return null;
  const charged = row.overageRevenueMinor ? formatMoney(row.overageRevenueMinor, currency) : row.overageRateSource ? null : 'not priced';
  return <span>{formatQuantity(row.overageQuantity, row.unit)}{charged ? <span className="block text-xs text-muted">{charged}</span> : null}</span>;
}

/** Each allowance's quantity and cost; the lines below add up exactly to Direct costs. */
export function CostBreakdown({ result }: { result: PackageEconomicsResult }) {
  const { currency } = result;
  const rows = result.meters.filter((meter) => meter.expectedQuantity > 0 || meter.allowance > 0);
  return (
    <OperationalPanel title="Cost breakdown" body="edge-to-edge">
      <DataTable rows={rows} rowKey={(row) => row.allowanceKey} empty="No allowances in this package." columns={[
        { key: 'allowance', header: 'Allowance', emphasis: 'primary', cell: (row) => <span><span className="font-medium">{row.label}</span><span className="block text-xs text-muted">{row.quantityBasis}</span></span> },
        { key: 'quantity', header: 'Quantity', numeric: true, cell: (row) => <span>{formatQuantity(row.expectedQuantity, row.unit)}<span className="block text-xs text-muted">{row.capped ? 'Held at limit' : `of ${formatQuantity(row.allowance, row.unit)} included`}</span></span> },
        { key: 'cost', header: 'Direct cost', numeric: true, cell: (row) => costCell(row, currency) },
        { key: 'beyond', header: 'Beyond included', numeric: true, cell: (row) => beyondIncluded(row, currency) ?? '—', cardValue: (row) => beyondIncluded(row, currency) },
      ]} />
      <DefinitionList className="grid-cols-[1fr_auto] border-t border-border p-4 sm:grid-cols-[1fr_auto] [&_dd]:text-right [&_dd]:tabular-nums">
        <Detail label="Supplier costs">{subtotal(result, ['supplier_rate', 'cost_model'], result.knownProviderCogsMinor)}</Detail>
        <Detail label="Infrastructure">{subtotal(result, ['infrastructure_rate'], result.infrastructureCogsMinor)}</Detail>
        {result.manualCostCount > 0 ? <Detail label="Scenario direct costs">{subtotal(result, ['scenario_cost'], result.manualDirectCogsMinor)}</Detail> : null}
        <Detail label={<span className="font-medium text-foreground">Direct costs</span>}><span className="font-semibold"><FigureCell {...costText(result.directCosts, currency)} /></span></Detail>
      </DefinitionList>
    </OperationalPanel>
  );
}

/** The arithmetic behind the headline figures, with this simulation's own numbers. */
export function CalculationDetail({ result }: { result: PackageEconomicsResult }) {
  const { currency } = result;
  const read = new Date(result.calculatedAt).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <Disclosure summary="How this is calculated">
      <DefinitionList className="sm:grid-cols-[minmax(10rem,auto)_1fr]">
        <Detail label="Monthly revenue">{`${money(result.billing?.monthlyEquivalentMinor ?? null, currency)} price${result.priceBasis === 'year' ? ' (monthly equivalent)' : ''} + ${formatMoney(result.recurringRevenueMinor - (result.billing?.monthlyEquivalentMinor ?? 0), currency)} add-ons + ${formatMoney(result.usageRevenueMinor, currency)} additional usage = ${formatMoney(result.totalRevenueMinor, currency)}`}</Detail>
        <Detail label="Direct costs">{knownCost(result.directCosts) === null
          ? `Not stated while ${result.missingCosts.length === 1 ? 'a rate is' : 'rates are'} missing; ${formatMoney(result.totalKnownCogsMinor, currency)} of it is known`
          : `${formatMoney(result.knownProviderCogsMinor, currency)} supplier + ${formatMoney(result.infrastructureCogsMinor, currency)} infrastructure${result.manualCostCount > 0 ? ` + ${formatMoney(result.manualDirectCogsMinor, currency)} scenario` : ''} = ${formatMoney(result.totalKnownCogsMinor, currency)}`}</Detail>
        <Detail label="Coverage">{coverage(result)}</Detail>
        <Detail label="Contribution">{result.grossContributionMinor === null ? 'Not stated while a price or cost is missing' : `Revenue − direct costs = ${formatMoney(result.grossContributionMinor, currency)}`}</Detail>
        <Detail label="Gross margin">{result.grossMargin === null ? 'Not stated' : `Contribution ÷ revenue = ${percent(result.grossMargin)}`}</Detail>
        <Detail label="Margin policy">{result.targetMargin === null ? 'None recorded for this plan and currency' : `Target ${percent(result.targetMargin)} · warning ${percent(result.warningMargin)} · floor ${percent(result.hardFloorMargin)}`}</Detail>
        <Detail label="Revenue for target">{result.requiredRevenueForTargetMinor === null ? null : formatMoney(result.requiredRevenueForTargetMinor, currency)}</Detail>
        <Detail label="Rates">{`Supplier rates, exchange rates, prices and margin targets in force at ${read}. A saved draft keeps its assumptions, not these rates.`}</Detail>
      </DefinitionList>
    </Disclosure>
  );
}

/** A subtotal of one kind of cost. With a rate missing it is Unknown, and any known part is named as a part, never as the whole. */
function subtotal(result: PackageEconomicsResult, kinds: MissingCost['kind'][], knownMinor: number): ReactNode {
  const amount = formatMoney(knownMinor, result.currency);
  if (!result.missingCosts.some((item) => kinds.includes(item.kind))) return amount;
  return knownMinor > 0 ? <FigureCell value="Unknown" detail={`${amount} known`} /> : 'Unknown';
}

/** Which allowances the model costs, and which it leaves out, so the estimate is read for what it covers. */
function coverage(result: PackageEconomicsResult): string {
  const costed = result.meters.filter((meter) => meter.cost.state !== 'not_applicable').map((meter) => meter.label);
  const outside = result.meters.filter((meter) => meter.cost.state === 'not_applicable' && (meter.expectedQuantity > 0 || meter.allowance > 0)).map((meter) => meter.label);
  return [costed.length ? `Costs modeled for ${costed.join(', ')}` : 'No allowance has a modeled cost', outside.length ? `none for ${outside.join(', ')}` : null].filter(Boolean).join('; ') + '. Shared and other business costs are outside this estimate.';
}
