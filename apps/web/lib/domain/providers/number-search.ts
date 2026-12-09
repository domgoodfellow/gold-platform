import type { AvailableNumber, AvailableNumberQuery, NumberType } from '@/lib/adapters/telephony';
import {
  areaCode as areaCodeEntry,
  areaCodesFor,
  inService,
  isLocalTo,
  provinceByCode,
  regionById,
  type IsoDay,
  type ProvinceCode,
} from '@/lib/domain/communications/canadian-numbering';

/**
 * Turning where an operator wants a number into the inventory searches the carrier is sent.
 *
 * **Place first.** In Canada the operator names a province or territory, optionally a numbering
 * region and a city, and optionally a preferred area code and digits. The plan is pure: it reads
 * numbering reference data and decides the searches; it never asks the carrier anything.
 *
 * **Equivalent means the same place.** When the preferred area code has nothing, the region's other
 * codes are searched automatically — 438 and 263 for 514 — because a number in any of them is in the
 * same place. A code that also serves other regions (587 across all of Alberta) is searched
 * automatically only when a city pins the search to one place; otherwise it, and anything broader,
 * is offered to the operator as an alternative and never mixed into the results.
 *
 * **Requirements never relax.** Voice is always required, SMS when asked for, and every search in a
 * plan carries both. No plan widens the place on its own.
 */

/** What the operator asked for, as it travels in the page's address. */
export type AcquisitionCriteria = {
  country: string;
  numberType: NumberType;
  province: ProvinceCode | null;
  region: string | null;
  city: string | null;
  areaCode: string | null;
  contains: string | null;
  postalCode: string | null;
  nearNumber: string | null;
  sms: boolean;
};

export type SearchStep = {
  /** The area code this step searches, or null for a whole province or country. */
  areaCode: string | null;
  query: AvailableNumberQuery;
};

export type SearchPlan = {
  /** Searched first. */
  first: SearchStep[];
  /** Searched only when `first` finds nothing: the same place under its other area codes. */
  equivalents: SearchStep[];
  /** A broader search whose results are offered as alternatives, never as results. */
  broader: SearchStep | null;
};

export type CriteriaProblem = { field: keyof AcquisitionCriteria; message: string };

const DIGITS = /^[0-9]{2,10}$/;
const E164 = /^\+[1-9][0-9]{7,14}$/;

/** What is wrong with criteria before anything is searched, field by field. */
export function criteriaProblems(criteria: AcquisitionCriteria, today: IsoDay): CriteriaProblem[] {
  const problems: CriteriaProblem[] = [];
  if (!/^[A-Z]{2}$/.test(criteria.country)) problems.push({ field: 'country', message: 'Choose a country.' });
  if (criteria.contains && !DIGITS.test(criteria.contains)) problems.push({ field: 'contains', message: 'Use 2 to 10 digits.' });
  if (criteria.nearNumber && !E164.test(criteria.nearNumber)) problems.push({ field: 'nearNumber', message: 'Write it in international form, such as +15145550142.' });
  if (criteria.areaCode && !/^[0-9]{3}$/.test(criteria.areaCode)) problems.push({ field: 'areaCode', message: 'An area code is 3 digits.' });
  if (criteria.country !== 'CA') return problems;

  const region = regionById(criteria.region);
  if (criteria.region && !region) problems.push({ field: 'region', message: 'Choose a region from the list.' });
  if (region && criteria.province && !region.provinces.includes(criteria.province)) {
    problems.push({ field: 'region', message: `${region.name} is not in ${provinceByCode(criteria.province)?.name ?? criteria.province}.` });
  }
  if (criteria.areaCode && criteria.numberType === 'local') {
    const entry = areaCodeEntry(criteria.areaCode);
    if (!entry) problems.push({ field: 'areaCode', message: `${criteria.areaCode} is not a Canadian geographic area code.` });
    else if (!inService(entry, today)) problems.push({ field: 'areaCode', message: `${entry.code} is not in service until ${entry.from}.` });
    else if (region && !entry.regions.includes(region.id)) problems.push({ field: 'areaCode', message: `${entry.code} does not serve ${region.name}.` });
  }
  return problems;
}

function step(criteria: AcquisitionCriteria, areaCode: string | null, overrides: Partial<AvailableNumberQuery> = {}): SearchStep {
  const local = criteria.country === 'CA' && criteria.numberType === 'local';
  return {
    areaCode,
    query: {
      country: criteria.country,
      numberType: criteria.numberType,
      areaCode: areaCode ?? undefined,
      contains: criteria.contains ?? undefined,
      region: local ? criteria.province ?? undefined : undefined,
      locality: local ? criteria.city ?? undefined : undefined,
      postalCode: local ? criteria.postalCode ?? undefined : undefined,
      nearNumber: local ? criteria.nearNumber ?? undefined : undefined,
      voice: true,
      sms: criteria.sms,
      ...overrides,
    },
  };
}

/** The searches for valid criteria (see `criteriaProblems`). */
export function planSearch(criteria: AcquisitionCriteria, today: IsoDay): SearchPlan {
  // Toll-free numbers and other countries have no place to choose: one search, as asked.
  if (criteria.country !== 'CA' || criteria.numberType !== 'local') {
    return { first: [step(criteria, criteria.country === 'US' || criteria.country === 'CA' ? criteria.areaCode : null)], equivalents: [], broader: null };
  }

  const region = regionById(criteria.region);
  const broader = criteria.province
    ? step(criteria, null, { locality: undefined, postalCode: undefined, nearNumber: undefined })
    : null;

  if (!region) {
    // A province, or all of Canada: one search, the area code if one was named.
    return { first: [step(criteria, criteria.areaCode)], equivalents: [], broader: criteria.areaCode || criteria.city ? broader : null };
  }

  const serving = areaCodesFor(region.id, today);
  // A code shared with other regions is the same place only once a city pins it down.
  const equivalent = serving.filter((entry) => criteria.city || isLocalTo(entry, region.id));
  const preferred = criteria.areaCode ? serving.find((entry) => entry.code === criteria.areaCode) ?? null : null;

  if (preferred) {
    return {
      first: [step(criteria, preferred.code)],
      equivalents: equivalent.filter((entry) => entry.code !== preferred.code).map((entry) => step(criteria, entry.code)),
      broader,
    };
  }
  return { first: equivalent.map((entry) => step(criteria, entry.code)), equivalents: [], broader };
}

/** One searched area code and what came of it. */
export type SearchedCode = { areaCode: string | null; found: number | null; error: string | null };

/** A broader place that has numbers, offered for the operator to choose. */
export type Alternative = {
  areaCode: string;
  /** The regions the code serves, by name. */
  serves: string[];
  /** Up to three places the carrier named for its numbers. */
  places: string[];
  found: number;
  criteria: AcquisitionCriteria;
};

/**
 * The broader search's numbers, grouped by area code, leaving out the codes already searched. Each
 * alternative is a whole new search the operator can choose: its region when the code serves one
 * region, otherwise the province with that code preferred.
 */
export function alternativesFrom(criteria: AcquisitionCriteria, numbers: AvailableNumber[], searched: string[]): Alternative[] {
  const groups = new Map<string, AvailableNumber[]>();
  for (const number of numbers) {
    const code = areaCodeOf(number.e164);
    if (!code || searched.includes(code)) continue;
    groups.set(code, [...(groups.get(code) ?? []), number]);
  }
  return [...groups.entries()]
    .map(([code, rows]) => {
      const entry = areaCodeEntry(code);
      const sole = entry && entry.regions.length === 1 ? entry.regions[0] : null;
      return {
        areaCode: code,
        serves: (entry?.regions ?? []).map((id) => regionById(id)?.name ?? id),
        places: [...new Set(rows.map((row) => row.locality).filter((place): place is string => Boolean(place)))].slice(0, 3),
        found: rows.length,
        criteria: { ...criteria, region: sole, areaCode: code, city: null, postalCode: null, nearNumber: null },
      };
    })
    .sort((a, b) => b.found - a.found);
}

/** The three-digit area code of a North American number, or null. */
export function areaCodeOf(e164: string): string | null {
  const match = /^\+1([2-9][0-9]{2})[0-9]{7}$/.exec(e164);
  return match ? match[1] : null;
}

/** Criteria as the page's address carries them, and back. Unknown values are dropped, never guessed. */
/** The number types GildOps buys. Whether the carrier offers one in a country is the carrier's to say. */
export const NUMBER_TYPES: readonly NumberType[] = ['local', 'toll_free', 'mobile'];

export function criteriaFromParams(params: Record<string, string | string[] | undefined>): AcquisitionCriteria {
  const one = (key: string) => {
    const value = params[key];
    const text = (Array.isArray(value) ? value[0] : value)?.trim();
    return text ? text : null;
  };
  const type = one('type');
  const province = provinceByCode(one('province')?.toUpperCase())?.code ?? null;
  return {
    country: (one('country') ?? 'CA').toUpperCase(),
    numberType: type && (NUMBER_TYPES as string[]).includes(type) ? (type as NumberType) : 'local',
    province,
    region: one('region'),
    city: one('city'),
    areaCode: one('code'),
    contains: one('digits'),
    postalCode: one('postal'),
    nearNumber: one('near'),
    sms: one('sms') === '1',
  };
}

export function criteriaToParams(criteria: AcquisitionCriteria): URLSearchParams {
  const params = new URLSearchParams({ country: criteria.country, type: criteria.numberType });
  const add = (key: string, value: string | null) => {
    if (value) params.set(key, value);
  };
  add('province', criteria.province);
  add('region', criteria.region);
  add('city', criteria.city);
  add('code', criteria.areaCode);
  add('digits', criteria.contains);
  add('postal', criteria.postalCode);
  add('near', criteria.nearNumber);
  if (criteria.sms) params.set('sms', '1');
  return params;
}
