import { describe, expect, it } from 'vitest';
import { componentKeyFor, costCoverage, coverageCost, type CostModelComponent } from '@/lib/domain/commercial/cost-coverage';
import type { Meter, ProviderCostRate } from '@/lib/domain/commercial/catalogue';
import {
  calculatePackageEconomics,
  mergeQuotas,
  scenarioQuantity,
  type CalculationContext,
  type WorkingQuota,
} from '@/lib/domain/commercial/package-economics';
import {
  checkedMinor,
  checkedQuantities,
  parseCandidatePrices,
  parseCount,
  parseCustomQuantities,
  parseMonthlyPrice,
  parseQuantity,
  scenarioCurrency,
} from '@/lib/domain/commercial/scenario-inputs';

/**
 * The package simulator's arithmetic, without a database: a hand-built context of allowances,
 * supplier rates, exchange rates and prices, and the figures a person would check by hand.
 * Supplier and usage rates are micros (millionths of the minor unit), as the catalogue stores them.
 */

const AT = '2026-12-22T12:00:00.000Z';
const PAST = '2026-01-01T00:00:00.000Z';
const CENTS = 1_000_000; // micros in one minor unit

function quota(over: Partial<WorkingQuota> = {}): WorkingQuota {
  return {
    id: 'q-voice', planId: 'plan', allowanceKey: 'voice_minutes', label: 'Voice minutes', unit: 'minute',
    includedQuantity: 500, period: 'month', hardLimit: null, overagePolicy: 'allowed', serviceClass: null,
    meterId: 'voice', displayOrder: 0, allowanceType: 'usage', resetSemantics: 'billing_period', overageBehavior: 'metered',
    provenance: 'Plan default',
    ...over,
  };
}

const storage = (over: Partial<WorkingQuota> = {}) => quota({
  id: 'q-storage', allowanceKey: 'storage_bytes', label: 'Storage', unit: 'byte', includedQuantity: 100_000_000_000,
  period: 'none', meterId: null, allowanceType: 'capacity', resetSemantics: 'none', overagePolicy: 'blocked', overageBehavior: 'hard_limit', ...over,
});

const voiceModel = { meter_id: 'voice', component_key: 'carrier', provider_key: 'carrier', cost_meter_key: 'minute', quantity_multiplier: 1, region: null, direction: null, resource_type: null, required: true };
const voiceRate = (over: Record<string, unknown> = {}) => ({ provider_key: 'carrier', cost_meter_key: 'minute', currency: 'CAD', unit_amount_micros: 15 * CENTS, effective_from: PAST, effective_to: null, region: null, direction: null, resource_type: null, approval_state: 'approved', ...over });

function context(over: Partial<CalculationContext> = {}): CalculationContext {
  return {
    source: { type: 'plan_default', id: 'plan' }, sourceLabel: 'Plan default', planId: 'plan', planLabel: 'Field team', organizationId: null,
    currency: 'CAD', basePriceMinor: 49_900, priceBasis: 'month', priceBases: ['month'], oneTimeFeeMinor: null, priceSource: 'Plan default', candidatePricesMinor: [49_900],
    quotas: [quota()], selectedAddonLabels: [], addonRevenueMinor: 0, manualDirectCogsMinor: 0, manualUnknownCosts: [], unknownRevenue: [],
    assumptions: new Map(), costModels: [voiceModel], providerRates: [voiceRate()], fxRates: [], retailRates: [], infrastructureRates: [],
    policy: null, at: AT,
    ...over,
  };
}

describe('usage profiles (6.1)', () => {
  const draft = context({ quotas: [quota({ expectedQuantity: 350 })] });

  it('prices expected usage at the scenario quantity and Max allowance at the full included quantity', () => {
    const expected = calculatePackageEconomics(draft, 'expected');
    const max = calculatePackageEconomics(draft, 'max_allowance');
    expect(expected.meters[0].expectedQuantity).toBe(350);
    expect(expected.totalKnownCogsMinor).toBe(5_250); // 350 min × CAD 0.15 = CAD 52.50
    expect(max.meters[0].expectedQuantity).toBe(500);
    expect(max.totalKnownCogsMinor).toBe(7_500); // 500 min × CAD 0.15 = CAD 75.00
  });

  it('takes Low, Expected and Heavy as a share of the included quantity: recorded assumption first, else the default', () => {
    const recorded = context({ assumptions: new Map([['heavy:voice_minutes', 0.9]]) });
    expect(scenarioQuantity(recorded, quota(), 'low')).toMatchObject({ quantity: 125, basis: '25% of included · default' });
    expect(scenarioQuantity(recorded, quota(), 'expected')).toMatchObject({ quantity: 250 });
    expect(scenarioQuantity(recorded, quota(), 'heavy')).toMatchObject({ quantity: 450, basis: '90% of included · recorded assumption' });
  });

  it('lets a draft scenario’s expected usage pass the included quantity, as overage', () => {
    const over = calculatePackageEconomics(context({ quotas: [quota({ expectedQuantity: 700 })] }), 'expected');
    expect(over.meters[0]).toMatchObject({ expectedQuantity: 700, overageQuantity: 200 });
  });

  it('uses typed quantities only in Custom, and Expected usage for an allowance left blank', () => {
    const custom = new Map([['voice_minutes', 1_000]]);
    expect(calculatePackageEconomics(draft, 'custom', 49_900, custom).meters[0].expectedQuantity).toBe(1_000);
    expect(calculatePackageEconomics(draft, 'custom', 49_900, new Map()).meters[0].expectedQuantity).toBe(350);
    expect(calculatePackageEconomics(draft, 'expected', 49_900, custom).meters[0].expectedQuantity).toBe(350);
  });

  it('gives a zero allowance zero usage in every profile, and says there is no usage to price', () => {
    const zero = context({ quotas: [quota({ includedQuantity: 0 })] });
    for (const profile of ['low', 'expected', 'heavy', 'max_allowance'] as const) {
      const result = calculatePackageEconomics(zero, profile);
      expect(result.meters[0].expectedQuantity).toBe(0);
      expect(result.status).toBe('no_usage_assumptions');
    }
  });

  it('never consumes past a hard limit, or past the included quantity where overage is blocked', () => {
    const blocked = calculatePackageEconomics(context({ quotas: [quota({ expectedQuantity: 800, overagePolicy: 'blocked', overageBehavior: 'hard_limit' })] }), 'expected');
    expect(blocked.meters[0]).toMatchObject({ expectedQuantity: 500, capped: true, overageQuantity: 0 });
    const limited = calculatePackageEconomics(context({ quotas: [quota({ expectedQuantity: 800, hardLimit: 600 })] }), 'expected');
    expect(limited.meters[0]).toMatchObject({ expectedQuantity: 600, capped: true, overageQuantity: 100 });
    const custom = calculatePackageEconomics(context({ quotas: [quota({ hardLimit: 600 })] }), 'custom', 49_900, new Map([['voice_minutes', 5_000]]));
    expect(custom.meters[0].expectedQuantity).toBe(600);
  });

  it('holds seats and other standing counts at the scenario’s count in every profile, else at the included count', () => {
    const seats = quota({ id: 'q-users', allowanceKey: 'users', label: 'Users', unit: 'user', includedQuantity: 5, period: 'none', meterId: null, allowanceType: 'capacity', resetSemantics: 'none', overagePolicy: 'blocked', overageBehavior: 'not_applicable' });
    for (const profile of ['low', 'heavy', 'max_allowance'] as const) {
      expect(scenarioQuantity(context(), { ...seats, fixedQuantity: 3 }, profile)).toMatchObject({ quantity: 3, basis: 'Scenario count' });
      expect(scenarioQuantity(context(), seats, profile)).toMatchObject({ quantity: 5, basis: 'Included count' });
    }
  });
});

describe('costs in another currency (6.2)', () => {
  // 100 GB for 30 days at a rate that comes to USD 3.00.
  const usdStorage = { providerKey: 'storage', driverBasis: 'byte_days', microsPerUnit: (300 * CENTS) / (100_000_000_000 * 30), currency: 'USD' };

  it('converts the row and the total alike: USD 3.00 at 1.40 is CAD 4.20 in both', () => {
    const result = calculatePackageEconomics(context({
      quotas: [storage()], costModels: [], providerRates: [], infrastructureRates: [usdStorage],
      fxRates: [{ base_currency: 'USD', quote_currency: 'CAD', rate: 1.4, effective_from: PAST, effective_to: null }],
    }), 'max_allowance');
    expect(result.meters[0].knownCogsMinor).toBe(420);
    expect(result.meters[0].conversions).toEqual([{ currency: 'USD', rate: 1.4 }]);
    expect(result.infrastructureCogsMinor).toBe(420);
    expect(result.totalKnownCogsMinor).toBe(420);
  });

  it('is incomplete, not zero and not in dollars, when no exchange rate is in force', () => {
    const result = calculatePackageEconomics(context({
      quotas: [storage()], costModels: [], providerRates: [], infrastructureRates: [usdStorage],
      fxRates: [{ base_currency: 'USD', quote_currency: 'CAD', rate: 1.4, effective_from: PAST, effective_to: '2026-06-01T00:00:00.000Z' }],
    }), 'max_allowance');
    expect(result.unknownCosts).toEqual(['Storage: no USD to CAD exchange rate']);
    expect(result.status).toBe('incomplete_cost_data');
    expect(result.grossContributionMinor).toBeNull();
    expect(result.grossMargin).toBeNull();
  });

  it('converts a supplier rate in another currency and adds every row exactly into the total', () => {
    const result = calculatePackageEconomics(context({
      quotas: [quota({ expectedQuantity: 350 })], providerRates: [voiceRate({ currency: 'USD', unit_amount_micros: 10 * CENTS })],
      fxRates: [{ base_currency: 'USD', quote_currency: 'CAD', rate: 1.4, effective_from: PAST, effective_to: null }],
    }), 'expected');
    expect(result.meters[0].knownCogsMinor).toBe(4_900); // 350 × USD 0.10 × 1.40
    expect(result.totalKnownCogsMinor).toBe(result.meters.reduce((sum, row) => sum + row.knownCogsMinor, 0) + result.manualDirectCogsMinor);
  });
});

describe('prices, completeness and margin status (6.4)', () => {
  const policy = { target: 0.6, warning: 0.5, floor: 0.4 };
  const priced = (cost: number, over: Partial<CalculationContext> = {}) => calculatePackageEconomics(context({ providerRates: [voiceRate({ unit_amount_micros: 0 })], manualDirectCogsMinor: cost, policy, ...over }), 'expected', 10_000);

  it('places a margin against the target, the warning level and the floor', () => {
    expect(priced(3_000).status).toBe('healthy');
    expect(priced(4_500).status).toBe('below_target');
    expect(priced(5_500).status).toBe('below_warning');
    expect(priced(7_000).status).toBe('below_floor');
    expect(priced(3_000, { policy: null }).status).toBe('no_target');
  });

  it('states the revenue needed to reach the target', () => {
    expect(priced(3_000).requiredRevenueForTargetMinor).toBe(7_500);
  });

  it('is never healthy while a cost is unknown, however good the known figures look', () => {
    const result = calculatePackageEconomics(context({ providerRates: [], policy }), 'expected', 1_000_000);
    expect(result.unknownCosts).toEqual(['Voice minutes: missing supplier rate (carrier)']);
    expect(result.status).toBe('incomplete_cost_data');
    expect(result.grossMargin).toBeNull();
    expect(result.requiredRevenueForTargetMinor).toBeNull();
  });

  it('ignores a supplier rate that has ended or is not approved', () => {
    expect(calculatePackageEconomics(context({ providerRates: [voiceRate({ effective_to: '2026-06-01T00:00:00.000Z' })] }), 'expected').status).toBe('incomplete_cost_data');
    expect(calculatePackageEconomics(context({ providerRates: [voiceRate({ approval_state: 'draft' })] }), 'expected').status).toBe('incomplete_cost_data');
  });

  it('keeps a missing price apart from a free one', () => {
    const missing = calculatePackageEconomics(context({ basePriceMinor: null }), 'expected');
    expect(missing.candidateAmountMinor).toBeNull();
    expect(missing.unknownRevenue).toEqual(['Monthly price: none recorded']);
    expect(missing.status).toBe('incomplete_cost_data');
    const free = calculatePackageEconomics(context(), 'expected', 0);
    expect(free.candidateAmountMinor).toBe(0);
    expect(free.unknownRevenue).toEqual([]);
    expect(free.grossContributionMinor).toBe(-3_750);
    expect(free.grossMargin).toBeNull();
    expect(free.status).toBe('no_revenue');
  });

  it('charges additional usage at the agreed price before an add-on’s or the plan’s, and is incomplete without one', () => {
    const rate = (scope: string, cents: number) => ({ id: scope, meter_id: 'voice', currency: 'CAD', unit_amount_micros: cents * CENTS, scope, effective_from: PAST, effective_to: null, approval_state: 'approved' });
    const over = { quotas: [quota({ expectedQuantity: 600 })] };
    const charged = calculatePackageEconomics(context({ ...over, retailRates: [rate('plan', 30), rate('agreement', 20), rate('addon', 25)] as CalculationContext['retailRates'] }), 'expected');
    expect(charged.meters[0]).toMatchObject({ overageQuantity: 100, overageRevenueMinor: 2_000, overageRateSource: 'Agreed price' });
    expect(charged.usageRevenueMinor).toBe(2_000);
    const unpriced = calculatePackageEconomics(context(over), 'expected');
    expect(unpriced.unknownRevenue).toEqual(['Voice minutes: no price for additional usage']);
    expect(unpriced.status).toBe('incomplete_cost_data');
  });

  it('counts an add-on’s allowance once and its price once', () => {
    const merged = mergeQuotas([quota(), quota({ id: 'addon', includedQuantity: 1_000, provenance: 'Add-on · Calling pack' })]);
    expect(merged).toHaveLength(1);
    expect(merged[0].includedQuantity).toBe(1_500);
    const result = calculatePackageEconomics(context({ quotas: merged, addonRevenueMinor: 5_000 }), 'max_allowance', 49_900);
    expect(result.recurringRevenueMinor).toBe(54_900);
    expect(result.totalKnownCogsMinor).toBe(22_500); // 1,500 min × CAD 0.15
  });

  it('combines hard limits as the database does: summed only when every contribution states one', () => {
    expect(mergeQuotas([quota({ hardLimit: 600 }), quota({ hardLimit: 400 })])[0].hardLimit).toBe(1_000);
    expect(mergeQuotas([quota({ hardLimit: 600 }), quota({ hardLimit: null })])[0].hardLimit).toBeNull();
    expect(mergeQuotas([quota({ hardLimit: null }), quota({ hardLimit: 600 })])[0].hardLimit).toBeNull();
  });

  it('reads an annual price as its monthly equivalent, keeping the contract and when the cash arrives', () => {
    const annual = calculatePackageEconomics(context({ priceBasis: 'year', priceBases: ['month', 'year'] }), 'expected', 120_000);
    expect(annual.candidateAmountMinor).toBe(120_000);
    expect(annual.priceBasis).toBe('year');
    expect(annual.billing).toMatchObject({ contractedMinor: 120_000, monthlyEquivalentMinor: 10_000, annualEquivalentMinor: 120_000, roundingResidualMinor: 0 });
    expect(annual.billing!.firstYearCashMinor.slice(0, 2)).toEqual([120_000, 0]);
    expect(annual.recurringRevenueMinor).toBe(10_000);
    const monthly = calculatePackageEconomics(context(), 'expected', 10_000);
    expect(monthly.recurringRevenueMinor).toBe(annual.recurringRevenueMinor);
    expect(monthly.grossContributionMinor).toBe(annual.grossContributionMinor);
    expect(monthly.billing!.firstYearCashMinor).toEqual(Array(12).fill(10_000));
  });

  it('keeps an uneven annual price reconcilable and a one-time fee out of monthly revenue', () => {
    const uneven = calculatePackageEconomics(context({ priceBasis: 'year', oneTimeFeeMinor: 120_000 }), 'expected', 100_001);
    expect(uneven.billing).toMatchObject({ monthlyEquivalentMinor: 8_333, roundingResidualMinor: 5 });
    expect(uneven.recurringRevenueMinor).toBe(8_333);
    expect(uneven.oneTimeFeeMinor).toBe(120_000);
    expect(uneven.totalRevenueMinor).toBe(8_333);
  });

  it('names the missing basis rather than putting the other interval’s price in', () => {
    const missing = calculatePackageEconomics(context({ priceBasis: 'year', basePriceMinor: null }), 'expected');
    expect(missing.unknownRevenue).toEqual(['Annual price: none recorded']);
    expect(missing.billing).toBeNull();
    expect(missing.status).toBe('incomplete_cost_data');
  });

  it('records when the rates were read, so a draft is recalculated, not replayed', () => {
    expect(calculatePackageEconomics(context(), 'expected').calculatedAt).toBe(AT);
  });
});

describe('typed amounts and quantities (6.3)', () => {
  it('refuses a malformed price instead of reading it as zero or dropping part of it', () => {
    expect(() => parseMonthlyPrice('299,', 'CAD')).toThrow('Enter a valid amount.');
    expect(() => parseMonthlyPrice('299,abc,499', 'CAD')).toThrow('Enter a valid amount.');
    expect(() => parseMonthlyPrice('', 'CAD')).toThrow('Enter a price.');
    expect(() => parseMonthlyPrice('-5', 'CAD')).toThrow('A price cannot be negative.');
    expect(() => parseMonthlyPrice('1.001', 'CAD')).toThrow('Use at most 2 decimal places for CAD.');
    expect(() => parseMonthlyPrice('99999999999999999', 'CAD')).toThrow('Amount is too large.');
    expect(() => parseMonthlyPrice('10', 'XYZ')).toThrow('Choose a supported currency.');
  });

  it('keeps an explicit zero, and the currency’s own precision', () => {
    expect(parseMonthlyPrice('0', 'CAD')).toBe(0);
    expect(parseMonthlyPrice('299.5', 'CAD')).toBe(29_950);
    expect(parseMonthlyPrice('500', 'JPY')).toBe(500);
    expect(() => parseMonthlyPrice('500.5', 'JPY')).toThrow('Use at most 0 decimal places for JPY.');
  });

  it('reads each candidate price field on its own and names the one it refuses', () => {
    const fields = (values: string[]) => values.map((value, index) => ({ name: `candidatePrice:${index}`, value }));
    expect(parseCandidatePrices(fields(['499', '', '0', '899.00']), 'CAD')).toEqual({ pricesMinor: [49_900, 0, 89_900], errors: {} });
    expect(parseCandidatePrices(fields(['499', '299,']), 'CAD')).toEqual({ pricesMinor: [49_900], errors: { 'candidatePrice:1': 'Enter a valid amount.' } });
    expect(parseCandidatePrices(fields(['', '']), 'CAD').errors).toEqual({ 'candidatePrice:0': 'Enter at least one candidate monthly price.' });
    expect(parseCandidatePrices(fields(['499']), 'cad?').errors).toEqual({ currency: 'Choose a supported currency.' });
    expect(Object.keys(parseCandidatePrices(fields(Array.from({ length: 13 }, () => '1')), 'CAD').errors)).toHaveLength(1);
  });

  it('keeps a blank quantity unknown and refuses negative, malformed and fractional counts', () => {
    expect(parseQuantity('')).toBeUndefined();
    expect(parseQuantity('0')).toBe(0);
    expect(parseQuantity('350.5')).toBe(350.5);
    expect(() => parseQuantity('-1')).toThrow('Enter a quantity of 0 or more.');
    expect(() => parseQuantity('1e9')).toThrow('Enter a quantity of 0 or more.');
    expect(() => parseCount('2.5')).toThrow('Enter a whole number.');
    expect(parseCustomQuantities({ voice_minutes: '400', sms_segments: 'lots', storage_bytes: '' })).toEqual({ quantities: { voice_minutes: 400 }, errors: { sms_segments: 'Enter a quantity of 0 or more.' } });
  });

  it('checks again what the server receives', () => {
    expect(checkedMinor(undefined)).toBeUndefined();
    expect(checkedMinor(null)).toBeNull();
    expect(checkedMinor(0)).toBe(0);
    expect(() => checkedMinor(-1)).toThrow();
    expect(() => checkedMinor(1.5)).toThrow();
    expect(() => checkedMinor(Number.MAX_SAFE_INTEGER + 1)).toThrow();
    expect(() => checkedQuantities({ voice_minutes: Number.NaN })).toThrow();
    expect(() => checkedQuantities([1])).toThrow();
    expect(checkedQuantities({ voice_minutes: 10 })).toEqual({ voice_minutes: 10 });
    expect(scenarioCurrency(' cad ')).toBe('CAD');
    expect(scenarioCurrency('ZZZ')).toBeNull();
  });
});

describe('one reading of every cost (2.1.5.1)', () => {
  // The CA$1,999 monthly fixture: 6,000 included minutes at CA$0.018 and 200 GB of storage at CA$0.05 a GB-month.
  const GB = 1_000_000_000;
  const minutes = quota({ includedQuantity: 6_000 });
  const disk = storage({ includedQuantity: 200 * GB });
  const callRate = voiceRate({ unit_amount_micros: 1_800_000 });
  const diskRate = { providerKey: 'cloud', driverBasis: 'byte_days', microsPerUnit: 500 * CENTS / (100 * GB * 30), currency: 'CAD' };
  const fixture = (over: Partial<CalculationContext> = {}) => context({
    basePriceMinor: 199_900, candidatePricesMinor: [199_900], quotas: [minutes, disk], providerRates: [callRate], infrastructureRates: [diskRate], ...over,
  });
  const PROFILES = ['low', 'expected', 'heavy', 'max_allowance'] as const;

  it('states complete direct costs of CA$29.50, CA$59.00, CA$94.40 and CA$118.00, and contribution from them', () => {
    const results = PROFILES.map((profile) => calculatePackageEconomics(fixture(), profile));
    expect(results.map((result) => result.directCosts)).toEqual([2_950, 5_900, 9_440, 11_800].map((amountMinor) => ({ state: 'complete', amountMinor })));
    expect(results[1].grossContributionMinor).toBe(194_000);
    expect(results[3].grossContributionMinor).toBe(188_100);
    expect(results[1].revenue).toEqual({ state: 'complete', amountMinor: 199_900 });
    expect(results[1].meters.map((meter) => meter.cost)).toEqual([{ state: 'complete', amountMinor: 5_400 }, { state: 'complete', amountMinor: 500 }]);
  });

  it('keeps a known subtotal apart from the cost when the storage rate is missing, and names what is missing', () => {
    const result = calculatePackageEconomics(fixture({ infrastructureRates: [] }), 'expected');
    expect(result.directCosts).toEqual({ state: 'partial', knownMinor: 5_400, missing: [{ kind: 'infrastructure_rate', allowance: 'Storage', text: 'Storage: no recorded infrastructure rate' }] });
    expect(result.meters.map((meter) => meter.cost.state)).toEqual(['complete', 'unknown']);
    expect(result.grossContributionMinor).toBeNull();
    expect(result.grossMargin).toBeNull();
    expect(result.status).toBe('incomplete_cost_data');
    // Revenue is still usable.
    expect(result.revenue).toEqual({ state: 'complete', amountMinor: 199_900 });
  });

  it('is unknown, never zero, when both required rates are missing', () => {
    const result = calculatePackageEconomics(fixture({ providerRates: [], infrastructureRates: [] }), 'expected');
    expect(result.directCosts.state).toBe('unknown');
    expect(result.missingCosts.map((item) => item.kind)).toEqual(['supplier_rate', 'infrastructure_rate']);
    expect(result.meters.map((meter) => meter.cost.state)).toEqual(['unknown', 'unknown']);
    expect(result.grossContributionMinor).toBeNull();
  });

  it('reads explicitly zero rates as a confirmed zero, with contribution and margin stated', () => {
    const result = calculatePackageEconomics(fixture({ providerRates: [voiceRate({ unit_amount_micros: 0 })], infrastructureRates: [{ ...diskRate, microsPerUnit: 0 }] }), 'max_allowance');
    expect(result.directCosts).toEqual({ state: 'zero' });
    expect(result.meters.map((meter) => meter.cost)).toEqual([{ state: 'zero' }, { state: 'zero' }]);
    expect(result.grossContributionMinor).toBe(199_900);
    expect(result.grossMargin).toBe(1);
  });

  it('names a missing exchange rate against the allowance it affects', () => {
    const result = calculatePackageEconomics(fixture({ providerRates: [voiceRate({ currency: 'USD', unit_amount_micros: 1_300_000 })] }), 'expected');
    expect(result.missingCosts).toEqual([{ kind: 'exchange_rate', allowance: 'Voice minutes', text: 'Voice minutes: no USD to CAD exchange rate' }]);
    expect(result.directCosts).toEqual({ state: 'partial', knownMinor: 500, missing: result.missingCosts });
  });

  it('keeps a missing price, a zero price and a loss apart', () => {
    const missing = calculatePackageEconomics(fixture({ basePriceMinor: null, candidatePricesMinor: [] }), 'expected');
    expect(missing.revenue).toEqual({ state: 'unknown', missing: ['Monthly price: none recorded'] });
    expect(missing.directCosts).toEqual({ state: 'complete', amountMinor: 5_900 });
    expect(missing.grossContributionMinor).toBeNull();
    const zero = calculatePackageEconomics(fixture(), 'expected', 0);
    expect(zero.revenue).toEqual({ state: 'complete', amountMinor: 0 });
    expect(zero.grossContributionMinor).toBe(-5_900);
    expect(zero.grossMargin).toBeNull();
    const loss = calculatePackageEconomics(fixture(), 'expected', 5_000);
    expect(loss.grossContributionMinor).toBe(-900);
    expect(loss.grossMargin).toBeCloseTo(-0.18);
  });

  it('reads a count no cost model covers as outside the model, not as free, and leaves the total alone', () => {
    const seats = quota({ id: 'q-seats', allowanceKey: 'seats', label: 'Seats', unit: 'user', includedQuantity: 5, period: 'none', meterId: null, allowanceType: 'recurring_resource', overageBehavior: 'not_applicable', overagePolicy: 'blocked' });
    const result = calculatePackageEconomics(fixture({ quotas: [minutes, disk, seats] }), 'expected');
    expect(result.meters.find((meter) => meter.allowanceKey === 'seats')!.cost).toEqual({ state: 'not_applicable' });
    expect(result.directCosts).toEqual({ state: 'complete', amountMinor: 5_900 });
  });

  it('reads the annual CA$19,990 as CA$1,665.83 a month, CA$0.04 left by rounding, all the cash in month 1', () => {
    const result = calculatePackageEconomics(fixture({ priceBasis: 'year', basePriceMinor: 1_999_000, candidatePricesMinor: [1_999_000] }), 'expected');
    expect(result.billing).toMatchObject({ contractedMinor: 1_999_000, monthlyEquivalentMinor: 166_583, roundingResidualMinor: 4 });
    expect(result.billing!.firstYearCashMinor).toEqual([1_999_000, ...Array(11).fill(0)]);
    expect(result.revenue).toEqual({ state: 'complete', amountMinor: 166_583 });
    expect(result.grossContributionMinor).toBe(166_583 - 5_900);
  });
});

describe('supplier cost coverage', () => {
  const meter = (id: string, unit = 'minute'): Meter => ({ id, label: id, unit, description: '', aggregation: 'sum', writer: null });
  const part = (over: Partial<CostModelComponent> = {}): CostModelComponent => ({ meterId: 'voice', key: 'pstn', providerKey: 'carrier', costMeterKey: 'outbound', quantity: 1, region: 'CA', direction: 'outbound', resourceType: null, required: true, note: '', ...over });
  const rate = (over: Partial<ProviderCostRate> = {}): ProviderCostRate => ({
    id: Math.random().toString(), providerKey: 'carrier', meterId: 'voice', currency: 'USD', unitAmountMicros: 1_400_000, effectiveFrom: PAST, approvalState: 'approved',
    source: 'test', sourceUrl: null, capturedAt: PAST, note: '', costMeterKey: 'outbound', region: null, direction: null, resourceType: null, effectiveTo: null, importedAt: PAST, ...over,
  });
  const usd = { base_currency: 'USD', quote_currency: 'CAD', rate: 1.5, effective_from: PAST, effective_to: null };
  const cover = (over: Partial<Parameters<typeof costCoverage>[0]> = {}) => costCoverage({ meters: [meter('voice')], components: [part()], rates: [rate()], fxRates: [usd], currency: 'CAD', at: AT, ...over })[0];

  it('adds every cost of a unit, by quantity, in the reporting currency', () => {
    const row = cover({ components: [part(), part({ key: 'conference', costMeterKey: 'participant', quantity: 2 })], rates: [rate(), rate({ costMeterKey: 'participant', unitAmountMicros: 180_000 })] });
    expect(row.state).toBe('complete');
    expect(row.unitCostMicros).toBeCloseTo((1_400_000 + 2 * 180_000) * 1.5);
  });

  it('never states a total while a required rate is missing, and says how many are', () => {
    const row = cover({ components: [part(), part({ key: 'client', costMeterKey: 'client' })] });
    expect(row).toMatchObject({ state: 'incomplete', missing: 1, unitCostMicros: null });
    expect(row.components.map((item) => item.state)).toEqual(['known', 'missing_rate']);
  });

  it('does not count a rate recorded under another service, a draft, an ended rate or one for another direction', () => {
    for (const unusable of [rate({ costMeterKey: 'older-name' }), rate({ approvalState: 'draft' }), rate({ effectiveTo: '2026-02-01T00:00:00.000Z' }), rate({ direction: 'inbound' })]) {
      expect(cover({ rates: [unusable] }).state).toBe('incomplete');
    }
  });

  it('agrees with the simulator on whether a rate is found', () => {
    for (const costMeterKey of ['minute', 'older-name']) {
      const simulated = calculatePackageEconomics(context({ costModels: [voiceModel], providerRates: [voiceRate({ cost_meter_key: costMeterKey })] }), 'expected');
      const covered = cover({ components: [part({ costMeterKey: 'minute', region: null, direction: null })], rates: [rate({ costMeterKey })] });
      expect(covered.missing > 0).toBe(simulated.missingCosts.some((item) => item.kind === 'supplier_rate'));
    }
  });

  it('keeps a missing exchange rate apart from a missing rate', () => {
    expect(cover({ fxRates: [] }).components[0]).toMatchObject({ state: 'missing_exchange_rate', unitCostMicros: null });
  });

  it('lists other suppliers of the same service, cheapest first, and never the current one', () => {
    const row = cover({ rates: [rate(), rate({ providerKey: 'dear', unitAmountMicros: 2_000_000 }), rate({ providerKey: 'cheap', unitAmountMicros: 900_000 }), rate({ providerKey: 'draft', approvalState: 'draft' })] });
    expect(row.components[0].alternatives.map((item) => item.providerKey)).toEqual(['cheap', 'dear']);
  });

  it('offers the suppliers that have a usable rate when none is chosen', () => {
    const row = cover({ components: [], rates: [rate({ providerKey: 'dear', unitAmountMicros: 12_833 }), rate({ providerKey: 'cheap', unitAmountMicros: 6_111 }), rate({ meterId: 'other' }), rate({ providerKey: 'draft', approvalState: 'draft' })] });
    expect(row).toMatchObject({ state: 'not_set', unitCostMicros: null });
    expect(row.options.map((item) => item.providerKey)).toEqual(['cheap', 'dear']);
  });

  it('reads tiny unit costs per batch, and names a cost by its service', () => {
    expect(coverageCost(25, meter('tokens', 'token'), 'USD')).toBe('0.25 USD / 1M tokens');
    expect(coverageCost(6_111, meter('audio', 'second'), 'USD')).toBe('0.0037 USD / minute');
    expect(coverageCost(null, meter('voice'), 'USD')).toBe('Unknown');
    expect(componentKeyFor('messaging.carrier_fee')).toBe('messaging_carrier_fee');
  });
});
