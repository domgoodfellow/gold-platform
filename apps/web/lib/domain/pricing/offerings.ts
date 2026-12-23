import type { Db } from '@/lib/db/types';
import { DomainError, fromDatabaseError, isFeatureUnavailable, type DatabaseErrorLike } from '@/lib/domain/errors';
import { currencyPrecision, divideHalfUp, MAX_SAFE_MINOR, parseScaled } from '@/lib/domain/finance/calculations';

/**
 * Offerings in Finance → Planning (ADR-074): a business's planned bundle of products and services,
 * simulated as one-time revenue, monthly revenue (fees and usage), monthly direct costs and gross
 * margin. Each save is an immutable revision whose results the database computes
 * (`save_pricing_offering`, calculation version 1) and checks against the figures the person was
 * shown; `calculateOffering` is the same arithmetic, so the screen and the saved revision agree.
 *
 * Components are independent: none requires another, so each channel (email, SMS, chat, voice) is
 * added, made optional or removed on its own. Planning only: saving changes no catalog price,
 * quote, subscription, entitlement or invoice, and provisions nothing. Saved offerings hold costs,
 * so they follow saved pricing scenarios' rights: reading needs `cost.read`, changing them
 * `price.manage` too.
 */

export const OFFERING_PAGE_SIZE = 20;
export const OFFERING_REVISION_PAGE_SIZE = 25;
export const OFFERING_CALCULATION_VERSION = 1;
export const MAX_COMPONENTS = 60;

export type Inclusion = 'included' | 'optional';
export type RecurringInterval = 'month' | 'year';
/** Included usage shared across the component, or per unit purchased (included units × quantity). */
export type AllowanceBasis = 'shared' | 'per_unit';
/** What a referenced pricing scenario revision supplies: its estimated cost, or that and its suggested price. */
export type ScenarioUse = 'cost' | 'cost_and_price';
export type OfferingScenario = {
  scenarioId: string; revision: number; name: string; costMinor: number; use: ScenarioUse;
  /** The revision's selected strategy and its suggested price, kept when the price was imported. */
  strategy: 'conservative' | 'balanced' | 'premium'; priceMinor: number | null;
};

/** One component as the calculation and the database read it: amounts in minor units, usage prices in micros (millionths of a minor unit). */
export type OfferingComponent = {
  key: string;
  name: string;
  source: 'catalog' | 'custom';
  catalogItemId: string | null;
  inclusion: Inclusion;
  /** An optional component counts in the simulation only while selected; an included one always does. */
  selected: boolean;
  quantity: number;
  oneTimeMinor: number | null;
  recurringMinor: number | null;
  recurringInterval: RecurringInterval | null;
  usage: { unit: string; includedUnits: number; allowance: AllowanceBasis; rateMicros: number; expectedUnits: number } | null;
  /** Direct costs per unit; null is unknown, zero is a stated zero. */
  oneTimeCostMinor: number | null;
  monthlyCostMinor: number | null;
  usageCostMicros: number | null;
  scenario: OfferingScenario | null;
};

/** The usage a component includes in a month: its included units, times its quantity when they are per unit purchased. */
export const allowanceUnits = (component: Pick<OfferingComponent, 'quantity' | 'usage'>) =>
  component.usage ? component.usage.includedUnits * (component.usage.allowance === 'per_unit' ? component.quantity : 1) : 0;

export type OfferingLine = {
  key: string;
  feesMinor: number;
  usageMinor: number;
  billableUnits: number;
  monthlyCostMinor: number | null;
  monthlyCostKnownMinor: number;
  missingCosts: number;
};

export type OfferingResults = {
  oneTimeRevenueMinor: number;
  oneTimeCostMinor: number | null;
  oneTimeCostKnownMinor: number;
  oneTimeMissingCosts: number;
  monthlyFeesMinor: number;
  monthlyUsageMinor: number;
  monthlyRevenueMinor: number;
  monthlyCostMinor: number | null;
  monthlyCostKnownMinor: number;
  monthlyMissingCosts: number;
  monthlyProfitMinor: number | null;
  marginPercent: number | null;
  lines: OfferingLine[];
};

export const counted = (component: Pick<OfferingComponent, 'inclusion' | 'selected'>) => component.inclusion === 'included' || component.selected;

const big = (value: number | null) => BigInt(value ?? 0);
const ZERO = BigInt(0);
const MICROS = BigInt(1_000_000);

/**
 * The offering's figures, calculation version 1, exactly as `app.pricing_offering_results` computes
 * them. Per counted component with quantity q: one-time revenue q × one-time price; monthly fees q ×
 * monthly price, or q × annual price ÷ 12 rounded half up; usage revenue max(0, expected − included) ×
 * price per unit, rounded half up once, where included is the component's included units, times q
 * when they are per unit purchased; monthly cost q × monthly cost + expected × usage cost per
 * unit. Each priced part needs its cost; a missing one leaves the total unknown and is counted,
 * never read as zero. Throws when an amount leaves the safe range.
 */
export function calculateOffering(components: readonly OfferingComponent[]): OfferingResults {
  let oneRev = ZERO, oneCost = ZERO, oneMissing = 0, fees = ZERO, usageRev = ZERO, cost = ZERO, missing = 0;
  const lines: OfferingLine[] = [];
  for (const c of components) {
    if (!counted(c)) continue;
    const q = BigInt(c.quantity);
    let lineFees = ZERO, lineUsage = ZERO, lineCost = ZERO, lineMissing = 0, billable = ZERO;
    if (c.oneTimeMinor !== null) {
      oneRev += q * big(c.oneTimeMinor);
      if (c.oneTimeCostMinor === null) oneMissing += 1;
    }
    if (c.oneTimeCostMinor !== null) oneCost += q * big(c.oneTimeCostMinor);
    if (c.recurringMinor !== null) {
      lineFees = c.recurringInterval === 'year' ? divideHalfUp(q * big(c.recurringMinor), BigInt(12)) : q * big(c.recurringMinor);
      if (c.monthlyCostMinor === null) lineMissing += 1;
    }
    if (c.monthlyCostMinor !== null) lineCost += q * big(c.monthlyCostMinor);
    if (c.usage) {
      const expected = BigInt(c.usage.expectedUnits);
      billable = expected - BigInt(c.usage.includedUnits) * (c.usage.allowance === 'per_unit' ? q : BigInt(1));
      if (billable < ZERO) billable = ZERO;
      lineUsage = divideHalfUp(billable * BigInt(c.usage.rateMicros), MICROS);
      if (c.usageCostMicros === null) lineMissing += 1;
      else lineCost += divideHalfUp(expected * BigInt(c.usageCostMicros), MICROS);
    }
    fees += lineFees;
    usageRev += lineUsage;
    cost += lineCost;
    missing += lineMissing;
    lines.push({
      key: c.key, feesMinor: Number(lineFees), usageMinor: Number(lineUsage), billableUnits: Number(billable),
      monthlyCostMinor: lineMissing ? null : Number(lineCost), monthlyCostKnownMinor: Number(lineCost), missingCosts: lineMissing,
    });
  }
  const revenue = fees + usageRev;
  for (const value of [oneRev, oneCost, revenue, cost]) {
    if (value > MAX_SAFE_MINOR) throw new DomainError('These amounts are too large to calculate.', 'pricing_offerings.out_of_range');
  }
  const profit = revenue - cost;
  return {
    oneTimeRevenueMinor: Number(oneRev),
    oneTimeCostMinor: oneMissing ? null : Number(oneCost),
    oneTimeCostKnownMinor: Number(oneCost),
    oneTimeMissingCosts: oneMissing,
    monthlyFeesMinor: Number(fees),
    monthlyUsageMinor: Number(usageRev),
    monthlyRevenueMinor: Number(revenue),
    monthlyCostMinor: missing ? null : Number(cost),
    monthlyCostKnownMinor: Number(cost),
    monthlyMissingCosts: missing,
    monthlyProfitMinor: missing ? null : Number(profit),
    // Truncated to hundredths of a percent, as the database stores it.
    marginPercent: missing || revenue === ZERO ? null : Number((profit * MICROS) / revenue) / 10_000,
    lines,
  };
}

// ——— Editor drafts —————————————————————————————————————————————————————————————————————————

/** A component as typed: every number is text until it is read, so nothing typed is lost. */
export type ComponentDraft = {
  key: string;
  name: string;
  source: 'catalog' | 'custom';
  catalogItemId: string;
  inclusion: Inclusion;
  selected: boolean;
  quantity: string;
  oneTime: string;
  recurring: string;
  interval: RecurringInterval;
  usage: { unit: string; included: string; allowance: AllowanceBasis; rate: string; expected: string } | null;
  oneTimeCost: string;
  monthlyCost: string;
  usageCost: string;
  scenario: OfferingScenario | null;
};

export type OfferingDraft = { currency: string; components: ComponentDraft[] };

export type ComponentField = 'name' | 'quantity' | 'oneTime' | 'recurring' | 'oneTimeCost' | 'monthlyCost' | 'usageCost' | 'usageUnit' | 'included' | 'rate' | 'expected' | 'price';

export function emptyComponent(key: string): ComponentDraft {
  return {
    key, name: '', source: 'custom', catalogItemId: '', inclusion: 'included', selected: true, quantity: '1',
    oneTime: '', recurring: '', interval: 'month', usage: null, oneTimeCost: '', monthlyCost: '', usageCost: '', scenario: null,
  };
}

export const emptyOfferingDraft = (currency: string): OfferingDraft => ({ currency, components: [] });

const WHOLE = /^\d{1,13}$/;

/** A money amount typed in the currency's major unit, or null when blank. */
function readMoney(text: string, digits: number): { value: number | null; error?: string } {
  const typed = text.trim();
  if (!typed) return { value: null };
  const scaled = parseScaled(typed, digits);
  if (scaled === null) return { value: null, error: digits ? `Enter an amount with up to ${digits} decimal places.` : 'Enter a whole amount.' };
  if (scaled > MAX_SAFE_MINOR) return { value: null, error: 'This amount is too large.' };
  return { value: Number(scaled) };
}

/** A per-unit usage price typed in the major unit (0.04), as micros: up to six more places than the currency's own. */
function readMicros(text: string, digits: number): { value: number | null; error?: string } {
  const typed = text.trim();
  if (!typed) return { value: null };
  const scaled = parseScaled(typed, digits + 6);
  if (scaled === null) return { value: null, error: `Enter an amount with up to ${digits + 6} decimal places.` };
  if (scaled > MAX_SAFE_MINOR) return { value: null, error: 'This amount is too large.' };
  return { value: Number(scaled) };
}

function readWhole(text: string, max: number): { value: number | null; error?: string } {
  const typed = text.trim();
  if (!WHOLE.test(typed) || Number(typed) > max) return { value: null, error: `Enter a whole number up to ${max.toLocaleString('en-CA')}.` };
  return { value: Number(typed) };
}

export type ParsedComponent = { component: OfferingComponent | null; errors: Partial<Record<ComponentField, string>> };

/** One typed component read for the calculation, with an error per field it cannot read. */
export function parseComponent(draft: ComponentDraft, currency: string): ParsedComponent {
  const digits = currencyPrecision(currency) ?? 2;
  const errors: Partial<Record<ComponentField, string>> = {};
  const take = <T>(field: ComponentField, read: { value: T; error?: string }) => { if (read.error) errors[field] = read.error; return read.value; };
  const name = draft.name.trim();
  if (!name) errors.name = 'Name the component.';
  else if (name.length > 120) errors.name = 'Use up to 120 characters.';
  const quantity = take('quantity', readWhole(draft.quantity, 1_000_000));
  if (quantity === 0) errors.quantity = 'Enter at least 1.';
  const oneTime = take('oneTime', readMoney(draft.oneTime, digits));
  const recurring = take('recurring', readMoney(draft.recurring, digits));
  const oneTimeCost = take('oneTimeCost', readMoney(draft.oneTimeCost, digits));
  const monthlyCost = take('monthlyCost', readMoney(draft.monthlyCost, digits));
  let usage: OfferingComponent['usage'] = null;
  let usageCost: number | null = null;
  if (draft.usage) {
    const unit = draft.usage.unit.trim();
    if (!unit) errors.usageUnit = 'Name the unit, for example segment or minute.';
    else if (unit.length > 40) errors.usageUnit = 'Use up to 40 characters.';
    const included = take('included', draft.usage.included.trim() ? readWhole(draft.usage.included, 1e12) : { value: 0 });
    const rate = take('rate', draft.usage.rate.trim() ? readMicros(draft.usage.rate, digits) : { value: null, error: 'Enter the price per unit, 0 if none.' });
    const expected = take('expected', draft.usage.expected.trim() ? readWhole(draft.usage.expected, 1e12) : { value: 0 });
    usageCost = take('usageCost', readMicros(draft.usageCost, digits));
    if (unit && unit.length <= 40 && included !== null && rate !== null && expected !== null) {
      usage = { unit, includedUnits: included, allowance: draft.usage.allowance, rateMicros: rate, expectedUnits: expected };
    }
  }
  const scenarioCost = draft.scenario ? draft.scenario.costMinor : null;
  if (oneTime === null && recurring === null && !draft.usage && oneTimeCost === null && monthlyCost === null && scenarioCost === null && !Object.keys(errors).length) {
    errors.price = 'Give it a price or a direct cost.';
  }
  if (Object.keys(errors).length || quantity === null) return { component: null, errors };
  return {
    errors,
    component: {
      key: draft.key, name, source: draft.source, catalogItemId: draft.source === 'catalog' ? draft.catalogItemId || null : null,
      inclusion: draft.inclusion, selected: draft.inclusion === 'included' ? true : draft.selected, quantity,
      oneTimeMinor: oneTime, recurringMinor: recurring, recurringInterval: recurring === null ? null : draft.interval,
      usage, oneTimeCostMinor: scenarioCost ?? oneTimeCost, monthlyCostMinor: monthlyCost, usageCostMicros: usage ? usageCost : null,
      scenario: draft.scenario,
    },
  };
}

export type ParsedOffering = { components: OfferingComponent[]; errors: Record<string, Partial<Record<ComponentField, string>>>; complete: boolean };

/** Every component read; the simulation runs on those that read, and `complete` says whether all did. */
export function parseOffering(draft: OfferingDraft): ParsedOffering {
  const parsed = draft.components.map((component) => ({ key: component.key, ...parseComponent(component, draft.currency) }));
  return {
    components: parsed.flatMap((entry) => (entry.component ? [entry.component] : [])),
    errors: Object.fromEntries(parsed.filter((entry) => Object.keys(entry.errors).length).map((entry) => [entry.key, entry.errors])),
    complete: parsed.every((entry) => entry.component !== null),
  };
}

const moneyText = (minor: number | null, digits: number) => {
  if (minor === null) return '';
  const text = BigInt(minor).toString().padStart(digits + 1, '0');
  return digits ? `${text.slice(0, -digits)}.${text.slice(-digits)}` : text;
};
const microsText = (micros: number | null, digits: number) => {
  if (micros === null) return '';
  const places = digits + 6;
  const text = BigInt(micros).toString().padStart(places + 1, '0');
  const fraction = text.slice(-places).replace(/0+$/, '').padEnd(digits, '0');
  return fraction ? `${text.slice(0, -places)}.${fraction}` : text.slice(0, -places);
};

/** A saved component back as typed text, so reopening a revision shows it as entered. */
export function componentDraft(component: OfferingComponent, digits: number): ComponentDraft {
  return {
    key: component.key, name: component.name, source: component.source, catalogItemId: component.catalogItemId ?? '',
    inclusion: component.inclusion, selected: component.selected, quantity: String(component.quantity),
    oneTime: moneyText(component.oneTimeMinor, digits), recurring: moneyText(component.recurringMinor, digits), interval: component.recurringInterval ?? 'month',
    usage: component.usage ? {
      unit: component.usage.unit, included: String(component.usage.includedUnits), allowance: component.usage.allowance,
      rate: microsText(component.usage.rateMicros, digits), expected: String(component.usage.expectedUnits),
    } : null,
    oneTimeCost: component.scenario ? '' : moneyText(component.oneTimeCostMinor, digits), monthlyCost: moneyText(component.monthlyCostMinor, digits),
    usageCost: microsText(component.usageCostMicros, digits), scenario: component.scenario,
  };
}

export const revisionDraftOf = (revision: Pick<OfferingRevision, 'currency' | 'currencyDigits' | 'components'>): OfferingDraft => ({
  currency: revision.currency,
  components: revision.components.map((component) => componentDraft(component, revision.currencyDigits)),
});

/** Whether what is on screen reads as exactly the saved revision (1500 and 1500.00 are the same amount). */
export function draftMatchesOfferingRevision(draft: OfferingDraft, revision: Pick<OfferingRevision, 'currency' | 'components'>): boolean {
  if (draft.currency !== revision.currency) return false;
  const parsed = parseOffering(draft);
  return parsed.complete && JSON.stringify(storedComponents(parsed.components)) === JSON.stringify(storedComponents(revision.components));
}

export type ReviewedOfferingFigures = { one_time_revenue_minor: number; one_time_cost_minor: number | null; monthly_revenue_minor: number; monthly_cost_minor: number | null };
export const reviewedOfferingFigures = (results: OfferingResults): ReviewedOfferingFigures => ({
  one_time_revenue_minor: results.oneTimeRevenueMinor, one_time_cost_minor: results.oneTimeCostMinor,
  monthly_revenue_minor: results.monthlyRevenueMinor, monthly_cost_minor: results.monthlyCostMinor,
});

// ——— Saved offerings ——————————————————————————————————————————————————————————————————————

export type OfferingSummary = { id: string; name: string; currentRevision: number; createdBy: string; createdAt: string; updatedAt: string };

export type OfferingRevision = {
  offeringId: string;
  revision: number;
  name: string;
  currency: string;
  currencyDigits: number;
  components: OfferingComponent[];
  /** Catalog evidence per component key, as read when saved. */
  catalog: Record<string, { itemId: string; name: string; pricingModel: string; readAt: string }>;
  rationale: string | null;
  results: OfferingResults;
  calculationVersion: number;
  createdBy: string;
  createdAt: string;
};

const OFFERING_COLUMNS = 'id,name,current_revision,created_by,created_at,updated_at';
const REVISION_COLUMNS = 'offering_id,revision,offering_name,currency,currency_digits,components,rationale,results,calculation_version,created_by,created_at';

type OfferingRow = { id: string; name: string; current_revision: number; created_by: string; created_at: string; updated_at: string };
type RevisionRow = {
  offering_id: string; revision: number; offering_name: string; currency: string; currency_digits: number; components: unknown;
  rationale: string | null; results: unknown; calculation_version: number; created_by: string; created_at: string;
};
type StoredComponent = {
  key: string; name: string; source: 'catalog' | 'custom'; inclusion: Inclusion; selected: boolean; quantity: number;
  one_time_minor: number | null; recurring_minor: number | null; recurring_interval: RecurringInterval | null;
  // Revisions saved before allowances had a basis read as shared; before a scenario's use was kept, as cost only.
  usage: { unit: string; included_units: number; allowance_basis?: AllowanceBasis; rate_micros: number; expected_units: number } | null;
  one_time_cost_minor: number | null; monthly_cost_minor: number | null; usage_cost_micros: number | null;
  catalog: { item_id: string; name: string; pricing_model: string; read_at: string } | null;
  scenario: { scenario_id: string; name: string; revision: number; cost_minor: number; use?: ScenarioUse; strategy?: OfferingScenario['strategy']; price_minor?: number | null } | null;
};
type StoredResults = {
  one_time_revenue_minor: number; one_time_cost_minor: number | null; one_time_cost_known_minor: number; one_time_missing_costs: number;
  monthly_fees_minor: number; monthly_usage_minor: number; monthly_revenue_minor: number; monthly_cost_minor: number | null;
  monthly_cost_known_minor: number; monthly_missing_costs: number; monthly_profit_minor: number | null; margin_percent: number | null;
  lines: { key: string; fees_minor: number; usage_minor: number; billable_units: number; monthly_cost_minor: number | null; monthly_cost_known_minor: number; missing_costs: number }[];
};

const summaryFromRow = (row: OfferingRow): OfferingSummary => ({
  id: row.id, name: row.name, currentRevision: row.current_revision, createdBy: row.created_by, createdAt: row.created_at, updatedAt: row.updated_at,
});

function componentFromStored(row: StoredComponent): OfferingComponent {
  return {
    key: row.key, name: row.name, source: row.source, catalogItemId: row.catalog?.item_id ?? null, inclusion: row.inclusion, selected: row.selected,
    quantity: Number(row.quantity), oneTimeMinor: row.one_time_minor === null ? null : Number(row.one_time_minor),
    recurringMinor: row.recurring_minor === null ? null : Number(row.recurring_minor), recurringInterval: row.recurring_interval,
    usage: row.usage ? {
      unit: row.usage.unit, includedUnits: Number(row.usage.included_units), allowance: row.usage.allowance_basis ?? 'shared',
      rateMicros: Number(row.usage.rate_micros), expectedUnits: Number(row.usage.expected_units),
    } : null,
    oneTimeCostMinor: row.one_time_cost_minor === null ? null : Number(row.one_time_cost_minor),
    monthlyCostMinor: row.monthly_cost_minor === null ? null : Number(row.monthly_cost_minor),
    usageCostMicros: row.usage_cost_micros === null ? null : Number(row.usage_cost_micros),
    scenario: row.scenario ? {
      scenarioId: row.scenario.scenario_id, revision: Number(row.scenario.revision), name: row.scenario.name, costMinor: Number(row.scenario.cost_minor),
      use: row.scenario.use ?? 'cost', strategy: row.scenario.strategy ?? 'balanced',
      priceMinor: row.scenario.price_minor === null || row.scenario.price_minor === undefined ? null : Number(row.scenario.price_minor),
    } : null,
  };
}

export function resultsFromStored(row: StoredResults): OfferingResults {
  const n = (value: number | null) => (value === null ? null : Number(value));
  return {
    oneTimeRevenueMinor: Number(row.one_time_revenue_minor), oneTimeCostMinor: n(row.one_time_cost_minor), oneTimeCostKnownMinor: Number(row.one_time_cost_known_minor),
    oneTimeMissingCosts: Number(row.one_time_missing_costs), monthlyFeesMinor: Number(row.monthly_fees_minor), monthlyUsageMinor: Number(row.monthly_usage_minor),
    monthlyRevenueMinor: Number(row.monthly_revenue_minor), monthlyCostMinor: n(row.monthly_cost_minor), monthlyCostKnownMinor: Number(row.monthly_cost_known_minor),
    monthlyMissingCosts: Number(row.monthly_missing_costs), monthlyProfitMinor: n(row.monthly_profit_minor), marginPercent: n(row.margin_percent),
    lines: row.lines.map((line) => ({
      key: line.key, feesMinor: Number(line.fees_minor), usageMinor: Number(line.usage_minor), billableUnits: Number(line.billable_units),
      monthlyCostMinor: n(line.monthly_cost_minor), monthlyCostKnownMinor: Number(line.monthly_cost_known_minor), missingCosts: Number(line.missing_costs),
    })),
  };
}

export function offeringRevisionFromRow(row: RevisionRow): OfferingRevision {
  const stored = row.components as StoredComponent[];
  return {
    offeringId: row.offering_id, revision: row.revision, name: row.offering_name, currency: row.currency, currencyDigits: row.currency_digits,
    components: stored.map(componentFromStored),
    catalog: Object.fromEntries(stored.filter((c) => c.catalog).map((c) => [c.key, { itemId: c.catalog!.item_id, name: c.catalog!.name, pricingModel: c.catalog!.pricing_model, readAt: c.catalog!.read_at }])),
    rationale: row.rationale, results: resultsFromStored(row.results as StoredResults), calculationVersion: row.calculation_version,
    createdBy: row.created_by, createdAt: row.created_at,
  };
}

function offeringError(error: NonNullable<DatabaseErrorLike>, code: string): DomainError {
  if (error.code === '40001' && error.details === 'pricing_offering_figures_changed') {
    return new DomainError('These figures changed since they were shown. Review them before saving.', 'pricing_offerings.figures_changed');
  }
  if (error.code === '40001' && error.details === 'pricing_offering_conflict') {
    return Object.assign(new DomainError(error.message ?? 'This offering was saved elsewhere.', 'pricing_offerings.conflict'), { currentRevision: Number(error.hint) || null });
  }
  if (isFeatureUnavailable(error)) return new DomainError('Product pricing is not available for this business.', 'pricing_offerings.unavailable');
  if (error.code === '42501') return new DomainError('Your role cannot change offerings.', 'pricing_offerings.forbidden');
  return fromDatabaseError(error, code);
}

export async function listOfferings(db: Db, input: { organizationId: string; q?: string; page?: number; pageSize?: number }) {
  const pageSize = input.pageSize ?? OFFERING_PAGE_SIZE;
  const page = Math.max(1, input.page ?? 1);
  let query = db.from('pricing_offerings').select(OFFERING_COLUMNS, { count: 'exact' }).eq('organization_id', input.organizationId);
  const q = (input.q ?? '').trim().slice(0, 100);
  if (q) query = query.ilike('name', `%${q.replace(/[\\%_]/g, (match) => `\\${match}`)}%`);
  const { data, error, count } = await query.order('updated_at', { ascending: false }).order('id').range((page - 1) * pageSize, page * pageSize - 1);
  if (error) throw fromDatabaseError(error, 'pricing_offerings.read_failed');
  return { rows: (data as OfferingRow[]).map(summaryFromRow), total: count ?? 0, page, pageSize };
}

export async function getOffering(db: Db, input: { organizationId: string; offeringId: string }): Promise<OfferingSummary | null> {
  const { data, error } = await db.from('pricing_offerings').select(OFFERING_COLUMNS).eq('organization_id', input.organizationId).eq('id', input.offeringId).maybeSingle();
  if (error) throw fromDatabaseError(error, 'pricing_offerings.read_failed');
  return data ? summaryFromRow(data as OfferingRow) : null;
}

export async function listOfferingRevisions(db: Db, input: { organizationId: string; offeringId: string; page?: number; pageSize?: number }) {
  const pageSize = input.pageSize ?? OFFERING_REVISION_PAGE_SIZE;
  const page = Math.max(1, input.page ?? 1);
  const { data, error, count } = await db.from('pricing_offering_revisions').select(REVISION_COLUMNS, { count: 'exact' })
    .eq('organization_id', input.organizationId).eq('offering_id', input.offeringId)
    .order('revision', { ascending: false }).range((page - 1) * pageSize, page * pageSize - 1);
  if (error) throw fromDatabaseError(error, 'pricing_offerings.read_failed');
  return { rows: (data as RevisionRow[]).map(offeringRevisionFromRow), total: count ?? 0, page, pageSize };
}

export async function getOfferingRevision(db: Db, input: { organizationId: string; offeringId: string; revision: number }): Promise<OfferingRevision | null> {
  const { data, error } = await db.from('pricing_offering_revisions').select(REVISION_COLUMNS)
    .eq('organization_id', input.organizationId).eq('offering_id', input.offeringId).eq('revision', input.revision).maybeSingle();
  if (error) throw fromDatabaseError(error, 'pricing_offerings.read_failed');
  return data ? offeringRevisionFromRow(data as RevisionRow) : null;
}

/** The components as the database takes them. */
export function storedComponents(components: readonly OfferingComponent[]) {
  return components.map((c) => ({
    key: c.key, name: c.name, source: c.source, catalog_item_id: c.catalogItemId, inclusion: c.inclusion, selected: c.selected, quantity: c.quantity,
    one_time_minor: c.oneTimeMinor, recurring_minor: c.recurringMinor, recurring_interval: c.recurringInterval,
    usage: c.usage ? { unit: c.usage.unit, included_units: c.usage.includedUnits, allowance_basis: c.usage.allowance, rate_micros: c.usage.rateMicros, expected_units: c.usage.expectedUnits } : null,
    one_time_cost_minor: c.scenario ? null : c.oneTimeCostMinor, monthly_cost_minor: c.monthlyCostMinor, usage_cost_micros: c.usageCostMicros,
    scenario: c.scenario ? { scenario_id: c.scenario.scenarioId, revision: c.scenario.revision, use: c.scenario.use } : null,
  }));
}

type Saved = { offeringId: string; revision: number };

/** Creates an offering (no `offeringId`) or saves its next revision. A stale `expectedRevision` is a conflict. */
export async function saveOffering(db: Db, input: {
  organizationId: string; offeringId: string | null; expectedRevision: number | null; requestId: string;
  name: string; draft: OfferingDraft; rationale?: string | null;
  /** The figures the person was shown; the database refuses the save if it computes others. */
  reviewed: ReviewedOfferingFigures;
}): Promise<Saved> {
  const parsed = parseOffering(input.draft);
  if (!parsed.complete || !parsed.components.length) throw new DomainError('Complete every component before saving.', 'pricing_offerings.incomplete');
  const digits = currencyPrecision(input.draft.currency);
  if (digits === null) throw new DomainError('Choose a currency before saving.', 'pricing_offerings.incomplete');
  const { data, error } = await db.rpc('save_pricing_offering', {
    p_organization_id: input.organizationId,
    p_offering_id: input.offeringId as string,
    p_expected_revision: input.expectedRevision as number,
    p_request_id: input.requestId,
    p_name: input.name,
    p_currency: input.draft.currency,
    p_currency_digits: digits,
    p_components: storedComponents(parsed.components) as never,
    p_rationale: (input.rationale?.trim() || null) as string,
    p_reviewed: input.reviewed as never,
  });
  if (error) throw offeringError(error, 'pricing_offerings.save_failed');
  const row = (Array.isArray(data) ? data[0] : data) as { offering_id: string; revision: number };
  return { offeringId: row.offering_id, revision: row.revision };
}
