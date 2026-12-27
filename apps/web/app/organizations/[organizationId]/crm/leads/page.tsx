import Link from 'next/link';
import { AppPage } from '@/components/layout/app-page';
import { CollectionHeader } from '@/components/patterns/collection-header';
import { Badge } from '@/components/display/data';
import { DataTable } from '@/components/display/table';
import { Button, ButtonLink } from '@/components/controls/button';
import { FormField } from '@/components/controls/form';
import { TextInput } from '@/components/controls/inputs';
import { SelectField } from '@/components/controls/select-field';
import { LEADS_PAGE, LEAD_STATUS_LABEL, leadSource, leadTitle, listLeads } from '@/lib/domain/customers/leads';
import { formatPhoneForDisplay } from '@/lib/display/phone';
import { areaHref } from '@/lib/navigation/workspaces';
import { requireOperatingArea } from '@/lib/route/workspace-configuration';

export const dynamic = 'force-dynamic';

/** Filters a link from Marketing or Home may carry; the ones without a control here are kept until cleared. */
const FILTERS = ['q', 'status', 'campaign', 'attributed', 'from', 'to', 'handoff'] as const;

/** CRM → Leads: everybody who answered an enquiry form, newest first, whether or not a campaign brought them. */
export default async function LeadsPage({ params, searchParams }: PageProps<'/organizations/[organizationId]/crm/leads'>) {
  const { organizationId } = await params;
  const { db, organization } = await requireOperatingArea(organizationId, 'crm-leads');
  const query = await searchParams;
  const value = (key: string) => (typeof query[key] === 'string' ? (query[key] as string) : '');
  const page = Math.max(1, Number.parseInt(value('page'), 10) || 1);
  const active = Object.fromEntries(FILTERS.filter((key) => value(key)).map((key) => [key, value(key)]));
  const { total, leads } = await listLeads(db, organizationId, { ...active, page: String(page) });
  const href = areaHref(organizationId, 'crm-leads');
  const pageHref = (next: number) => `${href}?${new URLSearchParams({ ...active, page: String(next) })}`;
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: organization.timezone, month: 'short', day: 'numeric', year: 'numeric' });
  const filtered = Object.keys(active).length > 0;
  return <AppPage>
    <CollectionHeader location={{}} />
    <form method="get" role="search" className="flex flex-wrap items-end gap-3">
      <FormField id="lead-search" label="Search leads">{(props) => <TextInput {...props} name="q" type="search" defaultValue={value('q')} />}</FormField>
      <FormField id="lead-status" label="Status">{(props) => <SelectField {...props} name="status" defaultValue={value('status')} options={[{ value: '', label: 'All' }, { value: 'waiting', label: 'Waiting' }, ...Object.entries(LEAD_STATUS_LABEL).map(([key, label]) => ({ value: key, label }))]} />}</FormField>
      {FILTERS.filter((key) => key !== 'q' && key !== 'status' && value(key)).map((key) => <input key={key} type="hidden" name={key} value={value(key)} />)}
      <Button type="submit" tone="secondary">Filter</Button>
      {filtered ? <ButtonLink href={href} tone="text">Clear</ButtonLink> : null}
    </form>
    <div>
      <DataTable rows={leads} rowKey={(lead) => lead.id} empty={filtered ? 'No lead matches this view.' : 'No leads yet. Answers to your published enquiry forms appear here.'} columns={[
        { key: 'lead', header: 'Lead', emphasis: 'primary', cell: (lead) => <Link href={`${href}/${lead.id}`} className="font-medium underline-offset-4 hover:underline">{leadTitle(lead)}</Link> },
        { key: 'reach', header: 'Reach at', cell: (lead) => lead.person.email ?? (lead.person.phone ? formatPhoneForDisplay(lead.person.phone) : '—') },
        { key: 'form', header: 'Form', cell: (lead) => lead.formName },
        { key: 'campaign', header: 'Campaign', cell: (lead) => lead.campaignName ?? '—' },
        { key: 'source', header: 'Source', visibility: 'card-only', cell: (lead) => leadSource(lead) },
        { key: 'status', header: 'Status', cell: (lead) => <Badge tone={lead.status === 'new' ? 'accent' : lead.status === 'handed_off' ? 'success' : 'neutral'}>{LEAD_STATUS_LABEL[lead.status]}</Badge> },
        { key: 'received', header: 'Received', cell: (lead) => day.format(new Date(lead.occurredAt)) },
      ]} />
    </div>
    {total > LEADS_PAGE ? <div className="flex flex-wrap items-center gap-3 text-sm"><span>{total} leads · Page {page}</span>{page > 1 ? <ButtonLink href={pageHref(page - 1)}>Previous</ButtonLink> : null}{page * LEADS_PAGE < total ? <ButtonLink href={pageHref(page + 1)}>Next</ButtonLink> : null}</div> : null}
  </AppPage>;
}
