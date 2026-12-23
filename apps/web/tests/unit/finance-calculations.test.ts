import { describe, expect, it } from 'vitest';
import {
  ceilDivide, convertAtRate, divideHalfUp, grossMargin, knownFigure, marginBasisPoints, microsToMinor, normalizeBilling, parseScaled, priceForMargin,
} from '@/lib/domain/finance/calculations';
import { compareStrategies, emptyScenario, type PricingScenario } from '@/lib/domain/pricing/planning';

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

describe('monthly and annual prices read for analysis', () => {
  it('reads CAD 1,200 a year as CAD 100 a month, collected once up front', () => {
    const annual = normalizeBilling(120_000, 'year');
    expect(annual).toMatchObject({ contractedMinor: 120_000, recurring: true, monthlyEquivalentMinor: 10_000, annualEquivalentMinor: 120_000, roundingResidualMinor: 0 });
    expect(annual.firstYearCashMinor).toEqual([120_000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('collects a monthly price every month, the same total as the annual equivalent', () => {
    const monthly = normalizeBilling(10_000, 'month');
    expect(monthly).toMatchObject({ monthlyEquivalentMinor: 10_000, annualEquivalentMinor: 120_000, roundingResidualMinor: 0 });
    expect(monthly.firstYearCashMinor).toEqual(Array(12).fill(10_000));
    expect(sum(monthly.firstYearCashMinor)).toBe(sum(normalizeBilling(120_000, 'year').firstYearCashMinor));
  });

  it.each([
    [100_001, 8_333, 5],
    [100_007, 8_334, -1],
    [100_006, 8_334, -2],
    [11, 1, -1],
    [5, 0, 5],
    [0, 0, 0],
  ])('rounds %i a year to the nearest monthly cent and keeps what that leaves over', (annual, monthly, residual) => {
    const result = normalizeBilling(annual, 'year');
    expect(result.monthlyEquivalentMinor).toBe(monthly);
    expect(result.roundingResidualMinor).toBe(residual);
    expect(result.monthlyEquivalentMinor! * 12 + result.roundingResidualMinor).toBe(annual);
    expect(sum(result.firstYearCashMinor)).toBe(annual);
  });

  it('keeps a one-time fee out of recurring revenue', () => {
    expect(normalizeBilling(120_000, 'one_time')).toMatchObject({ recurring: false, monthlyEquivalentMinor: null, annualEquivalentMinor: null, contractedMinor: 120_000 });
    expect(sum(normalizeBilling(120_000, 'one_time').firstYearCashMinor)).toBe(120_000);
  });

  it.each([-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])('refuses %s as a price', (amount) => {
    expect(() => normalizeBilling(amount, 'year')).toThrow(RangeError);
  });
});

describe('shared money arithmetic', () => {
  it('rounds in the direction each use names', () => {
    expect(ceilDivide(BigInt(10), BigInt(3))).toBe(BigInt(4));
    expect(ceilDivide(BigInt(9), BigInt(3))).toBe(BigInt(3));
    expect(divideHalfUp(BigInt(5), BigInt(2))).toBe(BigInt(3));
    expect(divideHalfUp(BigInt(-5), BigInt(2))).toBe(BigInt(-3));
    expect(divideHalfUp(BigInt(4), BigInt(3))).toBe(BigInt(1));
    expect(microsToMinor(1_500_000)).toBe(2);
    expect(microsToMinor(-1_500_000)).toBe(-2);
    expect(microsToMinor(1_499_999)).toBe(1);
  });

  it('parses decimal text exactly, never past the currency’s places', () => {
    expect(parseScaled('12.5', 2)).toBe(BigInt(1250));
    expect(parseScaled('12.505', 2)).toBeNull();
    expect(parseScaled('-1', 2)).toBeNull();
    expect(parseScaled('1e3', 2)).toBeNull();
  });

  it('states margin on revenue, and none without revenue', () => {
    expect(grossMargin(1_250, 2_500)).toBe(0.5);
    expect(grossMargin(-100, 0)).toBeNull();
    expect(marginBasisPoints(0.6)).toBe(6_000);
    expect(marginBasisPoints(0.3333)).toBe(3_333);
  });

  it('prices for a margin upward so the margin survives rounding', () => {
    expect(priceForMargin(BigInt(125_000), BigInt(5_000))).toBe(BigInt(250_000));
    expect(priceForMargin(BigInt(125_000), BigInt(3_000))).toBe(BigInt(178_572));
    expect(priceForMargin(BigInt(5_900), BigInt(5_000))).toBe(BigInt(11_800));
    expect(priceForMargin(BigInt(1), BigInt(10_000))).toBeNull();
  });

  it('converts only at a recorded rate', () => {
    expect(convertAtRate(100, 1.35)).toBe(135);
    expect(convertAtRate(100, null)).toBeNull();
    expect(convertAtRate(100, 0)).toBeNull();
  });

  it('keeps a missing figure unknown rather than zero', () => {
    expect(knownFigure(null, 'estimated', 'Supplier rate')).toEqual({ state: 'unknown', reason: 'Supplier rate' });
    expect(knownFigure(0, 'recorded', 'Supplier rate')).toEqual({ state: 'known', valueMinor: 0, basis: 'recorded' });
  });
});

describe('pricing strategies compared', () => {
  // The design brief's synthetic example: CAD 800 development, 200 design, 150 suppliers, 100 other.
  const example = (): PricingScenario => ({
    ...emptyScenario('CAD'), laborQuantity: '1', laborRate: { amount: '1000', currency: 'CAD' },
    materials: { amount: '0', currency: 'CAD' }, supplier: { amount: '150', currency: 'CAD' }, other: { amount: '100', currency: 'CAD' },
    targetMargin: '50', zeroCostNote: 'No materials for a service engagement.',
  });

  it('prices CAD 1,250 of cost at 30%, 50% and 65% margin', () => {
    const rows = compareStrategies(example(), ['30', '50', '65']).map(({ marginText, result }) => [marginText, result.estimatedCostMinor, result.suggestedPriceMinor, result.estimatedProfitMinor]);
    expect(rows).toEqual([
      ['30', 125_000, 178_572, 53_572],
      ['50', 125_000, 250_000, 125_000],
      ['65', 125_000, 357_143, 232_143],
    ]);
  });

  it('agrees with the single calculation and reports each strategy’s own invalid margin', () => {
    const [valid, invalid] = compareStrategies(example(), ['50', '100']);
    expect(valid.result.estimatedMarginPercent).toBe(50);
    expect(invalid.result.errors.targetMargin).toBeTruthy();
    expect(invalid.result.estimatedCostMinor).toBe(125_000);
    expect(invalid.result.suggestedPriceMinor).toBeNull();
  });
});
