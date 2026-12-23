import { notFound } from 'next/navigation';
import { AppPage } from '@/components/layout/app-page';
import { PageHeader } from '@/components/headers/page-header';
import { EmptyState } from '@/components/surfaces/section';
import { Card } from '@/components/surfaces/card';
import { PlanningViews } from '@/features/finance/planning/planning-views';
import { ProductPricing } from '@/features/finance/planning/product-pricing';
import { PackageSimulator } from '@/features/finance/economics/package-simulator';
import { MarginTargetsSheet, UsageAssumptionSheet } from '@/features/finance/economics/assumptions';
import { planningView, planningViews } from '@/lib/application/finance/planning';
import { listPlanQuotas, listPlans } from '@/lib/domain/catalogue/plans';
import { listDraftScenarios, PRICE_BASES, simulatePackageEconomics, type PriceBasis } from '@/lib/domain/commercial/package-economics';
import { listMeters } from '@/lib/domain/commercial/catalogue';
import { listTenants } from '@/lib/domain/platform/tenants';
import { listPriceBookItems } from '@/lib/domain/pricing/price-book';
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
 * is never read. Nothing here changes a price, a quote or an invoice.
 */
export default async function PlanningPage({ params, searchParams }: PageProps<'/organizations/[organizationId]/finance/planning'> & { searchParams: Search }) {
  const { organizationId } = await params;
  const { db, organization, gate } = await requireOperatingArea(organizationId, 'finance-planning');
  const offered = planningViews(gate);
  const query = await searchParams;
  const initial = planningView(one(query.view), offered);
  if (!initial) notFound();

  const [pricing, packages] = await Promise.all([
    offered.includes('pricing') ? listPriceBookItems(db, { organizationId }) : null,
    offered.includes('packages') ? loadPackages(db, query) : null,
  ]);
  const mayManageCosts = organization.capabilities.includes('cost.manage');
  const currency = organization.currency || 'CAD';

  return (
    <AppPage>
      <PageHeader title="Planning" crumbs={[{ label: 'Finance', href: `/organizations/${organizationId}/finance` }]} />
      <PlanningViews
        initial={initial}
        panels={{
          ...(pricing ? { pricing: <ProductPricing key={organizationId} currency={organization.currency} items={pricing} /> } : {}),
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
