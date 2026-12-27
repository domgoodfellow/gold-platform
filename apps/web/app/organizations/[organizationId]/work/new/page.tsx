import { getCommercialProposal } from '@/lib/domain/customers/commercial-proposals';
import { getLead } from '@/lib/domain/customers/leads';
import { getOpportunity } from '@/lib/domain/opportunities/opportunities';
import { listPriceBookItems } from '@/lib/domain/pricing/price-book';
import { FINANCE_FEATURES } from '@/lib/application/finance/features';
import { notFound } from 'next/navigation';
import { AppPage } from '@/components/layout/app-page';
import { PageHeader } from '@/components/headers/page-header';
import { WorkCreatePage } from '@/features/work/work-create-page';
import { workCreateOptions } from '@/lib/application/work/create-options';
import { requireOrganization } from '@/lib/route/organization';
import { areaAvailable, areaHref, areaLabel, workspaceAncestry } from '@/lib/navigation/workspaces';
import { activeModuleKeys, availableFeatureKeys, organizationResolvedFeatureStates } from '@/lib/domain/catalogue/organization-plans';

export const dynamic = 'force-dynamic';

export default async function NewWorkPage({ params, searchParams }: PageProps<'/organizations/[organizationId]/work/new'>) {
  const { organizationId } = await params;
  const { type, service, customer, proposal: proposalId, line, lead: leadId, opportunity: opportunityId, returnTo, setupStep } = await searchParams;
  const { db, organization } = await requireOrganization(organizationId);
  if (!organization.capabilities.includes('work_item.create')) notFound();
  const features = await organizationResolvedFeatureStates(db, { organizationId });
  const state = { enabled: activeModuleKeys(features), featureAvailability: availableFeatureKeys(features), capabilities: new Set(organization.capabilities) };
  if (!areaAvailable('work', state)) notFound();
  const options = await workCreateOptions(db, organizationId, areaAvailable('assets', state));
  // Creating Work from a catalog service prices it: the catalog (Price book) and Quoting, as the database asks (ADR-072).
  options.services = organization.capabilities.includes('work_item.price') && state.featureAvailability.has(FINANCE_FEATURES.priceBook) && state.featureAvailability.has(FINANCE_FEATURES.quoting) ? await listPriceBookItems(db, { organizationId }) : [];
  const proposal = typeof proposalId === 'string' ? await getCommercialProposal(db, { organizationId, proposalId }) : null;
  const proposalLine = proposal?.status === 'accepted' && typeof line === 'string' ? proposal.lines.find(entry => entry.position === Number(line)) : undefined;
  if (proposalId && !proposalLine) notFound();
  const delivery = proposal && proposalLine ? { proposalId: proposal.id, position: proposalLine.position, customerId: proposal.customerId, name: proposalLine.name } : undefined;
  const lead = typeof leadId === 'string' && areaAvailable('crm-leads', state) ? await getLead(db, organizationId, leadId) : null;
  const opportunity = typeof opportunityId === 'string' ? await getOpportunity(db, { organizationId, opportunityId }) : null;
  // A lead without a contact has nobody to do the job for yet.
  if ((leadId && !lead?.contactId) || (opportunityId && !opportunity)) notFound();
  const origin = opportunity ? { kind: 'opportunity' as const, id: opportunity.id, title: opportunity.title, contactName: opportunity.customerName }
    : lead ? { kind: 'lead' as const, id: lead.id, title: lead.formName, contactName: lead.contactName ?? 'Contact' } : undefined;
  // A bounded Form page: one focused creation task, not a fluid workspace surface.
  return <AppPage width="form">
    <PageHeader title="New work" crumbs={[...workspaceAncestry(organizationId, 'work'), { label: areaLabel('work'), href: areaHref(organizationId, 'work') }]} />
    <WorkCreatePage options={options} delivery={delivery} origin={delivery ? undefined : origin} initialServiceId={typeof service === 'string' ? service : undefined} initialCustomerId={typeof customer === 'string' ? customer : undefined} initialTypeId={typeof type === 'string' ? type : undefined} mayConfigure={organization.capabilities.includes('field.manage')} returnToQuote={returnTo === 'quote'} setupStep={typeof setupStep === 'string' ? setupStep : undefined} />
  </AppPage>;
}
