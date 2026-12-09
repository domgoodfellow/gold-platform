import { describe, expect, it } from 'vitest';
import type { AvailableNumber } from '@/lib/adapters/telephony';
import { PROVINCES, regionsIn } from '@/lib/domain/communications/canadian-numbering';
import {
  alternativesFrom,
  areaCodeOf,
  criteriaFromParams,
  criteriaProblems,
  criteriaToParams,
  planSearch,
  type AcquisitionCriteria,
} from '@/lib/domain/providers/number-search';

const TODAY = '2026-12-08';
const criteria = (params: Record<string, string>): AcquisitionCriteria => criteriaFromParams({ country: 'CA', type: 'local', ...params });
const codes = (steps: { areaCode: string | null }[]) => steps.map((step) => step.areaCode);

describe('planning an inventory search by place', () => {
  it('searches the preferred code first, then only the same region’s own overlays', () => {
    const plan = planSearch(criteria({ province: 'QC', region: 'qc-montreal', code: '514' }), TODAY);
    expect(codes(plan.first)).toEqual(['514']);
    expect(codes(plan.equivalents)).toEqual(['438', '263']);
    expect(plan.broader?.query).toMatchObject({ region: 'QC', areaCode: undefined });
  });

  it('searches every code of a region at once when none is preferred', () => {
    expect(codes(planSearch(criteria({ province: 'ON', region: 'on-toronto' }), TODAY).first)).toEqual(['416', '647', '437', '942']);
  });

  it('leaves a province-wide overlay to the operator', () => {
    expect(codes(planSearch(criteria({ province: 'BC', region: 'bc-vancouver' }), TODAY).first)).toEqual(['604']);
    const preferred = planSearch(criteria({ province: 'AB', region: 'ab-south', code: '403' }), TODAY);
    expect(codes(preferred.equivalents)).toEqual([]);
  });

  it('carries the place and every requirement on every search, and never drops voice', () => {
    const plan = planSearch(criteria({ province: 'QC', region: 'qc-montreal', code: '514', digits: '55', sms: '1' }), TODAY);
    for (const step of [...plan.first, ...plan.equivalents]) {
      expect(step.query).toMatchObject({ country: 'CA', numberType: 'local', region: 'QC', contains: '55', voice: true, sms: true });
    }
    // The broader search keeps the requirements and drops only the finer place.
    expect(plan.broader!.query).toMatchObject({ region: 'QC', areaCode: undefined, contains: '55', voice: true, sms: true });
  });

  it('plans a search in every province and territory, and in every region', () => {
    for (const province of PROVINCES) {
      const whole = planSearch(criteria({ province: province.code }), TODAY);
      expect(whole.first).toHaveLength(1);
      expect(whole.first[0].query.region).toBe(province.code);
      for (const region of regionsIn(province.code)) {
        const plan = planSearch(criteria({ province: province.code, region: region.id }), TODAY);
        expect(plan.first.length, `${province.code}/${region.id}`).toBeGreaterThan(0);
        expect(plan.first.every((step) => step.query.region === province.code)).toBe(true);
      }
    }
  });

  it('finds a mobile number by place too, because mobile numbers share the same area codes', () => {
    const plan = planSearch(criteria({ type: 'mobile', province: 'QC', region: 'qc-montreal', code: '514' }), TODAY);
    expect(codes(plan.first)).toEqual(['514']);
    expect(codes(plan.equivalents)).toEqual(['438', '263']);
    expect(plan.first[0].query).toMatchObject({ numberType: 'mobile', region: 'QC' });
    expect(criteriaProblems(criteria({ type: 'mobile', province: 'QC', region: 'qc-montreal', code: '416' }), TODAY)[0].field).toBe('areaCode');
  });

  it('keeps one search for toll-free numbers and other countries, with no place in it', () => {
    const tollFree = planSearch(criteria({ type: 'toll_free', province: 'QC', code: '888' }), TODAY);
    expect(tollFree.first).toHaveLength(1);
    expect(tollFree.first[0].query).toMatchObject({ numberType: 'toll_free', areaCode: '888', region: undefined });
    expect(tollFree.broader).toBeNull();
    const britain = planSearch(criteriaFromParams({ country: 'GB', type: 'local', digits: '20', code: '416' }), TODAY);
    expect(britain.first[0].query).toMatchObject({ country: 'GB', areaCode: undefined, contains: '20' });
  });

  it('refuses a code that does not serve the chosen place, or is not yet in service', () => {
    expect(criteriaProblems(criteria({ province: 'QC', region: 'qc-montreal', code: '416' }), TODAY)).toEqual([{ field: 'areaCode', message: '416 does not serve Metro Montréal.' }]);
    expect(criteriaProblems(criteria({ province: 'QC', region: 'qc-eastern', code: '273' }), TODAY)).toEqual([{ field: 'areaCode', message: '273 is not in service until 2027-02-27.' }]);
    expect(criteriaProblems(criteria({ province: 'ON', region: 'qc-montreal' }), TODAY)[0].field).toBe('region');
    expect(criteriaProblems(criteria({ digits: '5' }), TODAY)[0].field).toBe('contains');
    expect(criteriaProblems(criteria({ near: '5145550100' }), TODAY)[0].field).toBe('nearNumber');
    expect(criteriaProblems(criteria({ province: 'QC', region: 'qc-montreal', code: '438' }), TODAY)).toEqual([]);
  });
});

describe('criteria in the address', () => {
  it('survive the round trip exactly, so an empty answer, a refusal and a retry keep what was asked', () => {
    const asked = criteria({ province: 'QC', region: 'qc-montreal', code: '514', digits: '55', postal: 'H2X', near: '+15145550100', sms: '1' });
    expect(criteriaFromParams(Object.fromEntries(criteriaToParams(asked)))).toEqual(asked);
  });

  it('keeps a requested type the carrier may not offer, so the page can say so instead of switching it', () => {
    expect(criteriaFromParams({ type: 'mobile' }).numberType).toBe('mobile');
    expect(criteriaFromParams({ type: 'premium' }).numberType).toBe('local');
  });

  it('drops a province that does not exist rather than guessing one', () => {
    expect(criteriaFromParams({ province: 'XX' }).province).toBeNull();
    expect(criteriaFromParams({ province: 'qc' }).province).toBe('QC');
  });
});

describe('alternatives from a broader search', () => {
  const number = (e164: string, locality: string): AvailableNumber => ({
    e164, friendlyName: null, locality, region: 'QC', rateCenter: null, postalCode: null, addressRequirements: 'none', capabilities: { voice: true, sms: true, mms: false },
  });

  it('groups by area code, leaves out codes already searched, and makes each one a search of its own place', () => {
    const asked = criteria({ province: 'QC', region: 'qc-montreal', code: '514', digits: '55' });
    const alternatives = alternativesFrom(asked, [number('+15145550100', 'Montreal'), number('+14505550101', 'Laval'), number('+14505550102', 'Longueuil'), number('+18195550103', 'Gatineau')], ['514', '438', '263']);
    expect(alternatives.map((row) => [row.areaCode, row.found, row.places])).toEqual([['450', 2, ['Laval', 'Longueuil']], ['819', 1, ['Gatineau']]]);
    expect(alternatives[0].criteria).toMatchObject({ province: 'QC', region: 'qc-suburban', areaCode: '450', contains: '55', postalCode: null });
    expect(alternatives[0].serves).toEqual(['Suburban Montréal']);
  });

  it('reads the area code of a North American number only', () => {
    expect(areaCodeOf('+15145550100')).toBe('514');
    expect(areaCodeOf('+442071234567')).toBeNull();
  });
});
