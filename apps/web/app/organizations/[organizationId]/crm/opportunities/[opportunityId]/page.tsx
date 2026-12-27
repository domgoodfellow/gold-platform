import { ButtonLink } from '@/components/controls/button';
import { FINANCE_FEATURES, financeFeatures } from '@/lib/application/finance/features';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AppPage } from '@/components/layout/app-page';
import { RecordHeader } from '@/components/headers/record-header';
import { SectionHeading } from '@/components/surfaces/section';
import { Card } from '@/components/surfaces/card';
import { OpportunitySheet } from '@/features/crm/opportunities/opportunity-sheet';
import { OpportunityStageControl } from '@/features/crm/opportunities/stage-controls';
import { ActivityList } from '@/features/timeline/activity-list';
import { getOpportunity, listOpportunityStages } from '@/lib/domain/opportunities/opportunities';
import { formatOpportunityValue } from '@/lib/domain/opportunities/money';
import { listMembers } from '@/lib/domain/tenancy/members';
import { listRecentActivity } from '@/lib/domain/timeline/timeline';
import { requireOperatingArea } from '@/lib/route/workspace-configuration';
import { areaAvailable } from '@/lib/navigation/workspaces';
import { followUpsAvailable, relatedFollowUps } from '@/lib/application/crm/follow-ups';
import { RelatedFollowUps } from '@/features/crm/follow-ups/related-follow-ups';

export const dynamic = 'force-dynamic';
export default async function OpportunityPage({ params }: { params: Promise<{ organizationId: string; opportunityId: string }> }) {
  const { organizationId, opportunityId } = await params;
  const { db, organization, gate } = await requireOperatingArea(organizationId, 'opportunities');
  const offered = (area: string) => areaAvailable(area, { enabled: gate.enabledModules, ...gate });
  const item = await getOpportunity(db, { organizationId, opportunityId });
  if (!item) notFound();
  const [stages, members, timeline] = await Promise.all([listOpportunityStages(db, { organizationId }), listMembers(db, { organizationId }), listRecentActivity(db, { organizationId, scope: 'opportunities', opportunityId, limit: 100 })]);
  const mayQuote = organization.capabilities.includes('price.manage') && (await financeFeatures(db, organizationId)).has(FINANCE_FEATURES.quoting);
  const mayUpdate = organization.capabilities.includes('opportunity.update');
  const followUpsEnabled = await followUpsAvailable(db, organizationId);
  const followUps = followUpsEnabled ? await relatedFollowUps(db, organizationId, item.customerId, opportunityId) : null;
  return <AppPage>
    <RecordHeader location={{ records: { opportunityId: { state: 'ready', label: item.title } } }} summary={item.stage ? `${item.stage.name} · ${item.stage.kind}` : 'Unstaged'} actions={<>{organization.capabilities.includes('work_item.create') && offered('work') ? <ButtonLink tone="secondary" href={`/organizations/${organizationId}/work/new?opportunity=${opportunityId}`}>Create job</ButtonLink> : null}{organization.capabilities.includes('subscription.manage') && offered('finance-subscriptions') ? <ButtonLink tone="secondary" href={`/organizations/${organizationId}/finance/subscriptions?opportunity=${opportunityId}`}>Create subscription</ButtonLink> : null}{mayQuote ? <ButtonLink tone="secondary" href={`/organizations/${organizationId}/finance/quotes?create=1&customer=${item.customerId}`}>New quote</ButtonLink> : null}{mayUpdate ? <OpportunitySheet organizationId={organizationId} stages={stages} members={members} defaultCurrency={organization.currency ?? ''} opportunity={item} /> : null}</>} />
    <Card as="section"><SectionHeading>Details</SectionHeading><dl className="mt-4 grid gap-4 sm:grid-cols-2">
      <div><dt className="text-sm text-muted">Customer</dt><dd><Link className="underline underline-offset-4" href={`/organizations/${organizationId}/crm/contacts/${item.customerId}`}>{item.customerName}</Link></dd></div>
      <div><dt className="text-sm text-muted">Value</dt><dd>{item.amountMinor !== null && item.currency ? formatOpportunityValue(item.amountMinor, item.currency) : 'Not set'}</dd></div>
      <div><dt className="text-sm text-muted">Owner</dt><dd>{item.ownerName ?? 'Unassigned'}</dd></div><div><dt className="text-sm text-muted">Expected close</dt><dd>{item.expectedCloseOn ?? 'Not set'}</dd></div>
      {item.sourceLeadId && offered('crm-leads') ? <div><dt className="text-sm text-muted">Came from</dt><dd><Link className="underline underline-offset-4" href={`/organizations/${organizationId}/crm/leads/${item.sourceLeadId}`}>Lead</Link></dd></div> : null}
    </dl>{mayUpdate ? <div className="mt-6 max-w-sm"><OpportunityStageControl organizationId={organizationId} opportunityId={opportunityId} title={item.title} stageId={item.stageId} stages={stages} /></div> : <p className="mt-4 text-sm text-muted">Your role cannot edit opportunities.</p>}</Card>
    {followUps ? <Card as="section"><RelatedFollowUps organizationId={organizationId} timezone={organization.timezone} members={members} mayManage={organization.capabilities.includes('follow_up.manage')} mayRemoveFromCallList={organization.capabilities.includes('call_list.remove')} customer={{id:item.customerId,name:item.customerName}} opportunity={{id:item.id,title:item.title}} {...followUps}/></Card> : null}
    <Card as="section"><SectionHeading>Activity</SectionHeading><ActivityList timeline={timeline} timezone={organization.timezone} /></Card>
  </AppPage>;
}
