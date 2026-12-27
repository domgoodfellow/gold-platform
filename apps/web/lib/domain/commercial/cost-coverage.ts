import type { Db } from '@/lib/db/types';
import { DomainError, fromDatabaseError } from '@/lib/domain/errors';
import { formatMicros } from '@/lib/domain/pricing/money-input';
import type { Meter, ProviderCostRate } from './catalogue';
import { convertMicros, resolveProviderRate, type FxRate, type ProviderRate } from './package-economics';

/** One supplier cost that makes up a unit of usage, as the cost model stores it. */
export type CostModelComponent = {
  meterId: string;
  key: string;
  providerKey: string;
  costMeterKey: string;
  quantity: number;
  region: string | null;
  direction: string | null;
  resourceType: string | null;
  required: boolean;
  note: string;
};

/** What one supplier charges for the same service, for one unit of usage, in the reporting currency. */
export type SupplierOption = { providerKey: string; costMeterKey: string; region: string | null; direction: string | null; resourceType: string | null; unitCostMicros: number | null };

export type ComponentCoverage = CostModelComponent & {
  state: 'known' | 'missing_rate' | 'missing_exchange_rate';
  /** This component's share of one unit of usage, in the reporting currency. */
  unitCostMicros: number | null;
  rate: { micros: number; currency: string } | null;
  alternatives: SupplierOption[];
};

export type MeterCoverage = {
  meter: Meter;
  /** `not_set`: no supplier is chosen, so the simulator cannot cost it whatever rates exist. */
  state: 'complete' | 'incomplete' | 'not_set';
  components: ComponentCoverage[];
  missing: number;
  unitCostMicros: number | null;
  /** With no supplier chosen, the suppliers that already have a usable rate for it. */
  options: SupplierOption[];
};

const asProviderRate = (rate: ProviderCostRate): ProviderRate => ({
  provider_key: rate.providerKey ?? '', cost_meter_key: rate.costMeterKey, currency: rate.currency,
  unit_amount_micros: rate.unitAmountMicros, effective_from: rate.effectiveFrom, effective_to: rate.effectiveTo,
  region: rate.region, direction: rate.direction, resource_type: rate.resourceType, approval_state: rate.approvalState,
});

/**
 * Which usage has a complete supplier cost, what is missing, and which other suppliers have a rate
 * for the same service. A rate counts only when the package simulator would use it: both read
 * `resolveProviderRate`, so Coverage never calls a cost known that the simulator cannot find.
 */
export function costCoverage(input: {
  meters: Meter[];
  components: CostModelComponent[];
  rates: ProviderCostRate[];
  fxRates: FxRate[];
  currency: string;
  at: string;
}): MeterCoverage[] {
  const context = { at: input.at, currency: input.currency, fxRates: input.fxRates, providerRates: input.rates.map(asProviderRate) };
  const price = (component: Pick<CostModelComponent, 'providerKey' | 'costMeterKey' | 'region' | 'direction' | 'resourceType'>, quantity: number) => {
    const rate = resolveProviderRate(context, {
      provider_key: component.providerKey, cost_meter_key: component.costMeterKey,
      region: component.region, direction: component.direction, resource_type: component.resourceType,
    });
    if (!rate) return { rate: null, unitCostMicros: null };
    return { rate: { micros: rate.rate, currency: rate.currency }, unitCostMicros: convertMicros(context, rate.rate * quantity, rate.currency)?.micros ?? null };
  };
  const cheapestFirst = (left: SupplierOption, right: SupplierOption) =>
    (left.unitCostMicros ?? Infinity) - (right.unitCostMicros ?? Infinity) || left.providerKey.localeCompare(right.providerKey);

  return input.meters.map((meter) => {
    const components = input.components.filter((component) => component.meterId === meter.id).map((component): ComponentCoverage => {
      const { rate, unitCostMicros } = price(component, component.quantity);
      const suppliers = new Set(input.rates.filter((item) => item.costMeterKey === component.costMeterKey && item.providerKey && item.providerKey !== component.providerKey).map((item) => item.providerKey as string));
      const alternatives = [...suppliers].flatMap((providerKey) => {
        const other = price({ ...component, providerKey }, component.quantity);
        return other.rate ? [{ providerKey, costMeterKey: component.costMeterKey, region: component.region, direction: component.direction, resourceType: component.resourceType, unitCostMicros: other.unitCostMicros }] : [];
      }).sort(cheapestFirst);
      return { ...component, state: !rate ? 'missing_rate' : unitCostMicros === null ? 'missing_exchange_rate' : 'known', unitCostMicros, rate, alternatives };
    });
    const options = new Map<string, SupplierOption>();
    if (components.length === 0) {
      for (const item of input.rates) {
        if (item.meterId !== meter.id || !item.providerKey) continue;
        const scope = { providerKey: item.providerKey, costMeterKey: item.costMeterKey, region: item.region, direction: item.direction, resourceType: item.resourceType };
        const found = price(scope, 1);
        if (found.rate) options.set(Object.values(scope).join('|'), { ...scope, unitCostMicros: found.unitCostMicros });
      }
    }
    // Only a required cost holds the total back, as in the simulator.
    const missing = components.filter((component) => component.required && component.state !== 'known').length;
    const state = components.length === 0 ? 'not_set' : missing > 0 ? 'incomplete' : 'complete';
    return {
      meter, state, components, missing,
      unitCostMicros: state === 'complete' ? components.reduce((sum, component) => sum + (component.unitCostMicros ?? 0), 0) : null,
      options: [...options.values()].sort(cheapestFirst),
    };
  });
}

export async function listCostModelComponents(db: Db): Promise<CostModelComponent[]> {
  const { data, error } = await db
    .from('platform_meter_cost_model_components')
    .select('meter_id, component_key, provider_key, cost_meter_key, quantity_multiplier, region, direction, resource_type, required, note')
    .order('component_key');
  if (error) throw fromDatabaseError(error, 'commercial.cost_model_failed');
  return (data ?? []).map((row) => ({
    meterId: row.meter_id, key: row.component_key, providerKey: row.provider_key, costMeterKey: row.cost_meter_key,
    quantity: Number(row.quantity_multiplier), region: row.region, direction: row.direction, resourceType: row.resource_type,
    required: row.required, note: row.note,
  }));
}

export async function listExchangeRatesInForce(db: Db, currency: string, at: string): Promise<FxRate[]> {
  const { data, error } = await db
    .from('platform_fx_rates')
    .select('base_currency, quote_currency, rate, effective_from, effective_to')
    .eq('quote_currency', currency)
    .lte('effective_from', at)
    .or(`effective_to.is.null,effective_to.gt.${at}`);
  if (error) throw fromDatabaseError(error, 'commercial.exchange_rates_failed');
  return (data ?? []).map((row) => ({ ...row, rate: Number(row.rate) }));
}

/** The key a new cost is stored under: its service's own, in the form the table accepts. */
export function componentKeyFor(costMeterKey: string): string {
  return costMeterKey.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 61);
}

function refusal(error: { code?: string; message: string }, code: string): DomainError {
  return new DomainError(error.code === '42501' ? 'Changing supplier costs needs the cost-management permission in GildOps\u2019 own business.' : error.message, code);
}

/** Adds a supplier cost to a unit of usage. One already there is refused, never replaced. */
export async function addCostModelComponent(db: Db, input: Omit<CostModelComponent, 'key' | 'required' | 'note'>): Promise<void> {
  const key = componentKeyFor(input.costMeterKey);
  if (!Number.isFinite(input.quantity) || input.quantity <= 0) throw new DomainError('Enter a quantity above zero.', 'commercial.cost_model_quantity');
  const existing = (await listCostModelComponents(db)).filter((component) => component.meterId === input.meterId);
  if (existing.some((component) => component.key === key || component.costMeterKey === input.costMeterKey)) {
    throw new DomainError('That service is already part of this cost.', 'commercial.cost_model_exists');
  }
  await save(db, { ...input, key, required: true, note: '' });
}

/** Plans an existing cost on another supplier; its quantity, scope and note stay. Live traffic is not moved. */
export async function changeCostModelSupplier(db: Db, input: { meterId: string; key: string; providerKey: string }): Promise<void> {
  const component = (await listCostModelComponents(db)).find((item) => item.meterId === input.meterId && item.key === input.key);
  if (!component) throw new DomainError('That cost is no longer here.', 'commercial.cost_model_missing');
  await save(db, { ...component, providerKey: input.providerKey });
}

async function save(db: Db, component: CostModelComponent): Promise<void> {
  const { error } = await db.rpc('set_meter_cost_model_component', {
    p_meter_id: component.meterId, p_component_key: component.key, p_provider_key: component.providerKey,
    p_cost_meter_key: component.costMeterKey, p_quantity_multiplier: component.quantity,
    p_region: component.region ?? undefined, p_direction: component.direction ?? undefined,
    p_resource_type: component.resourceType ?? undefined, p_required: component.required, p_note: component.note,
  });
  if (error) throw refusal(error, 'commercial.cost_model_save_failed');
}

export async function removeCostModelComponent(db: Db, input: { meterId: string; key: string }): Promise<void> {
  const { error } = await db.rpc('remove_meter_cost_model_component', { p_meter_id: input.meterId, p_component_key: input.key });
  if (error) throw refusal(error, 'commercial.cost_model_remove_failed');
}

/** The quantity a cost is read in: a price per token or character is unreadable, so it is shown per batch. */
export function readableUnit(meter: Pick<Meter, 'unit'>): { quantity: number; label: string } {
  if (meter.unit === 'token') return { quantity: 1_000_000, label: '1M tokens' };
  if (meter.unit === 'character') return { quantity: 1_000, label: '1,000 characters' };
  if (meter.unit === 'second' || meter.unit === 'seconds') return { quantity: 60, label: 'minute' };
  if (meter.unit === 'number_month') return { quantity: 1, label: 'number per month' };
  return { quantity: 1, label: meter.unit };
}

/** A cost in the reading unit (per 1M tokens, per minute), never rounded to a misleading zero. */
export function coverageCost(micros: number | null, meter: MeterCoverage['meter'], currency: string): string {
  if (micros === null) return 'Unknown';
  const unit = readableUnit(meter);
  // Hundredths of a cent are as fine as a supplier price is worth reading here.
  return `${formatMicros(Math.round((micros * unit.quantity) / 10_000) * 10_000, currency)} / ${unit.label}`;
}
