import type { Db } from '@/lib/db/types';
import { paymentProvider } from '@/lib/adapters/payments';
import { getPaymentAccount } from '@/lib/domain/billing/payment-accounts';
import { readFinanceActivity, readFinanceInvoices, readFinancePayments, readFinanceQuotes, readFinanceSummary, type CurrencyAmount, type FinanceFilter, type FinanceSummary } from '@/lib/domain/billing/finance-reads';
import { listPriceBookItems } from '@/lib/domain/pricing/price-book';
import { listInvoicedAndIncurred, totalsByCurrency } from '@/lib/domain/reporting/financials';
import { availableFeatureKeys, organizationResolvedFeatureStates } from '@/lib/domain/catalogue/organization-plans';
import { listExpenses } from '@/lib/domain/finance/expenses';
import { normalizeBilling } from '@/lib/domain/finance/calculations';
import { financeActivityActions, type FinanceDashboardAccess } from './dashboard-widgets';
import { loadSubscriptions, type SubscriptionRow } from './subscriptions';
import { shiftDate, shiftMonth, startOfMonth, todayInZone, zonedTimeToInstant, zonedDayRange } from '@/lib/domain/scheduling/window';

export function financePeriod(today: string, raw?: string) {
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(raw ?? '') && Number(raw?.slice(0,4)) >= 100 && Number(raw?.slice(0,4)) < 9999 ? `${raw}-01` : startOfMonth(today);
  return { from: month, to: shiftMonth(month, 1), month: month.slice(0, 7) };
}

/** Unpaid and due from now to the end of the `DUE_SOON_DAYS`th day ahead — so never also overdue. */
export function dueSoonWindow(timezone: string, now: Date = new Date()) {
  return { dueFrom: now.toISOString(), dueTo: zonedDayRange(shiftDate(todayInZone(timezone, now), DUE_SOON_DAYS), timezone).endsAt };
}

export function financeFilters(params: Record<string, string | string[] | undefined>, timezone: string, now: Date = new Date()): FinanceFilter {
  const text = (key: string) => typeof params[key] === 'string' ? params[key] as string : '';
  const date = (key: string) => /^\d{4}-\d{2}-\d{2}$/.test(text(key)) && Number.isFinite(Date.parse(text(key))) && new Date(text(key)).toISOString().slice(0,10) === text(key) ? zonedTimeToInstant(text(key), '00:00', timezone) : undefined;
  const choice = (key: string, allowed: readonly string[]) => allowed.includes(text(key)) ? text(key) : undefined;
  // `due-soon` is the Dashboard's window, so its count and this view's always agree; an explicit Due on date narrows it.
  const soon = text('status') === 'due-soon';
  const due = date('due') ? zonedDayRange(text('due'), timezone) : soon ? { startsAt: dueSoonWindow(timezone, now).dueFrom, endsAt: dueSoonWindow(timezone, now).dueTo } : undefined;
  return { q: text('q').slice(0, 100), status: soon ? 'outstanding' : text('status'), customer: /^[0-9a-f-]{36}$/.test(text('customer')) ? text('customer') : undefined,
    from: date('from'), to: date('to'), dueFrom: due?.startsAt, dueTo: due?.endsAt, page: Math.min(100000, Math.max(1, Math.floor(Number(text('page')) || 1))),
    sort: text('sort').slice(0, 20) || undefined, entry: choice('entry', ['receipts', 'corrections']), source: choice('source', ['manual', 'processor']) };
}

/** Days ahead, after today, that an unpaid invoice counts as due soon. */
export const DUE_SOON_DAYS = 7;
const PAST_DUE_BANDS = new Set(['1–30 days', '31–60 days', '61–90 days', '90+ days']);

/**
 * What is past due, per currency — the receivables aging bands beyond "Not yet due", so it is the
 * same money `finance_dashboard_summary` already reports, never a second calculation, and never
 * one figure across currencies.
 */
export function overdueByCurrency(aging: FinanceSummary['aging']): CurrencyAmount[] {
  const totals = new Map<string, bigint>();
  for (const band of aging) if (PAST_DUE_BANDS.has(band.band)) totals.set(band.currency, (totals.get(band.currency) ?? BigInt(0)) + BigInt(band.amount));
  return [...totals].sort(([a], [b]) => a.localeCompare(b)).map(([currency, amount]) => ({ currency, amount: amount.toString(), count: 0 }));
}

/**
 * Whether card collection needs a person's attention. A business that records payments by hand is
 * not misconfigured, so `off` and `connected` raise nothing; only an enabled card module with no
 * processor in this deployment, or no account connected to it, does.
 */
export type CardCollection = 'off' | 'connected' | 'not-connected' | 'unavailable';

/**
 * Recurring revenue per currency as monthly equivalents: a yearly subscription counts its amount
 * over twelve (`normalizeBilling`), never its whole contract in one month. A subscription whose
 * amount is unknown is counted apart, never as zero.
 */
export function recurringSummary(rows: readonly SubscriptionRow[]) {
  const running = rows.filter((row) => row.status === 'active' || row.status === 'ending');
  const totals = new Map<string, number>();
  let unpriced = 0;
  for (const row of running) {
    if (!row.amount) { unpriced += 1; continue; }
    const monthly = normalizeBilling(row.amount.amountMinor, row.subscription.billingInterval).monthlyEquivalentMinor ?? 0;
    totals.set(row.amount.currency, (totals.get(row.amount.currency) ?? 0) + monthly);
  }
  return {
    running: running.length,
    unpriced,
    monthlyByCurrency: [...totals].sort(([a], [b]) => a.localeCompare(b)).map(([currency, amount]): CurrencyAmount => ({ currency, amount: String(amount), count: 0 })),
  };
}

const none = { total: 0, rows: [] };

/**
 * The Finance Dashboard's model. Each read happens only when `access` lets this viewer see it
 * (`financeDashboardAccess`): a business without Invoices reads no invoice, and a viewer without
 * `report.read` reads no amount. Exact counts come from the database; amounts from the reporting
 * summary. Overdue and due-soon never share an invoice: overdue is unpaid past its due time, due soon
 * is unpaid and due from now to the end of the seventh day ahead. Priced Work waiting for an invoice
 * is a different record, not a debt.
 */
export async function loadFinanceOperating(db: Db, input: { organizationId: string; today: string; timezone: string; month?: string; access: FinanceDashboardAccess; now?: Date }) {
  const { access, organizationId } = input;
  const period = financePeriod(input.today, input.month);
  const now = input.now ?? new Date();
  const soon = dueSoonWindow(input.timezone, now);
  const actions = financeActivityActions(access);
  const [invoiced, priced, open, overdue, dueSoon, quotes, readyToInvoice, payments, activity, enabled, priceBook, summary, financials, expenses, subscriptions] = await Promise.all([
    access.invoices ? readFinanceInvoices(db, organizationId, { limit: 1 }) : none,
    access.quoting ? readFinanceQuotes(db, organizationId, { limit: 1 }) : none,
    access.invoices ? readFinanceInvoices(db, organizationId, { status: 'outstanding', limit: 1 }) : none,
    access.invoices ? readFinanceInvoices(db, organizationId, { status: 'overdue', sort: 'due', limit: 5 }) : none,
    access.invoices ? readFinanceInvoices(db, organizationId, { status: 'outstanding', ...soon, sort: 'due', limit: 5 }) : none,
    access.quoting ? readFinanceQuotes(db, organizationId, { status: 'not-invoiced', limit: 5 }) : none,
    access.quoting ? readFinanceQuotes(db, organizationId, { status: 'ready-to-invoice', limit: 5 }) : none,
    access.invoices ? readFinancePayments(db, organizationId, { limit: 1 }) : none,
    actions.length ? readFinanceActivity(db, organizationId, 6, actions) : [],
    organizationResolvedFeatureStates(db, { organizationId }).then(availableFeatureKeys),
    access.catalog ? listPriceBookItems(db, { organizationId }) : [],
    access.reports ? readFinanceSummary(db, organizationId, period.from, period.to) : null,
    access.reports ? listInvoicedAndIncurred(db, { organizationId, grouping: 'customer', period }) : null,
    access.expenses ? listExpenses(db, organizationId, { q: '', classification: '', category: '', currency: '', from: period.from, to: shiftDate(period.to, -1), sort: 'newest', page: 1 }) : null,
    access.subscriptions ? loadSubscriptions(db, { organizationId }) : null,
  ]);
  let cardCollection: CardCollection = 'off';
  if (access.invoices && enabled.has('card_payments')) {
    const provider = await paymentProvider();
    cardCollection = !provider ? 'unavailable' : (await getPaymentAccount(db, { organizationId: input.organizationId, provider: provider.name })) ? 'connected' : 'not-connected';
  }
  return {
    access, period, open, overdue, dueSoon, quotes, readyToInvoice, payments, activity, summary,
    overdueAmounts: summary ? overdueByCurrency(summary.aging) : null,
    priceBookCount: priceBook.length,
    /** No priced Work, invoice, payment, expense or subscription yet: the Dashboard offers a starting path instead of zero-valued figures. */
    started: invoiced.total > 0 || priced.total > 0 || payments.total > 0 || (expenses?.total ?? 0) > 0 || (subscriptions?.length ?? 0) > 0,
    cardCollection,
    /** This month's expenses per currency and classification (`expense_collection`'s own totals); null when not readable. */
    expenses: expenses ? { count: expenses.total, totals: expenses.totals, through: shiftDate(period.to, -1) } : null,
    /** Running subscriptions and their monthly-equivalent recurring revenue; null when not readable. */
    recurring: subscriptions ? recurringSummary(subscriptions) : null,
    financials: financials ? totalsByCurrency(financials) : null,
    /** The customer rows behind `financials`, for the Dashboard's invoiced-and-costs chart (same read, not a second query). */
    financialGroups: financials,
    /** Exact count of every issued invoice. */
    issuedCount: invoiced.total,
  };
}
export type FinanceOperating = Awaited<ReturnType<typeof loadFinanceOperating>>;
