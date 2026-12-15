import type { ActiveFilter } from '@/components/patterns/collection-toolbar';
import type { IntegrationConnection } from '@/lib/domain/integrations/connections';
import {
  CONNECTION_HEALTHS,
  SOURCE_AVAILABILITIES,
  SYNC_FILTERS,
  type ConnectionHealth,
  type ResourcePageInput,
  type ResourcePageOrder,
  type SourceAvailability,
  type SourceFacet,
  type SyncFilter,
} from '@/lib/domain/integrations/resources';
import { zonedDayRange } from '@/lib/domain/scheduling/window';
import { readPageParam, type SearchParams } from '@/lib/route/pagination';
import {
  AVAILABILITY,
  CONNECTION_STATUS,
  syncFilterLabel,
  applicationId,
  applicationLabel,
  providerName,
  kindGroupsByLabel,
  resourceKindLabel,
  resourceProvider,
} from '../resources/resource-presentation';

/**
 * Library → Sources as an address. The URL is the one view model: search, scope, filters, sort and
 * page are parameters, every control is a link or a GET form, and the database applies all of it
 * before paging. Reading the address validates every value against what this business actually has;
 * a value that is unknown, or contradicts another (an account of another provider, an application an
 * upload cannot have), is dropped, and the page sends the reader to the canonical address.
 */

/** Every parameter the Sources view owns, in the order its addresses write them. Anything else in the address is kept untouched. */
export const SOURCE_PARAMS = ['q', 'origin', 'provider', 'account', 'app', 'type', 'availability', 'health', 'sync', 'seenFrom', 'seenTo', 'syncedFrom', 'syncedTo', 'sort', 'page'] as const;
type Param = (typeof SOURCE_PARAMS)[number];

/** The independent page of the Imports section beside Sources. */
export const IMPORTS_PAGE_PARAM = 'importsPage';

export const SOURCE_SORTS = {
  '': { label: 'First seen, newest', order: 'newest' },
  oldest: { label: 'First seen, oldest', order: 'oldest' },
  name: { label: 'Name, A–Z', order: 'name' },
  'name-desc': { label: 'Name, Z–A', order: 'name_desc' },
  synced: { label: 'Last synced, newest', order: 'synced' },
  'synced-oldest': { label: 'Last synced, oldest', order: 'synced_oldest' },
  availability: { label: 'Availability, problems first', order: 'availability' },
  type: { label: 'Type', order: 'type' },
} as const satisfies Record<string, { label: string; order: ResourcePageOrder }>;
export type SourceSort = keyof typeof SOURCE_SORTS;

export type SourcesQuery = {
  q: string;
  origin: '' | 'connected' | 'uploaded';
  provider: string;
  account: string;
  app: string;
  type: string;
  availability: '' | SourceAvailability;
  health: '' | ConnectionHealth;
  sync: '' | SyncFilter;
  seenFrom: string;
  seenTo: string;
  syncedFrom: string;
  syncedTo: string;
  sort: SourceSort;
  page: number;
};

export const EMPTY_QUERY: SourcesQuery = {
  q: '', origin: '', provider: '', account: '', app: '', type: '', availability: '', health: '', sync: '',
  seenFrom: '', seenTo: '', syncedFrom: '', syncedTo: '', sort: '', page: 1,
};

type Account = Pick<IntegrationConnection, 'id' | 'connectorKey'>;
export type SourcesContext = { accounts: readonly Account[]; facets: readonly SourceFacet[] };

const one = (params: SearchParams, key: string): string => {
  const value = params instanceof URLSearchParams ? params.getAll(key) : params[key];
  return typeof value === 'string' ? value : Array.isArray(value) && value.length === 1 ? value[0]! : '';
};
const choice = <T extends string>(value: string, allowed: readonly T[]): '' | T => (allowed as readonly string[]).includes(value) ? (value as T) : '';
const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

/** The facets a set of choices narrows to: by origin, provider and account. */
function narrowed(context: SourcesContext, query: Pick<SourcesQuery, 'origin' | 'provider' | 'account'>): SourceFacet[] {
  const providerOf = new Map(context.accounts.map((account) => [account.id, account.connectorKey]));
  return context.facets.filter((facet) => {
    if (query.origin === 'uploaded' && facet.connectionId !== null) return false;
    if (query.origin === 'connected' && facet.connectionId === null) return false;
    if (query.account && facet.connectionId !== query.account) return false;
    if (query.provider && (facet.connectionId === null || providerOf.get(facet.connectionId) !== query.provider)) return false;
    return true;
  });
}

/**
 * The view the address asks for, as it can actually apply: each value checked against this
 * business's accounts and what they hold, contradictions resolved toward the broader choice.
 */
export function readSourcesQuery(params: SearchParams, context: SourcesContext): SourcesQuery {
  const origin = choice(one(params, 'origin'), ['connected', 'uploaded'] as const);
  const uploads = origin === 'uploaded';
  const providers = new Set(context.accounts.map((account) => account.connectorKey));
  const provider = !uploads && providers.has(one(params, 'provider')) ? one(params, 'provider') : '';
  const accountValue = one(params, 'account');
  const account = context.accounts.find((candidate) => candidate.id === accountValue);
  // An account of another provider contradicts the provider: the provider, the broader choice, stays.
  const accountId = !uploads && account && (!provider || account.connectorKey === provider) ? account.id : '';

  const reachable = narrowed(context, { origin, provider, account: accountId });
  const apps = new Set(reachable.flatMap((facet) => applicationId(facet.resourceType) ?? []));
  const app = apps.has(one(params, 'app')) ? one(params, 'app') : '';
  const types = new Set(reachable.filter((facet) => !app || applicationId(facet.resourceType) === app).map((facet) => facet.resourceType));
  const type = types.has(one(params, 'type')) ? one(params, 'type') : '';

  let [seenFrom, seenTo] = [one(params, 'seenFrom'), one(params, 'seenTo')].map((value) => (isDay(value) ? value : ''));
  if (seenFrom && seenTo && seenFrom > seenTo) [seenFrom, seenTo] = [seenTo, seenFrom];
  let [syncedFrom, syncedTo] = [one(params, 'syncedFrom'), one(params, 'syncedTo')].map((value) => (isDay(value) ? value : ''));
  if (syncedFrom && syncedTo && syncedFrom > syncedTo) [syncedFrom, syncedTo] = [syncedTo, syncedFrom];

  const sort = one(params, 'sort');
  return {
    q: one(params, 'q').trim().slice(0, 200),
    origin,
    provider,
    account: accountId,
    app,
    type,
    availability: choice(one(params, 'availability'), SOURCE_AVAILABILITIES),
    health: uploads ? '' : choice(one(params, 'health'), CONNECTION_HEALTHS),
    sync: choice(one(params, 'sync'), SYNC_FILTERS),
    seenFrom: seenFrom!,
    seenTo: seenTo!,
    syncedFrom: syncedFrom!,
    syncedTo: syncedTo!,
    sort: sort in SOURCE_SORTS && sort !== '' ? (sort as SourceSort) : '',
    page: readPageParam(params instanceof URLSearchParams ? params.get('page') ?? undefined : params.page),
  };
}

/** What the domain read needs from the view, the business's days turned into instants. */
export function pageInput(organizationId: string, query: SourcesQuery, context: SourcesContext, timeZone: string): ResourcePageInput {
  const day = (value: string, end: 'startsAt' | 'endsAt') => (value ? zonedDayRange(value, timeZone)[end] : undefined);
  const appTypes = query.app && !query.type
    ? [...new Set(narrowed(context, query).filter((facet) => applicationId(facet.resourceType) === query.app).map((facet) => facet.resourceType))]
    : undefined;
  return {
    organizationId,
    search: query.q || undefined,
    origin: query.origin || undefined,
    connectorKey: query.provider || undefined,
    connectionId: query.account || undefined,
    resourceTypes: query.type ? [query.type] : appTypes,
    availability: query.availability || undefined,
    connectionStatus: query.health || undefined,
    sync: query.sync || undefined,
    firstSeen: query.seenFrom || query.seenTo ? { from: day(query.seenFrom, 'startsAt'), before: day(query.seenTo, 'endsAt') } : undefined,
    lastSynced: query.syncedFrom || query.syncedTo ? { from: day(query.syncedFrom, 'startsAt'), before: day(query.syncedTo, 'endsAt') } : undefined,
    page: query.page,
    order: SOURCE_SORTS[query.sort].order,
    // A type sort follows the labels a person reads (`kindLabel`), ordered here and applied by the database.
    kindGroups: query.sort === 'type' ? kindGroupsByLabel(narrowed(context, query).map((facet) => facet.kindKey)) : undefined,
    pastEnd: 'report',
  };
}

/** The parameters that are not the Sources view's own (the Imports page, anything else), kept as they came; an empty one says nothing and is left out. */
function others(params: SearchParams): [string, string][] {
  const entries: [string, string][] = params instanceof URLSearchParams
    ? [...params.entries()]
    : Object.entries(params).flatMap(([key, value]) => (Array.isArray(value) ? value : value === undefined ? [] : [value]).map((entry) => [key, entry] as [string, string]));
  return entries.filter(([key, value]) => value !== '' && !(SOURCE_PARAMS as readonly string[]).includes(key));
}

/** The view's own parameters, in a fixed order, with empty values and page 1 left out. */
export function viewParams(query: SourcesQuery): URLSearchParams {
  const params = new URLSearchParams();
  for (const key of SOURCE_PARAMS) {
    if (key === 'page') {
      if (query.page > 1) params.set('page', String(query.page));
    } else if (query[key]) params.set(key, String(query[key]));
  }
  return params;
}

/**
 * The Sources address for a view, keeping every parameter the view does not own. A change to
 * anything but the page starts again on page 1.
 */
export function sourcesHref(path: string, params: SearchParams, query: SourcesQuery, change: Partial<SourcesQuery> = {}): string {
  const next = { ...query, ...change };
  if (!('page' in change)) next.page = 1;
  const search = viewParams(next);
  for (const [key, value] of others(params)) search.append(key, value);
  const text = search.toString();
  return `${path}${text ? `?${text}` : ''}`;
}

/**
 * Whether the address already says exactly what applies. An empty field a submitted form sent
 * (`provider=`) counts as absent, so submitting never costs a second request; anything unknown,
 * repeated or contradictory does not.
 */
export function isCanonical(params: SearchParams, query: SourcesQuery): boolean {
  const wanted = viewParams(query);
  for (const key of SOURCE_PARAMS) {
    const raw = params instanceof URLSearchParams ? params.getAll(key) : params[key];
    const values = (Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]).filter((value) => value !== '');
    const expected = wanted.get(key);
    if (expected === null ? values.length > 0 : values.length !== 1 || values[0] !== expected) return false;
  }
  return true;
}

/** The Sources view's query alone, for a source's page to carry back. */
export function viewQueryString(query: SourcesQuery): string {
  return viewParams(query).toString();
}

export type Option = { value: string; label: string };

/** Filter choices from what this business holds, each list narrowed by the broader choices already applied. */
export function filterOptions(query: SourcesQuery, context: SourcesContext, names: { accounts: ReadonlyMap<string, string>; providers: ReadonlyMap<string, string> }) {
  const connectedFacets = context.facets.filter((facet) => facet.connectionId !== null);
  const providerOf = new Map(context.accounts.map((account) => [account.id, account.connectorKey]));
  const providerKeys = [...new Set(connectedFacets.map((facet) => providerOf.get(facet.connectionId!)).filter((key): key is string => Boolean(key)))];
  const accounts = context.accounts.filter((account) => (!query.provider || account.connectorKey === query.provider) && connectedFacets.some((facet) => facet.connectionId === account.id));
  const reachable = narrowed(context, query);
  const apps = [...new Set(reachable.flatMap((facet) => applicationId(facet.resourceType) ?? []))];
  const types = [...new Set(reachable.filter((facet) => !query.app || applicationId(facet.resourceType) === query.app).map((facet) => facet.resourceType))];
  const byLabel = (a: Option, b: Option) => a.label.localeCompare(b.label);
  return {
    providers: providerKeys.map((key) => ({ value: key, label: providerName(key, names.providers) })).sort(byLabel),
    accounts: accounts.map((account) => ({
      value: account.id,
      label: query.provider ? names.accounts.get(account.id) ?? 'Account' : `${names.accounts.get(account.id) ?? 'Account'} · ${providerName(account.connectorKey, names.providers)}`,
    })).sort(byLabel),
    apps: apps.map((id) => ({ value: id, label: applicationLabel(id) })).sort(byLabel),
    types: types.map((type) => ({ value: type, label: resourceKindLabel(type) })).sort(byLabel),
    availability: SOURCE_AVAILABILITIES.map((value) => ({ value, label: AVAILABILITY[value].label })),
    health: CONNECTION_HEALTHS.map((value) => ({ value, label: CONNECTION_STATUS[value].label })),
    sync: SYNC_FILTERS.map((value) => ({ value, label: syncFilterLabel(value) })),
  };
}

/** The filters in force as removable chips. Search and scope have their own controls, so they are not repeated here. */
export function activeFilters(path: string, params: SearchParams, query: SourcesQuery, names: { accounts: ReadonlyMap<string, string>; providers: ReadonlyMap<string, string> }): ActiveFilter[] {
  const chip = (key: Param, label: string, change: Partial<SourcesQuery>): ActiveFilter => ({ key, label, removeHref: sourcesHref(path, params, query, change) });
  const chips: ActiveFilter[] = [];
  if (query.q) chips.push(chip('q', `Search: ${query.q}`, { q: '' }));
  if (query.provider) chips.push(chip('provider', `Service: ${providerName(query.provider, names.providers)}`, { provider: '' }));
  if (query.account) chips.push(chip('account', `Account: ${names.accounts.get(query.account) ?? 'Account'}`, { account: '' }));
  if (query.app) chips.push(chip('app', `Application: ${applicationLabel(query.app)}`, { app: '', type: '' }));
  if (query.type) chips.push(chip('type', `Type: ${resourceKindLabel(query.type)}`, { type: '' }));
  if (query.availability) chips.push(chip('availability', `Availability: ${AVAILABILITY[query.availability].label}`, { availability: '' }));
  if (query.health) chips.push(chip('health', `Connection: ${CONNECTION_STATUS[query.health].label}`, { health: '' }));
  if (query.sync) chips.push(chip('sync', `Synchronization: ${syncFilterLabel(query.sync)}`, { sync: '' }));
  if (query.seenFrom) chips.push(chip('seenFrom', `First seen from ${query.seenFrom}`, { seenFrom: '' }));
  if (query.seenTo) chips.push(chip('seenTo', `First seen to ${query.seenTo}`, { seenTo: '' }));
  if (query.syncedFrom) chips.push(chip('syncedFrom', `Last synced from ${query.syncedFrom}`, { syncedFrom: '' }));
  if (query.syncedTo) chips.push(chip('syncedTo', `Last synced to ${query.syncedTo}`, { syncedTo: '' }));
  return chips;
}

/** Whether anything narrows the view; sort and page do not. */
export function isFiltered(query: SourcesQuery): boolean {
  return SOURCE_PARAMS.some((key) => key !== 'sort' && key !== 'page' && Boolean(query[key]));
}

/** A resource's provider: its connection's, or, where the reader cannot see the connection, its type's. */
export function sourceProvider(resource: { connectorKey: string | null; resourceType: string }): string | null {
  return resource.connectorKey ?? resourceProvider(resource.resourceType);
}
