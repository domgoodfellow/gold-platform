import { describe, expect, it } from 'vitest';
import { financeActivityActions, financeDashboardAccess, readableFinanceWidgets } from '@/lib/application/finance/dashboard-widgets';
import { recurringSummary } from '@/lib/application/finance/operating';
import type { SubscriptionRow } from '@/lib/application/finance/subscriptions';
import { planningView, planningViews } from '@/lib/application/finance/planning';
import { areaAvailable, visibleAreas } from '@/lib/navigation/workspaces';
import { helpDestinationHref } from '@/lib/help/destination';
import type { Capability } from '@/lib/domain/tenancy/capabilities';

const READS = ['report.read', 'financial_record.read', 'subscription.read'];
const widgets = (features: string[], capabilities: string[] = READS) => [...readableFinanceWidgets(financeDashboardAccess({ features: new Set(features), capabilities }))].sort();

describe('what the Finance Dashboard shows, by Feature and permission', () => {
  it.each([
    ['no Finance Feature', [], []],
    ['Invoices only', ['invoices'], ['activity', 'aging', 'attention', 'invoice-status', 'overview', 'payments-trend', 'performance']],
    ['Invoice history only (reads what it raised)', ['invoice_history'], ['activity', 'aging', 'attention', 'invoice-status', 'overview', 'payments-trend', 'performance']],
    ['Expenses only', ['expenses'], ['activity', 'expenses', 'overview']],
    ['Price book only', ['price_book'], ['activity', 'overview']],
    ['Quoting only', ['quote_creation'], ['activity', 'attention', 'overview']],
    ['Subscriptions only', ['subscriptions'], ['activity', 'overview']],
    ['Invoices and Subscriptions', ['invoices', 'subscriptions'], ['activity', 'aging', 'attention', 'invoice-status', 'overview', 'payments-trend', 'performance']],
  ] as const)('%s', (_, features, expected) => {
    expect(widgets([...features])).toEqual(expected);
  });

  it('reads no amount chart without report.read, and nothing it may not read', () => {
    expect(widgets(['invoices'], [])).toEqual(['activity', 'attention', 'invoice-status', 'overview']);
    // Expenses without permission to read them: the Feature alone opens nothing.
    expect(financeDashboardAccess({ features: new Set(['expenses']), capabilities: [] })).toMatchObject({ expenses: false, any: false });
    expect(financeDashboardAccess({ features: new Set(['subscriptions']), capabilities: [] })).toMatchObject({ subscriptions: false, any: false });
  });

  it('keeps reading history apart from issuing', () => {
    expect(financeDashboardAccess({ features: new Set(['invoice_history']), capabilities: READS })).toMatchObject({ invoices: true, invoicing: false });
    expect(financeDashboardAccess({ features: new Set(['invoices']), capabilities: READS })).toMatchObject({ invoices: true, invoicing: true });
  });

  it('lists only the activity a business holds the records behind', () => {
    const actions = (features: string[]) => financeActivityActions(financeDashboardAccess({ features: new Set(features), capabilities: READS }));
    expect(actions(['expenses'])).toEqual([]);
    expect(actions(['quote_creation'])).toEqual(['work_item.line_added', 'work_item.line_removed']);
    expect(actions(['invoices', 'price_book'])).toEqual(['invoice.issued', 'payment.recorded', 'price_book_item.created', 'price_book_item.updated']);
  });
});

describe('recurring revenue on the Dashboard', () => {
  const row = (status: SubscriptionRow['status'], billingInterval: 'month' | 'year', amount: { amountMinor: number; currency: string } | null) =>
    ({ status, amount, subscription: { billingInterval } }) as unknown as SubscriptionRow;

  it('counts a yearly subscription by its monthly equivalent, per currency, and an unpriced one apart', () => {
    const summary = recurringSummary([
      row('active', 'year', { amountMinor: 120_000, currency: 'CAD' }),
      row('active', 'month', { amountMinor: 5_000, currency: 'CAD' }),
      row('ending', 'year', { amountMinor: 100_001, currency: 'USD' }),
      row('active', 'month', null),
      row('scheduled', 'month', { amountMinor: 9_999, currency: 'CAD' }),
      row('ended', 'month', { amountMinor: 9_999, currency: 'CAD' }),
    ]);
    expect(summary).toEqual({
      running: 4,
      unpriced: 1,
      monthlyByCurrency: [{ currency: 'CAD', amount: '15000', count: 0 }, { currency: 'USD', amount: '8333', count: 0 }],
    });
  });
});

describe('the Planning views a member is offered', () => {
  const views = (features: string[], capabilities: string[]) => planningViews({ featureAvailability: new Set(features), capabilities: new Set(capabilities) });

  it('offers Product pricing and Offerings with a pricing Feature to those who manage prices, read reports or read costs', () => {
    expect(views(['price_book'], ['price.manage'])).toEqual(['pricing', 'offerings']);
    expect(views(['quote_creation'], ['report.read'])).toEqual(['pricing', 'offerings']);
    expect(views(['invoices', 'expenses'], ['price.manage', 'report.read'])).toEqual([]);
    expect(views(['price_book'], ['work_item.price', 'customer.read'])).toEqual([]);
  });

  it('offers the Package simulator and Forecast only with the operator Feature and cost.read', () => {
    expect(views(['price_book', 'package_economics'], ['price.manage', 'cost.read'])).toEqual(['pricing', 'offerings', 'packages', 'forecast']);
    expect(views(['package_economics'], ['cost.read'])).toEqual(['packages', 'forecast']);
    expect(views(['package_economics'], ['price.manage'])).toEqual([]);
    expect(views(['price_book'], ['cost.read'])).toEqual(['pricing', 'offerings']);
  });

  it('is offered in the sidebar, by Help and on direct navigation exactly when it offers a view', () => {
    const state = (features: string[], capabilities: string[]) => ({ featureAvailability: new Set(features), capabilities: new Set(capabilities) as ReadonlySet<Capability>, enabled: new Set(['billing']) });
    // A permission counts only beside the Feature it pairs with: reading reports opens Product pricing, never the Package simulator.
    for (const [features, capabilities] of [[['package_economics'], ['report.read', 'price.manage']], [['price_book'], ['work_item.price']], [['invoices'], ['report.read']]]) {
      expect(views(features, capabilities)).toEqual([]);
      expect(areaAvailable('finance-planning', state(features, capabilities))).toBe(false);
      expect(visibleAreas(new Set(['billing']), new Set(capabilities) as ReadonlySet<Capability>, new Set(features)).map((area) => area.segment)).not.toContain('finance-planning');
      expect(helpDestinationHref('org', 'area:finance-planning', { enabledModules: new Set(['billing']), featureAvailability: new Set(features), capabilities: new Set(capabilities) as ReadonlySet<Capability> })).toBeNull();
    }
    for (const [features, capabilities] of [[['package_economics'], ['cost.read']], [['quote_creation'], ['report.read']]]) {
      expect(views(features, capabilities)).not.toEqual([]);
      expect(areaAvailable('finance-planning', state(features, capabilities))).toBe(true);
      expect(helpDestinationHref('org', 'area:finance-planning', { enabledModules: new Set(['billing']), featureAvailability: new Set(features), capabilities: new Set(capabilities) as ReadonlySet<Capability> })).toBe('/organizations/org/finance/planning');
    }
  });

  it('opens the view the address asks for when offered, otherwise the first', () => {
    expect(planningView('packages', ['pricing', 'packages'])).toBe('packages');
    expect(planningView('packages', ['pricing'])).toBe('pricing');
    expect(planningView('offerings', ['pricing', 'offerings'])).toBe('offerings');
    expect(planningView('offerings', ['packages'])).toBe('packages');
    expect(planningView(undefined, ['packages'])).toBe('packages');
    expect(planningView('pricing', [])).toBeNull();
  });
});
