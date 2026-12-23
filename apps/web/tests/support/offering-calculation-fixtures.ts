import type { OfferingComponent, OfferingResults } from '@/lib/domain/pricing/offerings';

/**
 * One set of offering calculation cases, run against both implementations: the editor's
 * `calculateOffering` (TypeScript, tests/unit/pricing-offerings.test.ts) and the database's
 * `app.pricing_offering_results` (tests/integration/database/pricing-offerings.test.ts). Each case's
 * figures are worked out by hand, independently of both, so a change to either calculation that
 * moves a figure fails both suites: a saved revision must reproduce what the editor showed.
 */

/** A component with nothing priced and no cost; each case states only what it sets. */
export function part(key: string, name: string, fields: Partial<OfferingComponent> = {}): OfferingComponent {
  return {
    key, name, source: 'custom', catalogItemId: null, inclusion: 'included', selected: true, quantity: 1,
    oneTimeMinor: null, recurringMinor: null, recurringInterval: null, usage: null,
    oneTimeCostMinor: null, monthlyCostMinor: null, usageCostMicros: null, scenario: null,
    ...fields,
  };
}
const monthly = (minor: number, cost: number | null) => ({ recurringMinor: minor, recurringInterval: 'month' as const, monthlyCostMinor: cost });

/**
 * The Digital Receptionist from the work order: US$1,500 setup, then US$149 assistant, US$49 CRM,
 * US$19 email and a US$5 SMS sender a month, with SMS segments at US$0.04 each and none included.
 * Costs are synthetic: US$400 to set up; US$30, US$10 and US$2 a month; the sender's own cost a
 * confirmed zero; US$0.015 a segment.
 */
export const RECEPTIONIST: OfferingComponent[] = [
  part('setup', 'Setup', { oneTimeMinor: 150_000, oneTimeCostMinor: 40_000 }),
  part('assistant', 'AI assistant', monthly(14_900, 3_000)),
  part('crm', 'CRM', monthly(4_900, 1_000)),
  part('email', 'Email', monthly(1_900, 200)),
  part('sms', 'SMS sender', { ...monthly(500, 0), usage: { unit: 'segment', includedUnits: 0, allowance: 'shared', rateMicros: 4_000_000, expectedUnits: 2_000 }, usageCostMicros: 1_500_000 }),
];

/** Voice, added or removed on its own: a US$3 number a month (US$1 cost) and minutes at US$0.09 (US$0.03 cost). */
export const VOICE: OfferingComponent[] = [
  part('voice-number', 'Voice number', monthly(300, 100)),
  part('voice-minutes', 'Voice minutes', { usage: { unit: 'minute', includedUnits: 0, allowance: 'shared', rateMicros: 9_000_000, expectedUnits: 500 }, usageCostMicros: 3_000_000 }),
];

type Totals = Omit<OfferingResults, 'lines'>;
export type OfferingCase = { name: string; components: OfferingComponent[]; expected: Totals; lines?: Record<string, Partial<OfferingResults['lines'][number]>> };

export const OFFERING_CASES: OfferingCase[] = [
  {
    name: 'the Digital Receptionist at 2,000 SMS segments: US$302 a month',
    components: RECEPTIONIST,
    expected: {
      oneTimeRevenueMinor: 150_000, oneTimeCostMinor: 40_000, oneTimeCostKnownMinor: 40_000, oneTimeMissingCosts: 0,
      // 14,900 + 4,900 + 1,900 + 500 in fees, 2,000 × 4¢ in usage.
      monthlyFeesMinor: 22_200, monthlyUsageMinor: 8_000, monthlyRevenueMinor: 30_200,
      // 3,000 + 1,000 + 200 + 0 + 2,000 × 1.5¢.
      monthlyCostMinor: 7_200, monthlyCostKnownMinor: 7_200, monthlyMissingCosts: 0,
      monthlyProfitMinor: 23_000, marginPercent: 76.1589,
    },
    lines: { sms: { feesMinor: 500, usageMinor: 8_000, billableUnits: 2_000, monthlyCostMinor: 3_000, missingCosts: 0 } },
  },
  {
    name: 'the Digital Receptionist with voice added',
    components: [...RECEPTIONIST, ...VOICE],
    expected: {
      oneTimeRevenueMinor: 150_000, oneTimeCostMinor: 40_000, oneTimeCostKnownMinor: 40_000, oneTimeMissingCosts: 0,
      // + 300 for the number, + 500 × 9¢ in minutes.
      monthlyFeesMinor: 22_500, monthlyUsageMinor: 12_500, monthlyRevenueMinor: 35_000,
      // + 100, + 500 × 3¢.
      monthlyCostMinor: 8_800, monthlyCostKnownMinor: 8_800, monthlyMissingCosts: 0,
      monthlyProfitMinor: 26_200, marginPercent: 74.8571,
    },
  },
  {
    name: 'only the voice number: one channel needs no other',
    components: [VOICE[0]],
    expected: {
      oneTimeRevenueMinor: 0, oneTimeCostMinor: 0, oneTimeCostKnownMinor: 0, oneTimeMissingCosts: 0,
      monthlyFeesMinor: 300, monthlyUsageMinor: 0, monthlyRevenueMinor: 300,
      monthlyCostMinor: 100, monthlyCostKnownMinor: 100, monthlyMissingCosts: 0, monthlyProfitMinor: 200, marginPercent: 66.6666,
    },
  },
  {
    name: 'annual prices become a monthly equivalent, rounded half up once per component',
    components: [
      part('licence', 'Licence', { recurringMinor: 18, recurringInterval: 'year', monthlyCostMinor: 0 }),
      part('seats', 'Seats', { quantity: 7, recurringMinor: 1_000, recurringInterval: 'year', monthlyCostMinor: 0 }),
    ],
    // 18 ÷ 12 = 1.5 → 2; 7 × 1,000 ÷ 12 = 583.33 → 583.
    expected: {
      oneTimeRevenueMinor: 0, oneTimeCostMinor: 0, oneTimeCostKnownMinor: 0, oneTimeMissingCosts: 0,
      monthlyFeesMinor: 585, monthlyUsageMinor: 0, monthlyRevenueMinor: 585,
      monthlyCostMinor: 0, monthlyCostKnownMinor: 0, monthlyMissingCosts: 0, monthlyProfitMinor: 585, marginPercent: 100,
    },
  },
  {
    name: 'a missing cost is unknown, never zero; a confirmed zero is known',
    components: [
      part('known', 'Known', { oneTimeMinor: 1_000, oneTimeCostMinor: 0, ...monthly(2_000, 0) }),
      part('missing', 'Missing', { oneTimeMinor: 500, ...monthly(1_000, null) }),
    ],
    expected: {
      oneTimeRevenueMinor: 1_500, oneTimeCostMinor: null, oneTimeCostKnownMinor: 0, oneTimeMissingCosts: 1,
      monthlyFeesMinor: 3_000, monthlyUsageMinor: 0, monthlyRevenueMinor: 3_000,
      monthlyCostMinor: null, monthlyCostKnownMinor: 0, monthlyMissingCosts: 1, monthlyProfitMinor: null, marginPercent: null,
    },
    lines: { known: { monthlyCostMinor: 0, missingCosts: 0 }, missing: { monthlyCostMinor: null, missingCosts: 1 } },
  },
  {
    name: 'an optional component counts only while selected',
    components: [
      part('base', 'Base', monthly(1_000, 400)),
      part('chat', 'Website chat', { inclusion: 'optional', selected: false, ...monthly(2_500, null) }),
      part('email', 'Email', { inclusion: 'optional', selected: true, ...monthly(500, 100) }),
    ],
    expected: {
      oneTimeRevenueMinor: 0, oneTimeCostMinor: 0, oneTimeCostKnownMinor: 0, oneTimeMissingCosts: 0,
      monthlyFeesMinor: 1_500, monthlyUsageMinor: 0, monthlyRevenueMinor: 1_500,
      monthlyCostMinor: 500, monthlyCostKnownMinor: 500, monthlyMissingCosts: 0, monthlyProfitMinor: 1_000, marginPercent: 66.6666,
    },
  },
  {
    name: 'included units are per component, not per quantity; usage below them bills nothing',
    components: [
      part('sms', 'SMS bundle', { quantity: 3, ...monthly(1_000, 0), usage: { unit: 'segment', includedUnits: 1_000, allowance: 'shared', rateMicros: 4_000_000, expectedUnits: 2_000 }, usageCostMicros: 0 }),
      part('chat', 'Chat', { usage: { unit: 'chat', includedUnits: 500, allowance: 'shared', rateMicros: 10_000_000, expectedUnits: 200 }, usageCostMicros: 1_000_000 }),
      // Half a cent a unit, one unit: 0.5 → 1.
      part('tiny', 'Lookups', { usage: { unit: 'lookup', includedUnits: 0, allowance: 'shared', rateMicros: 500_000, expectedUnits: 1 }, usageCostMicros: 0 }),
    ],
    expected: {
      oneTimeRevenueMinor: 0, oneTimeCostMinor: 0, oneTimeCostKnownMinor: 0, oneTimeMissingCosts: 0,
      // 3 × 1,000 in fees; (2,000 − 1,000) × 4¢ + 0 + 1.
      monthlyFeesMinor: 3_000, monthlyUsageMinor: 4_001, monthlyRevenueMinor: 7_001,
      // Chat's cost is on every expected unit: 200 × 1¢.
      monthlyCostMinor: 200, monthlyCostKnownMinor: 200, monthlyMissingCosts: 0, monthlyProfitMinor: 6_801, marginPercent: 97.1432,
    },
    lines: { sms: { billableUnits: 1_000, usageMinor: 4_000 }, chat: { billableUnits: 0, usageMinor: 0, monthlyCostMinor: 200 }, tiny: { usageMinor: 1 } },
  },
  {
    // The owner's examples: included usage per agent, shared across users, and per package.
    name: 'included usage per unit purchased, or shared across the component',
    components: [
      // 3 agents × 500 minutes = 1,500 included; 1,800 expected bills 300 at 10¢.
      part('receptionist', 'AI receptionist', { quantity: 3, ...monthly(9_900, 2_000), usage: { unit: 'minute', includedUnits: 500, allowance: 'per_unit', rateMicros: 10_000_000, expectedUnits: 1_800 }, usageCostMicros: 3_000_000 }),
      // 10 users share 2,000 minutes; 2,500 expected bills 500 at 5¢.
      part('phones', 'Business phone system', { quantity: 10, ...monthly(2_500, 500), usage: { unit: 'minute', includedUnits: 2_000, allowance: 'shared', rateMicros: 5_000_000, expectedUnits: 2_500 }, usageCostMicros: 1_000_000 }),
      // 5 packages × 1,000 segments = 5,000 included; 5,000 expected bills nothing.
      part('sms', 'SMS package', { quantity: 5, ...monthly(1_500, 0), usage: { unit: 'segment', includedUnits: 1_000, allowance: 'per_unit', rateMicros: 4_000_000, expectedUnits: 5_000 }, usageCostMicros: 1_500_000 }),
    ],
    expected: {
      oneTimeRevenueMinor: 0, oneTimeCostMinor: 0, oneTimeCostKnownMinor: 0, oneTimeMissingCosts: 0,
      // 29,700 + 25,000 + 7,500 in fees; 3,000 + 2,500 + 0 in usage.
      monthlyFeesMinor: 62_200, monthlyUsageMinor: 5_500, monthlyRevenueMinor: 67_700,
      // 6,000 + 1,800 × 3¢; 5,000 + 2,500 × 1¢; 0 + 5,000 × 1.5¢.
      monthlyCostMinor: 26_400, monthlyCostKnownMinor: 26_400, monthlyMissingCosts: 0, monthlyProfitMinor: 41_300, marginPercent: 61.0044,
    },
    lines: { receptionist: { billableUnits: 300, usageMinor: 3_000 }, phones: { billableUnits: 500, usageMinor: 2_500 }, sms: { billableUnits: 0, usageMinor: 0 } },
  },
  {
    name: 'only one-time amounts: no monthly revenue, so no margin',
    components: [part('install', 'Installation', { oneTimeMinor: 50_000, oneTimeCostMinor: 20_000 })],
    expected: {
      oneTimeRevenueMinor: 50_000, oneTimeCostMinor: 20_000, oneTimeCostKnownMinor: 20_000, oneTimeMissingCosts: 0,
      monthlyFeesMinor: 0, monthlyUsageMinor: 0, monthlyRevenueMinor: 0,
      monthlyCostMinor: 0, monthlyCostKnownMinor: 0, monthlyMissingCosts: 0, monthlyProfitMinor: 0, marginPercent: null,
    },
  },
];
