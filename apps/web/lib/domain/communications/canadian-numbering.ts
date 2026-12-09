/**
 * Canada's geographic numbering: provinces and territories, the numbering regions within them, and
 * the area codes that serve each region.
 *
 * **Reference data, not availability.** This says which area codes serve a place; only the carrier
 * says which numbers can be bought there now, and nothing here is ever read as that.
 *
 * **An area code is not a city.** A region is served by several codes at once (Metro Montréal by
 * 514, 438 and 263), and some codes overlay a whole province rather than one region (587, 825 and
 * 368 serve all of Alberta). So each code records every region it serves, and a code serving more
 * than one region is never treated as local to any one of them unless a city pins the search down.
 *
 * Region membership and names follow the Canadian Numbering Administrator's area code list
 * (`SOURCE`). A code announced but not yet in service carries the date it starts, and is offered
 * only from then.
 */

export const SOURCE = {
  name: 'Canadian Numbering Administrator, area codes in Canada',
  url: 'https://www.cnac.ca/co_codes/co_code_status.htm',
  retrieved: '2026-12-08',
} as const;

export const PROVINCES = [
  { code: 'AB', name: 'Alberta', kind: 'province' },
  { code: 'BC', name: 'British Columbia', kind: 'province' },
  { code: 'MB', name: 'Manitoba', kind: 'province' },
  { code: 'NB', name: 'New Brunswick', kind: 'province' },
  { code: 'NL', name: 'Newfoundland and Labrador', kind: 'province' },
  { code: 'NS', name: 'Nova Scotia', kind: 'province' },
  { code: 'NT', name: 'Northwest Territories', kind: 'territory' },
  { code: 'NU', name: 'Nunavut', kind: 'territory' },
  { code: 'ON', name: 'Ontario', kind: 'province' },
  { code: 'PE', name: 'Prince Edward Island', kind: 'province' },
  { code: 'QC', name: 'Quebec', kind: 'province' },
  { code: 'SK', name: 'Saskatchewan', kind: 'province' },
  { code: 'YT', name: 'Yukon', kind: 'territory' },
] as const;

export type ProvinceCode = (typeof PROVINCES)[number]['code'];
export type Province = (typeof PROVINCES)[number];

export type City = { name: string; province: ProvinceCode };

export type NumberingRegion = {
  id: string;
  name: string;
  /** Every province or territory the region lies in; Nova Scotia and Prince Edward Island share one. */
  provinces: readonly ProvinceCode[];
  /** Principal places, for suggestions only. */
  cities: readonly City[];
};

export type AreaCode = {
  code: string;
  /** Every region the code serves. More than one means it overlays them all. */
  regions: readonly string[];
  /** The day an announced code enters service, when that is still ahead. */
  from?: string;
};

const city = (province: ProvinceCode, ...names: string[]): City[] => names.map((name) => ({ name, province }));

export const REGIONS: readonly NumberingRegion[] = [
  { id: 'ab-south', name: 'Southern Alberta', provinces: ['AB'], cities: city('AB', 'Calgary', 'Lethbridge', 'Red Deer', 'Medicine Hat') },
  { id: 'ab-north', name: 'Northern Alberta', provinces: ['AB'], cities: city('AB', 'Edmonton', 'Fort McMurray', 'Grande Prairie', 'St. Albert') },
  { id: 'bc-vancouver', name: 'Greater Vancouver', provinces: ['BC'], cities: city('BC', 'Vancouver', 'Surrey', 'Burnaby', 'Richmond', 'Abbotsford') },
  { id: 'bc-rest', name: 'British Columbia outside Vancouver', provinces: ['BC'], cities: city('BC', 'Victoria', 'Kelowna', 'Kamloops', 'Nanaimo', 'Prince George') },
  { id: 'mb', name: 'Manitoba', provinces: ['MB'], cities: city('MB', 'Winnipeg', 'Brandon', 'Steinbach') },
  { id: 'nb', name: 'New Brunswick', provinces: ['NB'], cities: city('NB', 'Moncton', 'Saint John', 'Fredericton') },
  { id: 'nl', name: 'Newfoundland and Labrador', provinces: ['NL'], cities: city('NL', "St. John's", 'Corner Brook', 'Gander') },
  {
    id: 'ns-pe',
    name: 'Nova Scotia and Prince Edward Island',
    provinces: ['NS', 'PE'],
    cities: [...city('NS', 'Halifax', 'Sydney', 'Truro'), ...city('PE', 'Charlottetown', 'Summerside')],
  },
  {
    id: 'north',
    name: 'Northwest Territories, Nunavut and Yukon',
    provinces: ['NT', 'NU', 'YT'],
    cities: [...city('YT', 'Whitehorse'), ...city('NT', 'Yellowknife', 'Inuvik'), ...city('NU', 'Iqaluit')],
  },
  { id: 'on-toronto', name: 'Metro Toronto', provinces: ['ON'], cities: city('ON', 'Toronto') },
  { id: 'on-southern', name: 'Southern Ontario (around Toronto)', provinces: ['ON'], cities: city('ON', 'Mississauga', 'Brampton', 'Hamilton', 'Markham', 'Oshawa', 'St. Catharines') },
  { id: 'on-southwest', name: 'Southwestern Ontario', provinces: ['ON'], cities: city('ON', 'London', 'Kitchener', 'Windsor', 'Guelph', 'Waterloo') },
  { id: 'on-eastern', name: 'Eastern Ontario', provinces: ['ON'], cities: city('ON', 'Ottawa', 'Kingston', 'Cornwall', 'Belleville') },
  { id: 'on-northcentral', name: 'North-Central Ontario', provinces: ['ON'], cities: city('ON', 'Sudbury', 'Barrie', 'Peterborough', 'Sault Ste. Marie', 'North Bay') },
  { id: 'on-northwest', name: 'Northwestern Ontario', provinces: ['ON'], cities: city('ON', 'Thunder Bay', 'Kenora', 'Dryden') },
  { id: 'qc-montreal', name: 'Metro Montréal', provinces: ['QC'], cities: city('QC', 'Montreal') },
  { id: 'qc-suburban', name: 'Suburban Montréal', provinces: ['QC'], cities: city('QC', 'Laval', 'Longueuil', 'Terrebonne', 'Saint-Jerome', 'Saint-Jean-sur-Richelieu', 'Granby') },
  { id: 'qc-eastern', name: 'Eastern Québec', provinces: ['QC'], cities: city('QC', 'Quebec', 'Levis', 'Saguenay', 'Rimouski') },
  { id: 'qc-northwest', name: 'Northern and Western Québec', provinces: ['QC'], cities: city('QC', 'Gatineau', 'Sherbrooke', 'Trois-Rivieres', 'Drummondville', 'Rouyn-Noranda') },
  { id: 'sk', name: 'Saskatchewan', provinces: ['SK'], cities: city('SK', 'Saskatoon', 'Regina', 'Prince Albert') },
];

const codes = (regions: string[], ...list: (string | [string, string])[]): AreaCode[] =>
  list.map((entry) => (Array.isArray(entry) ? { code: entry[0], regions, from: entry[1] } : { code: entry, regions }));

/** In each region's own order: the original code first, then its overlays as they were added. */
export const AREA_CODES: readonly AreaCode[] = [
  ...codes(['ab-south'], '403'),
  ...codes(['ab-north'], '780'),
  ...codes(['ab-south', 'ab-north'], '587', '825', '368', ['568', '2028-06-10']),
  ...codes(['bc-vancouver'], '604'),
  ...codes(['bc-rest'], '250'),
  ...codes(['bc-vancouver', 'bc-rest'], '778', '236', '672', '257'),
  ...codes(['mb'], '204', '431', '584'),
  ...codes(['nb'], '506', '428'),
  ...codes(['nl'], '709', '879'),
  ...codes(['ns-pe'], '902', '782', ['851', '2028-05-27']),
  ...codes(['north'], '867'),
  ...codes(['on-toronto'], '416', '647', '437', '942'),
  ...codes(['on-southern'], '905', '289', '365', '742'),
  ...codes(['on-southwest'], '519', '226', '548', '382'),
  ...codes(['on-eastern'], '613', '343', '753'),
  ...codes(['on-northcentral'], '705', '249', '683'),
  ...codes(['on-northwest'], '807'),
  ...codes(['qc-montreal'], '514', '438', '263'),
  ...codes(['qc-suburban'], '450', '579', '354'),
  ...codes(['qc-eastern'], '418', '581', '367', ['273', '2027-02-27']),
  ...codes(['qc-northwest'], '819', '873', '468'),
  ...codes(['sk'], '306', '639', '474'),
];

/** A date as `YYYY-MM-DD`, for comparing with `from`. */
export type IsoDay = string;

export function provinceByCode(code: string | null | undefined): Province | null {
  return PROVINCES.find((province) => province.code === code) ?? null;
}

export function regionById(id: string | null | undefined): NumberingRegion | null {
  return REGIONS.find((region) => region.id === id) ?? null;
}

export function regionsIn(province: ProvinceCode): NumberingRegion[] {
  return REGIONS.filter((region) => region.provinces.includes(province));
}

export function areaCode(code: string | null | undefined): AreaCode | null {
  return AREA_CODES.find((entry) => entry.code === code) ?? null;
}

export function inService(entry: AreaCode, on: IsoDay): boolean {
  return !entry.from || entry.from <= on;
}

/** The codes serving a region on a day, its own codes first, then those it shares with neighbours. */
export function areaCodesFor(regionId: string, on: IsoDay): AreaCode[] {
  const serving = AREA_CODES.filter((entry) => entry.regions.includes(regionId) && inService(entry, on));
  return [...serving.filter((entry) => entry.regions.length === 1), ...serving.filter((entry) => entry.regions.length > 1)];
}

/** True when a code serves this region and no other, so any number in it is in the region. */
export function isLocalTo(entry: AreaCode, regionId: string): boolean {
  return entry.regions.length === 1 && entry.regions[0] === regionId;
}

/** The regions a code serves, by name. */
export function regionNamesOf(code: string): string[] {
  return (areaCode(code)?.regions ?? []).map((id) => regionById(id)?.name ?? id);
}
