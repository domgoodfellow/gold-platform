/**
 * Page numbers in an address: reading one safely and writing a link to another page that keeps
 * everything else the address says. Pure, with no Next.js import, so a page, a feature and a unit
 * test share one reading. What a page holds and how it is counted is the domain query's; how the
 * controls look is `Pager`'s.
 */

export const PAGE_PARAM = 'page';

/** Far past any real collection; an address cannot ask the database for a larger offset. */
const PAGE_MAX = 1_000_000;

type SearchValue = string | string[] | undefined;
export type SearchParams = Record<string, SearchValue> | URLSearchParams;

/**
 * The page an address asks for: a whole number from 1, or 1 for anything else (missing, zero,
 * negative, a fraction, text, a repeated parameter). A page past the end is the query's to settle,
 * since only it knows the total.
 */
export function readPageParam(value: SearchValue): number {
  if (typeof value !== 'string' || !/^\d{1,7}$/.test(value)) return 1;
  const page = Number(value);
  return page >= 1 && page <= PAGE_MAX ? page : 1;
}

/**
 * The same address on another page. Every other parameter is kept, in its order and with repeated
 * values; page 1 is written as no page at all, so the first page has one address. A parameter with
 * an empty value (what a GET form sends for a field left blank) says nothing, so it is left out.
 */
export function pageHref(path: string, params: SearchParams, page: number, options: { param?: string; hash?: string } = {}): string {
  const param = options.param ?? PAGE_PARAM;
  const next = new URLSearchParams();
  const entries: [string, string][] = params instanceof URLSearchParams
    ? [...params.entries()]
    : Object.entries(params).flatMap(([key, value]) => (Array.isArray(value) ? value : value === undefined ? [] : [value]).map((entry) => [key, entry] as [string, string]));
  for (const [key, value] of entries) if (key !== param && value !== '') next.append(key, value);
  if (page > 1) next.set(param, String(page));
  const search = next.toString();
  return `${path}${search ? `?${search}` : ''}${options.hash ? `#${options.hash}` : ''}`;
}

export type PageWindow = {
  page: number;
  pageCount: number;
  /** 1-based position of the first and last row shown; both 0 when there is nothing. */
  first: number;
  last: number;
  total: number;
  hasPrevious: boolean;
  hasNext: boolean;
};

/** Where a page sits in the whole: which rows it shows, and whether there is a page either side. */
export function pageWindow(input: { page: number; pageSize: number; total: number }): PageWindow {
  const pageSize = Math.max(1, Math.floor(input.pageSize));
  const total = Math.max(0, Math.floor(input.total));
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, Math.floor(input.page)), pageCount);
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(total, page * pageSize);
  return { page, pageCount, first, last, total, hasPrevious: page > 1, hasNext: page < pageCount };
}
