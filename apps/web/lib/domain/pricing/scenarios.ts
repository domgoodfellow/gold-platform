import type { Db } from '@/lib/db/types';
import { DomainError, fromDatabaseError, isFeatureUnavailable, type DatabaseErrorLike } from '@/lib/domain/errors';
import { currencyPrecision, MAX_SAFE_MINOR, parseScaled } from '@/lib/domain/finance/calculations';
import { compareStrategies, emptyPricingDraft, STRATEGIES, STRATEGY_KEYS, type CatalogComparison, type PricingDraft, type StrategyKey } from '@/lib/domain/pricing/planning';

/**
 * Saved Product pricing scenarios (ADR-073). A scenario is an organization's named pricing estimate;
 * each save is an immutable revision whose results the database computes from the inputs
 * (`save_pricing_scenario`, calculation version 1) and checks against the figures the person was
 * shown. This module turns an editor draft into those inputs and back, reads scenarios and their
 * history a page at a time, runs the commands, and compares revisions. Saved scenarios hold costs
 * and margins: reading them needs `cost.read`, changing them `price.manage` too. Saving changes no
 * catalog price, quote, subscription, plan, entitlement or invoice.
 */

export const SCENARIO_PAGE_SIZE = 20;
export const REVISION_PAGE_SIZE = 25;
export const CALCULATION_VERSION = 1;

export type ScenarioLifecycle = 'active' | 'archived';

export type PricingScenarioSummary = {
  id: string;
  name: string;
  pricedUnit: string;
  lifecycle: ScenarioLifecycle;
  currentRevision: number;
  decisionNote: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
};

export type StrategyFigures = {
  marginBp: number;
  priceMinor: number;
  profitMinor: number;
  marginPercent: number | null;
  catalogDifferenceMinor: number | null;
};

export type ScenarioResults = {
  laborMinor: number;
  costMinor: number;
  strategies: Record<StrategyKey, StrategyFigures>;
};

export type ScenarioInputs = {
  currency: string;
  laborHoursMilli: number;
  laborRateMinor: number;
  materialsMinor: number;
  supplierMinor: number;
  otherMinor: number;
  marginsBp: Record<StrategyKey, number>;
  selected: StrategyKey;
  zeroCostNote: string | null;
};

export type CatalogEvidence = {
  itemId: string;
  name: string;
  unit: string;
  amountMinor: number;
  currency: string;
  readAt: string;
};

export type PricingScenarioRevision = ScenarioInputs & {
  scenarioId: string;
  revision: number;
  /** The scenario's name and decision note when this revision was saved. */
  scenarioName: string;
  decisionNote: string | null;
  pricedUnit: string;
  /** Decimal places of `currency` when saved: how every amount of this revision reads. */
  currencyDigits: number;
  catalog: CatalogEvidence | null;
  fx: { rate: number; sourceDate: string } | null;
  rationale: string | null;
  results: ScenarioResults;
  calculationVersion: number;
  restoredFrom: number | null;
  createdBy: string;
  createdAt: string;
};

const REVISION_COLUMNS = 'scenario_id,revision,scenario_name,decision_note,priced_unit,currency,currency_digits,labor_hours_milli,labor_rate_minor,materials_minor,supplier_minor,other_minor,conservative_bp,balanced_bp,premium_bp,selected_strategy,zero_cost_note,catalog_item_id,catalog_item_name,catalog_unit,catalog_amount_minor,catalog_currency,catalog_read_at,fx_rate,fx_source_date,rationale,results,calculation_version,restored_from,created_by,created_at';
const SCENARIO_COLUMNS = 'id,name,priced_unit,lifecycle,current_revision,decision_note,created_by,created_at,updated_at,archived_at';

type ScenarioRow = { id: string; name: string; priced_unit: string; lifecycle: string; current_revision: number; decision_note: string | null; created_by: string; created_at: string; updated_at: string; archived_at: string | null };
type RevisionRow = {
  scenario_id: string; revision: number; scenario_name: string; decision_note: string | null; priced_unit: string; currency: string; currency_digits: number;
  labor_hours_milli: number | string; labor_rate_minor: number | string; materials_minor: number | string; supplier_minor: number | string; other_minor: number | string;
  conservative_bp: number; balanced_bp: number; premium_bp: number; selected_strategy: string; zero_cost_note: string | null;
  catalog_item_id: string | null; catalog_item_name: string | null; catalog_unit: string | null; catalog_amount_minor: number | string | null; catalog_currency: string | null; catalog_read_at: string | null;
  fx_rate: number | string | null; fx_source_date: string | null; rationale: string | null; results: unknown; calculation_version: number;
  restored_from: number | null; created_by: string; created_at: string;
};

const num = (value: number | string | null | undefined): number => Number(value ?? 0);

function scenarioFromRow(row: ScenarioRow): PricingScenarioSummary {
  return {
    id: row.id, name: row.name, pricedUnit: row.priced_unit, lifecycle: row.lifecycle === 'archived' ? 'archived' : 'active',
    currentRevision: row.current_revision, decisionNote: row.decision_note, createdBy: row.created_by,
    createdAt: row.created_at, updatedAt: row.updated_at, archivedAt: row.archived_at,
  };
}

function resultsFromJson(value: unknown): ScenarioResults {
  const json = (value ?? {}) as { labor_minor?: number | string; cost_minor?: number | string; strategies?: Record<string, Record<string, number | string | null>> };
  const strategies = Object.fromEntries(STRATEGY_KEYS.map((key) => {
    const figure = json.strategies?.[key] ?? {};
    return [key, {
      marginBp: num(figure.margin_bp),
      priceMinor: num(figure.price_minor),
      profitMinor: num(figure.profit_minor),
      marginPercent: figure.margin_percent === null || figure.margin_percent === undefined ? null : Number(figure.margin_percent),
      catalogDifferenceMinor: figure.catalog_difference_minor === null || figure.catalog_difference_minor === undefined ? null : Number(figure.catalog_difference_minor),
    }];
  })) as Record<StrategyKey, StrategyFigures>;
  return { laborMinor: num(json.labor_minor), costMinor: num(json.cost_minor), strategies };
}

export function revisionFromRow(row: RevisionRow): PricingScenarioRevision {
  return {
    scenarioId: row.scenario_id,
    revision: row.revision,
    scenarioName: row.scenario_name,
    decisionNote: row.decision_note,
    pricedUnit: row.priced_unit,
    currency: row.currency,
    currencyDigits: Number(row.currency_digits),
    laborHoursMilli: num(row.labor_hours_milli),
    laborRateMinor: num(row.labor_rate_minor),
    materialsMinor: num(row.materials_minor),
    supplierMinor: num(row.supplier_minor),
    otherMinor: num(row.other_minor),
    marginsBp: { conservative: row.conservative_bp, balanced: row.balanced_bp, premium: row.premium_bp },
    selected: (STRATEGY_KEYS as readonly string[]).includes(row.selected_strategy) ? row.selected_strategy as StrategyKey : 'balanced',
    zeroCostNote: row.zero_cost_note,
    catalog: row.catalog_item_id ? {
      itemId: row.catalog_item_id, name: row.catalog_item_name ?? '', unit: row.catalog_unit ?? '',
      amountMinor: num(row.catalog_amount_minor), currency: row.catalog_currency ?? '', readAt: row.catalog_read_at ?? '',
    } : null,
    fx: row.fx_rate === null || row.fx_source_date === null ? null : { rate: Number(row.fx_rate), sourceDate: row.fx_source_date },
    rationale: row.rationale,
    results: resultsFromJson(row.results),
    calculationVersion: row.calculation_version,
    restoredFrom: row.restored_from,
    createdBy: row.created_by,
    createdAt: row.created_at,
  };
}

/** Minor units back to the decimal text an editor shows: 125000 in CAD is "1250", 12550 is "125.5". */
export function minorToText(amountMinor: number, digits: number): string {
  if (digits === 0) return String(amountMinor);
  const scale = 10 ** digits;
  const whole = Math.trunc(amountMinor / scale);
  const fraction = String(amountMinor % scale).padStart(digits, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : String(whole);
}

/**
 * An amount of a revision, read with the decimal places stored with it rather than today's for the
 * currency, so a saved figure reads the same however currency data changes.
 */
export function revisionMoney(amountMinor: number, currency: string, digits: number): string {
  const value = amountMinor / 10 ** digits;
  try {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
  } catch {
    return `${value.toFixed(digits)} ${currency}`;
  }
}

/** A saved revision as an editor draft: the exact text that reproduces its inputs. */
export function revisionDraft(revision: Pick<PricingScenarioRevision, keyof ScenarioInputs | 'catalog' | 'currencyDigits'>): PricingDraft {
  const digits = revision.currencyDigits;
  const amount = (minor: number) => ({ amount: minorToText(minor, digits), currency: revision.currency });
  const draft = emptyPricingDraft(revision.currency);
  return {
    scenario: {
      ...draft.scenario,
      currency: revision.currency,
      laborQuantity: minorToText(revision.laborHoursMilli, 3),
      laborRate: amount(revision.laborRateMinor),
      materials: amount(revision.materialsMinor),
      supplier: amount(revision.supplierMinor),
      other: amount(revision.otherMinor),
      zeroCostNote: revision.zeroCostNote ?? '',
    },
    margins: {
      conservative: minorToText(revision.marginsBp.conservative, 2),
      balanced: minorToText(revision.marginsBp.balanced, 2),
      premium: minorToText(revision.marginsBp.premium, 2),
    },
    selected: revision.selected,
    catalogId: revision.catalog?.itemId ?? '',
  };
}

/**
 * An editor draft as the inputs a revision stores, or the first reason it cannot be saved yet. A
 * scenario is saved only when every cost and all three targets are known, so every saved revision
 * has figures; an unknown is never stored as zero.
 */
export function draftInputs(draft: PricingDraft): { ok: true; inputs: ScenarioInputs } | { ok: false; reason: string } {
  const { scenario } = draft;
  const digits = currencyPrecision(scenario.currency);
  if (digits === null) return { ok: false, reason: 'Choose a currency before saving.' };
  const hours = parseScaled(scenario.laborQuantity, 3);
  if (hours === null || hours > MAX_SAFE_MINOR) return { ok: false, reason: 'Enter labor hours before saving.' };
  const amounts: number[] = [];
  for (const entry of [scenario.laborRate, scenario.materials, scenario.supplier, scenario.other]) {
    const value = entry.currency === scenario.currency ? parseScaled(entry.amount, digits) : null;
    if (value === null || value > MAX_SAFE_MINOR) return { ok: false, reason: 'Enter every cost, or a documented zero, before saving.' };
    amounts.push(Number(value));
  }
  const margins = {} as Record<StrategyKey, number>;
  for (const key of STRATEGY_KEYS) {
    const value = parseScaled(draft.margins[key], 2);
    if (value === null || value >= BigInt(10_000)) return { ok: false, reason: 'Enter all three target margins before saving.' };
    margins[key] = Number(value);
  }
  const labor = (hours * BigInt(amounts[0]) * BigInt(2) + BigInt(1000)) / BigInt(2000);
  const note = scenario.zeroCostNote.trim();
  if (!note && (labor === BigInt(0) || amounts.slice(1).some((value) => value === 0))) return { ok: false, reason: 'Explain each zero-cost assumption before saving.' };
  return {
    ok: true,
    inputs: {
      currency: scenario.currency,
      laborHoursMilli: Number(hours),
      laborRateMinor: amounts[0],
      materialsMinor: amounts[1],
      supplierMinor: amounts[2],
      otherMinor: amounts[3],
      marginsBp: margins,
      selected: draft.selected,
      zeroCostNote: note || null,
    },
  };
}

/**
 * The catalog items an editor compares with while a revision is open: that revision's catalog item
 * reads as it was saved, never as the catalog reads now, so a saved revision's figures stay what
 * they were. Refreshing the catalog price is the one way to bring the catalog's current price in.
 */
export function itemsForRevision<T extends { id: string; name: string; unit: string; unitAmountMinor: number; currency: string; createdAt: string }>(items: T[], revision: Pick<PricingScenarioRevision, 'catalog'> | null): T[] {
  const saved = revision?.catalog;
  if (!saved) return items;
  const asSaved = { id: saved.itemId, name: saved.name, unit: saved.unit, unitAmountMinor: saved.amountMinor, currency: saved.currency, createdAt: saved.readAt } as T;
  return items.some((item) => item.id === saved.itemId)
    ? items.map((item) => (item.id === saved.itemId ? { ...item, ...asSaved } : item))
    : [...items, asSaved];
}

/**
 * The figures a draft shows, in the shape the database checks a save against: the estimated cost and
 * each strategy's suggested price and catalog difference. Computed by the editor's own calculation
 * (`compareStrategies`), so what is checked is exactly what was on screen; null while any is unknown.
 */
export type ReviewedFigures = { cost_minor: number; strategies: Record<StrategyKey, { price_minor: number; catalog_difference_minor: number | null }> };
export function reviewedFigures(draft: PricingDraft, catalog?: CatalogComparison): ReviewedFigures | null {
  const results = compareStrategies(draft.scenario, STRATEGY_KEYS.map((key) => draft.margins[key]), catalog);
  const cost = results[0].result.estimatedCostMinor;
  if (cost === null || results.some(({ result }) => result.suggestedPriceMinor === null)) return null;
  return {
    cost_minor: cost,
    strategies: Object.fromEntries(STRATEGY_KEYS.map((key, index) => [key, {
      price_minor: results[index].result.suggestedPriceMinor!,
      catalog_difference_minor: results[index].result.catalogDifferenceMinor,
    }])) as ReviewedFigures['strategies'],
  };
}

/** Whether a draft says exactly what a revision stores: the honest "saved" state. */
export function draftMatchesRevision(draft: PricingDraft, revision: PricingScenarioRevision): boolean {
  const parsed = draftInputs(draft);
  if (!parsed.ok) return false;
  const a = parsed.inputs;
  return a.currency === revision.currency && a.laborHoursMilli === revision.laborHoursMilli && a.laborRateMinor === revision.laborRateMinor
    && a.materialsMinor === revision.materialsMinor && a.supplierMinor === revision.supplierMinor && a.otherMinor === revision.otherMinor
    && STRATEGY_KEYS.every((key) => a.marginsBp[key] === revision.marginsBp[key]) && a.selected === revision.selected
    && (a.zeroCostNote ?? '') === (revision.zeroCostNote ?? '') && draft.catalogId === (revision.catalog?.itemId ?? '');
}

/** The database's refusals, as one sentence each and a code a caller can branch on. */
function scenarioError(error: NonNullable<DatabaseErrorLike>, code: string): DomainError {
  if (error.code === '40001' && error.details === 'pricing_scenario_figures_changed') {
    return new DomainError('These figures changed since they were shown, for example a catalog price. Reload to review them before saving.', 'pricing_scenarios.figures_changed');
  }
  if (error.code === '40001' && error.details === 'pricing_scenario_conflict') {
    return Object.assign(new DomainError(error.message ?? 'This scenario was saved elsewhere.', 'pricing_scenarios.conflict'), { currentRevision: Number(error.hint) || null });
  }
  if (isFeatureUnavailable(error)) return new DomainError('Product pricing is not available for this business.', 'pricing_scenarios.unavailable');
  if (error.code === '42501') return new DomainError('Your role cannot change pricing scenarios.', 'pricing_scenarios.forbidden');
  return fromDatabaseError(error, code);
}

export async function listPricingScenarios(db: Db, input: { organizationId: string; q?: string; archived?: boolean; page?: number; pageSize?: number }) {
  const pageSize = input.pageSize ?? SCENARIO_PAGE_SIZE;
  const page = Math.max(1, input.page ?? 1);
  let query = db.from('pricing_scenarios').select(SCENARIO_COLUMNS, { count: 'exact' })
    .eq('organization_id', input.organizationId)
    .eq('lifecycle', input.archived ? 'archived' : 'active');
  const q = (input.q ?? '').trim().slice(0, 100);
  if (q) query = query.ilike('name', `%${q.replace(/[\\%_]/g, (match) => `\\${match}`)}%`);
  const { data, error, count } = await query.order('updated_at', { ascending: false }).order('id').range((page - 1) * pageSize, page * pageSize - 1);
  if (error) throw fromDatabaseError(error, 'pricing_scenarios.read_failed');
  return { rows: (data as ScenarioRow[]).map(scenarioFromRow), total: count ?? 0, page, pageSize };
}

export async function getPricingScenario(db: Db, input: { organizationId: string; scenarioId: string }): Promise<PricingScenarioSummary | null> {
  const { data, error } = await db.from('pricing_scenarios').select(SCENARIO_COLUMNS).eq('organization_id', input.organizationId).eq('id', input.scenarioId).maybeSingle();
  if (error) throw fromDatabaseError(error, 'pricing_scenarios.read_failed');
  return data ? scenarioFromRow(data as ScenarioRow) : null;
}

/** A scenario's revisions, newest first, one page at a time: the history. A revision number is unique in its scenario, so pages never overlap. */
export async function listScenarioRevisions(db: Db, input: { organizationId: string; scenarioId: string; page?: number; pageSize?: number }) {
  const pageSize = input.pageSize ?? REVISION_PAGE_SIZE;
  const page = Math.max(1, input.page ?? 1);
  const { data, error, count } = await db.from('pricing_scenario_revisions').select(REVISION_COLUMNS, { count: 'exact' })
    .eq('organization_id', input.organizationId).eq('scenario_id', input.scenarioId)
    .order('revision', { ascending: false }).range((page - 1) * pageSize, page * pageSize - 1);
  if (error) throw fromDatabaseError(error, 'pricing_scenarios.read_failed');
  return { rows: (data as RevisionRow[]).map(revisionFromRow), total: count ?? 0, page, pageSize };
}

export async function getScenarioRevision(db: Db, input: { organizationId: string; scenarioId: string; revision: number }): Promise<PricingScenarioRevision | null> {
  const { data, error } = await db.from('pricing_scenario_revisions').select(REVISION_COLUMNS)
    .eq('organization_id', input.organizationId).eq('scenario_id', input.scenarioId).eq('revision', input.revision).maybeSingle();
  if (error) throw fromDatabaseError(error, 'pricing_scenarios.read_failed');
  return data ? revisionFromRow(data as RevisionRow) : null;
}

type Saved = { scenarioId: string; revision: number };
const savedFrom = (data: unknown): Saved => {
  const row = (Array.isArray(data) ? data[0] : data) as { scenario_id: string; revision: number };
  return { scenarioId: row.scenario_id, revision: row.revision };
};

/** Creates a scenario (no `scenarioId`) or saves its next revision. A stale `expectedRevision` is a conflict. */
export async function savePricingScenario(db: Db, input: {
  organizationId: string; scenarioId: string | null; expectedRevision: number | null; requestId: string;
  name: string | null; pricedUnit: string; draft: PricingDraft; rationale?: string | null;
  /** The figures the person was shown; the database refuses the save if it computes others. */
  reviewed: ReviewedFigures;
  /** The revision the edit started from, when it keeps that revision's catalog comparison as saved. */
  catalogFromRevision?: number | null;
}): Promise<Saved> {
  const parsed = draftInputs(input.draft);
  if (!parsed.ok) throw new DomainError(parsed.reason, 'pricing_scenarios.incomplete');
  const inputs = parsed.inputs;
  const digits = currencyPrecision(inputs.currency);
  if (digits === null) throw new DomainError('Choose a currency before saving.', 'pricing_scenarios.incomplete');
  const { data, error } = await db.rpc('save_pricing_scenario', {
    p_organization_id: input.organizationId,
    p_scenario_id: input.scenarioId as string,
    p_expected_revision: input.expectedRevision as number,
    p_request_id: input.requestId,
    p_name: input.name as string,
    p_priced_unit: input.pricedUnit,
    p_currency: inputs.currency,
    p_currency_digits: digits,
    p_labor_hours_milli: inputs.laborHoursMilli,
    p_labor_rate_minor: inputs.laborRateMinor,
    p_materials_minor: inputs.materialsMinor,
    p_supplier_minor: inputs.supplierMinor,
    p_other_minor: inputs.otherMinor,
    p_margins_bp: STRATEGY_KEYS.map((key) => inputs.marginsBp[key]),
    p_selected_strategy: inputs.selected,
    p_zero_cost_note: inputs.zeroCostNote as string,
    p_catalog_item_id: (input.draft.catalogId || null) as string,
    p_rationale: (input.rationale?.trim() || null) as string,
    p_reviewed: input.reviewed as never,
    p_catalog_from_revision: (input.catalogFromRevision ?? null) as number,
  });
  if (error) throw scenarioError(error, 'pricing_scenarios.save_failed');
  return savedFrom(data);
}

export async function restoreScenarioRevision(db: Db, input: { organizationId: string; scenarioId: string; revision: number; expectedRevision: number; requestId: string }): Promise<Saved> {
  const { data, error } = await db.rpc('restore_pricing_scenario_revision', {
    p_organization_id: input.organizationId, p_scenario_id: input.scenarioId, p_revision: input.revision,
    p_expected_revision: input.expectedRevision, p_request_id: input.requestId,
  });
  if (error) throw scenarioError(error, 'pricing_scenarios.restore_failed');
  return savedFrom(data);
}

export async function duplicatePricingScenario(db: Db, input: { organizationId: string; scenarioId: string; revision: number; name: string; requestId: string }): Promise<Saved> {
  const { data, error } = await db.rpc('duplicate_pricing_scenario', {
    p_organization_id: input.organizationId, p_scenario_id: input.scenarioId, p_revision: input.revision, p_name: input.name, p_request_id: input.requestId,
  });
  if (error) throw scenarioError(error, 'pricing_scenarios.duplicate_failed');
  return savedFrom(data);
}

export async function renamePricingScenario(db: Db, input: { organizationId: string; scenarioId: string; name: string; decisionNote: string | null }): Promise<void> {
  const { error } = await db.rpc('rename_pricing_scenario', {
    p_organization_id: input.organizationId, p_scenario_id: input.scenarioId, p_name: input.name, p_decision_note: (input.decisionNote ?? null) as string,
  });
  if (error) throw scenarioError(error, 'pricing_scenarios.rename_failed');
}

export async function setPricingScenarioArchived(db: Db, input: { organizationId: string; scenarioId: string; archived: boolean }): Promise<void> {
  const { error } = await db.rpc('set_pricing_scenario_archived', { p_organization_id: input.organizationId, p_scenario_id: input.scenarioId, p_archived: input.archived });
  if (error) throw scenarioError(error, 'pricing_scenarios.archive_failed');
}

// ——— Comparison ———————————————————————————————————————————————————————————————————————————

export type ComparedRevision = { label: string; revision: PricingScenarioRevision };
export type ComparisonRow = { key: string; label: string; values: string[]; changes: (string | null)[] };
export type RevisionComparison =
  | { comparable: false; reason: string }
  | { comparable: true; currency: string; unit: string; figures: ComparisonRow[]; inputs: ComparisonRow[] };

const signedMoney = (minor: number, currency: string, digits: number) => (minor === 0 ? revisionMoney(0, currency, digits) : `${minor > 0 ? '+' : '−'}${revisionMoney(Math.abs(minor), currency, digits)}`);
const percentText = (value: number | null) => (value === null ? 'Not defined' : `${value.toLocaleString('en-CA', { maximumFractionDigits: 2 })}%`);
/** A difference between two margins, in percentage points. */
export function pointsText(from: number | null, to: number | null): string | null {
  if (from === null || to === null) return null;
  const points = Math.round((to - from) * 100) / 100;
  if (points === 0) return '0 pp';
  return `${points > 0 ? '+' : '−'}${Math.abs(points).toLocaleString('en-CA', { maximumFractionDigits: 2 })} pp`;
}

/**
 * Two or three revisions side by side, each read at its own chosen strategy, with every change
 * stated against the first. Different currencies or priced units are never compared: no conversion
 * is inferred and a visit is not a setup.
 */
export function compareRevisions(items: ComparedRevision[]): RevisionComparison {
  if (items.length < 2 || items.length > 3) return { comparable: false, reason: 'Choose two or three revisions to compare.' };
  const [base] = items;
  const currency = base.revision.currency;
  const unit = base.revision.pricedUnit;
  if (items.some((item) => item.revision.currency !== currency || item.revision.currencyDigits !== base.revision.currencyDigits)) return { comparable: false, reason: 'These revisions are in different currencies, so their figures are not compared.' };
  const digits = base.revision.currencyDigits;
  const formatMoney = (minor: number, code: string) => revisionMoney(minor, code, code === currency ? digits : (currencyPrecision(code) ?? 2));
  if (items.some((item) => item.revision.pricedUnit.trim().toLowerCase() !== unit.trim().toLowerCase())) return { comparable: false, reason: 'These revisions price different units, so their figures are not compared.' };

  const chosen = (item: ComparedRevision) => item.revision.results.strategies[item.revision.selected];
  const moneyRow = (key: string, label: string, read: (item: ComparedRevision) => number): ComparisonRow => ({
    key, label,
    values: items.map((item) => formatMoney(read(item), currency)),
    changes: items.map((item, index) => (index === 0 ? null : signedMoney(read(item) - read(base), currency, digits))),
  });
  const figures: ComparisonRow[] = [
    { key: 'strategy', label: 'Strategy', values: items.map((item) => `${STRATEGIES.find((s) => s.key === item.revision.selected)!.label} · ${minorToText(item.revision.marginsBp[item.revision.selected], 2)}% target`), changes: items.map(() => null) },
    moneyRow('cost', 'Estimated cost', (item) => item.revision.results.costMinor),
    moneyRow('price', 'Suggested price', (item) => chosen(item).priceMinor),
    moneyRow('profit', 'Gross profit', (item) => chosen(item).profitMinor),
    {
      key: 'margin', label: 'Gross margin',
      values: items.map((item) => percentText(chosen(item).marginPercent)),
      changes: items.map((item, index) => (index === 0 ? null : pointsText(chosen(base).marginPercent, chosen(item).marginPercent))),
    },
  ];

  const inputRows: { key: string; label: string; read: (revision: PricingScenarioRevision) => string }[] = [
    { key: 'laborHours', label: 'Labor hours', read: (r) => `${minorToText(r.laborHoursMilli, 3)} h` },
    { key: 'laborRate', label: 'Cost per hour', read: (r) => formatMoney(r.laborRateMinor, currency) },
    { key: 'materials', label: 'Materials', read: (r) => formatMoney(r.materialsMinor, currency) },
    { key: 'supplier', label: 'Suppliers', read: (r) => formatMoney(r.supplierMinor, currency) },
    { key: 'other', label: 'Other direct costs', read: (r) => formatMoney(r.otherMinor, currency) },
    ...STRATEGIES.map((strategy) => ({ key: `margin-${strategy.key}`, label: `${strategy.label} target`, read: (r: PricingScenarioRevision) => `${minorToText(r.marginsBp[strategy.key], 2)}%` })),
    { key: 'catalog', label: 'Catalog comparison', read: (r) => (r.catalog ? `${r.catalog.name} · ${formatMoney(r.catalog.amountMinor, r.catalog.currency)}` : 'None') },
  ];
  const inputs = inputRows
    .map(({ key, label, read }) => ({ key, label, values: items.map((item) => read(item.revision)), changes: items.map(() => null) }))
    .filter((row) => row.values.some((value) => value !== row.values[0]));
  return { comparable: true, currency, unit, figures, inputs };
}

// ——— Refreshing catalog evidence ————————————————————————————————————————————————————————————

export type CatalogRefreshPreview = {
  saved: CatalogEvidence;
  /** The catalog item as this member reads it now; null when it is gone or not readable. */
  now: { name: string; unit: string; amountMinor: number | null; currency: string | null; saleStatus: string } | null;
  /** Each difference between the saved evidence and the catalog now, as one sentence. */
  changes: string[];
  /** Each strategy's catalog difference as saved and as it would be saved now. */
  strategies: { key: StrategyKey; label: string; before: number | null; after: number | null }[];
  /** Why a new revision cannot be saved from this, or null when it can. */
  blocked: string | null;
  /** The figures the new revision would hold, for the save to be checked against. */
  reviewed: ReviewedFigures | null;
};

/**
 * What refreshing a revision's catalog comparison would change, read from the catalog now. Nothing is
 * saved here: a new revision is saved only when the person confirms, and the save is checked against
 * these figures, so a catalog change in between is refused rather than saved unseen. The revision
 * itself keeps the evidence it was saved with.
 */
export async function previewCatalogRefresh(db: Db, input: { organizationId: string; revision: PricingScenarioRevision }): Promise<CatalogRefreshPreview> {
  const { revision } = input;
  const saved = revision.catalog;
  if (!saved) throw new DomainError('This revision has no catalog comparison.', 'pricing_scenarios.no_catalog');
  const { data, error } = await db.from('price_book_items').select('name, unit, unit_amount_minor, currency, sale_status, pricing_model')
    .eq('organization_id', input.organizationId).eq('id', saved.itemId).maybeSingle();
  if (error) throw fromDatabaseError(error, 'pricing_scenarios.read_failed');
  const row = data as { name: string; unit: string; unit_amount_minor: number | null; currency: string | null; sale_status: string; pricing_model: string } | null;
  const now = row && row.pricing_model === 'unit'
    ? { name: row.name, unit: row.unit, amountMinor: row.unit_amount_minor === null ? null : Number(row.unit_amount_minor), currency: row.currency, saleStatus: row.sale_status }
    : null;
  const money = (minor: number, currency: string) => revisionMoney(minor, currency, currency === revision.currency ? revision.currencyDigits : (currencyPrecision(currency) ?? 2));
  const changes: string[] = [];
  let blocked: string | null = null;
  if (!now) blocked = 'This catalog item is no longer in the catalog. The saved comparison stays as it was.';
  else if (now.saleStatus === 'archived' || now.amountMinor === null || !now.currency) blocked = 'This catalog item is no longer sold. The saved comparison stays as it was.';
  if (now) {
    if (now.name !== saved.name) changes.push(`Name: ${saved.name} → ${now.name}`);
    if (now.unit !== saved.unit) changes.push(`Unit: ${saved.unit} → ${now.unit}`);
    if (now.amountMinor !== null && now.currency && (now.amountMinor !== saved.amountMinor || now.currency !== saved.currency)) {
      changes.push(`Price: ${money(saved.amountMinor, saved.currency)} → ${money(now.amountMinor, now.currency)}`);
    }
  }
  if (!blocked && !changes.length) blocked = 'The catalog matches what this revision saved.';
  const reviewed = !blocked && now?.amountMinor !== null && now?.currency
    ? reviewedFigures(revisionDraft(revision), { currency: now.currency, unitAmountMinor: now.amountMinor! })
    : null;
  return {
    saved, now, changes, blocked, reviewed,
    strategies: STRATEGIES.map((strategy) => ({
      key: strategy.key, label: strategy.label,
      before: revision.results.strategies[strategy.key].catalogDifferenceMinor,
      after: reviewed ? reviewed.strategies[strategy.key].catalog_difference_minor : null,
    })),
  };
}
