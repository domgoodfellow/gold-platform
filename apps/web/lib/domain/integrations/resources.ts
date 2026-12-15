import { randomUUID } from 'node:crypto';
import type { Db } from '@/lib/db/types';
import { DomainError, fromDatabaseError } from '@/lib/domain/errors';
import { requireActor } from '@/lib/domain/tenancy/actor';
import { BUCKET as DOCUMENTS_BUCKET } from '@/lib/domain/documents/documents';
import { contentMatchesFormat } from '@/lib/domain/files/content';
import type { FileStore } from '@/lib/domain/files/storage-port';
import { checkFileIntake, storageKeySegment } from '@/lib/domain/files/intake';
import { parseCsv, type ParsedCsv } from '@/lib/domain/files/parsers/csv';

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
 * How a page of resources is ordered. Each ends on `id`, so rows that share a time and a name
 * still have one fixed place and no row is repeated or skipped between pages.
 * `newest`: most recently found first (Library → Sources).
 * `availability`: what is available, then what the last listing no longer found, each by name (a connection's Resources).
 */
export type ResourcePageOrder = 'newest' | 'availability';

export type ResourcePageInput = {
  organizationId: string;
  connectionId?: string;
  /** Only these types; an empty list matches nothing. */
  resourceTypes?: readonly string[];
  /** Part of the name, case ignored. */
  search?: string;
  /** From 1. A page past the last is read as the last page. */
  page: number;
  pageSize?: number;
  order?: ResourcePageOrder;
};

export type ResourcePage = {
  rows: IntegrationResource[];
  /** Every resource the caller may read that matches, across all pages. */
  total: number;
  /** The page actually returned, after a page past the end was moved to the last one. */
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

/**
 * One page of resources, filtered in the database before it is paged, with the exact number the
 * caller may read across all pages. Row-level security decides what is readable; this adds the
 * organization, the filters, a fixed order and the page's range. A page past the end returns the
 * last page rather than an error, so an old link or a shrinking inventory still lands somewhere.
 */
export async function listResourcePage(db: Db, input: ResourcePageInput): Promise<ResourcePage> {
  const pageSize = wholeNumber(input.pageSize ?? RESOURCE_PAGE_SIZE, RESOURCE_PAGE_SIZE, RESOURCE_PAGE_SIZE_MAX);
  // Bounded so an address cannot ask the database for an offset beyond any real inventory.
  const requested = wholeNumber(input.page, 1, 1_000_000);
  if (input.resourceTypes && input.resourceTypes.length === 0) return { rows: [], total: 0, page: 1, pageSize, pageCount: 1 };

  const read = async (page: number) => {
    let query = db
      .from('integration_resources')
      .select(RESOURCE_COLUMNS, { count: 'exact' })
      .eq('organization_id', input.organizationId);
    if (input.connectionId) query = query.eq('connection_id', input.connectionId);
    if (input.resourceTypes) query = query.in('resource_type', [...input.resourceTypes]);
    const search = input.search?.trim();
    if (search) query = query.ilike('display_name', namePattern(search));
    query = input.order === 'availability'
      ? query.order('status', { ascending: true }).order('display_name', { ascending: true }).order('id', { ascending: true })
      : query.order('created_at', { ascending: false }).order('display_name', { ascending: true }).order('id', { ascending: true });
    const from = (page - 1) * pageSize;
    return query.range(from, from + pageSize - 1);
  };

  let page = requested;
  let result = await read(page);
  // PostgREST refuses a range that starts past the last row (PGRST103, HTTP 416) and then says
  // nothing of the total; ask once for how many there are and read the last page instead.
  if (result.error?.code === 'PGRST103' || (!result.error && (result.data ?? []).length === 0 && page > 1)) {
    const total = await countResources(db, input);
    page = Math.max(1, Math.ceil(total / pageSize));
    result = page === requested ? result : await read(page);
  }
  if (result.error) {
    throw fromDatabaseError(result.error, 'integrations.resources_list_failed');
  }

  const total = result.count ?? 0;
  return {
    rows: (result.data ?? []).map(toResource),
    total,
    page,
    pageSize,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
  };
}

async function countResources(db: Db, input: ResourcePageInput): Promise<number> {
  let query = db
    .from('integration_resources')
    .select('id', { count: 'exact', head: true })
    .eq('organization_id', input.organizationId);
  if (input.connectionId) query = query.eq('connection_id', input.connectionId);
  if (input.resourceTypes) query = query.in('resource_type', [...input.resourceTypes]);
  const search = input.search?.trim();
  if (search) query = query.ilike('display_name', namePattern(search));
  const { count, error } = await query;
  if (error) throw fromDatabaseError(error, 'integrations.resources_list_failed');
  return count ?? 0;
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

/** Display names for the given resource ids that the caller may read; an id it may not read is simply absent. */
export async function listResourceNames(
  db: Db,
  input: { organizationId: string; resourceIds: readonly string[] },
): Promise<Map<string, string>> {
  const ids = [...new Set(input.resourceIds)].filter((id) => UUID.test(id));
  const names = new Map<string, string>();
  for (let start = 0; start < ids.length; start += ID_BATCH) {
    const { data, error } = await db
      .from('integration_resources')
      .select('id, display_name')
      .eq('organization_id', input.organizationId)
      .in('id', ids.slice(start, start + ID_BATCH));
    if (error) throw fromDatabaseError(error, 'integrations.resources_list_failed');
    for (const row of data ?? []) names.set(row.id, row.display_name);
  }
  return names;
}

/**
 * Names of a connection's resources by the provider's own id, for the folder a page's rows sit in.
 * Read only for the ids asked about, so the answer does not depend on how large the inventory is.
 */
export async function listResourceNamesByExternalId(
  db: Db,
  input: { organizationId: string; connectionId: string; externalIds: readonly string[] },
): Promise<Map<string, string>> {
  const ids = [...new Set(input.externalIds)].filter(Boolean);
  const names = new Map<string, string>();
  for (let start = 0; start < ids.length; start += ID_BATCH) {
    const { data, error } = await db
      .from('integration_resources')
      .select('external_id, display_name')
      .eq('organization_id', input.organizationId)
      .eq('connection_id', input.connectionId)
      .in('external_id', ids.slice(start, start + ID_BATCH));
    if (error) throw fromDatabaseError(error, 'integrations.resources_list_failed');
    for (const row of data ?? []) if (row.external_id) names.set(row.external_id, row.display_name);
  }
  return names;
}

/** Tenant and workspace permission checks remain in RLS; cursors and leases are never selected. */
export async function getResourceSync(db: Db, organizationId: string, resourceId: string) {
  const {data,error}=await db.from('integration_resource_syncs')
    .select('enabled,parameters,state,last_success_at,last_error,next_run_at')
    .eq('organization_id',organizationId).eq('resource_id',resourceId).maybeSingle();
  if(error)throw fromDatabaseError(error, 'integrations.sync_read_failed');
  return data;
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
    const {data,error}=await db.from('integration_resource_records').select('external_id,metadata').eq('organization_id',input.organizationId)
      .eq('resource_id',input.resourceId).eq('deleted',false).order('external_id').limit(501);
    if(error)throw fromDatabaseError(error, 'integrations.rows_read_failed');
    if(!data?.length)return null;
    const values=data.map(record=>record.metadata as {headers:string[];values:unknown[]});
    const headers=values[0].headers;
    if(!headers?.length||values.some(record=>JSON.stringify(record.headers)!==JSON.stringify(headers)))throw new DomainError('Worksheet columns changed. Synchronize again before mapping.','integrations.headers_changed');
    const rows=values.map((record,rowIndex)=>({...Object.fromEntries(headers.map((header,index)=>[header,String(record.values[index]??'')])), __source_record_id:data[rowIndex].external_id}));
    return {headers,rows,sample:rows.slice(0,5),totalRows:rows.length,truncated:rows.length>500};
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
