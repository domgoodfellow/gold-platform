import { redirect } from 'next/navigation';
import { AppPage } from '@/components/layout/app-page';
import { ButtonLink } from '@/components/controls/button';
import { MetricTile, StatePill } from '@/components/operational/primitives';
import { getDb } from '@/lib/db/server';
import { getTenant } from '@/lib/domain/platform/tenants';
import { subscriptionsForTenants } from '@/lib/domain/catalogue/organization-plans';
import { activeSupportSession, listMembersForSupport } from '@/lib/domain/platform/support';
import { listMyOrganizations } from '@/lib/domain/tenancy/organizations';
import { TenantWorkspaceHeader } from '@/features/administration/tenant-workspace';
import { SupportSessionBanner, SupportSessionOpener } from '@/features/administration/organizations/support-view';
import { SaveTemplateDialog } from '@/features/administration/organizations/forms';
import { businessIndustry } from '@/lib/domain/configuration/proposals';
import { currentAddonAssignments, currentPlanAssignment } from '@/lib/domain/catalogue/organization-plans';
import { listPlans } from '@/lib/domain/catalogue/plans';
import { customerForTenant } from '@/lib/domain/customers/client-tenants';
import { platformBillingEnvironment } from '@/lib/adapters/platform-billing';
import { describeServiceAccess, getOrganizationServiceAccess } from '@/lib/domain/platform-billing/service-access';
import { platformHref } from '@/lib/navigation/administration';
import { Card } from '@/components/surfaces/card';
import { platformParams, requirePlatformArea, requirePlatformScope } from '@/lib/route/platform';

export const dynamic = 'force-dynamic';

/**
 * One provisioned business in Administration: its identity, lifecycle, whether the platform lets
 * it work, which plan and add-ons it holds (its entitlement, read with `platform.organizations`),
 * and privileged support. What it subscribes to and pays is GildOps' Finance, and who it
 * is as a customer is GildOps' CRM — each linked here only for a member who may open it there, so
 * this record never repeats or edits either.
 */
export default async function AdministrationOrganization({ params }: PageProps<'/organizations/[organizationId]/administration/organizations/[targetOrganizationId]'>) {
  const { organizationId: goldId, targetOrganizationId: organizationId } = await platformParams(params);
  const permissions = await requirePlatformArea(goldId, 'platform.organizations');
  const { organization: gold } = await requirePlatformScope(goldId);
  const db = await getDb();
  const tenant = await getTenant(db, organizationId);
  if (!tenant) redirect(platformHref(goldId, 'organizations'));

  const may = (capability: (typeof gold.capabilities)[number]) => gold.capabilities.includes(capability);
  const [session, myOrganizations, currentPlan, addons, plans, customerId, access, subscriptionByTenant] = await Promise.all([
    activeSupportSession(db, { organizationId }),
    listMyOrganizations(db),
    currentPlanAssignment(db, { organizationId }),
    currentAddonAssignments(db, { organizationId }),
    listPlans(db),
    may('customer.read') ? customerForTenant(db, { organizationId: goldId, tenantId: organizationId }) : Promise.resolve(null),
    // The resolver the business's own guard runs — read, never reinterpreted from a billing status.
    getOrganizationServiceAccess(db, { organizationId, environment: platformBillingEnvironment(), operationalState: tenant.operationalState }),
    may('subscription.read') ? subscriptionsForTenants(db, { organizationId: goldId, tenantIds: [organizationId] }) : Promise.resolve(new Map<string, string>()),
  ]);
  const subscriptionId = subscriptionByTenant.get(organizationId);
  const members = session ? await listMembersForSupport(db, { organizationId }) : [];
  // Real membership only, never staff authority standing in for one (see tenant-workspace.tsx).
  const canOpenBusiness = myOrganizations.some((organization) => organization.id === organizationId);
  const planLabel = new Map(plans.map((plan) => [plan.id, plan.label]));
  const day = (value: string) => new Date(`${value}T00:00:00`).toLocaleDateString();

  return (
    <AppPage>
      <TenantWorkspaceHeader
        permissions={permissions}
        goldId={goldId}
        id={tenant.id}
        slug={tenant.slug}
        name={tenant.name}
        currency={tenant.currency}
        canOpenBusiness={canOpenBusiness}
        actions={
          <>
            {subscriptionId ? <ButtonLink href={`/organizations/${goldId}/finance/subscriptions/${subscriptionId}`} tone="secondary" size="small">Subscription</ButtonLink> : null}
            {customerId ? <ButtonLink href={`/organizations/${goldId}/crm/contacts/${customerId}`} tone="secondary" size="small">Customer</ButtonLink> : null}
            {permissions.has('platform.catalogue') ? <SaveTemplateDialog organizationId={organizationId} businessName={tenant.name} industry={await businessIndustry(db, organizationId)} /> : null}
          </>
        }
      />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricTile
          label="Service access"
          value={access.permitted ? 'Available' : 'Locked'}
          detail={<span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1"><StatePill tone={access.permitted ? 'success' : 'danger'}>{access.permitted ? 'Available' : 'Locked'}</StatePill><span>{describeServiceAccess(access)}</span></span>}
        />
        <MetricTile
          label="Plan"
          value={currentPlan ? (planLabel.get(currentPlan.planId) ?? 'Unknown plan') : 'No plan'}
          detail={currentPlan
            ? [`Since ${day(currentPlan.periodStart)}`, addons.length ? `Add-ons: ${addons.map((addon) => planLabel.get(addon.planId) ?? 'Unknown add-on').join(', ')}` : 'No add-ons'].join(' · ')
            : addons.length ? `Add-ons: ${addons.map((addon) => planLabel.get(addon.planId) ?? 'Unknown add-on').join(', ')}` : 'Nothing assigned'}
        />
        <MetricTile label="Lifecycle" value={tenant.operationalState === 'live' ? 'Live' : 'Setting up'} detail={`Created ${new Date(tenant.createdAt).toLocaleDateString()} · ${tenant.timezone}`} />
        <MetricTile label="Last activity" value={tenant.lastActivityAt ? new Date(tenant.lastActivityAt).toLocaleDateString() : 'No activity'} detail={tenant.moduleKeys.length ? `Optional features: ${tenant.moduleKeys.join(', ')}` : 'No optional features recorded.'} />
      </div>
      {session ? <SupportSessionBanner organizationId={organizationId} session={session} members={members} /> : <Card><SupportSessionOpener organizationId={organizationId} /></Card>}
    </AppPage>
  );
}
