import { describe, expect, it } from 'vitest';
import { calculatePricingScenario, compareStrategies, emptyPricingDraft, STRATEGIES, type PricingDraft } from '@/lib/domain/pricing/planning';
import {
  compareRevisions, draftInputs, draftMatchesRevision, itemsForRevision, minorToText, pointsText, revisionDraft, revisionMoney, reviewedFigures,
  type PricingScenarioRevision, type ScenarioInputs,
} from '@/lib/domain/pricing/scenarios';
import { CALCULATION_CASES, caseDraft } from '@/tests/support/pricing-calculation-fixtures';

/**
 * Saved pricing scenarios, without a database: an editor draft becomes the inputs a revision stores
 * and back without drift, an incomplete draft is never saved as zeros, the shared calculation cases
 * give their stated figures, and a comparison states every change against the first revision while
 * refusing to mix currencies or priced units. The same cases run against the database's calculation
 * in tests/integration/database/pricing-scenarios.test.ts.
 */

function draft(laborHours: string, overrides: Partial<PricingDraft['scenario']> = {}): PricingDraft {
  const base = emptyPricingDraft('CAD');
  return {
    ...base,
    scenario: {
      ...base.scenario,
      laborQuantity: laborHours,
      laborRate: { amount: '100', currency: 'CAD' },
      materials: { amount: '0', currency: 'CAD' },
      supplier: { amount: '0', currency: 'CAD' },
      other: { amount: '250', currency: 'CAD' },
      zeroCostNote: 'Remote setup: no materials or suppliers.',
      ...overrides,
    },
    margins: { conservative: '30', balanced: '50', premium: '65' },
    selected: 'balanced',
  };
}

/** A revision as the database would store it, its results taken from the editor's own calculation. */
function revision(input: PricingDraft, number: number, extra: Partial<PricingScenarioRevision> = {}): PricingScenarioRevision {
  const parsed = draftInputs(input);
  if (!parsed.ok) throw new Error(parsed.reason);
  const results = compareStrategies(input.scenario, STRATEGIES.map((strategy) => input.margins[strategy.key]));
  const strategies = Object.fromEntries(STRATEGIES.map((strategy, index) => {
    const result = results[index].result;
    return [strategy.key, { marginBp: parsed.inputs.marginsBp[strategy.key], priceMinor: result.suggestedPriceMinor!, profitMinor: result.estimatedProfitMinor!, marginPercent: result.estimatedMarginPercent, catalogDifferenceMinor: null }];
  })) as PricingScenarioRevision['results']['strategies'];
  return {
    ...(parsed.inputs as ScenarioInputs),
    scenarioId: '00000000-0000-4000-8000-000000000001', revision: number, scenarioName: 'Receptionist setup', decisionNote: null, pricedUnit: 'setup', currencyDigits: 2, catalog: null, fx: null, rationale: null,
    results: { laborMinor: results[0].result.costPartsMinor!.labor, costMinor: results[0].result.estimatedCostMinor!, strategies },
    calculationVersion: 1, restoredFrom: null, createdBy: 'someone', createdAt: '2026-12-22T12:00:00Z',
    ...extra,
  };
}

describe('a draft as the inputs a revision stores', () => {
  it('reads the cost model in minor units, hours in thousandths and margins in basis points', () => {
    const parsed = draftInputs(draft('10'));
    expect(parsed).toEqual({ ok: true, inputs: {
      currency: 'CAD', laborHoursMilli: 10_000, laborRateMinor: 10_000, materialsMinor: 0, supplierMinor: 0, otherMinor: 25_000,
      marginsBp: { conservative: 3000, balanced: 5000, premium: 6500 }, selected: 'balanced', zeroCostNote: 'Remote setup: no materials or suppliers.',
    } });
  });

  it('is not saveable while a cost, a target or a zero-cost explanation is missing', () => {
    expect(draftInputs(draft('10', { other: { amount: '', currency: 'CAD' } }))).toEqual({ ok: false, reason: 'Enter every cost, or a documented zero, before saving.' });
    expect(draftInputs({ ...draft('10'), margins: { conservative: '30', balanced: '', premium: '65' } })).toEqual({ ok: false, reason: 'Enter all three target margins before saving.' });
    expect(draftInputs(draft('10', { zeroCostNote: '  ' }))).toEqual({ ok: false, reason: 'Explain each zero-cost assumption before saving.' });
    expect(draftInputs(draft('', {}))).toEqual({ ok: false, reason: 'Enter labor hours before saving.' });
    expect(draftInputs({ ...draft('10'), scenario: { ...draft('10').scenario, currency: '' } })).toEqual({ ok: false, reason: 'Choose a currency before saving.' });
  });

  it('turns a saved revision back into the same draft, so the saved state is honest', () => {
    const saved = revision(draft('12.5', { laborRate: { amount: '99.95', currency: 'CAD' } }), 1);
    const reopened = revisionDraft(saved);
    expect(reopened.scenario.laborQuantity).toBe('12.5');
    expect(reopened.scenario.laborRate.amount).toBe('99.95');
    expect(reopened.margins).toEqual({ conservative: '30', balanced: '50', premium: '65' });
    expect(draftMatchesRevision(reopened, saved)).toBe(true);
    expect(draftMatchesRevision({ ...reopened, selected: 'premium' }, saved)).toBe(false);
    // Typing the same amount another way is still the same input.
    expect(draftMatchesRevision({ ...reopened, scenario: { ...reopened.scenario, laborQuantity: '12.500' } }, saved)).toBe(true);
  });

  it('writes minor units back without trailing zeros', () => {
    expect(minorToText(125_000, 2)).toBe('1250');
    expect(minorToText(12_550, 2)).toBe('125.5');
    expect(minorToText(5, 2)).toBe('0.05');
    expect(minorToText(1_500, 0)).toBe('1500');
    expect(minorToText(12_500, 3)).toBe('12.5');
  });
});

describe('the shared calculation cases, through the editor\'s calculation', () => {
  for (const entry of CALCULATION_CASES) {
    it(entry.name, () => {
      const draft = caseDraft(entry);
      const catalog = entry.catalog ? { currency: entry.catalog.currency, unitAmountMinor: entry.catalog.amountMinor } : undefined;
      const results = compareStrategies(draft.scenario, entry.margins, catalog).map(({ result }) => result);
      const parsed = draftInputs(draft);
      const reviewed = reviewedFigures(draft, catalog);
      if ('refused' in entry.expected) {
        const refused = entry.expected.refused;
        if (refused === 'price_range') {
          expect(parsed.ok).toBe(true);
          expect(results.some((result) => result.suggestedPriceMinor === null)).toBe(true);
          expect(reviewed).toBeNull();
        } else if (refused === 'cost_range') {
          expect(results[0].estimatedCostMinor).toBeNull();
          expect(results[0].errors.other).toBe('Total estimated cost exceeds the supported range.');
          expect(reviewed).toBeNull();
        } else {
          expect(parsed.ok).toBe(false);
          expect(reviewed === null || refused === 'zero_note').toBe(true);
          if (refused === 'zero_note') expect(parsed).toEqual({ ok: false, reason: 'Explain each zero-cost assumption before saving.' });
          if (refused === 'margin') expect(parsed).toEqual({ ok: false, reason: 'Enter all three target margins before saving.' });
          if (refused === 'incomplete') expect(parsed).toEqual({ ok: false, reason: 'Enter every cost, or a documented zero, before saving.' });
        }
        return;
      }
      const want = entry.expected;
      expect(parsed.ok).toBe(true);
      expect(results.map((result) => result.costPartsMinor?.labor)).toEqual([want.laborMinor, want.laborMinor, want.laborMinor]);
      expect(results.map((result) => result.estimatedCostMinor)).toEqual([want.costMinor, want.costMinor, want.costMinor]);
      expect(results.map((result) => result.suggestedPriceMinor)).toEqual(want.pricesMinor);
      expect(results.map((result) => result.estimatedProfitMinor)).toEqual(want.pricesMinor.map((price) => price - want.costMinor));
      expect(results.map((result) => result.estimatedMarginPercent)).toEqual(want.marginPercents);
      if (want.catalogDifferences) expect(results.map((result) => result.catalogDifferenceMinor)).toEqual(want.catalogDifferences);
      // What a save is checked against is exactly what the editor shows.
      expect(reviewed).toEqual({
        cost_minor: want.costMinor,
        strategies: Object.fromEntries(STRATEGIES.map((strategy, index) => [strategy.key, { price_minor: want.pricesMinor[index], catalog_difference_minor: want.catalogDifferences?.[index] ?? null }])),
      });
    });
  }

  it('changes no figure when only the chosen strategy changes', () => {
    const entry = CALCULATION_CASES[0];
    const balanced = caseDraft(entry);
    const premium = { ...balanced, selected: 'premium' as const };
    expect(reviewedFigures(premium)).toEqual(reviewedFigures(balanced));
    expect(calculatePricingScenario({ ...premium.scenario, targetMargin: entry.margins[2] }).suggestedPriceMinor).toBe(357_143);
  });
});

describe('a revision read as it was saved', () => {
  it('formats with the decimal places it was saved with', () => {
    expect(revisionMoney(125_000, 'CAD', 2)).toBe('CA$1,250.00');
    expect(revisionMoney(9_334, 'JPY', 0)).toBe('JP¥9,334');
    expect(revisionMoney(21_119, 'BHD', 3)).toBe('BHD\u00a021.119');
  });

  it('compares with its catalog item as saved, never as the catalog reads now', () => {
    const items = [
      { id: 'setup', name: 'Receptionist setup (new name)', unit: 'setup', unitAmountMinor: 270_000, currency: 'CAD', createdAt: '' },
      { id: 'visit', name: 'Visit', unit: 'visit', unitAmountMinor: 14_500, currency: 'CAD', createdAt: '' },
    ];
    const saved = { catalog: { itemId: 'setup', name: 'Receptionist setup', unit: 'setup', amountMinor: 250_000, currency: 'CAD', readAt: '2026-12-01T00:00:00Z' } };
    expect(itemsForRevision(items, saved).find((item) => item.id === 'setup')).toMatchObject({ name: 'Receptionist setup', unitAmountMinor: 250_000 });
    expect(itemsForRevision(items, saved).find((item) => item.id === 'visit')).toEqual(items[1]);
    // Gone from the catalog, or no longer sold: still compared as saved.
    expect(itemsForRevision([items[1]], saved).map((item) => item.id)).toEqual(['visit', 'setup']);
    expect(itemsForRevision(items, null)).toBe(items);
  });

  it('reopens with its stored decimal places', () => {
    const jpy = CALCULATION_CASES.find((entry) => entry.currency === 'JPY')!;
    const saved = revision(caseDraft(jpy), 1, { currencyDigits: 0 });
    expect(revisionDraft(saved).scenario.laborRate.amount).toBe('3333');
    expect(draftMatchesRevision(revisionDraft(saved), saved)).toBe(true);
  });
});

describe('comparing revisions', () => {
  it('states the acceptance example: 10 h against 12 h at Balanced', () => {
    const first = revision(draft('10'), 1);
    const second = revision(draft('12'), 2);
    expect(first.results.costMinor).toBe(125_000);
    expect(second.results.strategies.balanced).toMatchObject({ priceMinor: 290_000, profitMinor: 145_000 });

    const comparison = compareRevisions([{ label: 'Revision 1', revision: first }, { label: 'Revision 2', revision: second }]);
    if (!comparison.comparable) throw new Error(comparison.reason);
    const row = (key: string) => comparison.figures.find((entry) => entry.key === key)!;
    expect(row('cost').values).toEqual(['CA$1,250.00', 'CA$1,450.00']);
    expect(row('cost').changes).toEqual([null, '+CA$200.00']);
    expect(row('price').changes).toEqual([null, '+CA$400.00']);
    expect(row('profit').changes).toEqual([null, '+CA$200.00']);
    expect(row('margin').values).toEqual(['50%', '50%']);
    expect(row('margin').changes).toEqual([null, '0 pp']);
    expect(comparison.inputs.map((entry) => [entry.label, entry.values])).toEqual([['Labor hours', ['10 h', '12 h']]]);
  });

  it('states three revisions against the first, a margin change in percentage points', () => {
    const premium = { ...draft('10'), selected: 'premium' as const };
    const comparison = compareRevisions([
      { label: 'A', revision: revision(draft('10'), 1) },
      { label: 'B', revision: revision(draft('12'), 2) },
      { label: 'C', revision: revision(premium, 3) },
    ]);
    if (!comparison.comparable) throw new Error(comparison.reason);
    expect(comparison.figures.find((entry) => entry.key === 'margin')!.changes).toEqual([null, '0 pp', '+15 pp']);
    expect(comparison.figures.find((entry) => entry.key === 'strategy')!.values).toEqual(['Balanced · 50% target', 'Balanced · 50% target', 'Premium · 65% target']);
  });

  it('never compares different currencies or priced units, and needs two or three', () => {
    const cad = revision(draft('10'), 1);
    const usd = { ...cad, currency: 'USD', revision: 2 };
    const visit = { ...cad, pricedUnit: 'visit', revision: 2 };
    expect(compareRevisions([{ label: 'a', revision: cad }, { label: 'b', revision: usd }])).toEqual({ comparable: false, reason: 'These revisions are in different currencies, so their figures are not compared.' });
    expect(compareRevisions([{ label: 'a', revision: cad }, { label: 'b', revision: visit }])).toEqual({ comparable: false, reason: 'These revisions price different units, so their figures are not compared.' });
    expect(compareRevisions([{ label: 'a', revision: cad }]).comparable).toBe(false);
    expect(compareRevisions([{ label: 'a', revision: cad }, { label: 'b', revision: cad }, { label: 'c', revision: cad }, { label: 'd', revision: cad }]).comparable).toBe(false);
  });

  it('writes percentage points with a sign, and nothing when a margin is not defined', () => {
    expect(pointsText(50, 50)).toBe('0 pp');
    expect(pointsText(50, 52.5)).toBe('+2.5 pp');
    expect(pointsText(65, 50)).toBe('−15 pp');
    expect(pointsText(null, 50)).toBeNull();
  });
});
