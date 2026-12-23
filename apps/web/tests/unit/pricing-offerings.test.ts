import { describe, expect, it } from 'vitest';
import {
  allowanceUnits, calculateOffering, componentDraft, draftMatchesOfferingRevision, emptyComponent, parseComponent, parseOffering, reviewedOfferingFigures, storedComponents,
  type ComponentDraft, type OfferingComponent,
} from '@/lib/domain/pricing/offerings';
import { OFFERING_CASES, part, RECEPTIONIST, VOICE } from '@/tests/support/offering-calculation-fixtures';

/**
 * Offerings (ADR-074): the shared calculation cases (tests/support/offering-calculation-fixtures.ts)
 * through the editor's calculation, the Digital Receptionist with voice added and removed on its own,
 * typed amounts read in the currency's decimal places (blank unknown, 0 a confirmed zero), a revision
 * read back into the editor exactly as saved, and the figures a save is checked against.
 */

const totals = (components: OfferingComponent[]) => {
  const rest: Partial<ReturnType<typeof calculateOffering>> = { ...calculateOffering(components) };
  delete rest.lines;
  return rest;
};

describe('the offering calculation', () => {
  it('splits the Digital Receptionist into US$1,500 one-time, US$222 recurring base and US$80 estimated usage: US$302 projected a month', () => {
    const results = calculateOffering(RECEPTIONIST);
    expect([results.oneTimeRevenueMinor, results.monthlyFeesMinor, results.monthlyUsageMinor, results.monthlyRevenueMinor]).toEqual([150_000, 22_200, 8_000, 30_200]);
  });

  it('multiplies included units by quantity only when they are per unit purchased', () => {
    const receptionist = (allowance: 'shared' | 'per_unit') => calculateOffering([part('r', 'AI receptionist', {
      quantity: 3, recurringMinor: 9_900, recurringInterval: 'month', monthlyCostMinor: 2_000,
      usage: { unit: 'minute', includedUnits: 500, allowance, rateMicros: 10_000_000, expectedUnits: 1_800 }, usageCostMicros: 3_000_000,
    })]);
    // Per agent: 1,500 included, 300 billed. Shared: 500 included, 1,300 billed. Fees and costs do not move.
    expect(receptionist('per_unit').lines[0]).toMatchObject({ billableUnits: 300, usageMinor: 3_000, monthlyCostMinor: 11_400 });
    expect(receptionist('shared').lines[0]).toMatchObject({ billableUnits: 1_300, usageMinor: 13_000, monthlyCostMinor: 11_400 });
    expect(receptionist('shared').monthlyFeesMinor).toBe(receptionist('per_unit').monthlyFeesMinor);
  });

  for (const c of OFFERING_CASES) {
    it(c.name, () => {
      const results = calculateOffering(c.components);
      expect(totals(c.components)).toEqual(c.expected);
      for (const [key, line] of Object.entries(c.lines ?? {})) expect(results.lines.find((l) => l.key === key)).toMatchObject(line);
    });
  }

  it('adds and removes voice without touching any other channel', () => {
    const base = calculateOffering(RECEPTIONIST);
    const withVoice = calculateOffering([...RECEPTIONIST, ...VOICE]);
    expect(withVoice.monthlyRevenueMinor - base.monthlyRevenueMinor).toBe(300 + 4_500);
    for (const key of ['assistant', 'crm', 'email', 'sms']) expect(withVoice.lines.find((l) => l.key === key)).toEqual(base.lines.find((l) => l.key === key));
    // Removing voice gives back exactly the offering without it; removing only the minutes keeps the number.
    expect(calculateOffering([...RECEPTIONIST, ...VOICE].filter((c) => !c.key.startsWith('voice')))).toEqual(base);
    expect(calculateOffering([...RECEPTIONIST, VOICE[0]]).monthlyRevenueMinor).toBe(30_200 + 300);
    // Email alone, without SMS or voice: no channel requires another.
    expect(calculateOffering([RECEPTIONIST[3]]).monthlyRevenueMinor).toBe(1_900);
  });

  it('bills pay-as-you-go usage from the first unit when nothing is included', () => {
    const sms = (expected: number) => calculateOffering([part('sms', 'SMS', { usage: { unit: 'segment', includedUnits: 0, allowance: 'shared', rateMicros: 4_000_000, expectedUnits: expected }, usageCostMicros: 0 })]);
    expect(sms(0).monthlyUsageMinor).toBe(0);
    expect(sms(1).monthlyUsageMinor).toBe(4);
    expect(sms(2_000).monthlyUsageMinor).toBe(8_000);
  });

  it('refuses amounts too large to calculate', () => {
    expect(() => calculateOffering([part('big', 'Big', { quantity: 1_000_000, oneTimeMinor: Number.MAX_SAFE_INTEGER, oneTimeCostMinor: 0 })])).toThrow();
  });

  it('gives the figures a save is checked against', () => {
    expect(reviewedOfferingFigures(calculateOffering(RECEPTIONIST))).toEqual({ one_time_revenue_minor: 150_000, one_time_cost_minor: 40_000, monthly_revenue_minor: 30_200, monthly_cost_minor: 7_200 });
  });
});

describe('a typed component', () => {
  const draft = (fields: Partial<ComponentDraft>): ComponentDraft => ({ ...emptyComponent('k1'), name: 'SMS sender', ...fields });

  it('reads money in the currency\'s places and usage prices in millionths of a minor unit', () => {
    const { component, errors } = parseComponent(draft({ recurring: '5', monthlyCost: '0', usage: { unit: 'segment', included: '', allowance: 'shared', rate: '0.04', expected: '2000' }, usageCost: '0.015' }), 'USD');
    expect(errors).toEqual({});
    expect(component).toMatchObject({ recurringMinor: 500, recurringInterval: 'month', monthlyCostMinor: 0, usage: { unit: 'segment', includedUnits: 0, allowance: 'shared', rateMicros: 4_000_000, expectedUnits: 2_000 }, usageCostMicros: 1_500_000 });
    expect(parseComponent(draft({ oneTime: '1500' }), 'JPY').component?.oneTimeMinor).toBe(1_500);
  });

  it('keeps blank costs unknown and 0 a confirmed zero', () => {
    expect(parseComponent(draft({ recurring: '19' }), 'USD').component?.monthlyCostMinor).toBeNull();
    expect(parseComponent(draft({ recurring: '19', monthlyCost: '0' }), 'USD').component?.monthlyCostMinor).toBe(0);
  });

  it('says which field it cannot read', () => {
    expect(parseComponent(draft({ name: ' ' , recurring: '19' }), 'USD').errors.name).toBeTruthy();
    expect(parseComponent(draft({ quantity: '0', recurring: '19' }), 'USD').errors.quantity).toBeTruthy();
    expect(parseComponent(draft({ quantity: '1.5', recurring: '19' }), 'USD').errors.quantity).toBeTruthy();
    expect(parseComponent(draft({ recurring: '19.001' }), 'USD').errors.recurring).toBeTruthy();
    expect(parseComponent(draft({ usage: { unit: 'segment', included: '0', allowance: 'shared', rate: '', expected: '10' } }), 'USD').errors.rate).toBeTruthy();
    expect(parseComponent(draft({ usage: { unit: '', included: '0', allowance: 'shared', rate: '0.04', expected: '10' } }), 'USD').errors.usageUnit).toBeTruthy();
    expect(parseComponent(draft({}), 'USD').errors.price).toBeTruthy();
  });

  it('takes its one-time cost from a referenced pricing scenario revision', () => {
    const scenario = { scenarioId: '00000000-0000-4000-8000-000000000001', revision: 3, name: 'Setup', costMinor: 40_000, use: 'cost' as const, strategy: 'balanced' as const, priceMinor: null };
    const { component } = parseComponent(draft({ oneTime: '1500', oneTimeCost: '1', scenario }), 'USD');
    expect(component).toMatchObject({ oneTimeCostMinor: 40_000, scenario });
    // The reference is what is saved; the database reads the cost itself.
    expect(storedComponents([component!])[0]).toMatchObject({ one_time_cost_minor: null, scenario: { scenario_id: scenario.scenarioId, revision: 3, use: 'cost' } });
  });

  it('keeps a selling price imported from a scenario as typed, so a later change is the person\'s own', () => {
    const scenario = { scenarioId: '00000000-0000-4000-8000-000000000001', revision: 3, name: 'Setup', costMinor: 40_000, use: 'cost_and_price' as const, strategy: 'balanced' as const, priceMinor: 150_000 };
    expect(parseComponent(draft({ oneTime: '1500.00', scenario }), 'USD').component).toMatchObject({ oneTimeMinor: 150_000, oneTimeCostMinor: 40_000 });
    const overridden = parseComponent(draft({ oneTime: '1400', scenario }), 'USD').component!;
    expect(overridden).toMatchObject({ oneTimeMinor: 140_000, scenario: { revision: 3, priceMinor: 150_000 } });
    expect(storedComponents([overridden])[0]).toMatchObject({ one_time_minor: 140_000, scenario: { revision: 3, use: 'cost_and_price' } });
  });

  it('reads the allowance basis, shared unless per unit is chosen', () => {
    const usage = { unit: 'minute', included: '500', allowance: 'per_unit' as const, rate: '0.10', expected: '1800' };
    const perUnit = parseComponent(draft({ quantity: '3', recurring: '99', monthlyCost: '20', usage, usageCost: '0.03' }), 'USD').component!;
    expect(perUnit.usage).toMatchObject({ includedUnits: 500, allowance: 'per_unit' });
    expect(allowanceUnits(perUnit)).toBe(1_500);
    expect(allowanceUnits({ ...perUnit, usage: { ...perUnit.usage!, allowance: 'shared' } })).toBe(500);
  });

  it('simulates the components that read while another is incomplete, and says the offering is incomplete', () => {
    const parsed = parseOffering({ currency: 'USD', components: [draft({ key: 'a', recurring: '19' }), draft({ key: 'b', recurring: 'x' })] });
    expect(parsed.components.map((c) => c.key)).toEqual(['a']);
    expect(Object.keys(parsed.errors)).toEqual(['b']);
    expect(parsed.complete).toBe(false);
  });
});

describe('a saved revision in the editor', () => {
  it('reads every shared case back exactly, its allowance basis and scenario use included', () => {
    for (const c of OFFERING_CASES) {
      const revision = { currency: 'USD', currencyDigits: 2, components: c.components };
      expect(draftMatchesOfferingRevision({ currency: 'USD', components: c.components.map((component) => componentDraft(component, 2)) }, revision)).toBe(true);
    }
  });

  it('reads back exactly as saved, so reopening it is not a change', () => {
    const revision = { currency: 'USD', currencyDigits: 2, components: [...RECEPTIONIST, ...VOICE] };
    const drafted = { currency: 'USD', components: revision.components.map((c) => componentDraft(c, 2)) };
    expect(drafted.components.find((c) => c.key === 'sms')).toMatchObject({ recurring: '5.00', usage: { rate: '0.04', included: '0', expected: '2000' }, usageCost: '0.015', monthlyCost: '0.00' });
    expect(parseOffering(drafted).components).toEqual(revision.components);
    expect(draftMatchesOfferingRevision(drafted, revision)).toBe(true);
    // 1500 and 1500.00 are the same amount; a different amount, selection or currency is a change.
    const setup = drafted.components[0];
    expect(draftMatchesOfferingRevision({ ...drafted, components: [{ ...setup, oneTime: '1500' }, ...drafted.components.slice(1)] }, revision)).toBe(true);
    expect(draftMatchesOfferingRevision({ ...drafted, components: [{ ...setup, oneTime: '1501' }, ...drafted.components.slice(1)] }, revision)).toBe(false);
    expect(draftMatchesOfferingRevision({ ...drafted, components: drafted.components.slice(0, -1) }, revision)).toBe(false);
    expect(draftMatchesOfferingRevision({ ...drafted, currency: 'CAD' }, revision)).toBe(false);
  });
});
