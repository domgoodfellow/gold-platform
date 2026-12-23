import { emptyPricingDraft, type PricingDraft } from '@/lib/domain/pricing/planning';

/**
 * One set of pricing calculation cases, run against both implementations: the editor's
 * `calculatePricingScenario` (TypeScript, tests/unit/pricing-scenarios.test.ts) and the database's
 * `app.pricing_scenario_results` with the save command's validation (tests/integration/database/
 * pricing-scenarios.test.ts). Each valid case states its figures, worked out independently of both;
 * each refused case states which rule refuses it. A change to either calculation that moves a figure
 * fails both suites, which is the point: a saved revision must reproduce what the editor showed.
 */

export type CalculationCase = {
  name: string;
  currency: string;
  hours: string;
  rate: string;
  materials: string;
  supplier: string;
  other: string;
  margins: [string, string, string];
  note?: string;
  catalog?: { currency: string; amountMinor: number };
  expected:
    | { laborMinor: number; costMinor: number; pricesMinor: [number, number, number]; marginPercents: [number | null, number | null, number | null]; catalogDifferences?: [number | null, number | null, number | null] }
    | { refused: 'incomplete' | 'zero_note' | 'margin' | 'price_range' | 'cost_range' };
  /**
   * For a refused case: the minor-unit inputs to send the database directly, where the editor would
   * not let the draft be saved at all.
   */
  database?: { laborHoursMilli: number | null; laborRateMinor: number | null; materialsMinor: number | null; supplierMinor: number | null; otherMinor: number | null; marginsBp: number[] };
};

const MAX = Number.MAX_SAFE_INTEGER;

export const CALCULATION_CASES: CalculationCase[] = [
  {
    name: 'the acceptance example: CA$1,250 at 30%, 50% and 65%',
    currency: 'CAD', hours: '10', rate: '100', materials: '0', supplier: '0', other: '250', margins: ['30', '50', '65'], note: 'Remote setup: no materials or suppliers.',
    catalog: { currency: 'CAD', amountMinor: 250_000 },
    expected: { laborMinor: 100_000, costMinor: 125_000, pricesMinor: [178_572, 250_000, 357_143], marginPercents: [30.0002, 50, 65], catalogDifferences: [-71_428, 0, 107_143] },
  },
  {
    name: 'fractional hours, rounded half up once',
    currency: 'CAD', hours: '1.333', rate: '87.50', materials: '12.34', supplier: '5', other: '0.01', margins: ['33.33', '45', '72.5'],
    expected: { laborMinor: 11_664, costMinor: 13_399, pricesMinor: [20_098, 24_362, 48_724], marginPercents: [33.3316, 45.0004, 72.5002] },
  },
  {
    name: 'a labor amount of exactly half a cent rounds up',
    currency: 'CAD', hours: '0.001', rate: '5', materials: '1', supplier: '1', other: '1', margins: ['0', '50', '99.99'],
    expected: { laborMinor: 1, costMinor: 301, pricesMinor: [301, 602, 3_010_000], marginPercents: [0, 50, 99.99] },
  },
  {
    name: 'a labor amount just under half a cent rounds down to a zero that needs explaining',
    currency: 'CAD', hours: '0.001', rate: '4.99', materials: '1', supplier: '1', other: '1', margins: ['30', '50', '65'], note: 'Labor rounds to nothing at this volume.',
    expected: { laborMinor: 0, costMinor: 300, pricesMinor: [429, 600, 858], marginPercents: [30.0699, 50, 65.0349] },
  },
  {
    name: 'a currency without minor units (JPY)',
    currency: 'JPY', hours: '2.5', rate: '3333', materials: '0', supplier: '1000', other: '1', margins: ['10', '20', '30'], note: 'No materials.',
    expected: { laborMinor: 8_333, costMinor: 9_334, pricesMinor: [10_372, 11_668, 13_335], marginPercents: [10.0077, 20.0034, 30.0037] },
  },
  {
    name: 'a currency with three decimal places (BHD)',
    currency: 'BHD', hours: '1.5', rate: '12.345', materials: '0.001', supplier: '2.5', other: '0.1', margins: ['25', '50', '75'],
    expected: { laborMinor: 18_518, costMinor: 21_119, pricesMinor: [28_159, 42_238, 84_476], marginPercents: [25.0008, 50, 75] },
  },
  {
    name: 'the smallest amount, priced up to a 99.99% margin',
    currency: 'CAD', hours: '0', rate: '0', materials: '0.01', supplier: '0', other: '0', margins: ['0', '50', '99.99'], note: 'Only a consumable.',
    expected: { laborMinor: 0, costMinor: 1, pricesMinor: [1, 2, 10_000], marginPercents: [0, 50, 99.99] },
  },
  {
    name: 'a price that rounds up to keep a fractional margin',
    currency: 'CAD', hours: '0', rate: '0', materials: '0.03', supplier: '0', other: '0', margins: ['33.33', '50', '66.67'], note: 'Only a consumable.',
    expected: { laborMinor: 0, costMinor: 3, pricesMinor: [5, 6, 10], marginPercents: [40, 50, 70] },
  },
  {
    name: 'the largest valid amounts',
    currency: 'CAD', hours: '1', rate: '45035996273704.95', materials: '0', supplier: '0', other: '0', margins: ['0', '25', '50'], note: 'Labor only.',
    expected: { laborMinor: 4_503_599_627_370_495, costMinor: 4_503_599_627_370_495, pricesMinor: [4_503_599_627_370_495, 6_004_799_503_160_660, 9_007_199_254_740_990], marginPercents: [0, 25, 50] },
  },
  {
    name: 'every cost a documented zero: a zero price has no margin',
    currency: 'CAD', hours: '0', rate: '0', materials: '0', supplier: '0', other: '0', margins: ['30', '50', '65'], note: 'Given away while piloting.',
    expected: { laborMinor: 0, costMinor: 0, pricesMinor: [0, 0, 0], marginPercents: [null, null, null] },
  },
  {
    name: 'an unexplained zero',
    currency: 'CAD', hours: '10', rate: '100', materials: '0', supplier: '0', other: '250', margins: ['30', '50', '65'],
    expected: { refused: 'zero_note' },
    database: { laborHoursMilli: 10_000, laborRateMinor: 10_000, materialsMinor: 0, supplierMinor: 0, otherMinor: 25_000, marginsBp: [3000, 5000, 6500] },
  },
  {
    name: 'a missing cost',
    currency: 'CAD', hours: '10', rate: '100', materials: '1', supplier: '1', other: '', margins: ['30', '50', '65'],
    expected: { refused: 'incomplete' },
    database: { laborHoursMilli: 10_000, laborRateMinor: 10_000, materialsMinor: 100, supplierMinor: 100, otherMinor: null, marginsBp: [3000, 5000, 6500] },
  },
  {
    name: 'a 100% margin',
    currency: 'CAD', hours: '10', rate: '100', materials: '1', supplier: '1', other: '1', margins: ['30', '100', '65'],
    expected: { refused: 'margin' },
    database: { laborHoursMilli: 10_000, laborRateMinor: 10_000, materialsMinor: 100, supplierMinor: 100, otherMinor: 100, marginsBp: [3000, 10_000, 6500] },
  },
  {
    name: 'a negative margin',
    currency: 'CAD', hours: '10', rate: '100', materials: '1', supplier: '1', other: '1', margins: ['-5', '50', '65'],
    expected: { refused: 'margin' },
    database: { laborHoursMilli: 10_000, laborRateMinor: 10_000, materialsMinor: 100, supplierMinor: 100, otherMinor: 100, marginsBp: [-500, 5000, 6500] },
  },
  {
    name: 'a margin with more than two decimal places',
    currency: 'CAD', hours: '10', rate: '100', materials: '1', supplier: '1', other: '1', margins: ['33.333', '50', '65'],
    expected: { refused: 'margin' },
  },
  {
    name: 'a price beyond the supported range',
    currency: 'CAD', hours: '1', rate: '45035996273704.95', materials: '0', supplier: '0', other: '0', margins: ['0', '25', '50.01'], note: 'Labor only.',
    expected: { refused: 'price_range' },
    database: { laborHoursMilli: 1_000, laborRateMinor: 4_503_599_627_370_495, materialsMinor: 0, supplierMinor: 0, otherMinor: 0, marginsBp: [0, 2500, 5001] },
  },
  {
    name: 'a total cost beyond the supported range',
    currency: 'CAD', hours: '1', rate: '90071992547409.91', materials: '0', supplier: '0', other: '0.01', margins: ['0', '25', '50'], note: 'Labor only.',
    expected: { refused: 'cost_range' },
    database: { laborHoursMilli: 1_000, laborRateMinor: MAX, materialsMinor: 0, supplierMinor: 0, otherMinor: 1, marginsBp: [0, 2500, 5000] },
  },
];

/** What the database answers for each refusal, as its message reads. */
export const DATABASE_REFUSALS: Record<'incomplete' | 'zero_note' | 'margin' | 'price_range' | 'cost_range', RegExp> = {
  incomplete: /known, non-negative amount/,
  zero_note: /Explain each zero-cost assumption/,
  margin: /target margin/,
  price_range: /Suggested price exceeds the supported range/,
  cost_range: /Total estimated cost exceeds the supported range/,
};

/** A shared calculation case as an editor draft, typed exactly as a person would. */
export function caseDraft(entry: CalculationCase): PricingDraft {
  const base = emptyPricingDraft(entry.currency);
  const money = (amount: string) => ({ amount, currency: entry.currency });
  return {
    scenario: { ...base.scenario, laborQuantity: entry.hours, laborRate: money(entry.rate), materials: money(entry.materials), supplier: money(entry.supplier), other: money(entry.other), zeroCostNote: entry.note ?? '' },
    margins: { conservative: entry.margins[0], balanced: entry.margins[1], premium: entry.margins[2] },
    selected: 'balanced',
    catalogId: '',
  };
}
