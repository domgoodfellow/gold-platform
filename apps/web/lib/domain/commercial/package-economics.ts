import type { Db } from '@/lib/db/types';
import { DomainError, fromDatabaseError } from '@/lib/domain/errors';
import { getPlanById, listPlanPrices, listPlanQuotas, type PlanQuota } from '@/lib/domain/catalogue/plans';
import {
  currentAddonAssignments,
  currentPlanAssignment,
  organizationEffectiveQuotas,
  organizationPlanPrice,
} from '@/lib/domain/catalogue/organization-plans';
import { grossMargin, marginBasisPoints, microsToMinor, normalizeBilling, priceForMargin, type BillingNormalization } from '@/lib/domain/finance/calculations';

/**
 * The interval a simulated price is stated in. A monthly price is read as it is; a yearly price is
 * read as its monthly equivalent (`normalizeBilling`) beside what was contracted and when the cash
 * arrives. A simulation states its basis and never puts one interval's price in for the other's.
 */
export type PriceBasis = 'month' | 'year';
export const PRICE_BASES: readonly PriceBasis[] = ['month', 'year'];
const BASIS_NAME: Record<PriceBasis, string> = { month: 'Monthly', year: 'Annual' };

/**
 * How much of each allowance a scenario consumes.
 *
 * - `low`, `expected`, `heavy`: a share of each usage allowance — the plan's recorded usage
 *   assumption for that profile, else 25%, 50% or 80% of what the plan includes. In `expected`, a
 *   draft scenario's own expected quantity (or share) for an allowance comes first: it is that
 *   scenario's expected usage, and may be more than the plan includes.
 * - `max_allowance`: every usage allowance used in full — exactly what the plan includes, never a
 *   scenario's expected quantity. It is the most the included price covers, not the most a customer
 *   could consume: usage past it is overage, shown by `expected` or `custom`.
 * - `custom`: the quantities a person typed for this simulation only; an allowance they did not
 *   type keeps its `expected` quantity. Nothing is saved.
 *
 * Standing counts (seats, phone numbers, other resources a business holds rather than consumes)
 * are not scaled by a profile: they are the scenario's own count where it gives one, else what the
 * plan includes. Consumption never passes a hard limit, or the included quantity where overage is
 * blocked, because the runtime refuses it there (`app.allowance_decision`).
 */
export type SimulationProfile = 'low' | 'expected' | 'heavy' | 'max_allowance' | 'custom';
/** The profiles a usage assumption can be recorded for, and the ones every simulation compares. */
export const SIMULATION_PROFILES = ['low', 'expected', 'heavy', 'max_allowance'] as const;
export type SimulationSource =
  | { type: 'plan_default'; id: string }
  | { type: 'draft_scenario'; id: string }
  | { type: 'organization_agreement'; id: string };

export type DraftScenarioSummary = {
  id: string;
  name: string;
  notes: string;
  revision: number;
  planId: string;
  currency: string;
  candidatePricesMinor: number[];
};

/** Usage meters vary with a profile; storage is consumed capacity; a standing count is held, not consumed. */
export type AllowanceKind = 'usage' | 'storage' | 'standing';

/** A cost converted into the scenario's currency: from which currency, at which published rate. */
export type CostConversion = { currency: string; rate: number };

/**
 * What is missing from a cost, and where it would be recorded: a supplier rate (Costs → Supplier
 * rates), an infrastructure cost (Costs → Infrastructure), an exchange rate, a cost model for a
 * meter, or a scenario's own cost in another currency.
 */
export type MissingCostKind = 'supplier_rate' | 'infrastructure_rate' | 'exchange_rate' | 'cost_model' | 'scenario_cost';
export type MissingCost = { kind: MissingCostKind; allowance: string; text: string };

/**
 * A direct cost, read one way on every screen (ADR-072, `Figure`). Unknown is never shown as zero,
 * and a subtotal is never shown as the cost.
 * - `zero`: every cost that applies is known and comes to zero: explicitly zero rates, or nothing consumed.
 * - `complete`: every cost that applies is known; `amountMinor` is above zero.
 * - `partial`: some costs are known; `knownMinor` is their subtotal, not the cost. `missing` names the rest.
 * - `unknown`: no cost that applies is known; `missing` names why.
 * - `not_applicable`: the model costs nothing here (a seat or other count no cost model covers).
 */
export type CostFigure =
  | { state: 'zero' }
  | { state: 'complete'; amountMinor: number }
  | { state: 'partial'; knownMinor: number; missing: MissingCost[] }
  | { state: 'unknown'; missing: MissingCost[] }
  | { state: 'not_applicable' };

/**
 * Monthly revenue, read one way on every screen. A zero price is a real price (`complete`, 0); a
 * missing price is not (`unknown`, or `partial` beside known add-on or usage revenue).
 */
export type RevenueFigure =
  | { state: 'complete'; amountMinor: number }
  | { state: 'partial'; knownMinor: number; missing: string[] }
  | { state: 'unknown'; missing: string[] };

/** The figure for costs with `knownMinor` known, `missing` not, and `applies` whether any cost applies at all. */
export function costFigure(knownMinor: number, missing: MissingCost[], options: { applies: boolean; anyKnown: boolean }): CostFigure {
  if (missing.length) return options.anyKnown ? { state: 'partial', knownMinor, missing } : { state: 'unknown', missing };
  if (!options.applies) return { state: 'not_applicable' };
  return knownMinor === 0 ? { state: 'zero' } : { state: 'complete', amountMinor: knownMinor };
}

/** The cost when it is known in full (zero included); null while anything is missing or nothing applies. */
export function knownCost(figure: CostFigure): number | null {
  return figure.state === 'zero' ? 0 : figure.state === 'complete' ? figure.amountMinor : null;
}

export type MeterEconomics = {
  allowanceKey: string;
  label: string;
  meterId: string | null;
  unit: string;
  kind: AllowanceKind;
  allowance: number;
  expectedQuantity: number;
  /** Where the quantity came from, in words a person reads. */
  quantityBasis: string;
  /** The quantity was held at a hard limit or at the included quantity because overage is blocked. */
  capped: boolean;
  /** In the scenario's currency, after any conversion; it adds up exactly to the totals. */
  knownCogsMinor: number;
  conversions: CostConversion[];
  unknownComponents: string[];
  /** This allowance's direct cost in the one reading every screen uses. */
  cost: CostFigure;
  overageQuantity: number;
  overageRevenueMinor: number;
  overageRateMicros: number | null;
  overageRateSource: string | null;
  provenance: string;
};

export type PackageEconomicsStatus =
  | 'healthy' | 'below_target' | 'below_warning' | 'below_floor'
  | 'no_target' | 'no_revenue' | 'incomplete_cost_data' | 'no_usage_assumptions';

export type PackageEconomicsResult = {
  sourceType: SimulationSource['type'];
  sourceId: string;
  sourceLabel: string;
  planId: string;
  planLabel: string;
  profile: SimulationProfile;
  currency: string;
  /** The price simulated, as contracted in `priceBasis`; null when none is recorded in that interval and none was chosen. */
  candidateAmountMinor: number | null;
  priceBasis: PriceBasis;
  /** The simulated price read for analysis: contracted amount, monthly equivalent, rounding residual and first-year cash. */
  billing: BillingNormalization | null;
  /** A one-time fee recorded for the plan in this currency: revenue, never part of monthly revenue. */
  oneTimeFeeMinor: number | null;
  /** Monthly: the price's monthly equivalent plus add-ons'. */
  recurringRevenueMinor: number;
  usageRevenueMinor: number;
  totalRevenueMinor: number;
  knownProviderCogsMinor: number;
  /** Storage and other infrastructure-attributable cost this scenario expects to incur — a real recorded rate applied to expected consumption, never a hard-coded vendor price (B6). */
  infrastructureCogsMinor: number;
  manualDirectCogsMinor: number;
  /** How many direct costs the draft scenario typed; none means the scenario line does not apply. */
  manualCostCount: number;
  totalKnownCogsMinor: number;
  grossContributionMinor: number | null;
  grossMargin: number | null;
  costCoverage: number;
  unknownCosts: string[];
  /** Direct costs in the one reading every screen uses; `totalKnownCogsMinor` alone is only a subtotal. */
  directCosts: CostFigure;
  /** What is missing from direct costs, each with the allowance it affects and where it is recorded. */
  missingCosts: MissingCost[];
  /** Monthly revenue in the one reading every screen uses. */
  revenue: RevenueFigure;
  /** Revenue the scenario cannot state: no monthly price, or an add-on with no price in this currency. */
  unknownRevenue: string[];
  targetMargin: number | null;
  warningMargin: number | null;
  hardFloorMargin: number | null;
  status: PackageEconomicsStatus;
  requiredRevenueForTargetMinor: number | null;
  meters: MeterEconomics[];
  selectedAddons: string[];
  priceSource: string;
  /** When the current supplier rates, exchange rates, prices and targets were read. Nothing is a stored snapshot. */
  calculatedAt: string;
};

export type WorkingQuota = PlanQuota & {
  /** A draft scenario's own expected usage of this allowance. */
  expectedQuantity?: number;
  /** A draft scenario's own expected share of this allowance. */
  utilization?: number;
  /** A draft scenario's own count of a standing allowance (seats, resources). */
  fixedQuantity?: number;
  provenance: string;
};
export type CostModel = {
  meter_id: string;
  component_key: string;
  provider_key: string;
  cost_meter_key: string;
  quantity_multiplier: number;
  region: string | null;
  direction: string | null;
  resource_type: string | null;
  required: boolean;
};
export type ProviderRate = {
  provider_key: string;
  cost_meter_key: string;
  currency: string;
  unit_amount_micros: number;
  effective_from: string;
  effective_to: string | null;
  region: string | null;
  direction: string | null;
  resource_type: string | null;
  approval_state: string;
};
export type FxRate = { base_currency: string; quote_currency: string; rate: number; effective_from: string; effective_to: string | null };
/** The most recent known-real infrastructure cost rate per (provider, driver basis) — derived from an actually recorded platform_infrastructure_cost_components row, never a literal vendor price in code. */
type InfrastructureRate = { providerKey: string; driverBasis: string; microsPerUnit: number; currency: string };
/**
 * A usage price the scenario may charge, already scoped by the one rule (ADR-057): an agreed price
 * on the business's subscription, else an add-on item's, else the base plan item's. There is no
 * platform-wide default.
 */
type RetailRate = {
  id: string;
  meter_id: string;
  currency: string;
  unit_amount_micros: number;
  scope: 'agreement' | 'addon' | 'plan';
  effective_from: string;
  effective_to: string | null;
  approval_state: string;
};

const RATE_SCOPE_ORDER: Record<RetailRate['scope'], number> = { agreement: 0, addon: 1, plan: 2 };
const RATE_SCOPE_LABEL: Record<RetailRate['scope'], string> = { agreement: 'Agreed price', addon: 'Add-on price', plan: 'Plan price' };

export type CalculationContext = {
  source: SimulationSource;
  sourceLabel: string;
  planId: string;
  planLabel: string;
  organizationId: string | null;
  currency: string;
  /** The price in force in `priceBasis`, as contracted, or null when none is recorded in this currency. */
  basePriceMinor: number | null;
  priceBasis: PriceBasis;
  /** The intervals this source has a price recorded in; a draft scenario's candidates are monthly. */
  priceBases: PriceBasis[];
  oneTimeFeeMinor: number | null;
  priceSource: string;
  candidatePricesMinor: number[];
  quotas: WorkingQuota[];
  selectedAddonLabels: string[];
  /** Add-ons' monthly equivalent, each read in `priceBasis`. */
  addonRevenueMinor: number;
  manualDirectCogsMinor: number;
  manualUnknownCosts: string[];
  /** Whether the scenario states direct costs of its own (known or not). */
  manualCostCount?: number;
  unknownRevenue: string[];
  assumptions: Map<string, number>;
  costModels: CostModel[];
  providerRates: ProviderRate[];
  fxRates: FxRate[];
  retailRates: RetailRate[];
  infrastructureRates: InfrastructureRate[];
  policy: { target: number; warning: number; floor: number } | null;
  at: string;
};

const PROFILE_DEFAULTS: Record<Exclude<SimulationProfile, 'custom'>, number> = {
  low: 0.25,
  expected: 0.5,
  heavy: 0.8,
  max_allowance: 1,
};

function asQuota(row: Awaited<ReturnType<typeof organizationEffectiveQuotas>>[number]): WorkingQuota {
  return {
    id: `${row.planKey}:${row.allowanceKey}`,
    planId: '',
    allowanceKey: row.allowanceKey,
    label: row.label,
    unit: row.unit,
    includedQuantity: row.includedQuantity,
    period: row.period as PlanQuota['period'],
    hardLimit: row.hardLimit,
    overagePolicy: row.overagePolicy as PlanQuota['overagePolicy'],
    serviceClass: row.serviceClass,
    meterId: row.meterId,
    displayOrder: 0,
    allowanceType: row.meterId ? 'usage' : 'capacity',
    resetSemantics: row.period === 'none' ? 'none' : 'billing_period',
    overageBehavior: row.overagePolicy === 'allowed' ? 'metered' : row.overagePolicy === 'blocked' ? 'hard_limit' : 'not_applicable',
    provenance: row.overridden ? `Contract override · Plan default` : `Inherited from ${row.planKey}`,
  };
}

/** Allowances from a plan and its add-ons, as `app.allowance_states` resolves them. */
export function mergeQuotas(rows: WorkingQuota[]): WorkingQuota[] {
  const merged = new Map<string, WorkingQuota>();
  for (const row of rows) {
    const current = merged.get(row.allowanceKey);
    if (!current) merged.set(row.allowanceKey, { ...row });
    else {
      current.includedQuantity += row.includedQuantity;
      // As `app.allowance_states`: summed only when every contribution states a hard limit, else none.
      current.hardLimit = current.hardLimit !== null && row.hardLimit !== null ? current.hardLimit + row.hardLimit : null;
      current.provenance = `${current.provenance} + ${row.provenance}`;
    }
  }
  return [...merged.values()];
}

export function allowanceKind(quota: Pick<PlanQuota, 'unit' | 'meterId' | 'period' | 'allowanceType'>): AllowanceKind {
  if (quota.unit === 'byte' && !quota.meterId) return 'storage';
  if (quota.period === 'none' || quota.allowanceType === 'recurring_resource') return 'standing';
  return 'usage';
}

const percent = (share: number) => `${Number((share * 100).toFixed(2))}%`;

/** How much of one allowance the scenario consumes in this profile; see `SimulationProfile`. */
export function scenarioQuantity(
  context: Pick<CalculationContext, 'assumptions'>,
  quota: WorkingQuota,
  profile: SimulationProfile,
  custom?: ReadonlyMap<string, number>,
): { quantity: number; basis: string; capped: boolean } {
  const kind = allowanceKind(quota);
  const included = quota.includedQuantity;
  let quantity: number;
  let basis: string;
  if (profile === 'custom' && custom?.has(quota.allowanceKey)) {
    quantity = custom.get(quota.allowanceKey)!;
    basis = 'Custom quantity';
  } else if (kind === 'standing') {
    quantity = quota.fixedQuantity ?? included;
    basis = quota.fixedQuantity !== undefined ? 'Scenario count' : 'Included count';
  } else if (profile === 'max_allowance') {
    quantity = included;
    basis = 'Full included usage';
  } else {
    const named = profile === 'custom' ? 'expected' : profile;
    if (named === 'expected' && quota.expectedQuantity !== undefined) {
      quantity = quota.expectedQuantity;
      basis = 'Scenario expected usage';
    } else {
      const scenarioShare = named === 'expected' ? quota.utilization : undefined;
      const recorded = context.assumptions.get(`${named}:${quota.allowanceKey}`);
      const share = scenarioShare ?? recorded ?? PROFILE_DEFAULTS[named];
      quantity = included * share;
      basis = scenarioShare !== undefined
        ? `${percent(share)} of included · scenario`
        : recorded !== undefined ? `${percent(share)} of included · recorded assumption` : `${percent(share)} of included · default`;
    }
  }
  const blocked = quota.overagePolicy === 'blocked' || quota.overageBehavior === 'hard_limit';
  const ceiling = quota.hardLimit ?? (blocked ? included : null);
  if (ceiling !== null && quantity > ceiling) return { quantity: ceiling, basis, capped: true };
  return { quantity, basis, capped: false };
}

function active(at: string, from: string, to: string | null): boolean {
  return from <= at && (!to || to > at);
}

/** The rate a component costs at: approved, in force, matching its scope, the most specific then the newest. Coverage reads the same rule. */
export function resolveProviderRate(context: Pick<CalculationContext, 'at' | 'providerRates'>, model: Omit<CostModel, 'meter_id' | 'component_key' | 'quantity_multiplier' | 'required'>): { rate: number; currency: string } | null {
  const candidates = context.providerRates.filter((rate) =>
    rate.provider_key === model.provider_key && rate.cost_meter_key === model.cost_meter_key &&
    rate.approval_state === 'approved' && active(context.at, rate.effective_from, rate.effective_to) &&
    (!rate.region || rate.region === model.region) && (!rate.direction || rate.direction === model.direction) &&
    (!rate.resource_type || rate.resource_type === model.resource_type));
  candidates.sort((a, b) => {
    const specificity = (value: ProviderRate) => Number(Boolean(value.region)) + Number(Boolean(value.direction)) + Number(Boolean(value.resource_type));
    return specificity(b) - specificity(a) || b.effective_from.localeCompare(a.effective_from);
  });
  return candidates[0] ? { rate: Number(candidates[0].unit_amount_micros), currency: candidates[0].currency } : null;
}

/** A cost in the scenario's currency, with the rate used; null when no published rate covers it. Never the original amount under another currency's label. */
export function convertMicros(context: Pick<CalculationContext, 'at' | 'currency' | 'fxRates'>, micros: number, from: string): { micros: number; conversion: CostConversion | null } | null {
  if (from === context.currency) return { micros, conversion: null };
  const fx = context.fxRates
    .filter((rate) => rate.base_currency === from && rate.quote_currency === context.currency && active(context.at, rate.effective_from, rate.effective_to))
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from))[0];
  return fx ? { micros: micros * Number(fx.rate), conversion: { currency: from, rate: Number(fx.rate) } } : null;
}

function resolveRetailRate(context: CalculationContext, meterId: string): RetailRate | null {
  const candidates = context.retailRates.filter((rate) =>
    rate.meter_id === meterId && rate.currency === context.currency && rate.approval_state === 'approved' &&
    active(context.at, rate.effective_from, rate.effective_to));
  candidates.sort((a, b) => RATE_SCOPE_ORDER[a.scope] - RATE_SCOPE_ORDER[b.scope] || b.effective_from.localeCompare(a.effective_from));
  return candidates[0] ?? null;
}

function addConversion(list: CostConversion[], conversion: CostConversion | null) {
  if (conversion && !list.some((item) => item.currency === conversion.currency && item.rate === conversion.rate)) list.push(conversion);
}

export function calculatePackageEconomics(
  context: CalculationContext,
  profile: SimulationProfile,
  candidateAmountMinor: number | null = context.basePriceMinor,
  custom?: ReadonlyMap<string, number>,
): PackageEconomicsResult {
  let knownProviderCogsMinor = 0;
  let infrastructureCogsMinor = 0;
  let usageRevenueMinor = 0;
  let requiredComponents = 0;
  let knownComponents = 0;
  let hasUsageAssumptions = false;
  const unknown = new Set(context.manualUnknownCosts);
  const missingCosts: MissingCost[] = context.manualUnknownCosts.map((text) => ({ kind: 'scenario_cost' as const, allowance: text.split(':')[0], text }));
  const unknownRevenue = new Set(context.unknownRevenue);
  const meters: MeterEconomics[] = [];
  // Whether any cost applies, and whether any part of one is known: a subtotal is not a cost.
  let costApplies = (context.manualCostCount ?? 0) > 0;
  let anyCostKnown = (context.manualCostCount ?? 0) > context.manualUnknownCosts.length;

  for (const quota of context.quotas) {
    const kind = allowanceKind(quota);
    const { quantity, basis, capped } = scenarioQuantity(context, quota, profile, custom);
    if (quota.meterId && quantity > 0) hasUsageAssumptions = true;
    const meterUnknown: string[] = [];
    const conversions: CostConversion[] = [];
    const row = { allowanceKey: quota.allowanceKey, label: quota.label, meterId: quota.meterId, unit: quota.unit, kind,
      allowance: quota.includedQuantity, expectedQuantity: quantity, quantityBasis: basis, capped, provenance: quota.provenance };

    // A capacity allowance with no meter and a byte unit is storage: expected consumption times
    // a real recorded infrastructure rate, never a provider's price typed into this file (B6). Any
    // other capacity allowance with no meter and no recorded rate carries no cost assumption here.
    const meterMissing: MissingCost[] = [];
    const miss = (kind: MissingCostKind, text: string) => { meterUnknown.push(text); meterMissing.push({ kind, allowance: quota.label, text }); };
    if (kind === 'storage') {
      let knownCogsMinor = 0;
      if (quantity > 0) {
        const rate = context.infrastructureRates.find((candidate) => candidate.driverBasis === 'byte_days');
        if (!rate) miss('infrastructure_rate', `${quota.label}: no recorded infrastructure rate`);
        else {
          const converted = convertMicros(context, quantity * 30 * rate.microsPerUnit, rate.currency);
          if (converted === null) miss('exchange_rate', `${quota.label}: no ${rate.currency} to ${context.currency} exchange rate`);
          else {
            knownCogsMinor = microsToMinor(converted.micros);
            addConversion(conversions, converted.conversion);
          }
        }
      }
      for (const item of meterUnknown) unknown.add(item);
      missingCosts.push(...meterMissing);
      // Storage always costs something when consumed; nothing consumed is a confirmed zero.
      const cost = costFigure(knownCogsMinor, meterMissing, { applies: true, anyKnown: false });
      costApplies = true;
      if (!meterMissing.length) anyCostKnown = true;
      infrastructureCogsMinor += knownCogsMinor;
      meters.push({ ...row, knownCogsMinor, conversions, unknownComponents: meterUnknown, cost, overageQuantity: Math.max(0, quantity - quota.includedQuantity),
        overageRevenueMinor: 0, overageRateMicros: null, overageRateSource: null });
      continue;
    }

    let meterCostMicros = 0;
    let meterKnown = 0;
    const models = quota.meterId ? context.costModels.filter((model) => model.meter_id === quota.meterId) : [];
    for (const model of models) {
      if (model.required) requiredComponents += 1;
      const resolved = resolveProviderRate(context, model);
      if (!resolved) {
        if (model.required) miss('supplier_rate', `${quota.label}: missing supplier rate (${model.component_key})`);
        continue;
      }
      const converted = convertMicros(context, quantity * Number(model.quantity_multiplier) * resolved.rate, resolved.currency);
      if (converted === null) {
        if (model.required) miss('exchange_rate', `${quota.label}: no ${resolved.currency} to ${context.currency} exchange rate`);
        continue;
      }
      if (model.required) knownComponents += 1;
      meterKnown += 1;
      addConversion(conversions, converted.conversion);
      meterCostMicros += converted.micros;
    }
    if (quota.meterId && quantity > 0 && models.length === 0) miss('cost_model', `${quota.label}: no cost model`);
    for (const item of meterUnknown) unknown.add(item);
    missingCosts.push(...meterMissing);

    const overageQuantity = Math.max(0, quantity - quota.includedQuantity);
    const retailRate = quota.meterId && quota.overageBehavior === 'metered' ? resolveRetailRate(context, quota.meterId) : null;
    let overageRevenueMinor = 0;
    if (overageQuantity > 0 && quota.overageBehavior === 'metered') {
      if (retailRate) overageRevenueMinor = microsToMinor(overageQuantity * Number(retailRate.unit_amount_micros));
      else unknownRevenue.add(`${quota.label}: no price for additional usage`);
    }
    usageRevenueMinor += overageRevenueMinor;
    const knownCogsMinor = microsToMinor(meterCostMicros);
    knownProviderCogsMinor += knownCogsMinor;
    // A meter applies a cost when the model prices it; a count with no meter and no model (seats) is
    // outside what is modeled, not free. Nothing consumed is a confirmed zero.
    const applies = models.length > 0 || Boolean(quota.meterId && quantity > 0);
    const cost = quota.meterId && quantity === 0 && applies ? { state: 'zero' as const }
      : costFigure(knownCogsMinor, quantity === 0 ? [] : meterMissing, { applies, anyKnown: meterKnown > 0 });
    if (applies) costApplies = true;
    if (cost.state === 'zero' || cost.state === 'complete' || cost.state === 'partial') anyCostKnown = true;
    meters.push({ ...row, knownCogsMinor, conversions, unknownComponents: meterUnknown, cost, overageQuantity, overageRevenueMinor,
      overageRateMicros: retailRate ? Number(retailRate.unit_amount_micros) : null,
      overageRateSource: retailRate ? RATE_SCOPE_LABEL[retailRate.scope] : null });
  }

  if (candidateAmountMinor === null) unknownRevenue.add(`${BASIS_NAME[context.priceBasis]} price: none recorded`);
  const billing = candidateAmountMinor === null ? null : normalizeBilling(candidateAmountMinor, context.priceBasis);
  const recurringRevenueMinor = (billing?.monthlyEquivalentMinor ?? 0) + context.addonRevenueMinor;
  const totalRevenueMinor = recurringRevenueMinor + usageRevenueMinor;
  const totalKnownCogsMinor = knownProviderCogsMinor + infrastructureCogsMinor + context.manualDirectCogsMinor;
  const unknownCosts = [...unknown];
  const revenueGaps = [...unknownRevenue];
  const directCosts = costFigure(totalKnownCogsMinor, missingCosts, { applies: costApplies, anyKnown: anyCostKnown });
  const knownRevenue = totalRevenueMinor > 0 || (candidateAmountMinor !== null);
  const revenue: RevenueFigure = !revenueGaps.length ? { state: 'complete', amountMinor: totalRevenueMinor }
    : knownRevenue ? { state: 'partial', knownMinor: totalRevenueMinor, missing: revenueGaps } : { state: 'unknown', missing: revenueGaps };
  const complete = unknownCosts.length === 0 && revenueGaps.length === 0;
  const contribution = complete ? totalRevenueMinor - totalKnownCogsMinor : null;
  // A margin is a share of revenue; with no revenue there is none, even when costs are known.
  const margin = complete ? grossMargin(contribution!, totalRevenueMinor) : null;
  const policy = context.policy;
  const status: PackageEconomicsStatus = !complete
    ? 'incomplete_cost_data'
    : !hasUsageAssumptions
      ? 'no_usage_assumptions'
      : margin === null
        ? 'no_revenue'
        : !policy
          ? 'no_target'
          : margin < policy.floor
            ? 'below_floor'
            : margin < policy.warning
              ? 'below_warning'
              : margin < policy.target
                ? 'below_target'
                : 'healthy';
  return {
    sourceType: context.source.type,
    sourceId: context.source.id,
    sourceLabel: context.sourceLabel,
    planId: context.planId,
    planLabel: context.planLabel,
    profile,
    currency: context.currency,
    candidateAmountMinor,
    priceBasis: context.priceBasis,
    billing,
    oneTimeFeeMinor: context.oneTimeFeeMinor,
    recurringRevenueMinor,
    usageRevenueMinor,
    totalRevenueMinor,
    knownProviderCogsMinor,
    infrastructureCogsMinor,
    manualDirectCogsMinor: context.manualDirectCogsMinor,
    manualCostCount: context.manualCostCount ?? 0,
    totalKnownCogsMinor,
    grossContributionMinor: contribution,
    grossMargin: margin,
    costCoverage: requiredComponents ? knownComponents / requiredComponents : hasUsageAssumptions ? 0 : 1,
    unknownCosts,
    directCosts,
    missingCosts,
    revenue,
    unknownRevenue: revenueGaps,
    targetMargin: policy?.target ?? null,
    warningMargin: policy?.warning ?? null,
    hardFloorMargin: policy?.floor ?? null,
    status,
    requiredRevenueForTargetMinor: unknownCosts.length === 0 && policy ? requiredRevenue(totalKnownCogsMinor, policy.target) : null,
    meters,
    selectedAddons: context.selectedAddonLabels,
    priceSource: context.priceSource,
    calculatedAt: context.at,
  };
}

/** The monthly revenue at which known direct costs leave the target margin, rounded up. */
function requiredRevenue(costMinor: number, target: number): number | null {
  const price = priceForMargin(BigInt(Math.max(0, costMinor)), BigInt(marginBasisPoints(target)));
  return price === null ? null : Number(price);
}

/** The price recorded in an interval: approved, in force at `at`, in `currency` when one is given. */
function priceIn(prices: Awaited<ReturnType<typeof listPlanPrices>>, interval: PriceBasis | 'one_time', at: string, currency?: string) {
  return prices.find((price) => price.approvalState === 'approved' && price.billingInterval === interval && (!currency || price.currency === currency)
    && price.effectiveFrom <= at && (!price.effectiveTo || price.effectiveTo > at)) ?? null;
}

/** The basis asked for; otherwise monthly where a monthly price is recorded, else annual where one is. */
function chooseBasis(requested: PriceBasis | undefined, recorded: PriceBasis[]): PriceBasis {
  return requested ?? (recorded.includes('month') || !recorded.includes('year') ? 'month' : 'year');
}

async function latestDraft(db: Db, scenarioId: string) {
  const { data: scenario, error: scenarioError } = await db.from('commercial_draft_scenarios').select('id,name,notes').eq('id', scenarioId).is('archived_at', null).single();
  if (scenarioError) throw fromDatabaseError(scenarioError, 'package_economics.draft_failed');
  const { data: version, error: versionError } = await db.from('commercial_draft_scenario_versions').select('id,revision,plan_id,currency,candidate_prices_minor,expected_seats,expected_resource_count').eq('scenario_id', scenarioId).order('revision', { ascending: false }).limit(1).single();
  if (versionError) throw fromDatabaseError(versionError, 'package_economics.draft_failed');
  const [inputs, addons, costs] = await Promise.all([
    db.from('commercial_draft_scenario_inputs').select('allowance_key,meter_id,expected_quantity,utilization').eq('version_id', version.id),
    db.from('commercial_draft_scenario_addons').select('addon_plan_id').eq('version_id', version.id),
    db.from('commercial_draft_scenario_direct_costs').select('label,amount_minor,currency,note').eq('version_id', version.id),
  ]);
  for (const result of [inputs, addons, costs]) if (result.error) throw fromDatabaseError(result.error, 'package_economics.draft_failed');
  return { scenario, version, inputs: inputs.data ?? [], addons: addons.data ?? [], costs: costs.data ?? [] };
}

export async function listDraftScenarios(db: Db): Promise<DraftScenarioSummary[]> {
  const { data, error } = await db.from('commercial_draft_scenarios').select('id,name,notes').is('archived_at', null).order('name');
  if (error) throw fromDatabaseError(error, 'package_economics.drafts_failed');
  return Promise.all((data ?? []).map(async (scenario) => {
    const { data: version, error: versionError } = await db.from('commercial_draft_scenario_versions').select('revision,plan_id,currency,candidate_prices_minor').eq('scenario_id', scenario.id).order('revision', { ascending: false }).limit(1).single();
    if (versionError) throw fromDatabaseError(versionError, 'package_economics.drafts_failed');
    return { id: scenario.id, name: scenario.name, notes: scenario.notes, revision: version.revision, planId: version.plan_id, currency: version.currency, candidatePricesMinor: version.candidate_prices_minor.map(Number) };
  }));
}

export async function saveDraftScenario(db: Db, input: {
  scenarioId?: string; name: string; notes?: string; planId: string; currency: string;
  candidatePricesMinor: number[]; expectedSeats?: number; expectedResourceCount?: number;
  inputs: Array<{ allowanceKey: string; meterId?: string; expectedQuantity?: number; utilization?: number }>;
  addonPlanIds?: string[]; directCosts?: Array<{ label: string; amountMinor: number; currency: string; note?: string }>;
}): Promise<string> {
  const { data, error } = await db.rpc('save_commercial_draft_scenario', ({
    p_scenario_id: input.scenarioId ?? null,
    p_name: input.name,
    p_notes: input.notes ?? '',
    p_plan_id: input.planId,
    p_currency: input.currency,
    p_candidate_prices_minor: input.candidatePricesMinor,
    p_expected_seats: input.expectedSeats ?? null,
    p_expected_resource_count: input.expectedResourceCount ?? null,
    p_inputs: input.inputs,
    p_addon_plan_ids: input.addonPlanIds ?? [],
    p_direct_costs: input.directCosts ?? [],
  }) as never);
  if (error) throw new DomainError(error.code === '42501' ? 'Saving a scenario needs the cost-management permission in GildOps’ own business.' : error.message, 'package_economics.save_draft_failed');
  return data as string;
}

async function loadContext(db: Db, source: SimulationSource, requestedBasis?: PriceBasis): Promise<CalculationContext> {
  const at = new Date().toISOString();
  let priceBasis: PriceBasis = 'month';
  let priceBases: PriceBasis[] = [];
  let oneTimeFeeMinor: number | null = null;
  let planId: string;
  let organizationId: string | null = null;
  let sourceLabel: string;
  let currency = 'CAD';
  let basePriceMinor: number | null = null;
  let priceSource = 'Plan default';
  let candidatePricesMinor: number[] = [];
  let quotas: WorkingQuota[] = [];
  let addonIds: string[] = [];
  let manualDirectCogsMinor = 0;
  let manualCostCount = 0;
  const manualUnknownCosts: string[] = [];
  const unknownRevenue: string[] = [];

  if (source.type === 'draft_scenario') {
    const draft = await latestDraft(db, source.id);
    planId = draft.version.plan_id;
    sourceLabel = draft.scenario.name;
    currency = draft.version.currency;
    candidatePricesMinor = draft.version.candidate_prices_minor.map(Number);
    basePriceMinor = candidatePricesMinor[0] ?? null;
    priceBases = ['month'];
    priceSource = `Draft scenario · revision ${draft.version.revision}`;
    addonIds = draft.addons.map((row) => row.addon_plan_id);
    quotas = (await listPlanQuotas(db, planId)).map((quota) => ({ ...quota, provenance: 'Plan default' }));
    const byKey = new Map(draft.inputs.map((row) => [row.allowance_key, row]));
    const byMeter = new Map(draft.inputs.filter((row) => row.meter_id).map((row) => [row.meter_id!, row]));
    quotas = quotas.map((quota) => {
      const value = byKey.get(quota.allowanceKey) ?? (quota.meterId ? byMeter.get(quota.meterId) : undefined);
      const expectedQuantity = value?.expected_quantity !== null && value?.expected_quantity !== undefined ? Number(value.expected_quantity) : undefined;
      // Seats and other resources are counts the scenario holds in every usage profile.
      const fixedQuantity = allowanceKind(quota) !== 'standing'
        ? undefined
        : quota.unit === 'user' && draft.version.expected_seats !== null
          ? Number(draft.version.expected_seats)
          : quota.allowanceType === 'recurring_resource' && draft.version.expected_resource_count !== null
            ? Number(draft.version.expected_resource_count)
            : undefined;
      const utilization = value?.utilization === null || value?.utilization === undefined ? undefined : Number(value.utilization);
      return { ...quota, expectedQuantity, fixedQuantity, utilization, provenance: value || fixedQuantity !== undefined ? 'Draft scenario assumption' : quota.provenance };
    });
    manualCostCount = draft.costs.length;
    for (const cost of draft.costs) {
      if (cost.currency === currency) manualDirectCogsMinor += Number(cost.amount_minor);
      else manualUnknownCosts.push(`${cost.label}: no ${cost.currency} to ${currency} exchange rate`);
    }
  } else if (source.type === 'organization_agreement') {
    organizationId = source.id;
    const assignment = await currentPlanAssignment(db, { organizationId });
    if (!assignment) throw new DomainError('This organization has no current base Plan.', 'package_economics.no_plan');
    planId = assignment.planId;
    sourceLabel = 'Organization agreement';
    const [monthly, annual, oneTime] = await Promise.all((['month', 'year', 'one_time'] as const).map((billingInterval) => organizationPlanPrice(db, { organizationId: organizationId!, planId, at, billingInterval })));
    priceBases = PRICE_BASES.filter((basis) => (basis === 'month' ? monthly : annual) !== null);
    priceBasis = chooseBasis(requestedBasis, priceBases);
    const price = priceBasis === 'month' ? monthly : annual;
    if (price) { currency = price.currency; basePriceMinor = price.amountMinor; priceSource = price.source === 'agreement' ? 'Contract override' : 'Plan default'; }
    else priceSource = `No ${BASIS_NAME[priceBasis].toLowerCase()} price recorded`;
    if (oneTime && oneTime.currency === currency) oneTimeFeeMinor = oneTime.amountMinor;
    quotas = (await organizationEffectiveQuotas(db, { organizationId, at })).map(asQuota);
    addonIds = (await currentAddonAssignments(db, { organizationId })).map((row) => row.planId);
    candidatePricesMinor = basePriceMinor === null ? [] : [basePriceMinor];
  } else {
    planId = source.id;
    sourceLabel = 'Plan default';
    const prices = await listPlanPrices(db, planId);
    priceBases = PRICE_BASES.filter((basis) => priceIn(prices, basis, at) !== null);
    priceBasis = chooseBasis(requestedBasis, priceBases);
    const current = priceIn(prices, priceBasis, at);
    if (current) { currency = current.currency; basePriceMinor = current.amountMinor; }
    // The other interval's price is never put in for this one: the basis is shown and can be switched.
    else priceSource = `No ${BASIS_NAME[priceBasis].toLowerCase()} price recorded`;
    candidatePricesMinor = basePriceMinor === null ? [] : [basePriceMinor];
    quotas = (await listPlanQuotas(db, planId)).map((quota) => ({ ...quota, provenance: 'Plan default' }));
    const { data, error } = await db.from('price_book_item_addons').select('addon_plan_id').eq('plan_id', planId).eq('included_by_default', true).not('addon_plan_id', 'is', null);
    if (error) throw fromDatabaseError(error, 'package_economics.addons_failed');
    addonIds = (data ?? []).flatMap((row) => (row.addon_plan_id ? [row.addon_plan_id] : []));
  }

  const plan = await getPlanById(db, planId);
  if (!plan) throw new DomainError('The selected Plan no longer exists.', 'package_economics.no_plan');
  if (source.type !== 'organization_agreement') oneTimeFeeMinor = priceIn(await listPlanPrices(db, planId), 'one_time', at, currency)?.amountMinor ?? null;
  const basisName = BASIS_NAME[priceBasis].toLowerCase();
  const addonPlans = (await Promise.all(addonIds.map((id) => getPlanById(db, id)))).filter((item) => item !== null);
  let addonRevenueMinor = 0;
  for (const addon of addonPlans) {
    if (source.type === 'organization_agreement' && organizationId) {
      // The business's effective allowances already include its add-ons' (organization_effective_quotas
      // reads every current assignment), so they are not added a second time.
      const price = await organizationPlanPrice(db, { organizationId, planId: addon.id, at, billingInterval: priceBasis });
      if (price && price.currency === currency) addonRevenueMinor += normalizeBilling(price.amountMinor, priceBasis).monthlyEquivalentMinor!;
      else unknownRevenue.push(price ? `${addon.label}: priced in ${price.currency}, not ${currency}` : `${addon.label}: no ${basisName} price recorded`);
    } else {
      const addonQuotas = await listPlanQuotas(db, addon.id);
      quotas.push(...addonQuotas.map((quota) => ({ ...quota, provenance: `Add-on · ${addon.label}` })));
      const prices = await listPlanPrices(db, addon.id);
      const price = priceIn(prices, priceBasis, at, currency);
      if (price) addonRevenueMinor += normalizeBilling(price.amountMinor, priceBasis).monthlyEquivalentMinor!;
      else unknownRevenue.push(`${addon.label}: no ${basisName} price in ${currency}`);
    }
  }
  quotas = mergeQuotas(quotas);

  const meterIds = [...new Set(quotas.map((quota) => quota.meterId).filter((value): value is string => Boolean(value)))];
  const needsInfrastructureRate = quotas.some((quota) => !quota.meterId && quota.unit === 'byte');
  const [assumptionsResult, modelsResult, providerRatesResult, fxResult, retailResult, policyResult, infrastructureResult] = await Promise.all([
    db.from('platform_plan_utilization_assumptions').select('scenario,allowance_key,utilization,effective_from').eq('plan_id', planId).lte('effective_from', at).order('effective_from', { ascending: false }),
    meterIds.length ? db.from('platform_meter_cost_model_components').select('meter_id,component_key,provider_key,cost_meter_key,quantity_multiplier,region,direction,resource_type,required').in('meter_id', meterIds) : Promise.resolve({ data: [], error: null }),
    db.from('platform_provider_rates').select('provider_key,cost_meter_key,currency,unit_amount_micros,effective_from,effective_to,region,direction,resource_type,approval_state').lte('effective_from', at),
    db.from('platform_fx_rates').select('base_currency,quote_currency,rate,effective_from,effective_to').lte('effective_from', at),
    loadUsageRates(db, { meterIds, currency, at, organizationId: source.type === 'organization_agreement' ? organizationId : null, planItemId: plan.priceBookItemId, addonItemIds: addonPlans.flatMap((addon) => (addon.priceBookItemId ? [addon.priceBookItemId] : [])) }),
    db.from('platform_plan_margin_policies').select('target_margin,warning_margin,hard_floor_margin,effective_from').eq('plan_id', planId).eq('currency', currency).lte('effective_from', at).order('effective_from', { ascending: false }).limit(1).maybeSingle(),
    // Storage's own effective infrastructure cost: the most recent real `byte_days`-driven
    // infrastructure_attributable component recorded for any organization, never a literal price
    // typed into this file (B6). Organization-less by design — a Plan scenario has no organization
    // of its own to look a cost up against.
    needsInfrastructureRate
      ? db.from('platform_infrastructure_cost_components')
          .select('provider_key,driver_basis,native_cost_micros,native_currency,driver_quantity,billing_period')
          .eq('cost_category', 'infrastructure_attributable').eq('driver_basis', 'byte_days')
          .not('driver_quantity', 'is', null).order('billing_period', { ascending: false }).limit(1)
      : Promise.resolve({ data: [], error: null }),
  ]);
  for (const result of [assumptionsResult, modelsResult, providerRatesResult, fxResult, retailResult, policyResult, infrastructureResult]) {
    if (result.error) throw fromDatabaseError(result.error, 'package_economics.context_failed');
  }
  const infrastructureRates: InfrastructureRate[] = (infrastructureResult.data ?? [])
    .filter((row): row is NonNullable<typeof row> & { driver_basis: string; driver_quantity: number } =>
      row.driver_basis !== null && row.driver_quantity !== null && Number(row.driver_quantity) > 0)
    .map((row) => ({
      providerKey: row.provider_key ?? '',
      driverBasis: row.driver_basis,
      microsPerUnit: Number(row.native_cost_micros) / Number(row.driver_quantity),
      currency: row.native_currency,
    }));
  const assumptions = new Map<string, number>();
  for (const row of assumptionsResult.data ?? []) {
    const key = `${row.scenario}:${row.allowance_key}`;
    if (!assumptions.has(key)) assumptions.set(key, Number(row.utilization));
  }
  const policy = policyResult.data ? { target: Number(policyResult.data.target_margin), warning: Number(policyResult.data.warning_margin), floor: Number(policyResult.data.hard_floor_margin) } : null;
  return {
    source, sourceLabel, planId, planLabel: plan.label, organizationId, currency, basePriceMinor, priceBasis, priceBases, oneTimeFeeMinor,
    priceSource, candidatePricesMinor, quotas, selectedAddonLabels: addonPlans.map((item) => item.label),
    addonRevenueMinor, manualDirectCogsMinor, manualUnknownCosts, manualCostCount, unknownRevenue, assumptions,
    costModels: (modelsResult.data ?? []).map((row) => ({ ...row, quantity_multiplier: Number(row.quantity_multiplier) })),
    providerRates: (providerRatesResult.data ?? []).map((row) => ({ ...row, unit_amount_micros: Number(row.unit_amount_micros) })),
    fxRates: (fxResult.data ?? []).map((row) => ({ ...row, rate: Number(row.rate) })),
    retailRates: retailResult.data,
    infrastructureRates,
    policy, at,
  };
}

/**
 * The usage prices a scenario charges. For a business, the database's own answer at that moment
 * (`effective_usage_prices`), the one rule a usage event is priced by. For a plan scenario, the
 * plan item's and its default add-ons' own usage prices.
 */
async function loadUsageRates(
  db: Db,
  input: { meterIds: string[]; currency: string; at: string; organizationId: string | null; planItemId: string | null; addonItemIds: string[] },
): Promise<{ data: RetailRate[]; error: null | { message: string; code?: string } }> {
  if (!input.meterIds.length) return { data: [], error: null };
  if (input.organizationId) {
    const { data, error } = await db.rpc('effective_usage_prices', { p_currency: input.currency, p_organization_id: input.organizationId, p_at: input.at });
    if (error) return { data: [], error };
    return {
      data: (data ?? []).filter((row) => input.meterIds.includes(row.meter_id)).map((row) => ({
        id: `${row.meter_id}:${row.source_scope}`, meter_id: row.meter_id, currency: row.currency, unit_amount_micros: Number(row.unit_amount_micros),
        scope: row.source_scope as RetailRate['scope'], effective_from: input.at, effective_to: null, approval_state: 'approved',
      })),
      error: null,
    };
  }
  const itemIds = [...(input.planItemId ? [input.planItemId] : []), ...input.addonItemIds];
  if (!itemIds.length) return { data: [], error: null };
  const { data, error } = await db.from('price_book_item_usage_prices')
    .select('id,item_id,meter_id,currency,unit_amount_micros,effective_from,effective_to,approval_state')
    .in('item_id', itemIds).is('subscription_line_id', null).in('meter_id', input.meterIds).eq('currency', input.currency).lte('effective_from', input.at);
  if (error) return { data: [], error };
  return {
    data: (data ?? []).map((row) => ({
      id: row.id, meter_id: row.meter_id, currency: row.currency, unit_amount_micros: Number(row.unit_amount_micros),
      scope: row.item_id === input.planItemId ? 'plan' : 'addon', effective_from: row.effective_from, effective_to: row.effective_to, approval_state: row.approval_state,
    })),
    error: null,
  };
}

export type PackageSimulation = {
  result: PackageEconomicsResult;
  /** Each candidate price at the same profile, quantities and basis, so they can be read side by side. */
  comparisons: PackageEconomicsResult[];
  maxAllowance: PackageEconomicsResult;
  /** The selected price under every usage profile, and under the custom quantities when there are any. */
  sensitivity: PackageEconomicsResult[];
  /** The intervals a price is recorded in for this source, so the basis can be switched to one that exists. */
  priceBases: PriceBasis[];
};

/**
 * One simulation, read against the current supplier rates, exchange rates, prices and margin
 * targets (`calculatedAt`): a draft scenario stores its assumptions, never these. Writes nothing.
 */
export async function simulatePackageEconomics(db: Db, input: {
  source: SimulationSource; profile: SimulationProfile; candidateAmountMinor?: number | null; customQuantities?: Record<string, number>;
  /** The interval the candidate price is stated in. Omitted: monthly where recorded, else annual. */
  priceBasis?: PriceBasis;
}): Promise<PackageSimulation> {
  const context = await loadContext(db, input.source, input.source.type === 'draft_scenario' ? 'month' : input.priceBasis);
  const custom = input.customQuantities ? new Map(Object.entries(input.customQuantities)) : undefined;
  const price = input.candidateAmountMinor === undefined ? context.basePriceMinor : input.candidateAmountMinor;
  const result = calculatePackageEconomics(context, input.profile, price, custom);
  const candidates = context.candidatePricesMinor.length ? context.candidatePricesMinor : [context.basePriceMinor];
  const profiles: SimulationProfile[] = [...SIMULATION_PROFILES, ...(custom?.size ? ['custom' as const] : [])];
  const sensitivity = profiles.map((profile) => (profile === input.profile ? result : calculatePackageEconomics(context, profile, price, custom)));
  return {
    result,
    comparisons: candidates.map((amount) => (amount === price ? result : calculatePackageEconomics(context, input.profile, amount, custom))),
    maxAllowance: sensitivity.find((item) => item.profile === 'max_allowance')!,
    sensitivity,
    priceBases: context.priceBases,
  };
}
