'use server';
import { gunzipSync } from 'node:zlib';
import { syncLibraryResource } from '@/features/integrations/connections/library-actions';
import { BUCKET } from '@/lib/domain/documents/documents';
import { supabaseFileStore } from '@/lib/adapters/storage/supabase-file-store';

import { redirect } from 'next/navigation';
import { CONTACT_LIFECYCLES, type ContactLifecycle } from '@/lib/domain/customers/classification';
import { getDb } from '@/lib/db/server';
import { DomainError, fromDatabaseError } from '@/lib/domain/errors';
import { uploadImportFile, attachLibraryFileForImport, getResource, getResourceSync } from '@/lib/domain/integrations/resources';
import {
  configureCrmImportSync,
  createMapping,
  findSyncMapping,
  prepareImportFields,
  translationMappingFields,
  priceBookMappingFields,
  type MappingField,
  type MappingFieldTransform,
  type MappingTarget,
} from '@/lib/domain/integrations/mappings';
import { beginImportRun, continueImportStaging, requireImportPipeline } from '@/lib/domain/integrations/import-runs';
import { BUSINESS_FIELDS } from '@/lib/domain/integrations/translation/adapter';
import { INTERPRETATION_IDS, type InterpretationDecision, type InterpretationId } from '@/lib/domain/integrations/translation/interpretations';
import { CONCEPTS, type Concept, type ConceptMapping } from '@/lib/domain/integrations/translation/discovery';
import { inspectImportSource } from '@/lib/domain/integrations/translation/inspect';
import { validatePlan, type TranslationPlan } from '@/lib/domain/integrations/translation/plan';
import { PRICE_CONCEPTS, inspectPriceBookSource, validatePriceBookPlan, type PriceBookPlan, type PriceMapping } from '@/lib/domain/integrations/translation/price-book';
import { requireOrganization } from '@/lib/route/organization';
import { importDestination, libraryImportHref, libraryNewImportHref } from '@/lib/route/library';
import { loadConfigurationContext } from '@/lib/route/workspace-configuration';
import { loadContactImportSources, type ContactImportSources } from '@/lib/application/crm/contact-import';
import { getConnection } from '@/lib/domain/integrations/connections';
import { checkConnection } from '@/lib/domain/integrations/oauth';

/** One byte past the import limit, so a file over it is refused by the ordinary size check. */
const MAX_OPENED_BYTES = 25 * 1024 * 1024 + 1;
/** How long one request prepares rows for; the import's page continues the rest. */
const FIRST_STAGING_MS = 8_000;

export type UploadState = { error: string | null };

export async function contactImportSourcesAction(organizationId: string): Promise<{ sources: ContactImportSources | null; error: string | null }> {
  const { db, organization, gate } = await loadConfigurationContext(organizationId);
  if (!organization.capabilities.includes('integration.manage') || !organization.capabilities.some(capability => capability === 'customer.create' || capability === 'customer.update')) {
    return { sources: null, error: 'Your role cannot import contacts.' };
  }
  try { return { sources: await loadContactImportSources(db, organizationId, gate), error: null }; }
  catch (error) { if (error instanceof DomainError) return { sources: null, error: error.message }; throw error; }
}

export async function refreshContactImportAccountAction(organizationId: string, connectionId: string): Promise<{ sources: ContactImportSources | null; error: string | null }> {
  const { db, organization, gate } = await loadConfigurationContext(organizationId);
  if (!organization.capabilities.includes('integration.manage') || !organization.capabilities.some(capability => capability === 'customer.create' || capability === 'customer.update')) return { sources: null, error: 'Your role cannot import contacts.' };
  try {
    const connection = await getConnection(db, { organizationId, connectionId });
    if (!connection || !['google_workspace', 'microsoft_365'].includes(connection.connectorKey)) return { sources: null, error: 'That account is unavailable.' };
    await checkConnection(db, { connectionId });
    return { sources: await loadContactImportSources(db, organizationId, gate), error: null };
  } catch (error) { if (error instanceof DomainError) return { sources: null, error: error.message }; throw error; }
}

export async function importContactWorksheetAction(_previous: { error: string | null }, form: FormData): Promise<{ error: string | null }> {
  const organizationId = String(form.get('organizationId') ?? '');
  const resourceId = String(form.get('resourceId') ?? '');
  const { db, organization } = await requireOrganization(organizationId);
  if (!organization.capabilities.includes('integration.manage') || !organization.capabilities.some(capability => capability === 'customer.create' || capability === 'customer.update')) return { error: 'Your role cannot import contacts.' };
  try {
    const found = await getResource(db, { organizationId, resourceId });
    const resource = found && found.status === 'active' && ['google_sheet', 'microsoft_workbook'].includes(found.resourceType) ? found : null;
    const connection = resource?.connectionId ? await getConnection(db, { organizationId, connectionId: resource.connectionId }) : null;
    if (!resource || !connection || connection.status !== 'active') return { error: 'Choose a worksheet from a connected account.' };
    const syncForm = new FormData();
    syncForm.set('organizationId', organizationId); syncForm.set('resourceId', resourceId); syncForm.set('intent', 'enable');
    for (const key of ['range', 'worksheet', 'key_column']) if (form.has(key)) syncForm.set(key, String(form.get(key)));
    const result = await syncLibraryResource({ error: null, message: null }, syncForm);
    if (result.error) return { error: result.error };
    const sync = await getResourceSync(db, organizationId, resourceId);
    if (sync?.state !== 'idle' || !sync.last_success_at) return { error: result.message ?? 'Synchronization has not finished. Try again when it completes.' };
  } catch (error) { if (error instanceof DomainError) return { error: error.message }; throw error; }
  redirect(libraryNewImportHref(organizationId, resourceId));
}

export async function uploadSourceAction(
  _previous: UploadState,
  formData: FormData,
): Promise<UploadState> {
  const db = await getDb();
  const organizationId = String(formData.get('organizationId') ?? '');
  await requireOrganization(organizationId);
  let file = formData.get('file');

  if (!(file instanceof File)) {
    return { error: 'Choose a file first.' };
  }
  // The browser compresses a large file on its way here, because the host refuses a large request.
  // Opening it is bounded: nothing past what an import accepts is ever held.
  if (formData.get('compressed') === 'gzip') {
    try {
      file = new File([new Uint8Array(gunzipSync(Buffer.from(await file.arrayBuffer()), { maxOutputLength: MAX_OPENED_BYTES }))], file.name, { type: 'text/csv' });
    } catch {
      return { error: 'That file could not be read, or is too large to import.' };
    }
  }

  const into = importDestination(formData.get('into'));
  let resourceId: string;
  try {
    await requireImportPipeline(db);
    const uploaded = await uploadImportFile(db, { files: supabaseFileStore(db, BUCKET), organizationId, file });
    resourceId = uploaded.resourceId;
    // Contact fields are named by a contact source's headers; a price book source names none.
    if (into === 'contacts') await prepareImportFields(db, organizationId, uploaded.parsed.headers);
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message };
    throw error;
  }

  redirect(libraryNewImportHref(organizationId, resourceId, into));
}

function parseTarget(value: string): MappingTarget {
  if (value.startsWith('core:')) {
    return { kind: 'core', field: value.slice(5) as 'name' | 'email' | 'phone' | 'lifecycle' | 'lead_temperature' | 'contact_type' | 'company_contact_id' | 'affiliation_title' };
  }
  if (value.startsWith('custom:')) {
    return { kind: 'custom', key: value.slice(7) };
  }
  if (value.startsWith('location:') && ['address', 'city', 'province'].includes(value.slice(9))) {
    return { kind: 'location', field: value.slice(9) as 'address' | 'city' | 'province' };
  }
  return { kind: 'ignore' };
}

export async function createMappingAndStageAction(formData: FormData): Promise<void> {
  const db = await getDb();
  const organizationId = String(formData.get('organizationId') ?? '');
  await requireOrganization(organizationId);
  const resourceId = String(formData.get('resourceId') ?? '');
  const headers = formData.getAll('header').map(String);

  const fields: MappingField[] = headers.map((header, index) => ({
    sourceColumn: header,
    target: parseTarget(String(formData.get(`target_${index}`) ?? 'ignore')),
    transform: (String(formData.get(`transform_${index}`) ?? 'none') as MappingFieldTransform),
  }));

  const fixedType=String(formData.get('contactType') ?? '');
  if(['person','company'].includes(fixedType)){
    for(const field of fields)if(field.target.kind==='core' && field.target.field==='contact_type')field.target={kind:'ignore'};
    fields.push({sourceColumn:'__fixed_contact_type',fixedValue:fixedType,target:{kind:'core',field:'contact_type'},transform:'none'});
  }
  // A source-wide lifecycle applies only to contacts this import creates; a valid lifecycle column
  // still wins per row, and existing contacts keep theirs. Absent both, new rows are Unclassified.
  const defaultLifecycle=String(formData.get('defaultLifecycle') ?? '');
  if(CONTACT_LIFECYCLES.includes(defaultLifecycle as ContactLifecycle))fields.push({sourceColumn:'__default_lifecycle',fixedValue:defaultLifecycle,target:{kind:'core',field:'default_lifecycle'},transform:'none'});
  const backTo = libraryNewImportHref(organizationId, resourceId);

  let runId: string | undefined;
  try {
    const mappingId = await createMapping(db, {
      organizationId,
      resourceId,
      fields,
      dedupeKey: formData.get('dedupeKey') === 'email' ? 'email' : null,
    });

    const sync = await configureCrmImportSync(db, organizationId, mappingId, formData.get('mode') === 'sync');
    if (sync.error) throw fromDatabaseError(sync.error, 'integrations.sync_configuration_failed');
    runId = await beginImportRun(db, { organizationId, mappingId });

    await continueImportStaging(db, { organizationId, runId, budgetMs: FIRST_STAGING_MS });
  } catch (error) {
    if (error instanceof DomainError) {
      if (runId) redirect(libraryImportHref(organizationId, runId, `?stageError=${encodeURIComponent(error.message)}`));
      redirect(`${backTo}&error=${encodeURIComponent(error.message)}`);
    }
    throw error;
  }

  redirect(libraryImportHref(organizationId, runId));
}

/**
 * Saves a translation plan as the import's mapping and stages the source under it: every
 * business, then every person. The plan is read back from the interpretation form and validated
 * against the source's own columns, so a stale or hand-made form cannot name a column that is
 * not there. Nothing is written to Contacts; the next step reviews what staging decided.
 */
export async function createTranslationAndStageAction(formData: FormData): Promise<void> {
  const organizationId = String(formData.get('organizationId') ?? '');
  const resourceId = String(formData.get('resourceId') ?? '');
  const { db, organization } = await requireOrganization(organizationId);
  const backTo = `${libraryNewImportHref(organizationId, resourceId)}&mode=translate`;
  if (!organization.capabilities.includes('integration.manage')) redirect(`${backTo}&error=${encodeURIComponent('Your role cannot import contacts.')}`);

  const mapping: ConceptMapping = {};
  for (const concept of CONCEPTS) {
    const column = String(formData.get(`concept_${concept}`) ?? '');
    if (column) mapping[concept as Concept] = column;
  }
  const decisions = Object.fromEntries(INTERPRETATION_IDS.map((id) => [id, formData.get(`interpretation_${id}`) === 'approved' ? 'approved' : 'rejected'])) as Record<InterpretationId, InterpretationDecision>;
  const extraFields: Record<string, string> = {};
  for (const column of formData.getAll('extra_column').map(String)) {
    const key = String(formData.get(`extra_${column}`) ?? '');
    if (key) extraFields[column] = key;
  }
  const defaultLifecycle = String(formData.get('defaultLifecycle') ?? '');
  const draft: TranslationPlan = {
    version: 1, mapping, decisions, extraFields,
    defaultLifecycle: CONTACT_LIFECYCLES.includes(defaultLifecycle as ContactLifecycle) ? defaultLifecycle : null,
    suppression: formData.get('suppression') === 'omit' ? 'omit' : 'reference',
  };

  let runId: string | undefined;
  try {
    await requireImportPipeline(db);
    const inspection = await inspectImportSource(db, { organizationId, resourceId });
    const plan = validatePlan({ ...draft, signature: inspection.plan.signature, offered: inspection.plan.offered }, inspection.discovery.columns.map((column) => column.name));
    // The business's own fields need `field.manage`; without it the values stay with the source row and review says so.
    try { await prepareImportFields(db, organizationId, [], BUSINESS_FIELDS.map(([key]) => key)); }
    catch (error) { if (!(error instanceof DomainError)) throw error; }
    const mappingId = await createMapping(db, { organizationId, resourceId, fields: translationMappingFields(plan), dedupeKey: 'email' });
    runId = await beginImportRun(db, { organizationId, mappingId });
    await continueImportStaging(db, { organizationId, runId, budgetMs: FIRST_STAGING_MS });
  } catch (error) {
    if (error instanceof DomainError) {
      if (runId) redirect(libraryImportHref(organizationId, runId, `?stageError=${encodeURIComponent(error.message)}`));
      redirect(`${backTo}&error=${encodeURIComponent(error.message)}`);
    }
    throw error;
  }
  redirect(libraryImportHref(organizationId, runId));
}

export async function selectLibraryFileAction(formData: FormData): Promise<void> {
  const organizationId = String(formData.get('organizationId') ?? '');
  const { db } = await requireOrganization(organizationId);
  const into = importDestination(formData.get('into'));
  let resourceId: string;
  try { resourceId = await attachLibraryFileForImport(db, organizationId, String(formData.get('documentId') ?? '')); }
  catch (error) {
    if (error instanceof DomainError) {
      const back = libraryNewImportHref(organizationId, undefined, into);
      redirect(`${back}${back.includes('?') ? '&' : '?'}error=${encodeURIComponent(error.message)}`);
    }
    throw error;
  }
  redirect(libraryNewImportHref(organizationId, resourceId, into));
}

/** Reuses the saved mapping and the same review/apply command as an initial import. */
export async function reviewCrmSyncAction(formData: FormData): Promise<void> {
  const organizationId = String(formData.get('organizationId') ?? '');
  const { db } = await requireOrganization(organizationId);
  const mappingId = String(formData.get('mappingId') ?? '');
  const resourceId = String(formData.get('resourceId') ?? '');
  let runId: string;
  try {
    const mapping = await findSyncMapping(db, organizationId, resourceId, mappingId);
    if (mapping.error) throw new DomainError('That synchronized mapping is unavailable.', 'integrations.mapping_missing');
    const state = await getResourceSync(db, organizationId, resourceId);
    if (!state?.enabled) throw new DomainError('Enable Library synchronization before refreshing CRM.', 'integrations.sync_incomplete');
    const refresh = new FormData();
    refresh.set('organizationId', organizationId); refresh.set('resourceId', resourceId); refresh.set('intent', 'enable');
    for (const [key, value] of Object.entries(state.parameters as Record<string, unknown>)) refresh.set(key, String(value));
    const result = await syncLibraryResource({error:null,message:null}, refresh);
    if (result.error) throw new DomainError(result.error, 'integrations.sync_failed');
    runId = await beginImportRun(db, { organizationId, mappingId });
    await continueImportStaging(db, { organizationId, runId, budgetMs: FIRST_STAGING_MS });
  } catch (error) { if (error instanceof DomainError) redirect(`${libraryNewImportHref(organizationId, resourceId)}&error=${encodeURIComponent(error.message)}`); throw error; }
  redirect(libraryImportHref(organizationId, runId));
}

export async function disableCrmSyncAction(formData: FormData): Promise<void> {
  const organizationId = String(formData.get('organizationId') ?? '');
  const { db } = await requireOrganization(organizationId);
  const result = await configureCrmImportSync(db, organizationId, String(formData.get('mappingId') ?? ''), false);
  if (result.error) throw fromDatabaseError(result.error, 'integrations.sync_configuration_failed');
  redirect(`/organizations/${organizationId}/library/sources/${String(formData.get('resourceId') ?? '')}`);
}

/**
 * Saves a price book plan as the import's mapping and stages the source under it. The plan is
 * read back from the form and validated against the source's own columns; nothing is written to
 * the price book here. The next step reviews which items are new, which change and which are left out.
 */
export async function createPriceBookImportAction(formData: FormData): Promise<void> {
  const organizationId = String(formData.get('organizationId') ?? '');
  const resourceId = String(formData.get('resourceId') ?? '');
  const { db, organization } = await requireOrganization(organizationId);
  const backTo = libraryNewImportHref(organizationId, resourceId, 'price_book');
  if (!organization.capabilities.includes('integration.manage') || !organization.capabilities.includes('price.manage')) {
    redirect(`${backTo}&error=${encodeURIComponent('Your role cannot import into the price book.')}`);
  }
  const mapping: PriceMapping = {};
  for (const concept of PRICE_CONCEPTS) {
    const column = String(formData.get(`concept_${concept}`) ?? '');
    if (column) mapping[concept] = column;
  }
  const draft: PriceBookPlan = { version: 1, mapping, defaultUnit: String(formData.get('defaultUnit') ?? '') || null };

  let runId: string | undefined;
  try {
    await requireImportPipeline(db);
    const inspection = await inspectPriceBookSource(db, { organizationId, resourceId });
    const plan = validatePriceBookPlan({ ...draft, signature: inspection.plan.signature }, inspection.columns.map((column) => column.name));
    const mappingId = await createMapping(db, { organizationId, resourceId, fields: priceBookMappingFields(plan) });
    runId = await beginImportRun(db, { organizationId, mappingId });
    await continueImportStaging(db, { organizationId, runId, budgetMs: FIRST_STAGING_MS });
  } catch (error) {
    if (error instanceof DomainError) {
      if (runId) redirect(libraryImportHref(organizationId, runId, `?stageError=${encodeURIComponent(error.message)}`));
      redirect(`${backTo}&error=${encodeURIComponent(error.message)}`);
    }
    throw error;
  }
  redirect(libraryImportHref(organizationId, runId));
}
