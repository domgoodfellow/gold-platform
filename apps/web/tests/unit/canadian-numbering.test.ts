import { describe, expect, it } from 'vitest';
import {
  AREA_CODES,
  PROVINCES,
  REGIONS,
  areaCode,
  areaCodesFor,
  isLocalTo,
  regionsIn,
} from '@/lib/domain/communications/canadian-numbering';

const TODAY = '2026-12-08';

describe('Canadian numbering reference data', () => {
  it('covers all ten provinces and three territories, each with at least one region and one code in service', () => {
    expect(PROVINCES.map((province) => province.code).sort()).toEqual(['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT']);
    expect(PROVINCES.filter((province) => province.kind === 'territory').map((province) => province.code).sort()).toEqual(['NT', 'NU', 'YT']);
    for (const province of PROVINCES) {
      const regions = regionsIn(province.code);
      expect(regions.length, province.code).toBeGreaterThan(0);
      for (const region of regions) expect(areaCodesFor(region.id, TODAY).length, region.id).toBeGreaterThan(0);
    }
  });

  it('gives every region a code of its own, so a region search never depends on a shared overlay', () => {
    for (const region of REGIONS) {
      expect(areaCodesFor(region.id, TODAY).some((entry) => isLocalTo(entry, region.id)), region.id).toBe(true);
    }
  });

  it('lists every code once, and every code serves only known regions', () => {
    const codes = AREA_CODES.map((entry) => entry.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const entry of AREA_CODES) {
      expect(entry.code).toMatch(/^[2-9][0-9]{2}$/);
      for (const id of entry.regions) expect(REGIONS.some((region) => region.id === id), `${entry.code} → ${id}`).toBe(true);
    }
  });

  it('keeps overlays of one place together: Montréal is 514, 438 and 263', () => {
    expect(areaCodesFor('qc-montreal', TODAY).map((entry) => entry.code)).toEqual(['514', '438', '263']);
    expect(areaCodesFor('on-toronto', TODAY).map((entry) => entry.code)).toEqual(['416', '647', '437', '942']);
    expect(areaCodesFor('qc-northwest', TODAY).map((entry) => entry.code)).toEqual(['819', '873', '468']);
  });

  it('never treats a province-wide overlay as local to one region', () => {
    for (const code of ['587', '825', '368', '778', '236', '672', '257']) {
      const entry = areaCode(code)!;
      expect(entry.regions.length, code).toBeGreaterThan(1);
      for (const id of entry.regions) expect(isLocalTo(entry, id)).toBe(false);
    }
    // The region's own codes come first, the shared ones after.
    expect(areaCodesFor('ab-south', TODAY).map((entry) => entry.code)).toEqual(['403', '587', '825', '368']);
  });

  it('shares codes between provinces only where the numbering plan does', () => {
    expect(areaCode('902')!.regions).toEqual(['ns-pe']);
    expect(regionsIn('PE').map((region) => region.id)).toEqual(['ns-pe']);
    expect(regionsIn('NS').map((region) => region.id)).toEqual(['ns-pe']);
    for (const territory of ['YT', 'NT', 'NU'] as const) expect(regionsIn(territory).map((region) => region.id)).toEqual(['north']);
    expect(areaCodesFor('north', TODAY).map((entry) => entry.code)).toEqual(['867']);
  });

  it('offers an announced code only from the day it enters service', () => {
    expect(areaCodesFor('qc-eastern', TODAY).map((entry) => entry.code)).toEqual(['418', '581', '367']);
    expect(areaCodesFor('qc-eastern', '2027-02-27').map((entry) => entry.code)).toEqual(['418', '581', '367', '273']);
    expect(areaCodesFor('ns-pe', TODAY).map((entry) => entry.code)).not.toContain('851');
    expect(areaCodesFor('ab-north', TODAY).map((entry) => entry.code)).not.toContain('568');
  });
});
