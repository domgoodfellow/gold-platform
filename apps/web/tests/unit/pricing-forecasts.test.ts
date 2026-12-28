import { describe, expect, it } from 'vitest';
import {
  calculateForecast, draftFromAssumptions, draftFromOffering, draftMatchesForecast, emptyForecastDraft, forecastResultsFromStored, hasAmounts, parseForecast, reviewedForecast, storedAssumptions, withoutAmounts,
  type ForecastDraft,
} from '@/lib/domain/pricing/forecasts';
import { calculateOffering } from '@/lib/domain/pricing/offerings';
import { DIALER, FORECAST_CASES } from '@/tests/support/forecast-calculation-fixtures';
import { RECEPTIONIST } from '@/tests/support/offering-calculation-fixtures';

/** Forecasts (ADR-077): the shared calculation cases through the editor, typed assumptions, and a saved offering used as the start. */

const typed = (fields: Partial<ForecastDraft> = {}): ForecastDraft => ({ ...draftFromAssumptions(DIALER, 'CAD', 2), ...fields });

describe('the forecast calculation', () => {
  for (const c of FORECAST_CASES) {
    it(c.name, () => {
      const results = calculateForecast(c.assumptions);
      expect(results).toMatchObject(c.expected);
      expect(results.months).toHaveLength(12);
      for (const [month, figures] of Object.entries(c.months)) expect(results.months[Number(month) - 1]).toMatchObject(figures);
    });
  }

  it('moves customers, hours, costs and profit together when one assumption changes', () => {
    const before = calculateForecast(DIALER), after = calculateForecast({ ...DIALER, winBp: 2_000 });
    expect(after.customers).toBe(before.customers * 2);
    expect(after.months[11].hours).toBe(before.months[11].hours! * 2);
    expect(after.yearCostsMinor).toBeGreaterThan(before.yearCostsMinor);
    expect(after.yearProfitMinor!).toBeGreaterThan(before.yearProfitMinor!);
    // Only the price moves: the same customers, hours and costs.
    const dearer = calculateForecast({ ...DIALER, monthlyPriceMinor: 39_900 });
    expect([dearer.customers, dearer.yearCostsMinor]).toEqual([before.customers, before.yearCostsMinor]);
    expect(dearer.yearProfitMinor! - before.yearProfitMinor!).toBe(156 * 10_000);
  });

  it('refuses amounts too large to calculate', () => {
    expect(() => calculateForecast({ ...DIALER, startingCustomers: 1_000_000, monthlyPriceMinor: Number.MAX_SAFE_INTEGER })).toThrow('too large');
  });
});

describe('typed assumptions', () => {
  it('reads percentages, hours and money, and round-trips a saved revision exactly', () => {
    const parsed = parseForecast(typed({ win: '12.5', leave: '0.25', setupHours: '1.5' }));
    expect(parsed.assumptions).toMatchObject({ winBp: 1_250, leaveBp: 25, setupHours: 150, monthlyPriceMinor: 29_900 });
    expect(draftMatchesForecast(typed(), { currency: 'CAD', assumptions: DIALER })).toBe(true);
    expect(draftMatchesForecast(typed({ monthlyPrice: '299' }), { currency: 'CAD', assumptions: DIALER })).toBe(true);
    expect(draftMatchesForecast(typed({ monthlyPrice: '300' }), { currency: 'CAD', assumptions: DIALER })).toBe(false);
  });

  it('names what is still needed instead of assuming zero', () => {
    const parsed = parseForecast(emptyForecastDraft('CAD'));
    expect(parsed).toMatchObject({ assumptions: null, errors: {}, waiting: ['leads a month', 'leads won', 'customers who leave', 'a price'] });
  });

  it('says which field it cannot read', () => {
    expect(Object.keys(parseForecast(typed({ leads: '1.5', win: '101', monthlyPrice: '-5', availableHours: '1.234' })).errors)).toEqual(['leads', 'win', 'monthlyPrice', 'availableHours']);
  });

  it('keeps blank costs unknown and 0 a confirmed zero', () => {
    expect(parseForecast(typed({ marketing: '', fixed: '0' })).assumptions).toMatchObject({ marketingMinor: null, fixedMinor: 0 });
  });

  it('never stops the figures for an unfinished competitor row, and will not call it saved', () => {
    const draft = typed({ competitors: [{ key: 'a', name: 'Rival', price: '249', source: 'https://rival.example/pricing' }, { key: 'b', name: 'Half', price: '', source: '' }] });
    const parsed = parseForecast(draft);
    expect(parsed.assumptions?.competitors).toEqual([{ name: 'Rival', priceMinor: 24_900, source: 'https://rival.example/pricing' }]);
    expect(parsed.competitorErrors).toEqual({ b: 'Enter a monthly price.' });
    expect(draftMatchesForecast(draft, { currency: 'CAD', assumptions: parsed.assumptions! })).toBe(false);
  });

  it('clears amounts, not counts, when the currency changes', () => {
    expect(hasAmounts(emptyForecastDraft('CAD'))).toBe(false);
    const next = withoutAmounts(typed(), 'USD');
    expect(next).toMatchObject({ currency: 'USD', monthlyPrice: '', marketing: '', leads: '20', win: '10', setupHours: '10' });
    expect(hasAmounts(next)).toBe(false);
  });
});

describe('starting from a saved offering', () => {
  const offering = { offeringId: '00000000-0000-4000-8000-000000000001', revision: 2, name: 'Digital Receptionist', currency: 'USD', currencyDigits: 2, results: calculateOffering(RECEPTIONIST) };

  it('takes one customer’s prices and costs, keeps the other assumptions, and sends only the reference', () => {
    const draft = draftFromOffering(typed({ currency: 'USD' }), offering);
    expect(draft).toMatchObject({ oneTimePrice: '1500.00', monthlyPrice: '302.00', oneTimeCost: '400.00', monthlyCost: '72.00', leads: '20' });
    expect(storedAssumptions(parseForecast(draft).assumptions!).offering).toEqual({ offering_id: offering.offeringId, revision: 2 });
  });

  it('leaves a missing cost unknown and a part it does not have blank', () => {
    const monthlyOnly = { ...offering, results: { ...offering.results, oneTimeRevenueMinor: 0, oneTimeCostMinor: 0, monthlyCostMinor: null } };
    expect(draftFromOffering(typed(), monthlyOnly)).toMatchObject({ oneTimePrice: '', oneTimeCost: '', monthlyPrice: '302.00', monthlyCost: '' });
  });
});

it('reads stored results back as calculated, and gives the figures a save is checked against', () => {
  const results = calculateForecast(DIALER);
  const snake = (value: unknown): unknown => (Array.isArray(value) ? value.map(snake) : value && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`), snake(inner)])) : value);
  expect(forecastResultsFromStored(snake(results))).toEqual(results);
  expect(reviewedForecast(results)).toEqual({ customers: 240_000, recurring_minor: 717_600, year_revenue_minor: 5_864_400, year_costs_minor: 2_532_000, year_profit_minor: 3_332_400 });
});
