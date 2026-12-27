import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AppPage } from '@/components/layout/app-page';
import { RecordHeader } from '@/components/headers/record-header';
import { DefinitionList, Detail } from '@/components/display/data';
import { ButtonLink } from '@/components/controls/button';
import { Card } from '@/components/surfaces/card';
import { SectionHeading } from '@/components/surfaces/section';
import { LeadDecisions } from '@/features/crm/leads/lead-actions';
import { OpportunitySheet } from '@/features/crm/opportunities/opportunity-sheet';
import { displayAnswer } from '@/features/forms/answer-display';
import { getLead, LEAD_STATUS_LABEL, leadSource, leadTitle, mayWorkLeads } from '@/lib/domain/customers/leads';
import { listOpportunityStages } from '@/lib/domain/opportunities/opportunities';
import { listMembers } from '@/lib/domain/tenancy/members';
import { areaAvailable } from '@/lib/navigation/workspaces';
import { requireOperatingArea } from '@/lib/route/workspace-configuration';

export const dynamic = 'force-dynamic';

const link = 'underline underline-offset-4';

/** One lead: what they asked for, where they came from, and what it became. */
export default async function LeadPage({ params }: PageProps<'/organizations/[organizationId]/crm/leads/[leadId]'>) {
  const { organizationId, leadId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(leadId)) notFound();
  const { db, organization, gate } = await requireOperatingArea(organizationId, 'crm-leads');
  const lead = await getLead(db, organizationId, leadId);
  if (!lead) notFound();
  const has = (capability: (typeof organization.capabilities)[number]) => organization.capabilities.includes(capability);
  const base = `/organizations/${organizationId}`;
  const waiting = lead.status === 'new' || lead.status === 'in_review';
  const maySell = lead.status === 'handed_off' && has('opportunity.create');
  const [stages, members] = maySell ? await Promise.all([listOpportunityStages(db, { organizationId }), listMembers(db, { organizationId })]) : [[], []];
  const contact = lead.contactId ? { id: lead.contactId, name: lead.contactName ?? 'Contact' } : null;
  return <AppPage>
    <RecordHeader title={leadTitle(lead)} crumbs={[{ label: 'CRM', href: `${base}/crm` }, { label: 'Leads', href: `${base}/crm/leads` }, { label: leadTitle(lead) }]} summary={LEAD_STATUS_LABEL[lead.status]} actions={<>
      {waiting && mayWorkLeads(organization.capabilities) ? <LeadDecisions organizationId={organizationId} leadId={lead.id} isNew={lead.status === 'new'} person={lead.person} mayAddContact={has('customer.create')} /> : null}
      {lead.status === 'handed_off' && has('work_item.create') && areaAvailable('work', { enabled: gate.enabledModules, ...gate }) ? <ButtonLink tone="secondary" href={`${base}/work/new?lead=${lead.id}`}>Create job</ButtonLink> : null}
      {maySell && contact ? <OpportunitySheet organizationId={organizationId} stages={stages} members={members} defaultCurrency={organization.currency ?? ''} customer={contact} lead={{ id: lead.id, title: lead.formName }} label="Create opportunity" /> : null}
    </>} />
    <Card as="section"><SectionHeading>{lead.formName}</SectionHeading>
      <DefinitionList className="mt-3">{lead.definition.fields.map((field) => <Detail key={field.id} label={field.label}><span className="whitespace-pre-line break-words">{displayAnswer(field, lead.answers[field.id])}</span></Detail>)}</DefinitionList>
      {has('organization.manage') ? <Link className={`mt-3 w-fit text-sm ${link}`} href={`${base}/studio/forms/${lead.formId}/submissions?submission=${lead.submissionId}`}>Open response in Studio</Link> : null}
    </Card>
    <Card as="section"><SectionHeading>Came from</SectionHeading><DefinitionList className="mt-3">
      <Detail label="Campaign">{lead.campaignId ? (has('marketing.read') || has('marketing.manage') ? <Link className={link} href={`${base}/marketing/campaigns/${lead.campaignId}`}>{lead.campaignName}</Link> : lead.campaignName) : 'None'}</Detail>
      <Detail label="Source">{leadSource(lead)}</Detail>
      <Detail label="Received">{new Intl.DateTimeFormat('en-CA', { timeZone: organization.timezone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(lead.occurredAt))}</Detail>
    </DefinitionList></Card>
    {contact ? <Card as="section"><SectionHeading>Became</SectionHeading><DefinitionList className="mt-3">
      <Detail label="Contact">{has('customer.read') ? <Link className={link} href={`${base}/crm/contacts/${contact.id}`}>{contact.name}</Link> : contact.name}</Detail>
      {lead.opportunities.length ? <Detail label="Opportunities"><span className="flex flex-wrap gap-x-3 gap-y-1">{lead.opportunities.map((item) => <Link key={item.id} className={link} href={`${base}/crm/opportunities/${item.id}`}>{item.title}</Link>)}</span></Detail> : null}
      {lead.jobs.length ? <Detail label="Jobs"><span className="flex flex-wrap gap-x-3 gap-y-1">{lead.jobs.map((item) => <Link key={item.id} className={link} href={`${base}/work/${item.id}`}>{item.title}</Link>)}</span></Detail> : null}
    </DefinitionList></Card> : null}
  </AppPage>;
}
