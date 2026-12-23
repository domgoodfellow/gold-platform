'use server';

import { revalidatePath } from 'next/cache';
import { DomainError } from '@/lib/domain/errors';
import { recordPlanMarginPolicy, recordPlanUtilizationAssumption, type PlanUtilizationAssumption } from '@/lib/domain/catalogue/plans';
import {
  SIMULATION_PROFILES,
  saveDraftScenario,
  simulatePackageEconomics,
  type PackageSimulation,
  PRICE_BASES,
  type PriceBasis,
  type SimulationProfile,
  type SimulationSource,
} from '@/lib/domain/commercial/package-economics';
import {
  checkedMinor,
  checkedQuantities,
  parseCandidatePrices,
  parseCount,
  parseMonthlyPrice,
  parseQuantity,
  scenarioCurrency,
  type FieldErrors,
} from '@/lib/domain/commercial/scenario-inputs';
import { requireOperatingArea } from '@/lib/route/workspace-configuration';
import type { AssumptionState, DraftScenarioState } from './action-states';

/**
 * Package economics in GildOps' Finance (ADR-057). Simulating reads costs (`cost.read`, the Economics
 * area); saving a scenario or an assumption records one (`cost.manage`). The database answers to the
 * same permissions in GildOps' operating organization; platform authority is not consulted.
 */

function packages(area: Awaited<ReturnType<typeof requireOperatingArea>>, manage: boolean) {
  if (!area.gate.featureAvailability.has('package_economics')) throw new DomainError('Package economics is not available for this business.', 'package_economics.unavailable');
  if (manage && !area.organization.capabilities.includes('cost.manage')) throw new DomainError('Your role cannot record economics assumptions.', 'package_economics.forbidden');
  return area;
}

const SOURCE_TYPES: readonly SimulationSource['type'][] = ['plan_default', 'draft_scenario', 'organization_agreement'];
const SIMULATED_PROFILES: readonly SimulationProfile[] = [...SIMULATION_PROFILES, 'custom'];

/**
 * One simulation at current rates. Reads only. The candidate price arrives in minor units and the
 * custom quantities as numbers, both checked here again: the browser's own checks are a courtesy.
 */
export async function simulatePackageAction(input: {
  organizationId: string;
  sourceType: SimulationSource['type'];
  sourceId: string;
  profile: SimulationProfile;
  candidateAmountMinor?: number | null;
  customQuantities?: Record<string, number>;
  priceBasis?: PriceBasis;
}): Promise<{ data: PackageSimulation; error: null } | { data: null; error: string }> {
  try {
    const { db } = packages(await requireOperatingArea(input.organizationId, 'finance-economics'), false);
    if (!SOURCE_TYPES.includes(input.sourceType) || !input.sourceId) throw new DomainError('Choose what to simulate.', 'package_economics.source_invalid');
    if (!SIMULATED_PROFILES.includes(input.profile)) throw new DomainError('Choose a usage profile.', 'package_economics.scenario_invalid');
    if (input.priceBasis !== undefined && !PRICE_BASES.includes(input.priceBasis)) throw new DomainError('Choose monthly or annual pricing.', 'package_economics.basis_invalid');
    const data = await simulatePackageEconomics(db, {
      source: { type: input.sourceType, id: input.sourceId } as SimulationSource,
      profile: input.profile,
      candidateAmountMinor: checkedMinor(input.candidateAmountMinor),
      customQuantities: checkedQuantities(input.customQuantities),
      priceBasis: input.priceBasis,
    });
    return { data, error: null };
  } catch (error) {
    return { data: null, error: error instanceof DomainError ? error.message : 'The simulation could not be calculated.' };
  }
}

const text = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

/** Runs one field's parser, recording its message against the field instead of stopping the form. */
function field<T>(errors: FieldErrors, name: string, parse: () => T): T | undefined {
  try {
    return parse();
  } catch (error) {
    errors[name] = error instanceof DomainError ? error.message : 'Enter a valid value.';
    return undefined;
  }
}

export async function saveDraftScenarioAction(_: DraftScenarioState, form: FormData): Promise<DraftScenarioState> {
  const organizationId = text(form, 'organizationId');
  try {
    const { db } = packages(await requireOperatingArea(organizationId, 'finance-economics'), true);
    const errors: FieldErrors = {};
    const name = text(form, 'name');
    if (!name) errors.name = 'Enter a name.';
    const planId = text(form, 'planId');
    if (!planId) errors.planId = 'Choose a plan.';
    const currency = scenarioCurrency(text(form, 'currency'));
    if (!currency) errors.currency = 'Choose a supported currency.';
    const candidateFields = [...form.keys()].filter((key, index, keys) => key.startsWith('candidatePrice:') && keys.indexOf(key) === index)
      .map((key) => ({ name: key, value: text(form, key) }));
    const candidates = currency ? parseCandidatePrices(candidateFields, currency) : { pricesMinor: [], errors: {} };
    Object.assign(errors, candidates.errors);
    const expectedSeats = field(errors, 'expectedSeats', () => parseCount(text(form, 'expectedSeats')));
    const expectedResourceCount = field(errors, 'expectedResourceCount', () => parseCount(text(form, 'expectedResourceCount')));
    const inputs = [...form.keys()].filter((key) => key.startsWith('usage:')).flatMap((key) => {
      const expectedQuantity = field(errors, key, () => parseQuantity(text(form, key)));
      if (expectedQuantity === undefined) return [];
      const meterId = key.slice('usage:'.length);
      return [{ allowanceKey: meterId, meterId, expectedQuantity }];
    });
    const directCostRaw = text(form, 'directCostAmount');
    const directCostMinor = directCostRaw && currency ? field(errors, 'directCostAmount', () => parseMonthlyPrice(directCostRaw, currency)) : undefined;
    if (Object.keys(errors).length || !currency) return { error: 'Some fields need correcting.', fieldErrors: errors, saved: false };
    await saveDraftScenario(db, {
      name,
      notes: text(form, 'notes'),
      planId,
      currency,
      candidatePricesMinor: candidates.pricesMinor,
      expectedSeats,
      expectedResourceCount,
      inputs,
      addonPlanIds: form.getAll('addonPlanId').map(String),
      directCosts: directCostMinor === undefined ? [] : [{
        label: text(form, 'directCostLabel') || 'Direct cost',
        amountMinor: directCostMinor,
        currency,
        note: 'Assumption',
      }],
    });
  } catch (error) {
    return { error: error instanceof DomainError ? error.message : 'Could not save the scenario.', fieldErrors: {}, saved: false };
  }
  revalidatePath(`/organizations/${organizationId}/finance/planning`);
  return { error: null, fieldErrors: {}, saved: true };
}

const percentage = (form: FormData, key: string) => {
  const value = Number(text(form, key));
  if (!Number.isFinite(value) || value < 0 || value > 100) throw new DomainError('Enter a percentage from 0 to 100.', 'package_economics.percentage_invalid');
  return value / 100;
};

/** The margins a plan is meant to keep in one currency: what it aims for, when to warn, and the floor. */
export async function recordMarginTargetsAction(_: AssumptionState, form: FormData): Promise<AssumptionState> {
  const organizationId = text(form, 'organizationId');
  try {
    const { db } = packages(await requireOperatingArea(organizationId, 'finance-economics'), true);
    await recordPlanMarginPolicy(db, {
      planId: text(form, 'planId'),
      currency: text(form, 'currency').toUpperCase(),
      targetMargin: percentage(form, 'targetMargin'),
      warningMargin: percentage(form, 'warningMargin'),
      hardFloorMargin: percentage(form, 'hardFloorMargin'),
      effectiveFrom: new Date().toISOString(),
      source: 'Finance',
    });
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, recorded: false };
    throw error;
  }
  revalidatePath(`/organizations/${organizationId}/finance/planning`);
  return { error: null, recorded: true };
}

const PROFILES: readonly PlanUtilizationAssumption['scenario'][] = SIMULATION_PROFILES;

/** How much of one allowance a typical customer on the plan uses in one usage profile. */
export async function recordUsageAssumptionAction(_: AssumptionState, form: FormData): Promise<AssumptionState> {
  const organizationId = text(form, 'organizationId');
  try {
    const { db } = packages(await requireOperatingArea(organizationId, 'finance-economics'), true);
    const scenario = text(form, 'scenario') as PlanUtilizationAssumption['scenario'];
    if (!PROFILES.includes(scenario)) throw new DomainError('Choose a usage profile.', 'package_economics.scenario_invalid');
    await recordPlanUtilizationAssumption(db, {
      planId: text(form, 'planId'),
      scenario,
      allowanceKey: text(form, 'allowanceKey'),
      utilization: percentage(form, 'utilization'),
      effectiveFrom: new Date().toISOString(),
      source: 'Finance',
    });
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, recorded: false };
    throw error;
  }
  revalidatePath(`/organizations/${organizationId}/finance/planning`);
  return { error: null, recorded: true };
}
