import { AppPage } from '@/components/layout/app-page';
import { PageHeader } from '@/components/headers/page-header';
import { EmptyState, SectionHeading } from '@/components/surfaces/section';
import { requireOrganization } from '@/lib/route/organization';
import {
  canDraftConfiguration,
  currentConfigurationProposal,
  mayDraftSetup,
  listCopySources,
  listIndustryTemplates,
  suggestedTemplateKey,
  type ConfigurationProposal,
} from '@/lib/domain/configuration/proposals';
import { withWorkTypes } from '@/lib/domain/configuration/shape';
import { organizationResolvedFeatureStates } from '@/lib/domain/catalogue/organization-plans';
import { listCatalogFeatures, listCatalogModules, listCatalogProducts } from '@/lib/domain/catalogue/catalogue';
import { getOrganizationIdentity } from '@/lib/domain/tenancy/identity';
import { ProposalReview, StartingPointChooser } from '@/features/setup/proposal-review';
import { DescribeForm } from '@/features/setup/describe-form';
import { Card } from '@/components/surfaces/card';

export const dynamic = 'force-dynamic';

/** Where a draft came from, in a few plain words, so an owner knows whose suggestion they are reading. */
function provenance(proposal: ConfigurationProposal): string | undefined {
  if (proposal.origin === 'agreed') return `Agreed with GildOps: ${proposal.description}`;
  if (proposal.origin === 'provisioned') return `Prepared by GildOps: ${proposal.description}`;
  if (proposal.origin === 'template') return `Starting from ${proposal.description}`;
  if (proposal.origin === 'copied') return `Copied from ${proposal.description}`;
  return undefined;
}

/**
 * The one place a setup document is reviewed and applied: a drafted proposal, a starting template
 * the owner chose, or one GildOps prepared or agreed. With nothing waiting, a business still being
 * set up is offered its starting points here.
 */
export default async function ConfigurationProposalPage({ params }: PageProps<'/organizations/[organizationId]/setup/proposal'>) {
  const { organizationId } = await params;
  const { db, organization } = await requireOrganization(organizationId);
  const crumbs = [{ label: 'Organization setup', href: `/organizations/${organizationId}/setup` }];
  const proposal = await currentConfigurationProposal(db, { organizationId });

  if (!proposal) {
    const offer = organization.operationalState === 'setup' && organization.capabilities.includes('configuration.propose');
    if (!offer) {
      return <AppPage>
        <PageHeader title="Review proposed setup" crumbs={crumbs} />
        <Card><EmptyState>No proposed setup is waiting.</EmptyState></Card>
      </AppPage>;
    }
    const [templates, identity, businesses, drafting, mayDraft] = await Promise.all([
      listIndustryTemplates(db), getOrganizationIdentity(db, organizationId), listCopySources(db, { organizationId }),
      canDraftConfiguration(), mayDraftSetup(db, { organizationId }),
    ]);
    const chooser = <StartingPointChooser organizationId={organizationId} templates={templates} businesses={businesses} suggested={suggestedTemplateKey(templates, identity.industry)} />;
    // Describing the business comes first wherever drafting will work; the templates stay beside it.
    if (!drafting || !mayDraft) {
      return <AppPage>
        <PageHeader title="Choose a starting point" crumbs={crumbs} />
        <Card>{chooser}</Card>
      </AppPage>;
    }
    return <AppPage>
      <PageHeader title="Choose a starting point" crumbs={crumbs} />
      <Card as="section" aria-labelledby="describe-heading">
        <SectionHeading id="describe-heading">Describe your business</SectionHeading>
        <DescribeForm organizationId={organizationId} refining={false} disabled={false} />
      </Card>
      <Card as="section" aria-labelledby="templates-heading">
        <SectionHeading id="templates-heading">Or start from</SectionHeading>
        {chooser}
      </Card>
    </AppPage>;
  }

  const [features, modules, products] = await Promise.all([listCatalogFeatures(db), listCatalogModules(db), listCatalogProducts(db)]);
  const states = await organizationResolvedFeatureStates(db, { organizationId }, { features, modules, products });
  const starting = proposal.origin !== 'drafted';
  return <AppPage>
    <PageHeader title={starting ? 'Review your starting setup' : 'Review proposed setup'} crumbs={crumbs} meta={provenance(proposal)} />
    {/* Edited in the several-kinds-of-work form whichever form it was stored in. */}
    <ProposalReview organizationId={organizationId} proposal={{ ...proposal, shape: withWorkTypes(proposal.shape) }} featureStates={states} features={features} />
  </AppPage>;
}
