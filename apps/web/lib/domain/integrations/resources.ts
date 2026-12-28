import { randomUUID } from 'node:crypto';
import type { Db } from '@/lib/db/types';
import { DomainError, fromDatabaseError } from '@/lib/domain/errors';
import { requireActor } from '@/lib/domain/tenancy/actor';
import { BUCKET as DOCUMENTS_BUCKET } from '@/lib/domain/documents/documents';
import { contentMatchesFormat } from '@/lib/domain/files/content';
import type { FileStore } from '@/lib/domain/files/storage-port';
import { checkFileIntake, storageKeySegment } from '@/lib/domain/files/intake';
import { parseCsv, type ParsedCsv } from '@/lib/domain/files/parsers/csv';
import { UPLOAD_KIND_PREFIX, kindKey } from './resource-kinds';
export { UPLOAD_KIND_PREFIX, kindKey };

export type IntegrationResource = {
  id: string;
  /** Null for an uploaded file: it belongs to no external system. */
  connectionId: string | null;
  resourceType: string;
  displayName: string;
  externalId: string | null;
  status: 'active' | 'needs_attention' | 'disabled';
  createdAt: string;
  /** What the provider reported about it, written only by the API's discovery. Descriptive, never a credential. */
  metadata: unknown;
};

const DISPLAY_NAME_MAX = 200;

/** The columns every resource read returns. Never `storage_path`: the stored bytes' path stays with `getResourceStoragePath`. */
const RESOURCE_COLUMNS = 'id, connection_id, resource_type, display_name, external_id, status, created_at, metadata';

type ResourceRow = {
  id: string;
  connection_id: string | null;
  resource_type: string;
  display_name: string;
  external_id: string | null;
  status: string;
  created_at: string;
  metadata: unknown;
};

function toResource(row: ResourceRow): IntegrationResource {
  return {
    id: row.id,
    connectionId: row.connection_id,
    resourceType: row.resource_type,
    displayName: row.display_name,
    externalId: row.external_id,
    status: row.status as IntegrationResource['status'],
    createdAt: row.created_at,
    metadata: row.metadata,
  };
}

/**
 * Every resource that matches, in one read, for a caller that needs the whole matching set (a
 * chooser of worksheets, a source-control connection's repositories). The API's row limit
 * (`max_rows`) still bounds it, so a collection a person pages through reads `listResourcePage`
 * instead, and a single resource reads `getResource`. `status` and `resourceTypes` narrow the
 * read in the database, so the bound applies to what the caller uses rather than to everything.
 */
export async function listResources(
  db: Db,
  input: { organizationId: string; connectionId?: string; status?: IntegrationResource['status']; resourceTypes?: readonly string[] },
): Promise<IntegrationResource[]> {
  let query = db
    .from('integration_resources')
    .select(RESOURCE_COLUMNS)
    .eq('organization_id', input.organizationId);

  if (input.connectionId) query = query.eq('connection_id', input.connectionId);
  if (input.status) query = query.eq('status', input.status);
  if (input.resourceTypes) query = query.in('resource_type', [...input.resourceTypes]);

  const { data, error } = await query.order('created_at', { ascending: false }).order('display_name').order('id');

  if (error) {
    throw fromDatabaseError(error, 'integrations.resources_list_failed');
  }

  return (data ?? []).map(toResource);
}

/**
 * One resource by its id, scoped to the organization. Null when there is none the caller may read —
 * another business's id and an id that does not exist look the same, so neither reveals the other.
 */
export async function getResource(
  db: Db,
  input: { organizationId: string; resourceId: string },
): Promise<IntegrationResource | null> {
  if (!UUID.test(input.resourceId)) return null;
  const { data, error } = await db
    .from('integration_resources')
    .select(RESOURCE_COLUMNS)
    .eq('organization_id', input.organizationId)
    .eq('id', input.resourceId)
    .maybeSingle();

  if (error) {
    throw fromDatabaseError(error, 'integrations.resource_get_failed');
  }
  return data ? toResource(data) : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const RESOURCE_PAGE_SIZE = 25;
const RESOURCE_PAGE_SIZE_MAX = 100;

/**
 * The resource types the synchronization engine can run. Any other type is read but never
 * synchronized, so its synchronization reads as not applicable rather than off.
 */
export const SYNCABLE_RESOURCE_TYPES = [
  'google_calendar', 'google_drive_folder', 'google_drive', 'google_sheet',
  'microsoft_calendar', 'microsoft_drive_folder', 'microsoft_drive', 'microsoft_workbook',
] as const;

export function isSyncable(resourceType: string): boolean {
  return (SYNCABLE_RESOURCE_TYPES as readonly string[]).includes(resourceType);
}


/**
 * One value a person can act on, from the resource's own state and its connection's health
 * (`integration_source_records.availability`). The two facts stay apart in `status` and
 * `connectionStatus`; this only says which one matters first.
 */
export type SourceAvailability = 'available' | 'needs_attention' | 'not_found' | 'account_disconnected' | 'connection_unavailable';
export const SOURCE_AVAILABILITIES: readonly SourceAvailability[] = ['needs_attention', 'connection_unavailable', 'account_disconnected', 'available', 'not_found'];

export type ConnectionHealth = 'active' | 'needs_attention' | 'connecting' | 'disconnected';
export const CONNECTION_HEALTHS: readonly ConnectionHealth[] = ['active', 'needs_attention', 'connecting', 'disconnected'];

/**
 * Where a resource's synchronization stands. `off` is a syncable resource with no synchronization
 * switched on (no record at all is off, never a failure); `not_applicable` is a type that cannot sync.
 */
export type SyncStatus = 'off' | 'enabled' | 'waiting' | 'synchronizing' | 'failed' | 'not_applicable';
/** A synchronization filter: any status, or `never` — a syncable resource with no successful synchronization on record, whatever its status. */
export type SyncFilter = SyncStatus | 'never';
export const SYNC_FILTERS: readonly SyncFilter[] = ['failed', 'synchronizing', 'waiting', 'enabled', 'off', 'never', 'not_applicable'];

/** A resource as a collection shows it: with the account it came from, that account's health, and its synchronization. */
export type SourceRecord = {
  id: string;
  connectionId: string | null;
  resourceType: string;
  /** What a person reads as its type, as a key (`kindKey`). */
  kindKey: string;
  displayName: string;
  externalId: string | null;
  status: IntegrationResource['status'];
  /** When GildOps first recorded it: discovery under its connection, or the upload. */
  createdAt: string;
  /** The provider's id of the folder it sits in, where discovery recorded one. */
  parentExternalId: string | null;
  /** Null for an upload, and for a connection the reader cannot see. */
  connectorKey: string | null;
  accountLabel: string | null;
  connectionStatus: ConnectionHealth | null;
  connectionCreatedAt: string | null;
  /** Null when no synchronization was ever set up for it. */
  sync: { enabled: boolean; state: 'idle' | 'pending' | 'running' | 'error'; lastSuccessAt: string | null } | null;
  availability: SourceAvailability;
};

/** Every column `integration_source_records` offers a page; none of them a path, a credential, raw metadata or a raw error. */
const SOURCE_COLUMNS = 'id, connection_id, resource_type, kind_key, display_name, external_id, status, created_at, parent_external_id, connector_key, account_label, connection_status, connection_created_at, sync_enabled, sync_state, last_success_at, availability';

type SourceRow = {
  id: string | null; connection_id: string | null; resource_type: string | null; kind_key: string | null; display_name: string | null;
  external_id: string | null; status: string | null; created_at: string | null; parent_external_id: string | null;
  connector_key: string | null; account_label: string | null; connection_status: string | null; connection_created_at: string | null;
  sync_enabled: boolean | null; sync_state: string | null; last_success_at: string | null; availability: string | null;
};

function toSource(row: SourceRow): SourceRecord {
  return {
    id: row.id!,
    connectionId: row.connection_id,
    resourceType: row.resource_type!,
    kindKey: row.kind_key ?? kindKey(row.resource_type!, row.display_name ?? ''),
    displayName: row.display_name!,
    externalId: row.external_id,
    status: row.status as SourceRecord['status'],
    createdAt: row.created_at!,
    parentExternalId: row.parent_external_id,
    connectorKey: row.connector_key,
    accountLabel: row.account_label,
    connectionStatus: row.connection_status as ConnectionHealth | null,
    connectionCreatedAt: row.connection_created_at,
    sync: row.sync_enabled === null || row.sync_state === null
      ? null
      : { enabled: row.sync_enabled, state: row.sync_state as NonNullable<SourceRecord['sync']>['state'], lastSuccessAt: row.last_success_at },
    availability: row.availability as SourceAvailability,
  };
}

/** Where a resource's synchronization stands, from what its record says. */
export function syncStatus(resource: Pick<SourceRecord, 'resourceType' | 'sync'>): SyncStatus {
  if (!isSyncable(resource.resourceType)) return 'not_applicable';
  if (!resource.sync?.enabled) return 'off';
  return ({ idle: 'enabled', pending: 'waiting', running: 'synchronizing', error: 'failed' } as const)[resource.sync.state];
}

/**
 * How a page of resources is ordered. Each ends on `id` (after the name), so rows that share a time
 * and a name keep one fixed place and no row is repeated or skipped between pages. Resources never
 * synchronized sort after every synchronized one, in both directions of `synced`.
 * `status`: a connection's own resources, needs attention, available, then no longer found.
 */
export type ResourcePageOrder = 'newest' | 'oldest' | 'name' | 'name_desc' | 'synced' | 'synced_oldest' | 'availability' | 'type' | 'status';

const ORDERS: Record<ResourcePageOrder, readonly [column: string, ascending: boolean][]> = {
  newest: [['created_at', false], ['display_name', true], ['id', true]],
  oldest: [['created_at', true], ['display_name', true], ['id', true]],
  name: [['display_name', true], ['id', true]],
  name_desc: [['display_name', false], ['id', true]],
  synced: [['last_success_at', false], ['display_name', true], ['id', true]],
  synced_oldest: [['last_success_at', true], ['display_name', true], ['id', true]],
  availability: [['availability_rank', true], ['display_name', true], ['id', true]],
  // Used only without `kindGroups`; with them, `type` reads label group by label group (`listResourcePage`).
  type: [['kind_key', true], ['display_name', true], ['id', true]],
  status: [['status_rank', true], ['display_name', true], ['id', true]],
};

/** A half-open span of instants: from `from`, before `before`. Either end may be open. */
export type InstantRange = { from?: string; before?: string };

export type ResourcePageInput = {
  organizationId: string;
  /** `connected`: from any connection, disconnected ones included. `uploaded`: files uploaded to GildOps. */
  origin?: 'connected' | 'uploaded';
  /** A provider, by its connector key. */
  connectorKey?: string;
  connectionId?: string;
  /** Only these types; an empty list matches nothing. */
  resourceTypes?: readonly string[];
  availability?: SourceAvailability;
  connectionStatus?: ConnectionHealth;
  sync?: SyncFilter;
  /** When it was first seen. */
  firstSeen?: InstantRange;
  /** When it last synchronized successfully; a resource never synchronized matches no range. */
  lastSynced?: InstantRange;
  /** Part of the name, case ignored. */
  search?: string;
  /** From 1. */
  page: number;
  pageSize?: number;
  order?: ResourcePageOrder;
  /**
   * With `order: 'type'`: the kind keys present, grouped by the label a person reads for them and in
   * that label's order (the caller owns the labels, so a translation reorders them without a schema
   * change). Rows of a kind in no group come last, by key. Each group is read by name, then id.
   */
  kindGroups?: readonly (readonly string[])[];
  /**
   * A page past the last: `last` reads the last page instead; `report` reads nothing more and
   * returns no rows with `page` set to the last page, for a caller that sends the reader there.
   */
  pastEnd?: 'last' | 'report';
};

export type ResourcePage = {
  rows: SourceRecord[];
  /** Every resource the caller may read that matches, across all pages. */
  total: number;
  /** The page returned, or, past the end, the last page there is. */
  page: number;
  pageSize: number;
  /** At least 1, so an empty collection is one empty page. */
  pageCount: number;
};

/** A positive whole number within bounds, or the fallback; never trusts what the address said. */
function wholeNumber(value: number, fallback: number, max: number): number {
  return Number.isSafeInteger(value) && value >= 1 ? Math.min(value, max) : fallback;
}

/** `%` and `_` are pattern characters to `ilike`; a name containing them is searched for as written. */
function namePattern(search: string): string {
  return `%${search.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
}

/** The types a read is limited to once the sync filter is taken into account; undefined for every type. */
function typesFor(input: ResourcePageInput): readonly string[] | undefined {
  const syncable = input.sync && input.sync !== 'not_applicable';
  if (syncable) return (input.resourceTypes ?? SYNCABLE_RESOURCE_TYPES).filter(isSyncable);
  if (input.sync === 'not_applicable' && input.resourceTypes) return input.resourceTypes.filter((type) => !isSyncable(type));
  return input.resourceTypes;
}

/**
 * One page of resources with their accounts and synchronization, filtered and ordered in the
 * database before it is paged, with the exact number the caller may read across all pages.
 * Row-level security on every table behind `integration_source_records` decides what is readable;
 * this adds the organization, the filters, a fixed order and the page's range.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the PostgREST builder's generic chain
type FilteredQuery = (head: boolean) => any;

/** A segment of the type order: one label's kinds, or (`rest`) every kind in no group. */
type KindSegment = { types: string[]; uploads: string[]; rest?: { types: string[]; uploads: string[] } };

function inSegment<Q extends { in: (column: string, values: string[]) => Q; not: (column: string, operator: string, value: string) => Q }>(query: Q, segment: KindSegment): Q {
  if (segment.rest) {
    let rest = query;
    if (segment.rest.types.length) rest = rest.not('resource_type', 'in', `(${segment.rest.types.map(quoted).join(',')})`);
    if (segment.rest.uploads.length) rest = rest.not('kind_key', 'in', `(${segment.rest.uploads.map(quoted).join(',')})`);
    return rest;
  }
  return segment.uploads.length ? query.in('kind_key', segment.uploads) : query.in('resource_type', segment.types);
}

/** A value inside a PostgREST `in` list, quoted so a dot, comma or parenthesis stays part of it. */
const quoted = (value: string) => `"${value.replace(/["\\]/g, (character) => `\\${character}`)}"`;

/**
 * A page in the order a person reads types: label group by label group, by name then id within a
 * group, every row of an unlisted kind last. Each group's count under the same filters places the
 * page; then only the groups the page overlaps are read. One count per group present, never a row
 * beyond the page.
 */
async function readByKindGroups(
  input: ResourcePageInput,
  groups: readonly (readonly string[])[],
  filtered: FilteredQuery,
  pageSize: number,
  requested: number,
): Promise<ResourcePage> {
  const types = typesFor(input);
  const segments: KindSegment[] = [];
  for (const group of groups) {
    const uploads = group.filter((key) => key.startsWith(UPLOAD_KIND_PREFIX));
    const plain = group.filter((key) => !key.startsWith(UPLOAD_KIND_PREFIX));
    // A type filter already excludes a group of other types; skip asking for its zero.
    if (plain.length && (!types || plain.some((type) => types.includes(type)))) segments.push({ types: plain, uploads: [] });
    if (uploads.length && (!types || types.includes('file_upload'))) segments.push({ types: [], uploads });
  }
  const listed = groups.flat();
  segments.push({ types: [], uploads: [], rest: { types: listed.filter((key) => !key.startsWith(UPLOAD_KIND_PREFIX)), uploads: listed.filter((key) => key.startsWith(UPLOAD_KIND_PREFIX)) } });

  const counts = await Promise.all(segments.map(async (segment) => {
    const result = await inSegment(filtered(true), segment);
    if (result.error) throw fromDatabaseError(result.error, 'integrations.resources_list_failed');
    return (result.count ?? 0) as number;
  }));
  const total = counts.reduce((sum, count) => sum + count, 0);
  const last = Math.max(1, Math.ceil(total / pageSize));
  if (requested > last && input.pastEnd === 'report') return { rows: [], total, page: last, pageSize, pageCount: last };
  const page = Math.min(requested, last);

  const from = (page - 1) * pageSize;
  const to = from + pageSize; // exclusive
  const reads: Promise<SourceRecord[]>[] = [];
  let start = 0;
  segments.forEach((segment, index) => {
    const end = start + counts[index];
    if (end > from && start < to) {
      const a = Math.max(from, start) - start;
      const b = Math.min(to, end) - start - 1;
      let query = inSegment(filtered(false), segment);
      if (segment.rest) query = query.order('kind_key', { ascending: true });
      query = query.order('display_name', { ascending: true }).order('id', { ascending: true }).range(a, b);
      reads.push(Promise.resolve(query).then((result: { data: unknown; error: unknown }) => {
        if (result.error) throw fromDatabaseError(result.error as Parameters<typeof fromDatabaseError>[0], 'integrations.resources_list_failed');
        return ((result.data ?? []) as SourceRow[]).map(toSource);
      }));
    }
    start = end;
  });
  const rows = (await Promise.all(reads)).flat();
  return { rows, total, page, pageSize, pageCount: last };
}

export async function listResourcePage(db: Db, input: ResourcePageInput): Promise<ResourcePage> {
  const pageSize = wholeNumber(input.pageSize ?? RESOURCE_PAGE_SIZE, RESOURCE_PAGE_SIZE, RESOURCE_PAGE_SIZE_MAX);
  // Bounded so an address cannot ask the database for an offset beyond any real inventory.
  const requested = wholeNumber(input.page, 1, 1_000_000);
  const types = typesFor(input);
  if (types && types.length === 0) return { rows: [], total: 0, page: 1, pageSize, pageCount: 1 };

  const filtered = (head: boolean) => {
    let query = db
      .from('integration_source_records')
      .select(head ? 'id' : SOURCE_COLUMNS, { count: 'exact', head })
      .eq('organization_id', input.organizationId);
    if (input.origin === 'connected') query = query.not('connection_id', 'is', null);
    if (input.origin === 'uploaded') query = query.is('connection_id', null);
    if (input.connectorKey) query = query.eq('connector_key', input.connectorKey);
    if (input.connectionId) query = query.eq('connection_id', input.connectionId);
    if (types) query = query.in('resource_type', [...types]);
    if (input.sync === 'not_applicable' && !types) query = query.not('resource_type', 'in', `(${SYNCABLE_RESOURCE_TYPES.join(',')})`);
    if (input.sync === 'off') query = query.or('sync_enabled.is.null,sync_enabled.is.false');
    if (input.sync === 'never') query = query.is('last_success_at', null);
    if (input.sync && !['off', 'not_applicable', 'never'].includes(input.sync)) {
      const state = ({ enabled: 'idle', waiting: 'pending', synchronizing: 'running', failed: 'error' } as const)[input.sync as 'enabled'];
      query = query.eq('sync_enabled', true).eq('sync_state', state);
    }
    if (input.availability) query = query.eq('availability', input.availability);
    if (input.connectionStatus) query = query.eq('connection_status', input.connectionStatus);
    if (input.firstSeen?.from) query = query.gte('created_at', input.firstSeen.from);
    if (input.firstSeen?.before) query = query.lt('created_at', input.firstSeen.before);
    if (input.lastSynced?.from) query = query.gte('last_success_at', input.lastSynced.from);
    if (input.lastSynced?.before) query = query.lt('last_success_at', input.lastSynced.before);
    const search = input.search?.trim();
    if (search) query = query.ilike('display_name', namePattern(search));
    return query;
  };

  if (input.order === 'type' && input.kindGroups?.length) return readByKindGroups(input, input.kindGroups, filtered, pageSize, requested);

  const read = (page: number) => {
    let query = filtered(false);
    for (const [column, ascending] of ORDERS[input.order ?? 'newest']) query = query.order(column, { ascending, nullsFirst: false });
    const from = (page - 1) * pageSize;
    return query.range(from, from + pageSize - 1);
  };

  let page = requested;
  let result = await read(page);
  // PostgREST refuses a range that starts past the last row (PGRST103, HTTP 416) and then says
  // nothing of the total; ask once for how many there are.
  if (result.error?.code === 'PGRST103' || (!result.error && (result.data ?? []).length === 0 && page > 1)) {
    const counted = await filtered(true);
    if (counted.error) throw fromDatabaseError(counted.error, 'integrations.resources_list_failed');
    const total = counted.count ?? 0;
    page = Math.max(1, Math.ceil(total / pageSize));
    if (input.pastEnd === 'report' && page !== requested) {
      return { rows: [], total, page, pageSize, pageCount: page };
    }
    result = page === requested ? result : await read(page);
  }
  if (result.error) {
    throw fromDatabaseError(result.error, 'integrations.resources_list_failed');
  }

  const total = result.count ?? 0;
  return {
    rows: ((result.data ?? []) as unknown as SourceRow[]).map(toSource),
    total,
    page,
    pageSize,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
  };
}

/** How many resources one connection (null: uploads) holds of one type and kind (`kindKey`). */
export type SourceFacet = { connectionId: string | null; resourceType: string; kindKey: string; total: number };

/**
 * What the collection holds, grouped by connection and type in the database, for filter options:
 * a few rows however many resources there are, counted under the reader's own access.
 */
export async function listSourceFacets(db: Db, organizationId: string): Promise<SourceFacet[]> {
  const { data, error } = await db.rpc('integration_source_facets', { p_organization_id: organizationId });
  if (error) throw fromDatabaseError(error, 'integrations.resource_counts_failed');
  return (data ?? []).map((row) => ({ connectionId: row.connection_id, resourceType: row.resource_type, kindKey: row.kind_key, total: Number(row.total) }));
}

/**
 * The folders a page's resources sit in, by connection and the provider's id, in one read. Keyed
 * `connectionId:externalId`, so two accounts' folders with one id never answer for each other.
 */
export async function listParentNames(
  db: Db,
  input: { organizationId: string; rows: readonly Pick<SourceRecord, 'connectionId' | 'parentExternalId'>[] },
): Promise<Map<string, string>> {
  const wanted = input.rows.filter((row) => row.connectionId && row.parentExternalId);
  const names = new Map<string, string>();
  if (wanted.length === 0) return names;
  const externalIds = [...new Set(wanted.map((row) => row.parentExternalId!))].slice(0, ID_BATCH);
  const connectionIds = [...new Set(wanted.map((row) => row.connectionId!))];
  const { data, error } = await db
    .from('integration_resources')
    .select('connection_id, external_id, display_name')
    .eq('organization_id', input.organizationId)
    .in('connection_id', connectionIds)
    .in('external_id', externalIds);
  if (error) throw fromDatabaseError(error, 'integrations.resources_list_failed');
  for (const row of data ?? []) if (row.connection_id && row.external_id) names.set(`${row.connection_id}:${row.external_id}`, row.display_name);
  return names;
}

/** The folder a resource sits in, from `listParentNames`. */
export function parentName(names: ReadonlyMap<string, string>, row: Pick<SourceRecord, 'connectionId' | 'parentExternalId'>): string | null {
  return row.connectionId && row.parentExternalId ? names.get(`${row.connectionId}:${row.parentExternalId}`) ?? null : null;
}

/**
 * The given resources with the account each came from, for rows that name a resource (an import
 * run). Read by id, so a resource on any page or none is named; one the caller may not read is absent.
 */
export async function listSourceSummaries(
  db: Db,
  input: { organizationId: string; resourceIds: readonly string[] },
): Promise<Map<string, SourceRecord>> {
  const ids = [...new Set(input.resourceIds)].filter((id) => UUID.test(id));
  const found = new Map<string, SourceRecord>();
  for (let start = 0; start < ids.length; start += ID_BATCH) {
    const { data, error } = await db
      .from('integration_source_records')
      .select(SOURCE_COLUMNS)
      .eq('organization_id', input.organizationId)
      .in('id', ids.slice(start, start + ID_BATCH));
    if (error) throw fromDatabaseError(error, 'integrations.resources_list_failed');
    for (const row of (data ?? []) as unknown as SourceRow[]) found.set(row.id!, toSource(row));
  }
  return found;
}

/** One resource with its account and synchronization, scoped to the organization; null when the caller may read none. */
export async function getSource(db: Db, input: { organizationId: string; resourceId: string }): Promise<SourceRecord | null> {
  return (await listSourceSummaries(db, { organizationId: input.organizationId, resourceIds: [input.resourceId] })).get(input.resourceId) ?? null;
}

/** How many resources of each type a connection holds, and how many of them match a name search. */
export type ResourceTypeCount = { resourceType: string; total: number; matching: number };

/**
 * Counted in the database over every resource the caller may read on the connection, so the
 * counts describe the whole inventory, never only the page on screen.
 */
export async function listResourceTypeCounts(
  db: Db,
  input: { organizationId: string; connectionId: string; search?: string },
): Promise<ResourceTypeCount[]> {
  const { data, error } = await db.rpc('integration_resource_type_counts', {
    p_organization_id: input.organizationId,
    p_connection_id: input.connectionId,
    p_search: input.search?.trim() ?? '',
  });
  if (error) {
    throw fromDatabaseError(error, 'integrations.resource_counts_failed');
  }
  return (data ?? []).map((row) => ({ resourceType: row.resource_type, total: Number(row.total), matching: Number(row.matching) }));
}

/** At most this many ids per read, so a long list never makes an address too long for the API. */
const ID_BATCH = 100;

/**
 * Why the last synchronization failed, as a category a person can act on. The stored text
 * (`integration_resource_syncs.last_error`, written by the synchronization runtime) can carry the
 * provider's own words, an internal connector key or an exception name, so it stays in the database
 * for operators and never leaves this module: every reader gets the category instead.
 */
export type SyncFailure = 'reconnect' | 'unreachable' | 'refused' | 'unavailable' | 'not_applied' | 'failed';

export function syncFailure(stored: string | null | undefined): SyncFailure | null {
  const text = (stored ?? '').trim();
  if (!text) return null;
  // The runtime's own sentences first, then the shapes its adapters give a provider's refusal.
  if (/^Reconnect this account\b|Connect again from GildOps|refused the sign-in/i.test(text)) return 'reconnect';
  if (/^The OAuth application is not configured\b/i.test(text)) return 'unavailable';
  if (/^Calendar changes could not be applied\b/i.test(text)) return 'not_applied';
  if (/could not be reached/i.test(text)) return 'unreachable';
  if (/refused the request/i.test(text)) return 'refused';
  return 'failed';
}

export type ResourceSync = {
  enabled: boolean;
  parameters: unknown;
  state: string;
  last_success_at: string | null;
  next_run_at: string | null;
  failure: SyncFailure | null;
};

/** Tenant and workspace permission checks remain in RLS; cursors and leases are never selected. */
export async function getResourceSync(db: Db, organizationId: string, resourceId: string): Promise<ResourceSync | null> {
  const {data,error}=await db.from('integration_resource_syncs')
    .select('enabled,parameters,state,last_success_at,last_error,next_run_at')
    .eq('organization_id',organizationId).eq('resource_id',resourceId).maybeSingle();
  if(error)throw fromDatabaseError(error, 'integrations.sync_read_failed');
  if(!data)return null;
  const { last_error: stored, ...rest } = data;
  return { ...rest, failure: syncFailure(stored) };
}

export async function listResourceRecords(db: Db, organizationId: string, resourceId: string) {
  const {data,error}=await db.from('integration_resource_records')
    .select('external_id,display_name,metadata,source_updated_at').eq('organization_id',organizationId)
    .eq('resource_id',resourceId).eq('deleted',false).order('display_name').limit(100);
  if(error)throw fromDatabaseError(error, 'integrations.records_read_failed');
  return data??[];
}

/**
 * A file handed to the CRM import, stored and read once. It is an artifact, not a connection: the
 * resource has no `connection_id`, and what may come in is `files/`'s question — the format
 * registry says which formats the `crm_import` consumer reads, and policy says what this business
 * admits. Stored under the same `documents` bucket the rest of the platform already uses — same
 * tenant-prefixed path, same storage policy — just never given a row in the `documents` table,
 * since an import file is not attached to one of that table's owning entities. `integration_resources`
 * is its owner instead.
 */
export async function uploadImportFile(
  db: Db,
  input: { organizationId: string; file: File; files: FileStore },
): Promise<{ resourceId: string; parsed: ParsedCsv }> {
  await requireActor(db);

  const { file } = input;

  const checked = checkFileIntake(file, { consumer: 'crm_import' });
  if (!checked.ok) {
    throw new DomainError(
      checked.reason === 'unsupported' ? 'CRM import reads CSV files only.' : checked.message,
      `integrations.file_${checked.reason}`,
    );
  }
  const { artifact } = checked;

  const parsed = parseCsv(await file.text());

  if (!contentMatchesFormat(new Uint8Array(await file.arrayBuffer()), artifact.format)) {
    throw new DomainError('That file is not really a CSV file.', 'integrations.content_mismatch');
  }

  const path = `${input.organizationId}/imports/${randomUUID()}/${storageKeySegment(artifact.name, 'file.csv')}`;
  const store = input.files;

  try {
    await store.put(path, file, artifact.mimeType);
  } catch (error) {
    throw new DomainError(error instanceof Error ? error.message : 'Upload failed.', 'integrations.upload_failed');
  }

  const displayName = artifact.name.slice(0, DISPLAY_NAME_MAX) || 'Uploaded file';

  const { data, error } = await db.rpc('record_integration_resource', {
    p_organization_id: input.organizationId,
    // A file belongs to no external system; the table's own check is what allows the absence.
    p_connection_id: null as unknown as string,
    p_resource_type: 'file_upload',
    p_display_name: displayName,
    p_external_id: null as unknown as string,
    p_storage_path: path,
    p_metadata: { format: artifact.format.id, headers: parsed.headers, totalRows: parsed.totalRows },
  });

  if (error) {
    await store.remove([path]);
    if (error.code === '42501') {
      throw new DomainError('You cannot add data sources here.', 'integrations.forbidden');
    }
    throw fromDatabaseError(error, 'integrations.resource_create_failed');
  }

  return { resourceId: data, parsed };
}

/** The stored bytes' own path, for a resource this platform holds a file for — null for every API-reached resource, which has none. */
export async function getResourceStoragePath(
  db: Db,
  input: { organizationId: string; resourceId: string },
): Promise<string | null> {
  const { data, error } = await db
    .from('integration_resources')
    .select('storage_path')
    .eq('organization_id', input.organizationId)
    .eq('id', input.resourceId)
    .maybeSingle();

  if (error) {
    throw fromDatabaseError(error, 'integrations.resource_get_failed');
  }
  return data?.storage_path ?? null;
}

/**
 * Re-reads and re-parses an imported file's stored bytes — the mapping step's preview and the
 * staging step's full read both call this rather than each downloading and parsing on their
 * own. Null for a resource with no stored file, or one whose file has gone missing.
 */
export async function downloadImportFile(
  db: Db,
  input: { organizationId: string; resourceId: string },
): Promise<ParsedCsv | null> {
  const path = await getResourceStoragePath(db, input);
  if (!path) {
    const {data:resource,error:resourceError}=await db.from('integration_resources').select('resource_type,status')
      .eq('organization_id',input.organizationId).eq('id',input.resourceId).maybeSingle();
    if(resourceError)throw fromDatabaseError(resourceError, 'integrations.resource_get_failed');
    if(!resource||resource.status!=='active'||!['google_sheet','microsoft_workbook'].includes(resource.resource_type))return null;
    const sync=await getResourceSync(db,input.organizationId,input.resourceId);
    if(!sync?.last_success_at||sync.state!=='idle')throw new DomainError('Complete synchronization before mapping this worksheet.','integrations.sync_incomplete');
    const data:{external_id:string;metadata:unknown}[]=[];
    for(let after='';;){
      let query=db.from('integration_resource_records').select('external_id,metadata').eq('organization_id',input.organizationId)
        .eq('resource_id',input.resourceId).eq('deleted',false);
      if(after)query=query.gt('external_id',after);
      const page=await query.order('external_id').limit(1000);
      if(page.error)throw fromDatabaseError(page.error, 'integrations.rows_read_failed');
      if(!page.data.length)break;
      data.push(...page.data);
      after=page.data[page.data.length-1].external_id;
    }
    if(!data.length)return null;
    const values=data.map(record=>record.metadata as {headers:string[];values:unknown[]});
    const headers=values[0].headers;
    if(!headers?.length||values.some(record=>JSON.stringify(record.headers)!==JSON.stringify(headers)))throw new DomainError('Worksheet columns changed. Synchronize again before mapping.','integrations.headers_changed');
    const rows=values.map((record,rowIndex)=>({...Object.fromEntries(headers.map((header,index)=>[header,String(record.values[index]??'')])), __source_record_id:data[rowIndex].external_id}));
    return {headers,rows,sample:rows.slice(0,5),totalRows:rows.length,truncated:false};
  }

  const { data: blob, error } = await db.storage.from(DOCUMENTS_BUCKET).download(path);
  if (error || !blob) return null;

  return parseCsv(await blob.text());
}

/** Register an existing Library CSV as an import source without copying its bytes. */
export async function attachLibraryFileForImport(db: Db, organizationId: string, documentId: string): Promise<string> {
  await requireActor(db);
  const { data: document, error } = await db.from('documents').select('id,file_name,mime_type,storage_path').eq('organization_id', organizationId).eq('id', documentId).maybeSingle();
  if (error || !document) throw new DomainError('That Library file is unavailable.', 'integrations.file_missing');
  const { data: existing } = await db.from('integration_resources').select('id').eq('organization_id', organizationId).eq('resource_type', 'file_upload').eq('storage_path', document.storage_path).limit(1).maybeSingle();
  if (existing) return existing.id;
  const { data: blob, error: downloadError } = await db.storage.from(DOCUMENTS_BUCKET).download(document.storage_path);
  if (downloadError || !blob) throw new DomainError('The selected file could not be read.', 'integrations.file_missing');
  const file = new File([blob], document.file_name, { type: document.mime_type });
  const checked = checkFileIntake(file, { consumer: 'crm_import' });
  if (!checked.ok) throw new DomainError('CRM intake currently reads CSV files.', 'integrations.file_unsupported');
  const parsed = parseCsv(await file.text());
  const result = await db.rpc('record_integration_resource', {
    p_organization_id: organizationId, p_connection_id: null as unknown as string,
    p_resource_type: 'file_upload', p_display_name: document.file_name.slice(0, DISPLAY_NAME_MAX),
    p_external_id: null as unknown as string, p_storage_path: document.storage_path,
    p_metadata: { format: checked.artifact.format.id, headers: parsed.headers, totalRows: parsed.totalRows, library_document_id: document.id },
  });
  if (result.error) throw fromDatabaseError(result.error, 'integrations.resource_create_failed');
  return result.data;
}
