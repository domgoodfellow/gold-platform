import type { WidgetDefinition } from '@/lib/dashboard-layout';

/**
 * Finance Dashboard widgets, in the default reading order: Financial overview, Needs attention,
 * the payments trend and receivables aging (trends and collections), Financial activity, then
 * secondary reporting. The overview, attention and trend cannot be hidden, so the first screen stays
 * recognizable. Each widget names what a viewer needs to read it; a layout never overrides that.
 */
export const FINANCE_WIDGETS = [
  { id: 'overview', label: 'Financial overview', spans: [12], defaultSpan: 12, heights: ['standard'], defaultHeight: 'standard', hideable: false },
  { id: 'attention', label: 'Needs attention', spans: [4, 6, 8, 12], defaultSpan: 4, heights: ['standard'], defaultHeight: 'standard', hideable: false },
  { id: 'payments-trend', label: 'Payments received', spans: [4, 6, 8, 12], defaultSpan: 8, heights: ['compact', 'standard', 'tall'], defaultHeight: 'standard', presentations: ['line', 'bar', 'table'], hideable: false, fullOnTablet: true },
  { id: 'aging', label: 'Receivables aging', spans: [4, 6, 8, 12], defaultSpan: 6, heights: ['compact', 'standard', 'tall'], defaultHeight: 'standard', presentations: ['horizontal-bar', 'table'], hideable: true },
  { id: 'activity', label: 'Financial activity', spans: [4, 6, 12], defaultSpan: 6, heights: ['standard'], defaultHeight: 'standard', densities: ['comfortable', 'compact'], hideable: true },
  { id: 'performance', label: 'Invoiced and recorded costs', spans: [6, 8, 12], defaultSpan: 6, heights: ['compact', 'standard', 'tall'], defaultHeight: 'standard', presentations: ['horizontal-bar', 'bar', 'table'], hideable: true, fullOnTablet: true },
  { id: 'invoice-status', label: 'Invoices by status', spans: [4, 6, 12], defaultSpan: 6, heights: ['compact', 'standard'], defaultHeight: 'compact', presentations: ['stacked-bar', 'donut', 'table'], hideable: true },
  { id: 'expenses', label: 'Expenses by classification', spans: [4, 6, 8, 12], defaultSpan: 12, heights: ['compact', 'standard', 'tall'], defaultHeight: 'compact', presentations: ['horizontal-bar', 'table'], hideable: true },
] as const satisfies readonly WidgetDefinition[];

export type FinanceWidgetId = (typeof FINANCE_WIDGETS)[number]['id'];

/**
 * What the Finance Dashboard may read for this viewer: each part follows the Feature its records
 * come from (the same resolver as navigation, pages and commands) and the permission that reads
 * them. Nothing a part may not read is queried, so no count or amount leaks through a hidden widget.
 * - `invoices`: invoices, payments and receivables — Invoices, or Invoice history for a business
 *   that keeps reading what it raised (the same Features as the Invoices page).
 * - `invoicing`: issuing invoices and recording payments — Invoices alone, as the commands ask.
 * - `quoting`: priced Work waiting for an invoice — Quoting.
 * - `reports`: amounts beside invoice counts, and the reporting charts — invoices and `report.read`.
 * - `expenses`: this month's expenses — Expenses and `financial_record.read`.
 * - `subscriptions`: recurring revenue — Subscriptions and `subscription.read`.
 * - `catalog`: whether anything is priced yet — the price book or recurring items.
 */
export type FinanceDashboardAccess = { invoices: boolean; invoicing: boolean; quoting: boolean; reports: boolean; expenses: boolean; subscriptions: boolean; catalog: boolean; any: boolean };

export function financeDashboardAccess(input: { features: ReadonlySet<string>; capabilities: readonly string[] }): FinanceDashboardAccess {
  const feature = (key: string) => input.features.has(key);
  const may = (capability: string) => input.capabilities.includes(capability);
  const invoices = feature('invoices') || feature('invoice_history');
  const access = {
    invoices,
    invoicing: feature('invoices'),
    quoting: feature('quote_creation'),
    reports: invoices && may('report.read'),
    expenses: feature('expenses') && may('financial_record.read'),
    subscriptions: feature('subscriptions') && may('subscription.read'),
    catalog: feature('price_book') || feature('recurring_items'),
  };
  return { ...access, any: Object.values(access).some(Boolean) };
}

/**
 * Which widgets this viewer may read. Invoice widgets follow `invoices`; amount charts also need
 * `report.read`, the existing rule for aggregate financial values. Needs attention is about invoices
 * and priced Work; Expenses by classification about expenses. A business holding no Finance Feature
 * has no widget at all.
 */
export function readableFinanceWidgets(access: FinanceDashboardAccess): Set<FinanceWidgetId> {
  if (!access.any) return new Set();
  return new Set<FinanceWidgetId>([
    'overview', 'activity',
    ...(access.invoices || access.quoting ? ['attention'] as const : []),
    ...(access.invoices ? ['invoice-status'] as const : []),
    ...(access.reports ? ['payments-trend', 'aging', 'performance'] as const : []),
    ...(access.expenses ? ['expenses'] as const : []),
  ]);
}

/** The recorded events Financial activity may list, by the part of Finance each comes from. */
export function financeActivityActions(access: FinanceDashboardAccess): string[] {
  return [
    ...(access.invoices ? ['invoice.issued', 'payment.recorded'] : []),
    ...(access.quoting ? ['work_item.line_added', 'work_item.line_removed'] : []),
    ...(access.catalog ? ['price_book_item.created', 'price_book_item.updated'] : []),
  ];
}
