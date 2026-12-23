import { BASIS_POINTS, currencyPrecision, divideHalfUp, MAX_SAFE_MINOR as MAX, parseScaled as scaled, priceForMargin } from '@/lib/domain/finance/calculations';
import { formatMoney } from '@/lib/domain/work-items/consumption';

export { currencyPrecision };

/** Unsaved estimates only. Recorded Work economics and price snapshots keep their own rules. */
export type EstimateAmount = { amount: string; currency: string };
export type PricingScenario = {
  currency: string;
  laborQuantity: string;
  laborRate: EstimateAmount;
  materials: EstimateAmount;
  supplier: EstimateAmount;
  other: EstimateAmount;
  targetMargin: string;
  zeroCostNote: string;
};
export type ScenarioField = keyof PricingScenario;
export type CatalogComparison = { currency: string; unitAmountMinor: number };
export type PlanningResult = {
  errors: Partial<Record<ScenarioField, string>>;
  estimatedCostMinor: number | null;
  /** The parts that make up `estimatedCostMinor`, labor already rounded; null while any is unknown. */
  costPartsMinor: { labor: number; materials: number; supplier: number; other: number } | null;
  /** The cost per hour as read, in minor units; null while it is unknown. */
  laborRateMinor: number | null;
  suggestedPriceMinor: number | null;
  estimatedProfitMinor: number | null;
  estimatedMarginPercent: number | null;
  catalogDifferenceMinor: number | null;
  comparisonIssue: string | null;
};

export function emptyScenario(currency: string): PricingScenario {
  const amount = () => ({ amount: '', currency });
  return { currency, laborQuantity: '', laborRate: amount(), materials: amount(), supplier: amount(), other: amount(), targetMargin: '', zeroCostNote: '' };
}


/** Margin = profit / selling price, NOT markup. All money remains integer minor units.
 * Labor is rounded half up once; suggestion is rounded UP to meet the target after rounding.
 * Missing costs propagate as unknown. Each zero contribution requires a documented assumption.
 * No FX is inferred and no catalog object is ever changed.
 */
export function calculatePricingScenario(input: PricingScenario, catalog?: CatalogComparison): PlanningResult {
  const errors: PlanningResult['errors'] = {};
  const result: PlanningResult = { errors, estimatedCostMinor: null, costPartsMinor: null, laborRateMinor: null, suggestedPriceMinor: null, estimatedProfitMinor: null, estimatedMarginPercent: null, catalogDifferenceMinor: null, comparisonIssue: null };
  if (catalog) {
    if (catalog.currency !== input.currency) result.comparisonIssue = 'Different currencies: no comparison without conversion evidence.';
    else if (!Number.isSafeInteger(catalog.unitAmountMinor) || catalog.unitAmountMinor < 0) result.comparisonIssue = 'Catalog amount is outside the supported range.';
  }
  const digits = currencyPrecision(input.currency);
  if (digits === null) errors.currency = 'Choose a supported ISO currency.';
  const quantity = scaled(input.laborQuantity, 3);
  if (quantity === null || quantity > MAX) errors.laborQuantity = 'Enter non-negative hours with up to 3 decimal places.';
  const margin = scaled(input.targetMargin, 2);
  if (margin === null || margin >= BigInt(10000)) errors.targetMargin = 'Enter a margin from 0 to less than 100%, with up to 2 decimal places.';
  const amounts = {} as Record<'laborRate' | 'materials' | 'supplier' | 'other', bigint>;
  for (const key of ['laborRate', 'materials', 'supplier', 'other'] as const) {
    const entry = input[key];
    const amount = scaled(entry.amount, digits ?? 2);
    if (entry.currency !== input.currency) errors[key] = 'Different currencies cannot be combined without conversion evidence.';
    else if (amount === null || amount > MAX) errors[key] = entry.amount.trim() ? `Enter a non-negative amount with up to ${digits ?? 2} decimal places, within the supported range.` : 'Unknown cost: enter an estimate or a documented zero.';
    else amounts[key] = amount;
  }
  if (Object.keys(errors).some(key => key !== 'targetMargin')) return result;
  const labor = divideHalfUp(quantity! * amounts.laborRate, BigInt(1000));
  if ([labor, amounts.materials, amounts.supplier, amounts.other].some(amount => amount === BigInt(0)) && !input.zeroCostNote.trim()) {
    errors.zeroCostNote = 'Explain each zero-cost assumption before calculating.';
    return result;
  }
  const cost = labor + amounts.materials + amounts.supplier + amounts.other;
  if (cost > MAX) { errors.other = 'Total estimated cost exceeds the supported range.'; return result; }
  result.estimatedCostMinor = Number(cost);
  result.costPartsMinor = { labor: Number(labor), materials: Number(amounts.materials), supplier: Number(amounts.supplier), other: Number(amounts.other) };
  result.laborRateMinor = Number(amounts.laborRate);
  if (errors.targetMargin) return result;
  const price = priceForMargin(cost, margin!);
  if (price === null) { errors.targetMargin = 'Suggested price exceeds the supported range; reduce the target or costs.'; return result; }
  result.suggestedPriceMinor = Number(price);
  result.estimatedProfitMinor = Number(price - cost);
  // A zero selling price has no defined margin, even when an explicit zero cost is valid.
  result.estimatedMarginPercent = price === BigInt(0) ? null : Number((price - cost) * BASIS_POINTS * BigInt(100) / price) / 10000;
  if (catalog && !result.comparisonIssue) result.catalogDifferenceMinor = Number(price) - catalog.unitAmountMinor;
  return result;
}

export type StrategyResult = { marginText: string; result: PlanningResult };

/**
 * The same costs priced at several target margins, side by side. Each strategy is the planner's own
 * calculation with only the margin changed, so a comparison can never disagree with the single answer.
 */
export function compareStrategies(input: PricingScenario, margins: readonly string[], catalog?: CatalogComparison): StrategyResult[] {
  return margins.map((marginText) => ({ marginText, result: calculatePricingScenario({ ...input, targetMargin: marginText }, catalog) }));
}

/** The three margin strategies a pricing estimate compares, in order. */
export const STRATEGIES = [
  { key: 'conservative', label: 'Conservative' },
  { key: 'balanced', label: 'Balanced' },
  { key: 'premium', label: 'Premium' },
] as const;
export type StrategyKey = (typeof STRATEGIES)[number]['key'];
export const STRATEGY_KEYS: readonly StrategyKey[] = STRATEGIES.map((strategy) => strategy.key);

/** The cost amounts an estimate asks for, with their labels. */
export const COST_FIELDS = [
  ['laborRate', 'Cost per hour'], ['materials', 'Materials'], ['supplier', 'Suppliers'], ['other', 'Other direct costs'],
] as const;

/** Everything one pricing estimate holds as typed: the cost model, three targets, the chosen strategy and an optional catalog comparison. */
export type PricingDraft = { scenario: PricingScenario; margins: Record<StrategyKey, string>; selected: StrategyKey; catalogId: string };

export function emptyPricingDraft(currency: string): PricingDraft {
  return { scenario: emptyScenario(currency), margins: { conservative: '', balanced: '', premium: '' }, selected: 'balanced', catalogId: '' };
}

/** The labels of the money amounts typed so far: what a currency change would clear. */
export function typedAmounts(scenario: PricingScenario): string[] {
  return COST_FIELDS.filter(([key]) => scenario[key].amount.trim() !== '').map(([, label]) => label);
}

/**
 * One comparison worth reading: how much more (or less) gross profit per unit the chosen strategy
 * earns than its neighbour. Only when both are priced; it says nothing about whether buyers accept a price.
 */
export function strategyInsight(results: Record<StrategyKey, PlanningResult>, selected: StrategyKey, unit: string, currency: string): string | null {
  const index = STRATEGY_KEYS.indexOf(selected);
  const other = STRATEGY_KEYS[index === 0 ? 1 : index - 1];
  const mine = results[selected].estimatedProfitMinor;
  const theirs = results[other].estimatedProfitMinor;
  if (mine === null || theirs === null || mine === theirs) return null;
  const label = (key: StrategyKey) => STRATEGIES.find((strategy) => strategy.key === key)!.label;
  return `${label(selected)} earns ${formatMoney(Math.abs(mine - theirs), currency)} ${mine > theirs ? 'more' : 'less'} gross profit per ${unit} than ${label(other)}.`;
}
