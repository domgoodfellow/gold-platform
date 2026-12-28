import { notFound } from 'next/navigation';
import { AppPage } from '@/components/layout/app-page';
import { PageHeader } from '@/components/headers/page-header';
import { EmptyState } from '@/components/surfaces/section';
import { Card } from '@/components/surfaces/card';
import { PlanningViews } from '@/features/finance/planning/planning-views';
import { PricingScenarioWorkspace } from '@/features/finance/planning/pricing-scenarios';
import { OfferingWorkspace, type CatalogOption } from '@/features/finance/planning/offerings';
import { ForecastWorkspace, type ForecastLinks } from '@/features/finance/planning/forecasts';
import type { OpenedForecast } from '@/features/finance/planning/forecast-actions';
import type { OpenedOffering } from '@/features/finance/planning/offering-actions';
import type { OpenedScenario } from '@/features/finance/planning/scenario-actions';
import { PackageSimulator } from '@/features/finance/economics/package-simulator';
import { MarginTargetsSheet, UsageAssumptionSheet } from '@/features/finance/economics/assumptions';
import { planningView, planningViews } from '@/lib/application/finance/planning';
import { listPlanQuotas, listPlans } from '@/lib/domain/catalogue/plans';
import { listDraftScenarios, PRICE_BASES, simulatePackageEconomics, type PriceBasis } from '@/lib/domain/commercial/package-economics';
import { listMeters } from '@/lib/domain/commercial/catalogue';
import { listTenants } from '@/lib/domain/platform/tenants';
import { listPriceBookItems } from '@/lib/domain/pricing/price-book';
import { currentItemPrices, listItemPrices, listRecurringItems } from '@/lib/domain/pricing/recurring-items';
import { listItemExpectedCosts } from '@/lib/domain/pricing/expected-costs';
import { getOffering, getOfferingRevision } from '@/lib/domain/pricing/offerings';
import { getForecast, getForecastRevision } from '@/lib/domain/pricing/forecasts';
import { getPricingScenario, getScenarioRevision } from '@/lib/domain/pricing/scenarios';
import { areaAvailable, areaHref } from '@/lib/navigation/workspaces';
import { requireOperatingArea } from '@/lib/route/workspace-configuration';
import type { Db } from '@/lib/db/types';

export const dynamic = 'force-dynamic';

type Search = Promise<Record<string, string | string[] | undefined>>;
const one = (value: string | string[] | undefined) => (typeof value === 'string' ? value : '');

/** Meters the simulator asks expected usage for: the ones GildOps resells. */
const SIMULATED_METERS = ['voice_minutes', 'sms_segment', 'mms_messages', 'rcs_messages', 'recording_minutes', 'transcription_minutes', 'phone_numbers'];

/**
 * Finance → Planning: unsaved estimates before a price is set. Product pricing prices one service's
 * estimated cost at three target margins; the Package simulator (ADR-057) states a plan's, a draft's
 * or a business's expected margin from prices, allowances, usage assumptions and supplier costs.
 * Each view is offered and read under its own rule (`planningViews`): a view a member is not offered
 * is never read. Product pricing keeps saved scenarios (ADR-073) for members with `cost.read`;
 * `scenario` and `revision` in the address open one. A member offered Product pricing without
 * `cost.read` gets the scratch calculator only: no saved scenario is read or sent to the browser.
 * Offerings (ADR-074) compose catalog items and planning components into one simulated offering,
 * under Product pricing's rule; saved offerings (`offering`, `offeringRevision`) and the catalog's
 * expected costs are read only for `cost.read`.
 * Forecast (ADR-077) follows one set of assumptions for twelve months, under the Package simulator's
 * rule; `forecast` and `forecastRevision` in the address open a saved one.
 * Nothing here changes a price, a quote or an invoice.
 */
export default async function PlanningPage({ params, searchParams }: PageProps<'/organizations/[organizationId]/finance/planning'> & { searchParams: Search }) {
  const { organizationId } = await params;
  const { db, organization, gate } = await requireOperatingArea(organizationId, 'finance-planning');
  const offered = planningViews(gate);
  const query = await searchParams;
  const initial = planningView(one(query.view), offered);
  if (!initial) notFound();

  const mayReadCosts = organization.capabilities.includes('cost.read');
  const [pricing, offerings, packages, forecast] = await Promise.all([
    offered.includes('pricing') ? loadPricing(db, organizationId, query, mayReadCosts) : null,
    offered.includes('offerings') ? loadOfferings(db, organizationId, query, mayReadCosts) : null,
    offered.includes('packages') ? loadPackages(db, query) : null,
    offered.includes('forecast') ? loadForecast(db, organizationId, query) : null,
  ]);
  const mayManageCosts = organization.capabilities.includes('cost.manage');
  const currency = organization.currency || 'CAD';
  // Each forecast panel opens the workspace its real records live in, when this member may open it.
  const links: ForecastLinks = Object.fromEntries(([['sales', 'crm-leads', 'Leads'], ['work', 'schedule', 'Schedule'], ['costs', 'finance-costs', 'Costs'], ['profit', 'finance', 'Finance']] as const)
    .filter(([, segment]) => areaAvailable(segment, { enabled: gate.enabledModules, ...gate }))
    .map(([key, segment, label]) => [key, { href: areaHref(organizationId, segment), label }]));

  return (
    <AppPage>
      <PageHeader title="Planning" crumbs={[{ label: 'Finance', href: `/organizations/${organizationId}/finance` }]} />
      <PlanningViews
        initial={initial}
        panels={{
          ...(pricing ? {
            pricing: (
              <PricingScenarioWorkspace
                key={`${organizationId}:${pricing.opened?.scenario.id ?? ''}:${pricing.opened?.revision.revision ?? ''}`}
                organizationId={organizationId}
                currency={organization.currency}
                items={pricing.items}
                mayRead={pricing.mayRead}
                mayManage={pricing.mayRead && organization.capabilities.includes('price.manage')}
                initial={pricing.opened}
              />
            ),
          } : {}),
          ...(offerings ? {
            offerings: (
              <OfferingWorkspace
                key={`${organizationId}:${offerings.opened?.offering.id ?? ''}:${offerings.opened?.revision.revision ?? ''}`}
                organizationId={organizationId}
                currency={organization.currency}
                catalog={offerings.catalog}
                mayRead={mayReadCosts}
                mayManage={mayReadCosts && organization.capabilities.includes('price.manage')}
                initial={offerings.opened}
              />
            ),
          } : {}),
          ...(packages ? {
            packages: packages.initial ? (
              <PackageSimulator
                organizationId={organizationId}
                mayManage={mayManageCosts}
                defaultCurrency={currency}
                plans={packages.basePlans.map((plan) => ({ id: plan.id, label: plan.label }))}
                addons={packages.addons.map((plan) => ({ id: plan.id, label: plan.label }))}
                organizations={packages.organizations}
                drafts={packages.drafts}
                meters={packages.meters}
                initial={packages.initial}
              />
            ) : <Card><EmptyState>No plan is offered yet. Plans are created in Catalog &amp; Pricing.</EmptyState></Card>,
          } : {}),
          ...(forecast ? {
            forecast: (
              <ForecastWorkspace
                key={`${organizationId}:${forecast.opened?.forecast.id ?? ''}:${forecast.opened?.revision.revision ?? ''}`}
                organizationId={organizationId}
                currency={organization.currency}
                links={links}
                mayUseOfferings={offered.includes('offerings') && mayReadCosts}
                mayManage={organization.capabilities.includes('price.manage')}
                initial={forecast.opened}
              />
            ),
          } : {}),
        }}
        actions={packages && mayManageCosts && packages.basePlans.length ? {
          packages: (
            <>
              <MarginTargetsSheet organizationId={organizationId} plans={packages.basePlans.map((plan) => ({ value: plan.id, label: plan.label }))} currency={currency} />
              <UsageAssumptionSheet organizationId={organizationId} plans={packages.basePlans.map((plan) => ({ value: plan.id, label: plan.label }))} allowances={packages.allowances} />
            </>
          ),
        } : undefined}
      />
    </AppPage>
  );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Everything Product pricing opens with; read only when the view is offered. The catalog offers the
 * one-off items still sold. A link's `scenario` opens that saved scenario at its current revision,
 * or at `revision`; without `cost.read` no scenario is read, and a link to one is not found, exactly
 * as one that does not exist.
 */
async function loadPricing(db: Db, organizationId: string, query: Record<string, string | string[] | undefined>, mayRead: boolean) {
  const scenarioId = one(query.scenario);
  const revisionText = one(query.revision);
  if (scenarioId && (!mayRead || !UUID.test(scenarioId))) notFound();
  if (revisionText && (!scenarioId || !/^[1-9][0-9]{0,8}$/.test(revisionText))) notFound();
  const [items, scenario] = await Promise.all([
    listPriceBookItems(db, { organizationId }),
    scenarioId ? getPricingScenario(db, { organizationId, scenarioId }) : null,
  ]);
  if (scenarioId && !scenario) notFound();
  let opened: OpenedScenario | null = null;
  if (scenario) {
    const revision = await getScenarioRevision(db, { organizationId, scenarioId: scenario.id, revision: revisionText ? Number(revisionText) : scenario.currentRevision });
    if (!revision) notFound();
    opened = { scenario, revision };
  }
  return { items: items.filter((item) => item.saleStatus !== 'archived'), opened, mayRead };
}

/**
 * Everything Offerings opens with; read only when the view is offered. The catalog offers each
 * item still sold at its current prices, one option per price: a one-off item's amount, a
 * recurring item's monthly or annual price in each currency. Expected costs prefill a component's
 * direct cost only for `cost.read`. A link's `offering` opens that saved offering at its current
 * revision, or at `offeringRevision`; without `cost.read` a link to one is not found.
 */
async function loadOfferings(db: Db, organizationId: string, query: Record<string, string | string[] | undefined>, mayRead: boolean) {
  const offeringId = one(query.offering);
  const revisionText = one(query.offeringRevision);
  if (offeringId && (!mayRead || !UUID.test(offeringId))) notFound();
  if (revisionText && (!offeringId || !/^[1-9][0-9]{0,8}$/.test(revisionText))) notFound();
  const [units, recurring, offering] = await Promise.all([
    listPriceBookItems(db, { organizationId }),
    listRecurringItems(db, { organizationId }),
    offeringId ? getOffering(db, { organizationId, offeringId }) : null,
  ]);
  if (offeringId && !offering) notFound();
  const sold = { units: units.filter((item) => item.saleStatus !== 'archived'), recurring: recurring.filter((item) => item.saleStatus !== 'archived') };
  const [prices, costs] = await Promise.all([
    listItemPrices(db, { organizationId, itemIds: sold.recurring.map((item) => item.id) }),
    mayRead ? listItemExpectedCosts(db, { organizationId }) : Promise.resolve([]),
  ]);
  const costOf = (itemId: string, currency: string) => {
    const lines = costs.filter((line) => line.itemId === itemId && line.currency === currency);
    return lines.length ? lines.reduce((total, line) => total + line.amountMinor, 0) : null;
  };
  const catalog: CatalogOption[] = [
    ...sold.units.map((item) => ({ key: `${item.id}:one_time`, itemId: item.id, name: item.name, unit: item.unit, currency: item.currency, kind: 'one_time' as const, amountMinor: item.unitAmountMinor, interval: null, expectedCostMinor: costOf(item.id, item.currency) })),
    ...currentItemPrices(prices).filter((price) => price.billingInterval === 'month' || price.billingInterval === 'year').flatMap((price) => {
      const item = sold.recurring.find((candidate) => candidate.id === price.itemId);
      return item ? [{ key: `${item.id}:${price.currency}:${price.billingInterval}`, itemId: item.id, name: item.name, unit: item.unit, currency: price.currency, kind: 'recurring' as const, amountMinor: price.amountMinor, interval: price.billingInterval as 'month' | 'year', expectedCostMinor: costOf(item.id, price.currency) }] : [];
    }),
  ].sort((a, b) => a.name.localeCompare(b.name));
  let opened: OpenedOffering | null = null;
  if (offering) {
    const revision = await getOfferingRevision(db, { organizationId, offeringId: offering.id, revision: revisionText ? Number(revisionText) : offering.currentRevision });
    if (!revision) notFound();
    opened = { offering, revision };
  }
  return { catalog, opened };
}

/** The saved forecast a link opens, at its current revision or at `forecastRevision`; read only when the view is offered. */
async function loadForecast(db: Db, organizationId: string, query: Record<string, string | string[] | undefined>): Promise<{ opened: OpenedForecast | null }> {
  const forecastId = one(query.forecast);
  const revisionText = one(query.forecastRevision);
  if (!forecastId && !revisionText) return { opened: null };
  if (!UUID.test(forecastId) || (revisionText && !/^[1-9][0-9]{0,8}$/.test(revisionText))) notFound();
  const forecast = await getForecast(db, { organizationId, forecastId });
  if (!forecast) notFound();
  const revision = await getForecastRevision(db, { organizationId, forecastId, revision: revisionText ? Number(revisionText) : forecast.currentRevision });
  if (!revision) notFound();
  return { opened: { forecast, revision } };
}

/** Everything the Package simulator opens with; read only when the view is offered. A link's `source`, `id` and `basis` open that simulation. */
async function loadPackages(db: Db, query: Record<string, string | string[] | undefined>) {
  const [plans, drafts, meters, tenants] = await Promise.all([listPlans(db), listDraftScenarios(db), listMeters(db), listTenants(db)]);
  const basePlans = plans.filter((plan) => plan.kind === 'plan' && plan.saleStatus !== 'archived');
  const addons = plans.filter((plan) => plan.kind === 'addon' && plan.saleStatus !== 'archived');
  const first = basePlans[0];
  const requestedType = one(query.source);
  const requestedId = one(query.id);
  const basis = PRICE_BASES.includes(one(query.basis) as PriceBasis) ? (one(query.basis) as PriceBasis) : undefined;
  const source = requestedId && ['plan_default', 'draft_scenario', 'organization_agreement'].includes(requestedType)
    ? { type: requestedType as 'plan_default' | 'draft_scenario' | 'organization_agreement', id: requestedId }
    : first ? { type: 'plan_default' as const, id: first.id } : null;
  const [initial, allowances] = await Promise.all([
    source ? simulatePackageEconomics(db, { source, profile: 'expected', priceBasis: basis }) : null,
    Promise.all(basePlans.map((plan) => listPlanQuotas(db, plan.id))),
  ]);
  return {
    basePlans, addons, drafts, initial,
    organizations: tenants.tenants.map((tenant) => ({ id: tenant.id, label: tenant.name })),
    meters: meters.filter((meter) => SIMULATED_METERS.includes(meter.id)).map((meter) => ({ id: meter.id, description: meter.description, unit: meter.unit })),
    allowances: [...new Map(allowances.flat().map((quota) => [quota.allowanceKey, { value: quota.allowanceKey, label: quota.label }])).values()],
  };
}
