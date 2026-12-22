'use client';

import type { ReactNode } from 'react';
import { Chart } from '@/components/charts/charts';
import { cx, FOCUS_RING } from '@/components/class-names';
import { DataTable, TableCell, TableHeaderCell, TableScroll } from '@/components/display/table';
import { Badge, DefinitionList, Detail } from '@/components/display/data';
import { MetricTile, OperationalPanel, type StatusTone } from '@/components/operational/primitives';
import { Disclosure } from '@/components/surfaces/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Table, TableBody, TableHeader, TableRow } from '@/components/ui/table';
import type { ChartData } from '@/lib/chart-model';
import { formatMoney } from '@/lib/domain/work-items/consumption';
import type { MeterEconomics, PackageEconomicsResult, PackageEconomicsStatus, SimulationProfile } from '@/lib/domain/commercial/package-economics';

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

/** Why a margin cannot be stated. It stays until the missing price, rate or exchange rate is recorded. */
export function IncompleteNotice({ result }: { result: PackageEconomicsResult }) {
  if (complete(result)) return null;
  return (
    <Alert variant="warning">
      <AlertTitle>Margin cannot be stated</AlertTitle>
      <AlertDescription>
        <ul className="list-disc pl-4">{[...result.unknownRevenue, ...result.unknownCosts].map((item) => <li key={item}>{item}</li>)}</ul>
      </AlertDescription>
    </Alert>
  );
}

export function HeadlineMetrics({ result }: { result: PackageEconomicsResult }) {
  const { currency } = result;
  const target = result.targetMargin === null ? 'No target' : `Target ${percent(result.targetMargin)}`;
  return (
    <div className="grid grid-cols-1 gap-3 min-[30rem]:grid-cols-2 2xl:grid-cols-4">
      <MetricTile label="Monthly revenue" value={formatMoney(result.totalRevenueMinor, currency)} detail={result.unknownRevenue.length ? 'Known part only' : undefined} />
      <MetricTile label="Direct costs" value={formatMoney(result.totalKnownCogsMinor, currency)} detail={result.unknownCosts.length ? 'Known part only' : undefined} />
      <MetricTile label="Contribution" value={money(result.grossContributionMinor, currency)} emphasis={result.grossContributionMinor !== null && result.grossContributionMinor < 0 ? 'danger' : undefined} />
      <MetricTile label="Gross margin" value={percent(result.grossMargin)} detail={target} emphasis={result.status === 'below_floor' ? 'danger' : result.status === 'below_target' || result.status === 'below_warning' ? 'warning' : undefined} />
    </div>
  );
}

const priceLabel = (result: PackageEconomicsResult) => (result.candidateAmountMinor === null ? 'No price' : formatMoney(result.candidateAmountMinor, result.currency));

/** Candidate monthly prices side by side at the same usage; choosing a column makes it the simulated price. */
export function CandidateComparison({ comparisons, selected, onSelect, disabled }: { comparisons: PackageEconomicsResult[]; selected: number | null; onSelect: (amountMinor: number | null) => void; disabled: boolean }) {
  const rows: { label: string; value: (result: PackageEconomicsResult) => ReactNode }[] = [
    { label: 'Monthly revenue', value: (result) => formatMoney(result.totalRevenueMinor, result.currency) },
    { label: 'Direct costs', value: (result) => formatMoney(result.totalKnownCogsMinor, result.currency) },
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

/** The selected price under each usage profile. The table is the record; the chart is a reading aid over the same figures. */
export function UsageSensitivity({ sensitivity, selected }: { sensitivity: PackageEconomicsResult[]; selected: SimulationProfile }) {
  const first = sensitivity[0];
  if (!first) return null;
  const usage = first.meters.filter((meter) => meter.kind !== 'standing' && (meter.meterId || meter.kind === 'storage'));
  const { currency } = first;
  const point = (value: number | null) => ({ value, label: money(value, currency) });
  const chart: ChartData = {
    shape: 'categorical',
    categoryLabel: 'Usage',
    period: 'Per month, at current rates',
    format: { kind: 'money', currency },
    categories: sensitivity.map((result) => ({ key: result.profile, label: PROFILE_LABEL[result.profile] })),
    series: [
      { id: 'revenue', label: 'Monthly revenue', points: sensitivity.map((result) => point(result.unknownRevenue.length ? null : result.totalRevenueMinor)) },
      { id: 'cost', label: 'Direct costs', points: sensitivity.map((result) => point(result.unknownCosts.length ? null : result.totalKnownCogsMinor)) },
      { id: 'contribution', label: 'Contribution', points: sensitivity.map((result) => point(result.grossContributionMinor)) },
    ],
  };
  return (
    <OperationalPanel title="Usage sensitivity" body="edge-to-edge">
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
                  <TableCell numeric>{formatMoney(result.totalRevenueMinor, currency)}{result.unknownRevenue.length ? <span className="block text-xs text-muted">+ unknown</span> : null}</TableCell>
                  <TableCell numeric>{formatMoney(result.totalKnownCogsMinor, currency)}{result.unknownCosts.length ? <span className="block text-xs text-muted">+ unknown</span> : null}</TableCell>
                  <TableCell numeric className={cx((result.grossContributionMinor ?? 0) < 0 && 'text-danger')}>{money(result.grossContributionMinor, currency)}</TableCell>
                  <TableCell numeric>{percent(result.grossMargin)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableScroll>
      <div className="border-t border-border p-4"><Chart title="Revenue and costs by usage" data={chart} presentation="bar" height="compact"
        state={chart.series.some((series) => series.points.some((item) => item.value !== null)) ? undefined : { status: 'empty', message: 'Nothing to chart until the missing prices and costs are recorded.' }} /></div>
    </OperationalPanel>
  );
}

function costCell(row: MeterEconomics, currency: string) {
  if (row.unknownComponents.length && row.knownCogsMinor === 0) return 'Unknown';
  // A held count with no meter carries no cost assumption: not a cost of zero.
  if (row.kind === 'standing' && !row.meterId && row.knownCogsMinor === 0) return '—';
  const amount = formatMoney(row.knownCogsMinor, currency) + (row.unknownComponents.length ? ' + unknown' : '');
  const converted = row.conversions.map((item) => `from ${item.currency} at ${item.rate}`).join(', ');
  return converted ? <span>{amount}<span className="block text-xs text-muted">{converted}</span></span> : amount;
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
        <Detail label="Supplier costs">{formatMoney(result.knownProviderCogsMinor, currency)}</Detail>
        <Detail label="Infrastructure">{formatMoney(result.infrastructureCogsMinor, currency)}</Detail>
        <Detail label="Scenario direct costs">{formatMoney(result.manualDirectCogsMinor, currency)}</Detail>
        <Detail label={<span className="font-medium text-foreground">Direct costs</span>}><span className="font-semibold">{formatMoney(result.totalKnownCogsMinor, currency)}{result.unknownCosts.length ? ' + unknown' : ''}</span></Detail>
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
        <Detail label="Monthly revenue">{`${money(result.candidateAmountMinor, currency)} price + ${formatMoney(result.recurringRevenueMinor - (result.candidateAmountMinor ?? 0), currency)} add-ons + ${formatMoney(result.usageRevenueMinor, currency)} additional usage = ${formatMoney(result.totalRevenueMinor, currency)}`}</Detail>
        <Detail label="Direct costs">{`${formatMoney(result.knownProviderCogsMinor, currency)} supplier + ${formatMoney(result.infrastructureCogsMinor, currency)} infrastructure + ${formatMoney(result.manualDirectCogsMinor, currency)} scenario = ${formatMoney(result.totalKnownCogsMinor, currency)}`}</Detail>
        <Detail label="Contribution">{result.grossContributionMinor === null ? 'Not stated while a price or cost is missing' : `Revenue − direct costs = ${formatMoney(result.grossContributionMinor, currency)}`}</Detail>
        <Detail label="Gross margin">{result.grossMargin === null ? 'Not stated' : `Contribution ÷ revenue = ${percent(result.grossMargin)}`}</Detail>
        <Detail label="Margin policy">{result.targetMargin === null ? 'None recorded for this plan and currency' : `Target ${percent(result.targetMargin)} · warning ${percent(result.warningMargin)} · floor ${percent(result.hardFloorMargin)}`}</Detail>
        <Detail label="Revenue for target">{result.requiredRevenueForTargetMinor === null ? null : formatMoney(result.requiredRevenueForTargetMinor, currency)}</Detail>
        <Detail label="Rates">{`Supplier rates, exchange rates, prices and margin targets in force at ${read}. A saved draft keeps its assumptions, not these rates.`}</Detail>
      </DefinitionList>
    </Disclosure>
  );
}
