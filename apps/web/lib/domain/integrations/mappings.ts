import { isFalseWord, isTrueWord, leadStatusDefaults } from '@/lib/domain/integrations/translation/normalize';
import { normalizePhoneNumber, PHONE_INPUT_ERROR } from '@/lib/phone';
import { CONTACT_LIFECYCLES, LEAD_TEMPERATURES } from '@/lib/domain/customers/classification';
import type { Db } from '@/lib/db/types';
import { DomainError, fromDatabaseError } from '@/lib/domain/errors';
import { requireActor } from '@/lib/domain/tenancy/actor';
import {
  parseCustom,
  createFieldDefinition,
  listFieldDefinitions,
  type CustomInput,
  type CustomValues,
  type FieldDefinition,
} from '@/lib/domain/fields/field-definitions';
import type { TranslationPlan } from '@/lib/domain/integrations/translation/plan';
import type { PriceBookPlan } from '@/lib/domain/integrations/translation/price-book';

/**
 * Optional company facts use the existing tenant field registry, not new Customer columns. A
 * column mapping creates the fields its headers name; a translated import names the fields its
 * businesses will carry (`BUSINESS_FIELDS`) through `keys`.
 */
export async function prepareImportFields(db: Db, organizationId: string, headers: string[], keys: readonly string[] = []): Promise<void> {
  const definitions = await listFieldDefinitions(db, { organizationId, entityType: 'customer' });
  const fields = [
    ['owner_name', 'Contact name', 'text'], ['website', 'Website', 'text'],
    ['industry', 'Industry', 'text'], ['sic_code', 'SIC code', 'text'],
    ['estimated_revenue_band', 'Estimated revenue band', 'text'],
    ['team_size_band', 'Team size band', 'text'], ['do_not_call', 'Do not call', 'boolean'],
    ['lead_status', 'Source lead status', 'text'],
    ['estimated_revenue', 'Estimated revenue', 'number'], ['estimated_employees', 'Estimated employees', 'number'],
    ['postal_code', 'Postal code', 'text'], ['province', 'Province', 'text'],
  ] as const;
  for (const [key, label, kind] of fields) {
    if (!(headers.includes(key) || keys.includes(key)) || definitions.some((definition) => definition.key === key)) continue;
    await createFieldDefinition(db, { organizationId, entityType: 'customer', key, label, kind, required: false });
  }
}

/**
 * What a source column becomes. `ignore` and `custom` cover an open-ended source; `core` is the
 * closed set of columns `customers` itself has (the custom-field registry rule — nothing else is a real column to target).
 * `translation` is the one field of a translated import: the whole source read as businesses,
 * people, links, addresses and telephones under a saved plan (`translation/plan.ts`). `price_book`
 * is the one field of a price book import: the whole source read as items (`translation/price-book.ts`).
 */
export type MappingTarget =
  | { kind: 'ignore' }
  | { kind: 'core'; field: 'name' | 'email' | 'phone' | 'lifecycle' | 'lead_temperature' | 'contact_type' | 'company_contact_id' | 'affiliation_title' }
  /** A source-wide lifecycle for rows this import creates; never applied to an existing contact (V1.4). Only ever a fixed value, never suggested. */
  | { kind: 'core'; field: 'default_lifecycle' }
  | { kind: 'location'; field: 'address' | 'city' | 'province' }
  | { kind: 'custom'; key: string }
  | { kind: 'translation'; plan: TranslationPlan }
  | { kind: 'price_book'; plan: PriceBookPlan };

/** The whole-source field of a translated import, when a mapping is one. */
export function translationPlanOf(fields: readonly MappingField[]): TranslationPlan | null {
  const field = fields.find((candidate) => candidate.target.kind === 'translation');
  return field && field.target.kind === 'translation' ? field.target.plan : null;
}

/** The whole-source field of a price book import, when a mapping is one. */
export function priceBookPlanOf(fields: readonly MappingField[]): PriceBookPlan | null {
  const field = fields.find((candidate) => candidate.target.kind === 'price_book');
  return field && field.target.kind === 'price_book' ? field.target.plan : null;
}

/** The one mapping field a price book import saves. */
export function priceBookMappingFields(plan: PriceBookPlan): MappingField[] {
  return [{ sourceColumn: '*', target: { kind: 'price_book', plan }, transform: 'none' }];
}

/** The one mapping field a translated import saves. */
export function translationMappingFields(plan: TranslationPlan): MappingField[] {
  return [{ sourceColumn: '*', target: { kind: 'translation', plan }, transform: 'none' }];
}

/**
 * A normalization step applied before validation, not a field kind of its own (the custom-field registry rule names the six
 * kinds and this isn't a seventh) — `url` and `e164` clean up a value the way a person retyping
 * it by hand would, and still land in a `text` custom field afterward.
 */
export type MappingFieldTransform = 'none' | 'trim_lowercase' | 'e164' | 'url' | 'integer';

export type MappingField = {
  sourceColumn: string;
  fixedValue?: string;
  target: MappingTarget;
  transform: MappingFieldTransform;
};

export type IntegrationMapping = {
  id: string;
  resourceId: string;
  targetEntity: 'customer' | 'price_book_item';
  syncMode?: 'import' | 'sync';
  fields: MappingField[];
  dedupeKey: string | null;
  createdAt: string;
};

export async function listMappings(
  db: Db,
  input: { organizationId: string; resourceId: string },
): Promise<IntegrationMapping[]> {
  const { data, error } = await db
    .from('integration_mappings')
    .select('id, resource_id, target_entity, mapping, dedupe_key, sync_mode, created_at')
    .eq('organization_id', input.organizationId)
    .eq('resource_id', input.resourceId)
    .order('created_at', { ascending: false });

  if (error) {
    throw fromDatabaseError(error, 'integrations.mappings_list_failed');
  }

  return (data ?? []).map(toMapping);
}

/**
 * The newest plan of one kind this business saved for a source with the same columns, from any
 * earlier import (a new upload is a new source, so the lookup is by columns, not by source).
 * Row-level security limits it to the caller's own business.
 */
export async function findSavedPlan<Plan>(
  db: Db,
  input: { organizationId: string; signature: string; kind: 'translation' | 'price_book' },
): Promise<Plan | null> {
  if (!input.signature) return null;
  const { data, error } = await db
    .from('integration_mappings')
    .select('mapping')
    .eq('organization_id', input.organizationId)
    // As JSON text: a list value would be sent as a Postgres array, not as jsonb.
    .contains('mapping', JSON.stringify([{ target: { kind: input.kind, plan: { signature: input.signature } } }]))
    .order('created_at', { ascending: false })
    .limit(1);

  if (error) {
    throw fromDatabaseError(error, 'integrations.mappings_list_failed');
  }

  const fields = data?.[0]?.mapping;
  const field = Array.isArray(fields) ? (fields as MappingField[]).find((candidate) => candidate.target.kind === input.kind) : undefined;
  return field && 'plan' in field.target ? (field.target.plan as Plan) : null;
}

/** The newest contact translation this business saved for a source with the same columns. */
export function findSavedTranslation(db: Db, input: { organizationId: string; signature: string }): Promise<TranslationPlan | null> {
  return findSavedPlan<TranslationPlan>(db, { ...input, kind: 'translation' });
}

export async function getMapping(
  db: Db,
  input: { organizationId: string; mappingId: string },
): Promise<IntegrationMapping | null> {
  const { data, error } = await db
    .from('integration_mappings')
    .select('id, resource_id, target_entity, mapping, dedupe_key, sync_mode, created_at')
    .eq('organization_id', input.organizationId)
    .eq('id', input.mappingId)
    .maybeSingle();

  if (error) {
    throw fromDatabaseError(error, 'integrations.mapping_get_failed');
  }
  return data ? toMapping(data) : null;
}

function toMapping(row: {
  id: string;
  resource_id: string;
  target_entity: string;
  mapping: unknown;
  sync_mode?: string;
  dedupe_key: string | null;
  created_at: string;
}): IntegrationMapping {
  return {
    id: row.id,
    resourceId: row.resource_id,
    targetEntity: row.target_entity === 'price_book_item' ? 'price_book_item' : 'customer',
    syncMode: row.sync_mode === 'sync' ? 'sync' : 'import',
    fields: Array.isArray(row.mapping) ? (row.mapping as MappingField[]) : [],
    dedupeKey: row.dedupe_key,
    createdAt: row.created_at,
  };
}

export async function createMapping(
  db: Db,
  input: {
    organizationId: string;
    resourceId: string;
    fields: MappingField[];
    dedupeKey?: string | null;
  },
): Promise<string> {
  await requireActor(db);

  if (input.fields.length === 0) {
    throw new DomainError('Map at least one column before continuing.', 'integrations.mapping_empty');
  }
  const priceBook = priceBookPlanOf(input.fields) !== null;
  if (priceBook && input.fields.length !== 1) {
    throw new DomainError('A price book import reads the whole source under its plan and maps no separate columns.', 'integrations.mapping_invalid');
  }
  const translated = priceBook || translationPlanOf(input.fields) !== null;
  if (translated && input.fields.length !== 1) {
    throw new DomainError('A translated import reads the whole source under its plan and maps no separate columns.', 'integrations.mapping_invalid');
  }
  if (!translated && !input.fields.some((field) => field.target.kind === 'core' && field.target.field === 'name')) {
    throw new DomainError('Something has to map to Name.', 'integrations.mapping_needs_name');
  }

  const { data, error } = await db.rpc('record_integration_mapping', {
    p_organization_id: input.organizationId,
    p_resource_id: input.resourceId,
    p_target_entity: priceBook ? 'price_book_item' : 'customer',
    p_mapping: input.fields,
    p_dedupe_key: (input.dedupeKey ?? null) as string,
  });

  if (error) {
    if (error.code === '42501') {
      throw new DomainError('You cannot create mappings here.', 'integrations.forbidden');
    }
    throw fromDatabaseError(error, 'integrations.mapping_create_failed');
  }

  return data;
}

// ---------------------------------------------------------------------------
// Suggesting a mapping — deterministic, not a model. See CLAUDE.md: honest and testable first;
// an AI-assisted upgrade is a separable later change, the same propose/apply shape the draft-then-apply rule already
// uses elsewhere.
// ---------------------------------------------------------------------------

const CORE_SYNONYMS: Record<'name' | 'email' | 'phone' | 'lifecycle' | 'lead_temperature' | 'contact_type' | 'company_contact_id' | 'affiliation_title', string[]> = {
  contact_type:['contacttype','entitytype'],
  company_contact_id:['companycontactid'],
  affiliation_title:['affiliationtitle','jobtitle'],
  lifecycle: ['lifecycle', 'contactlifecycle'],
  lead_temperature: ['leadtemperature', 'temperature'],
  name: ['name', 'businessname', 'companyname', 'company', 'fullname', 'customername', 'contactname'],
  email: ['email', 'emailaddress', 'contactemail', 'e_mail'.replace(/_/g, '')],
  phone: ['phone', 'phonenumber', 'telephone', 'contactphone', 'phonee164', 'mobile', 'cell'],
};

function normalizeHeader(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function defaultTransform(field: 'name' | 'email' | 'phone' | 'lifecycle' | 'lead_temperature' | 'contact_type' | 'company_contact_id' | 'affiliation_title'): MappingFieldTransform {
  if (field === 'email') return 'trim_lowercase';
  if (field === 'phone') return 'e164';
  return 'none';
}

/** One column, one guess — never applied silently; the mapping table shows every guess for review before anything is staged. */
export function suggestMapping(headers: string[], definitions: FieldDefinition[]): MappingField[] {
  const usedCore = new Set<string>();

  return headers.map((header) => {
    const normalized = normalizeHeader(header);
    const locationField = normalized === 'address' || normalized === 'streetaddress' ? 'address'
      : normalized === 'city' ? 'city' : normalized === 'province' || normalized === 'region' ? 'province' : null;
    if (locationField) {
      return { sourceColumn: header, target: { kind: 'location', field: locationField }, transform: 'none' } satisfies MappingField;
    }

    for (const [coreField, synonyms] of Object.entries(CORE_SYNONYMS) as [
      'name' | 'email' | 'phone' | 'lifecycle' | 'lead_temperature' | 'contact_type' | 'company_contact_id' | 'affiliation_title',
      string[],
    ][]) {
      if (!usedCore.has(coreField) && synonyms.includes(normalized)) {
        usedCore.add(coreField);
        return {
          sourceColumn: header,
          target: { kind: 'core', field: coreField },
          transform: defaultTransform(coreField),
        } satisfies MappingField;
      }
    }

    const definition = definitions.find(
      (candidate) => normalizeHeader(candidate.key) === normalized || normalizeHeader(candidate.label) === normalized,
    );
    if (definition) {
      return {
        sourceColumn: header,
        target: { kind: 'custom', key: definition.key },
        transform: definition.kind === 'number' ? 'integer' : 'none',
      } satisfies MappingField;
    }

    return { sourceColumn: header, target: { kind: 'ignore' }, transform: 'none' } satisfies MappingField;
  });
}

// ---------------------------------------------------------------------------
// Applying a mapping to one source row — the same validation every other write into `custom`
// already runs (`parseCustom`), reused rather than reimplemented (a rule needed
// by a second caller is extracted first, then called twice; never copied).
// ---------------------------------------------------------------------------

export type NormalizedCustomerRow = {
  lifecycle?: string;
  /** Used only when creating, and only when no valid row-level lifecycle was mapped. */
  default_lifecycle?: string;
  lead_temperature?: string;
  /** Used only when creating, and only when no temperature was mapped: what the source's lead status suggests. */
  default_lead_temperature?: string;
  contact_type?: string;
  company_contact_id?: string;
  affiliation_title?: string;
  name: string;
  email: string | null;
  phone: string | null;
  custom: CustomValues;
  location: { address: string | null; city: string | null; province: string | null };
};

export function importValue(raw: string | null | undefined): string {
  const value = (raw ?? '').trim();
  return /^(null|none|nan)$/i.test(value) ? '' : value;
}

function applyTransform(
  transform: MappingFieldTransform,
  raw: string,
  sourceColumn: string,
): { value: string; warning: string | null } {
  const trimmed = importValue(raw);
  if (trimmed.length === 0) return { value: '', warning: null };

  switch (transform) {
    case 'trim_lowercase':
      return { value: trimmed.toLowerCase(), warning: null };
    case 'e164': {
      const normalized = normalizePhoneNumber(trimmed);
      return { value: normalized ?? trimmed, warning: normalized ? null : PHONE_INPUT_ERROR };
    }
    case 'url': {
      const looksLikeUrl = /^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+([/?#].*)?$/i.test(trimmed);
      return {
        value: trimmed,
        warning: looksLikeUrl ? null : `“${sourceColumn}”: “${trimmed}” doesn’t look like a website address.`,
      };
    }
    case 'integer': {
      const digits = trimmed.replace(/[^\d-]/g, '');
      const parsed = Number.parseInt(digits, 10);
      return {
        value: Number.isFinite(parsed) ? String(parsed) : '',
        warning: Number.isFinite(parsed) ? null : `“${sourceColumn}”: “${trimmed}” isn’t a whole number.`,
      };
    }
    case 'none':
    default:
      return { value: trimmed, warning: null };
  }
}

/**
 * One source row → one candidate customer, plus every problem found along the way. Never
 * throws — a row with problems is still returned, marked, so the caller can stage it as
 * `invalid` rather than losing it silently.
 */
export function normalizeImportRow(
  fields: MappingField[],
  definitions: FieldDefinition[],
  raw: Record<string, string>,
): { normalized: NormalizedCustomerRow; validationErrors: string[] } {
  const errors: string[] = [];
  const classification: { lifecycle?: string; default_lifecycle?: string; lead_temperature?: string; default_lead_temperature?: string; contact_type?: string; company_contact_id?: string; affiliation_title?: string } = {};
  let name = '';
  let email: string | null = null;
  let phone: string | null = null;
  const customInput: CustomInput = {};
  const location: NormalizedCustomerRow['location'] = { address: null, city: null, province: null };

  for (const field of fields) {
    if (field.target.kind === 'ignore' || field.target.kind === 'translation' || field.target.kind === 'price_book') continue;

    const { value, warning } = applyTransform(field.transform, field.fixedValue ?? raw[field.sourceColumn] ?? '', field.sourceColumn);
    if (warning) errors.push(warning);

    if (field.target.kind === 'core') {
      if (field.target.field === 'name') name = value;
      else if (field.target.field === 'email') email = value || null;
      else if (field.target.field === 'phone') phone = value || null;
      else if(field.target.field==='company_contact_id'){if(value && !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(value))errors.push('Company contact ID must be an exact existing UUID.');else if(value)classification.company_contact_id=value;}
      else if(field.target.field==='affiliation_title'){if(value.length>200)errors.push('Affiliation title is too long.');else if(value)classification.affiliation_title=value;}
      else if (value) {
        const normalized = value.toLowerCase();
        const allowed: readonly string[] = field.target.field === 'contact_type' ? ['person','company','unspecified'] : field.target.field === 'lifecycle' || field.target.field === 'default_lifecycle' ? CONTACT_LIFECYCLES : LEAD_TEMPERATURES;
        if (!allowed.includes(normalized)) errors.push(`Invalid ${field.target.field}: ${value}. Use ${allowed.join(', ')}.`);
        else classification[field.target.field] = normalized;
      }
    } else if (field.target.kind === 'location') {
      location[field.target.field] = value || null;
      // A province is also a fact about the contact: a place is only made when the row has an address or a city.
      if (field.target.field === 'province' && value && definitions.some((definition) => definition.key === 'province')) customInput.province = value;
    } else if (value.length > 0) {
      const key = field.target.key;
      const definition = definitions.find((candidate) => candidate.key === key);
      if (definition?.kind !== 'boolean') customInput[key] = value;
      // `parseCustom` reads a form, where a ticked box sends any text at all. A file writes the answer out.
      else if (isTrueWord(value)) customInput[key] = 'true';
      else if (isFalseWord(value)) customInput[key] = '';
      else errors.push(`“${field.sourceColumn}”: “${value}” isn’t a yes or no.`);
    }
  }

  if (name.trim().length === 0) {
    errors.push('Nothing mapped to Name, or the mapped column was blank on this row.');
  }
  if (email !== null && !email.includes('@')) {
    errors.push(`“${email}” is not a valid email address.`);
  }

  let custom: CustomValues = {};
  try {
    custom = parseCustom(definitions, customInput);
    // A yes or no the source never gave is not a no: applying one would clear a contact's own answer.
    for (const definition of definitions) if (definition.kind === 'boolean' && !(definition.key in customInput)) delete custom[definition.key];
  } catch (error) {
    if (error instanceof DomainError) {
      errors.push(error.message);
    } else {
      throw error;
    }
  }

  // A lifecycle chosen for the whole file still decides, except that Lead gives way to what the row says of itself.
  const status = leadStatusDefaults(custom.lead_status);
  if (status && (!classification.default_lifecycle || classification.default_lifecycle === 'lead')) {
    if (status.lifecycle) classification.default_lifecycle = status.lifecycle;
    else delete classification.default_lifecycle;
    if (status.temperature) classification.default_lead_temperature = status.temperature;
  }

  return {
    normalized: { name, email, phone, custom, location, ...classification },
    validationErrors: errors,
  };
}

/** Turns CRM synchronization on or off for one saved import mapping. */
export function configureCrmImportSync(db: Db, organizationId: string, mappingId: string, enabled: boolean) {
  return db.rpc('configure_crm_import_sync', { p_organization_id: organizationId, p_mapping_id: mappingId, p_enabled: enabled });
}

/** The mapping, only when it belongs to this resource and synchronizes. */
export function findSyncMapping(db: Db, organizationId: string, resourceId: string, mappingId: string) {
  return db.from('integration_mappings').select('id').eq('organization_id', organizationId).eq('resource_id', resourceId).eq('id', mappingId).eq('sync_mode', 'sync').single();
}
