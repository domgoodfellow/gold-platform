import type { Db } from '@/lib/db/types';
import { createHash } from 'node:crypto';
import { DomainError, fromDatabaseError } from '@/lib/domain/errors';
import { requireActor } from '@/lib/domain/tenancy/actor';
import type { FieldDefinition } from '@/lib/domain/fields/field-definitions';
import { importValue, normalizeImportRow, priceBookPlanOf, translationPlanOf, type MappingField, type NormalizedCustomerRow } from '@/lib/domain/integrations/mappings';
import { businessCurrency, priceRowsForPlan, type PriceRow } from '@/lib/domain/integrations/translation/price-book';
import { prepareTranslatedImport, type RowTranslation } from '@/lib/domain/integrations/translation/adapter';
import { expandRows } from '@/lib/domain/integrations/translation/inspect';

import { IMPORT_BATCH_SIZE } from './import-policy';
import { downloadImportFile } from './resources';
import { listFieldDefinitions } from '@/lib/domain/fields/field-definitions';

/** The database contract this code was written against; `import_pipeline_version` says which one is applied. */
export const IMPORT_PIPELINE_VERSION = 4;

export async function requireImportPipeline(db: Db): Promise<void> {
  const result = await db.rpc('import_pipeline_version');
  if (result.error || result.data !== IMPORT_PIPELINE_VERSION) {
    throw new DomainError('Prospect import needs its database update before it can run. Ask the operator to apply the approved import migration.', 'integrations.pipeline_unavailable');
  }
}

export function sourceRowsForImport(rows: Record<string, string>[], sourceName: string) {
  const namespace = createHash('sha256').update(sourceName).digest('hex');
  return rows.map((raw) => {
    const id = importValue(raw.__source_record_id ?? raw.source_record_id);
    const fingerprint = createHash('sha256').update(JSON.stringify(Object.entries(raw).sort(([a], [b]) => a.localeCompare(b)))).digest('hex');
    return { key: `${namespace}:${id ? `id:${id}` : `row:${fingerprint}`}`, raw };
  });
}

type PreparedRow = Parameters<typeof stagePreparedRows>[1]['rows'][number];

/** A row repeated exactly is one row: its key says so, and the database refuses the same key twice in a batch. */
function withoutRepeats(groups: PreparedRow[][]): PreparedRow[][] {
  const seen = new Map<string, string>();
  return groups.map((rows) => rows.filter((row) => {
    const content = JSON.stringify([row.raw, row.normalized]);
    if (seen.get(row.key) === content) return false;
    seen.set(row.key, content);
    return true;
  }));
}

/** Every row a pending run will stage, in the order it stages them. */
async function preparedRows(db: Db, input: { organizationId: string; runId: string }): Promise<PreparedRow[][]> {
  const { data: run, error } = await db.from('import_runs').select('resource_id,mapping_snapshot,status')
    .eq('organization_id', input.organizationId).eq('id', input.runId).single();
  if (error || !run?.resource_id || run.status !== 'pending') {
    throw new DomainError('Only a pending import with its source can resume staging.', 'integrations.stage_failed');
  }
  const parsed = await downloadImportFile(db, { organizationId: input.organizationId, resourceId: run.resource_id });
  if (!parsed || parsed.truncated) throw new DomainError('The complete source is unavailable. Upload it again.', 'integrations.file_missing');
  const resource = await db.from('integration_resources').select('display_name,resource_type').eq('organization_id', input.organizationId).eq('id', run.resource_id).single();
  if (resource.error) throw new DomainError('The import source could not be read.', 'integrations.resource_get_failed');
  const snapshot = run.mapping_snapshot as { mapping?: MappingField[] };
  if (!Array.isArray(snapshot.mapping)) throw new DomainError('The saved mapping is unavailable.', 'integrations.mapping_missing');
  const sourceName = resource.data.resource_type === 'file_upload' ? resource.data.display_name : run.resource_id;
  const priceBook = priceBookPlanOf(snapshot.mapping);
  if (priceBook) {
    const currency = await businessCurrency(db, input.organizationId);
    return withoutRepeats([priceRowsForPlan(expandRows(parsed.rows), { sourceName, plan: priceBook, currency })]);
  }
  const fieldDefinitions = await listFieldDefinitions(db, { organizationId: input.organizationId, entityType: 'customer' });
  const plan = translationPlanOf(snapshot.mapping);
  if (plan) {
    // A translated import stages every business before any person, in separate batches, so that
    // applying (which runs in staging order) reaches a business before the person who names it.
    const { staging } = prepareTranslatedImport(expandRows(parsed.rows), { sourceName, plan, definitions: fieldDefinitions });
    return withoutRepeats([staging.businesses, staging.people]);
  }
  return withoutRepeats([normalizedRows(snapshot.mapping, fieldDefinitions, sourceRowsForImport(parsed.rows, sourceName))]);
}

/**
 * Prepares a pending import from where it stopped, for about `budgetMs`, and says how far it is. Rows
 * are staged in a fixed order and each batch whole, so the number staged is the place to continue
 * from; a batch sent twice changes nothing.
 */
export async function continueImportStaging(db: Db, input: { organizationId: string; runId: string; budgetMs?: number }): Promise<{ staged: number; total: number }> {
  await requireActor(db);
  await requireImportPipeline(db);
  const deadline = Date.now() + (input.budgetMs ?? Infinity);
  const groups = await preparedRows(db, input);
  const total = groups.reduce((sum, rows) => sum + rows.length, 0);
  const expected = await db.rpc('expect_import_rows', { p_organization_id: input.organizationId, p_run_id: input.runId, p_rows: total });
  if (expected.error) throw expected.error.code === '42501' ? new DomainError('You cannot run imports here.', 'integrations.forbidden') : fromDatabaseError(expected.error, 'integrations.stage_failed');
  const counted = await db.from('import_staging_rows').select('id', { count: 'exact', head: true }).eq('organization_id', input.organizationId).eq('run_id', input.runId);
  if (counted.error) throw fromDatabaseError(counted.error, 'integrations.staging_list_failed');
  let staged = counted.count ?? 0;
  let at = 0;
  for (const rows of groups) {
    for (let offset = 0; offset < rows.length; offset += IMPORT_BATCH_SIZE) {
      const batch = rows.slice(offset, offset + IMPORT_BATCH_SIZE);
      at += batch.length;
      if (at <= staged) continue;
      staged = await stagePreparedRows(db, { organizationId: input.organizationId, runId: input.runId, rows: batch });
      if (Date.now() > deadline) return { staged, total };
    }
  }
  return { staged, total };
}

/** Prepares the whole of a pending import. */
export async function resumeImportStaging(db: Db, input: { organizationId: string; runId: string }): Promise<number> {
  return (await continueImportStaging(db, input)).staged;
}

export type ImportRunStatus = 'pending' | 'running' | 'completed' | 'completed_with_errors' | 'failed';

export type ImportRun = {
  id: string;
  resourceId: string | null;
  mappingId: string | null;
  connectorKey: string;
  /** What the run imports into, from its snapshotted mapping. */
  targetEntity: 'customer' | 'price_book_item';
  status: ImportRunStatus;
  rowsSeen: number;
  /** How many rows preparing will stage; absent on a run from before that was kept. */
  rowsExpected?: number | null;
  /** Waiting for the import worker, or being applied by it. */
  queued?: boolean;
  /** Why the worker stopped, for the person to read. */
  queueError?: string | null;
  rowsCreated: number;
  rowsUpdated: number;
  rowsSkipped: number;
  rowsFailed: number;
  startedAt: string;
  finishedAt: string | null;
};

export type StagingRowStatus = 'ready' | 'review' | 'duplicate' | 'invalid' | 'ignored' | 'applied' | 'failed';

/**
 * Why staging chose a row's action. `source`: linked to its contact by the source's stable ID.
 * `email`: the one contact with this email. `email_shared` / `email_unconfirmed`: contacts with this
 * email that a person must choose between (several share it, or the mapping does not trust email).
 * `phone`: contacts with this phone number and no email to tell them apart. `phone_in_file`,
 * `email_in_file`, `contact_in_file`: an earlier row of the same file.
 */
export type ImportMatchReason = 'name' | 'name_in_file' | 'source' | 'source_other_file' | 'source_deleted' | 'email' | 'email_shared' | 'email_unconfirmed' | 'phone' | 'phone_in_file' | 'email_in_file' | 'contact_in_file' | 'quality';
export type ImportRowDecision = 'create' | 'update' | 'skip';

/** What a translated import remembers about a staged row; null for a row staged by a column mapping. */
export function rowTranslation(row: Pick<StagingRow, 'normalized'>): RowTranslation | null {
  const translation = (row.normalized as { translation?: RowTranslation }).translation;
  return translation && typeof translation === 'object' && 'entity' in translation ? translation : null;
}

export type StagingRow = {
  id: string;
  sourceRecordKey: string;
  raw: Record<string, string>;
  normalized: Record<string, unknown>;
  validationErrors: string[];
  proposedAction: 'create' | 'update' | 'skip' | 'review';
  matchedCustomerId: string | null;
  /** The price book item a price book row matches or became. */
  matchedItemId: string | null;
  status: StagingRowStatus;
  matchReason: ImportMatchReason | null;
  /** Existing contacts this row might be; a person chooses, nothing acts on them alone. */
  candidateIds: string[];
  /** Whether a person decided this row's action rather than staging. */
  decided: boolean;
};

function toRun(row: {
  id: string;
  resource_id: string | null;
  mapping_id: string | null;
  connector_key: string;
  target: unknown;
  status: string;
  rows_seen: number;
  rows_expected: number | null;
  queued_at: string | null;
  queue_error: string | null;
  rows_created: number;
  rows_updated: number;
  rows_skipped: number;
  rows_failed: number;
  started_at: string;
  finished_at: string | null;
}): ImportRun {
  return {
    id: row.id,
    resourceId: row.resource_id,
    mappingId: row.mapping_id,
    connectorKey: row.connector_key,
    targetEntity: row.target === 'price_book_item' ? 'price_book_item' : 'customer',
    status: row.status as ImportRunStatus,
    rowsSeen: row.rows_seen,
    rowsExpected: row.rows_expected,
    queued: row.queued_at !== null,
    queueError: row.queue_error,
    rowsCreated: row.rows_created,
    rowsUpdated: row.rows_updated,
    rowsSkipped: row.rows_skipped,
    rowsFailed: row.rows_failed,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

const RUN_COLUMNS =
  'id, resource_id, mapping_id, connector_key, target:mapping_snapshot->>target_entity, status, rows_seen, rows_expected, queued_at, queue_error, rows_created, rows_updated, rows_skipped, rows_failed, started_at, finished_at';

/** Import runs, newest first; with `resourceId`, only that source's runs. */
export async function listImportRuns(db: Db, input: { organizationId: string; resourceId?: string }): Promise<ImportRun[]> {
  let query = db
    .from('import_runs')
    .select(RUN_COLUMNS)
    .eq('organization_id', input.organizationId);
  if (input.resourceId) query = query.eq('resource_id', input.resourceId);
  const { data, error } = await query.order('started_at', { ascending: false }).order('id');

  if (error) {
    throw fromDatabaseError(error, 'integrations.runs_list_failed');
  }
  return (data ?? []).map(toRun);
}

export const IMPORT_RUN_PAGE_SIZE = 10;

export type ImportRunPage = { rows: ImportRun[]; total: number; page: number; pageSize: number; pageCount: number };

/**
 * One page of import history, newest first (then id, so runs started together keep one place),
 * with the exact count. A page past the end reads nothing more and reports the last page, so the
 * caller can send the reader there.
 */
export async function listImportRunPage(db: Db, input: { organizationId: string; page: number; pageSize?: number }): Promise<ImportRunPage> {
  const pageSize = input.pageSize ?? IMPORT_RUN_PAGE_SIZE;
  const requested = Number.isSafeInteger(input.page) && input.page >= 1 ? Math.min(input.page, 1_000_000) : 1;
  const from = (requested - 1) * pageSize;
  const result = await db
    .from('import_runs')
    .select(RUN_COLUMNS, { count: 'exact' })
    .eq('organization_id', input.organizationId)
    .order('started_at', { ascending: false })
    .order('id')
    .range(from, from + pageSize - 1);
  if (result.error?.code === 'PGRST103' || (!result.error && (result.data ?? []).length === 0 && requested > 1)) {
    const counted = await db.from('import_runs').select('id', { count: 'exact', head: true }).eq('organization_id', input.organizationId);
    if (counted.error) throw fromDatabaseError(counted.error, 'integrations.runs_list_failed');
    const total = counted.count ?? 0;
    const last = Math.max(1, Math.ceil(total / pageSize));
    return { rows: [], total, page: last, pageSize, pageCount: last };
  }
  if (result.error) throw fromDatabaseError(result.error, 'integrations.runs_list_failed');
  const total = result.count ?? 0;
  return { rows: (result.data ?? []).map(toRun), total, page: requested, pageSize, pageCount: Math.max(1, Math.ceil(total / pageSize)) };
}

export async function getImportRun(
  db: Db,
  input: { organizationId: string; runId: string },
): Promise<ImportRun | null> {
  const { data, error } = await db
    .from('import_runs')
    .select(RUN_COLUMNS)
    .eq('organization_id', input.organizationId)
    .eq('id', input.runId)
    .maybeSingle();

  if (error) {
    throw fromDatabaseError(error, 'integrations.run_get_failed');
  }
  return data ? toRun(data) : null;
}

export const STAGING_PAGE_SIZE = 50;

/** What a run's rows come to, counted in the database: an import can hold more rows than a page should read. */
export type StagingSummary = { staged: number; ready: number; created: number; updated: number; review: number; duplicates: number; skipped: number; unclassified: number };

export async function getStagingSummary(db: Db, input: { organizationId: string; runId: string }): Promise<StagingSummary> {
  const { data, error } = await db.rpc('import_run_summary', { p_organization_id: input.organizationId, p_run_id: input.runId });
  if (error) throw fromDatabaseError(error, 'integrations.staging_list_failed');
  return data as unknown as StagingSummary;
}

export async function countStagingRows(db: Db, input: { organizationId: string; runId: string; status?: StagingRowStatus }): Promise<number> {
  let query = db.from('import_staging_rows').select('id', { count: 'exact', head: true }).eq('organization_id', input.organizationId).eq('run_id', input.runId);
  if (input.status) query = query.eq('status', input.status);
  const { count, error } = await query;
  if (error) throw fromDatabaseError(error, 'integrations.staging_list_failed');
  return count ?? 0;
}

/** A run's rows in staging order: all of them, or with `page` one page. */
export async function listStagingRows(
  db: Db,
  input: { organizationId: string; runId: string; status?: StagingRowStatus; page?: number },
): Promise<StagingRow[]> {
  let query = db
    .from('import_staging_rows')
    .select('id, source_record_key, raw, normalized, validation_errors, proposed_action, matched_customer_id, matched_price_item_id, status, match_reason, candidate_customer_ids, decided_by')
    .eq('organization_id', input.organizationId)
    .eq('run_id', input.runId)
    .order('created_at', { ascending: true });

  if (input.status) {
    query = query.eq('status', input.status);
  }

  const data = [];
  if (input.page) {
    const from = (input.page - 1) * STAGING_PAGE_SIZE;
    const page = await query.order('id').range(from, from + STAGING_PAGE_SIZE - 1);
    if (page.error) throw fromDatabaseError(page.error, 'integrations.staging_list_failed');
    data.push(...page.data);
  } else for (let offset = 0; ; offset += 1000) {
    const page = await query.order('id').range(offset, offset + 999);
    if (page.error) throw fromDatabaseError(page.error, 'integrations.staging_list_failed');
    data.push(...(page.data ?? []));
    if (!page.data || page.data.length < 1000) break;
  }

  return (data ?? []).map((row) => ({
    id: row.id,
    sourceRecordKey: row.source_record_key,
    raw: (row.raw ?? {}) as Record<string, string>,
    normalized: (row.normalized ?? {}) as Record<string, unknown>,
    validationErrors: Array.isArray(row.validation_errors) ? (row.validation_errors as string[]) : [],
    proposedAction: row.proposed_action as StagingRow['proposedAction'],
    matchedCustomerId: row.matched_customer_id,
    matchedItemId: row.matched_price_item_id,
    status: row.status as StagingRowStatus,
    matchReason: row.match_reason as ImportMatchReason | null,
    candidateIds: row.candidate_customer_ids ?? [],
    decided: row.decided_by !== null,
  }));
}

/** Opens a run and freezes the mapping it will use — see `begin_import_run`. */
export async function beginImportRun(
  db: Db,
  input: { organizationId: string; mappingId: string },
): Promise<string> {
  await requireActor(db);
  await requireImportPipeline(db);

  const { data, error } = await db.rpc('begin_import_run', {
    p_organization_id: input.organizationId,
    p_mapping_id: input.mappingId,
  });

  if (error) {
    if (error.code === '42501') {
      throw new DomainError('You cannot run imports here.', 'integrations.forbidden');
    }
    throw fromDatabaseError(error, 'integrations.begin_failed');
  }

  return data;
}

function normalizedRows(mapping: MappingField[], definitions: FieldDefinition[], sourceRows: { key: string; raw: Record<string, string> }[]): PreparedRow[] {
  return sourceRows.map(({ key, raw }) => {
    const { normalized, validationErrors } = normalizeImportRow(mapping, definitions, raw);
    return { key, raw, normalized, validation_errors: validationErrors, hold: false };
  });
}

/**
 * Parse a source's raw rows against a mapping, normalize and validate every one in this
 * process, then stage bounded batches. Matching against existing customers and
 * in-batch duplicate detection both happen server-side (`stage_import_rows`), under the same RLS
 * this caller's own session already carries.
 */
export async function stageRows(
  db: Db,
  input: {
    organizationId: string;
    runId: string;
    mapping: MappingField[];
    fieldDefinitions: FieldDefinition[];
    sourceRows: { key: string; raw: Record<string, string> }[];
  },
): Promise<number> {
  await requireActor(db);
  await requireImportPipeline(db);

  const rows = normalizedRows(input.mapping, input.fieldDefinitions, input.sourceRows);
  return stagePreparedRows(db, { organizationId: input.organizationId, runId: input.runId, rows });
}

/**
 * Stages rows already normalized — by a column mapping above, or by a translation plan — in
 * bounded batches. A `hold` row is one the translation could read but a person must confirm; the
 * database keeps it as Needs review until they decide.
 */
export async function stagePreparedRows(
  db: Db,
  input: {
    organizationId: string;
    runId: string;
    rows: { key: string; raw: Record<string, string>; normalized: NormalizedCustomerRow | PriceRow['normalized']; validation_errors: string[]; hold: boolean }[];
  },
): Promise<number> {
  await requireActor(db);
  await requireImportPipeline(db);
  const rows = input.rows.map((row, index) => ({
    // The row's own position in this upload — `stage_import_rows` ranks in-batch duplicates
    // by this, since Postgres cannot derive an ordinal from a jsonb array alongside an
    // explicit column definition list (`WITH ORDINALITY` refuses the combination).
    seq: index,
    source_record_key: row.key,
    raw: row.raw,
    normalized: row.normalized,
    validation_errors: row.validation_errors,
    hold: row.hold,
  }));

  if (rows.length === 0) {
    const { count, error } = await db.from('import_staging_rows').select('id', { count: 'exact', head: true })
      .eq('organization_id', input.organizationId).eq('run_id', input.runId);
    if (error) throw fromDatabaseError(error, 'integrations.staging_list_failed');
    return count ?? 0;
  }

  let count = 0;
  for (let offset = 0; offset < rows.length; offset += IMPORT_BATCH_SIZE) {
    const { data, error } = await db.rpc('stage_import_rows', {
      p_organization_id: input.organizationId,
      p_run_id: input.runId,
      p_rows: rows.slice(offset, offset + IMPORT_BATCH_SIZE),
    });
    if (error) {
      if (error.code === '42501') throw new DomainError('You cannot run imports here.', 'integrations.forbidden');
      throw new DomainError(`Stopped after ${offset} rows. Resume to continue.`, 'integrations.stage_failed');
    }
    count = data;
  }
  return count;
}

/** Apply one committed batch; another call resumes the same run. */
export async function applyImportRun(
  db: Db,
  input: { organizationId: string; runId: string },
): Promise<void> {
  await requireActor(db);
  await requireImportPipeline(db);

  const { error } = await db.rpc('apply_import_run', {
    p_organization_id: input.organizationId,
    p_run_id: input.runId,
  });

  if (error) {
    if (error.code === '42501') {
      throw new DomainError('You cannot run imports here.', 'integrations.forbidden');
    }
    if (error.code === '22023' && error.message.includes('already been applied')) {
      throw new DomainError('This import has already run.', 'integrations.already_applied');
    }
    if (error.code === '22023' && error.message.includes('Needs review')) {
      throw new DomainError(error.message, 'integrations.review_pending');
    }
    throw fromDatabaseError(error, 'integrations.apply_failed');
  }
}

/** Queues the whole import: the worker applies it batch by batch as this person, whether or not the page stays open. */
export async function queueImportRun(db: Db, input: { organizationId: string; runId: string }): Promise<void> {
  await requireActor(db);
  await requireImportPipeline(db);
  const { error } = await db.rpc('queue_import_run', { p_organization_id: input.organizationId, p_run_id: input.runId });
  if (error) decisionFailure(error);
}

/** Takes an import out of the queue. What was already imported stays, and it can be started again. */
export async function stopImportRun(db: Db, input: { organizationId: string; runId: string }): Promise<void> {
  await requireActor(db);
  const { error } = await db.rpc('stop_import_run', { p_organization_id: input.organizationId, p_run_id: input.runId });
  if (error) decisionFailure(error);
}

/** The database's refusals of a decision are written for the person deciding; anything else is a failure. */
function decisionFailure(error: { code?: string; message: string }): never {
  if (error.code === '42501') throw new DomainError('You cannot run imports here.', 'integrations.forbidden');
  if (error.code === '22023' && /^[A-Z]/.test(error.message)) throw new DomainError(error.message, 'integrations.decision_refused');
  throw fromDatabaseError(error, 'integrations.decision_failed');
}

/**
 * A person's decision on one staged row before applying: create a new contact, update one of the
 * contacts it might be (`customerId`, from its candidates or its match), or skip it.
 */
export async function decideImportRow(
  db: Db,
  input: { organizationId: string; runId: string; rowId: string; decision: ImportRowDecision; customerId?: string | null },
): Promise<void> {
  await requireActor(db);
  const { error } = await db.rpc('decide_import_row', {
    p_organization_id: input.organizationId, p_run_id: input.runId, p_row_id: input.rowId,
    p_decision: input.decision, p_customer_id: (input.customerId ?? null) as string,
  });
  if (error) decisionFailure(error);
}

/** Skips every row still marked Needs review, in one step. Returns how many were skipped. */
export async function skipUndecidedImportRows(db: Db, input: { organizationId: string; runId: string }): Promise<number> {
  await requireActor(db);
  const { data, error } = await db.rpc('skip_undecided_import_rows', { p_organization_id: input.organizationId, p_run_id: input.runId });
  if (error) decisionFailure(error);
  return data ?? 0;
}
