import Link from 'next/link';
import type { ReactNode } from 'react';
import { AppPage } from '@/components/layout/app-page';
import { CollectionHeader } from '@/components/patterns/collection-header';
import { Badge } from '@/components/display/data';
import { DataTable } from '@/components/display/table';
import { Button, ButtonLink } from '@/components/controls/button';
import { FormField } from '@/components/controls/form';
import { TextInput } from '@/components/controls/inputs';
import { SelectField } from '@/components/controls/select-field';
import { LEADS_PAGE, LEAD_STATUS_LABEL, leadSource, leadTitle, listLeads, type Lead } from '@/lib/domain/customers/leads';
import { formatPhoneForDisplay } from '@/lib/display/phone';
import { AddContactsTrigger, ContactIntakeProvider } from '@/features/crm/intake/contact-intake';
import { ClassifyContacts, ContactSelection, ContactSelectionBar } from '@/features/crm/customers/contact-selection';
import { CustomerListToolbar, directoryHref, type CustomerDirectoryView } from '@/features/crm/customers/customer-list-toolbar';
import { CustomerTable, INDUSTRY_FIELD_KEY, optionalColumnChoices } from '@/features/crm/customers/customer-table';
import { AddToListMenu } from '@/features/communications/voice/add-to-list-menu';
import { callListAvailable } from '@/lib/application/communications/call-list';
import { contactIntakeOptions } from '@/lib/application/crm/contact-intake';
import { directoryFilter, directoryFiltered } from '@/lib/application/crm/contact-directory';
import { activeModuleKeys, organizationResolvedFeatureStates } from '@/lib/domain/catalogue/organization-plans';
import { CONTACT_PAGE_SIZE, listCompanies, listContactLastActivity, listContactLocationLabels, listContactPage } from '@/lib/domain/contacts/contacts';
import { listCustomerStages } from '@/lib/domain/customers/stages';
import { listFieldDefinitions } from '@/lib/domain/fields/field-definitions';
import { areaHref } from '@/lib/navigation/workspaces';
import { requireOperatingArea } from '@/lib/route/workspace-configuration';

export const dynamic = 'force-dynamic';

/** Filters a link from Marketing or Home may carry; the ones without a control here are kept until cleared. */
const FILTERS = ['q', 'status', 'campaign', 'attributed', 'from', 'to', 'handoff'] as const;
/** Any of these asks for enquiries: `view=enquiries`, or a filter only an enquiry has. */
const ENQUIRY_KEYS = ['status', 'campaign', 'attributed', 'from', 'to', 'handoff'] as const;
/** How many waiting enquiries are shown above the leads before the rest are one link away. */
const WAITING_SHOWN = 5;

/**
 * CRM → Leads: every contact whose lifecycle is Lead, however they arrived, with website enquiries
 * nobody has dealt with yet above them. The enquiries themselves, dealt with or not, are the page's
 * other view (`?view=enquiries`), which is all a member without View contacts is shown.
 */
export default async function LeadsPage({ params, searchParams }: PageProps<'/organizations/[organizationId]/crm/leads'>) {
  const { organizationId } = await params;
  const { db, organization } = await requireOperatingArea(organizationId, 'crm-leads');
  const query = await searchParams;
  const value = (key: string) => (typeof query[key] === 'string' ? (query[key] as string) : '');
  const page = Math.max(1, Number.parseInt(value('page'), 10) || 1);
  const href = areaHref(organizationId, 'crm-leads');
  const maySeeContacts = organization.capabilities.includes('customer.read');

  if (!maySeeContacts || value('view') === 'enquiries' || ENQUIRY_KEYS.some((key) => value(key))) {
    const active = Object.fromEntries(FILTERS.filter((key) => value(key)).map((key) => [key, value(key)]));
    const { total, leads } = await listLeads(db, organizationId, { ...active, page: String(page) });
    const pageHref = (next: number) => `${href}?${new URLSearchParams({ view: 'enquiries', ...active, page: String(next) })}`;
    const filtered = Object.keys(active).length > 0;
    return <AppPage>
      <CollectionHeader location={{}} actions={maySeeContacts ? <ButtonLink href={href} tone="secondary">All leads</ButtonLink> : undefined} />
      <form method="get" role="search" className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="view" value="enquiries" />
        <FormField id="lead-search" label="Search enquiries">{(props) => <TextInput {...props} name="q" type="search" defaultValue={value('q')} />}</FormField>
        <FormField id="lead-status" label="Status">{(props) => <SelectField {...props} name="status" defaultValue={value('status')} options={[{ value: '', label: 'All' }, { value: 'waiting', label: 'Waiting' }, ...Object.entries(LEAD_STATUS_LABEL).map(([key, label]) => ({ value: key, label }))]} />}</FormField>
        {FILTERS.filter((key) => key !== 'q' && key !== 'status' && value(key)).map((key) => <input key={key} type="hidden" name={key} value={value(key)} />)}
        <Button type="submit" tone="secondary">Filter</Button>
        {filtered ? <ButtonLink href={`${href}?view=enquiries`} tone="text">Clear</ButtonLink> : null}
      </form>
      <Enquiries leads={leads} href={href} timezone={organization.timezone} empty={filtered ? 'No enquiry matches this view.' : 'No enquiries yet. Answers to your published enquiry forms appear here.'} />
      {total > LEADS_PAGE ? <Pages label="Enquiry pages" page={page} last={Math.ceil(total / LEADS_PAGE)} total={`${total} enquiries`} hrefFor={pageHref} /> : null}
    </AppPage>;
  }

  const [definitions, features, allStages, companies, waiting] = await Promise.all([
    listFieldDefinitions(db, { organizationId, entityType: 'customer' }),
    organizationResolvedFeatureStates(db, { organizationId }),
    listCustomerStages(db, { organizationId }),
    listCompanies(db, organizationId),
    listLeads(db, organizationId, { status: 'waiting' }),
  ]);
  const modules = activeModuleKeys(features);
  const stages = modules.has('reception') ? allStages : [];
  const choices = optionalColumnChoices(definitions);
  const chosen = Array.isArray(query.column) ? query.column : query.column ? [query.column] : [];
  const view: CustomerDirectoryView = {
    base: 'leads', search: value('q'), contactType: value('contactType'), companyId: value('companyId'), sort: value('sort'), group: value('group'),
    temperature: value('temperature'), stage: value('stage'), industry: value('industry'), website: value('website'), province: value('province'),
    sourceStatus: value('sourceStatus'), added: value('added') === '30d' ? '30d' : undefined, archived: value('archived') === '1' ? '1' : undefined,
    optional: chosen.filter((id) => choices.some((choice) => choice.id === id)),
  };
  const filtered = directoryFiltered(view);
  // Lead is the page's own condition, so anything done to "everyone in this view" carries it too.
  const target = { ...view, lifecycle: 'lead', base: undefined, optional: undefined };
  const contacts = await listContactPage(db, { organizationId, filter: { ...directoryFilter(target), page } });
  const customerIds = contacts.map((contact) => contact.id);
  const [locationLabels, lastActivity, intake, listAvailable] = await Promise.all([
    listContactLocationLabels(db, { organizationId, customerIds }),
    listContactLastActivity(db, { organizationId, customerIds }),
    contactIntakeOptions(db, { organizationId, capabilities: organization.capabilities, modules }),
    callListAvailable(db, organization),
  ]);
  const actOn = !view.archived && contacts.total > 0;
  const mayAddToList = actOn && listAvailable;
  const mayClassify = actOn && organization.capabilities.includes('customer.update');
  return <AppPage>
    <ContactIntakeProvider organizationId={organizationId} definitions={definitions} options={intake} lifecycle="lead">
      <CollectionHeader location={{}} actions={<>
        <ButtonLink href={`${href}?view=enquiries`} tone="secondary">Enquiries</ButtonLink>
        {mayClassify && filtered ? <ClassifyContacts organizationId={organizationId} target={{ view: target }} count={contacts.total} /> : null}
        {mayAddToList ? <AddToListMenu organizationId={organizationId} target={{ view: target }} /> : null}
        <AddContactsTrigger>Add leads</AddContactsTrigger>
      </>} />
      {waiting.total > 0 ? <section aria-labelledby="waiting-enquiries" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="waiting-enquiries" className="text-base font-semibold">New enquiries <span className="font-normal tabular-nums text-muted">{waiting.total}</span></h2>
          {waiting.total > WAITING_SHOWN ? <ButtonLink href={`${href}?status=waiting`} tone="text">View all</ButtonLink> : null}
        </div>
        <Enquiries leads={waiting.leads.slice(0, WAITING_SHOWN)} href={href} timezone={organization.timezone} empty="" />
      </section> : null}
      <CustomerListToolbar organizationId={organizationId} stages={stages} industries={definitions.find((definition) => definition.key === INDUSTRY_FIELD_KEY)?.options ?? []} fields={definitions.map((definition) => definition.key)} choices={choices} view={view} companies={companies} />
      <ContactSelection pageIds={mayAddToList || mayClassify ? customerIds : []}>
        {mayAddToList || mayClassify ? <ContactSelectionBar organizationId={organizationId} mayClassify={mayClassify} mayAddToList={mayAddToList} /> : null}
        <CustomerTable organizationId={organizationId} customers={contacts} groupByCompany={view.group === 'company'} definitions={definitions} stages={stages} locationLabels={locationLabels} lastActivity={lastActivity} timezone={organization.timezone} optional={view.optional} selectable={mayAddToList || mayClassify}
          empty={filtered ? 'No leads match these filters.' : 'No leads yet. Add or import them here, or mark contacts you already have as Lead in Contacts.'} />
      </ContactSelection>
      {contacts.total > CONTACT_PAGE_SIZE ? <Pages label="Lead pages" page={page} last={Math.ceil(contacts.total / CONTACT_PAGE_SIZE)} total={`${contacts.total} leads`} hrefFor={(next) => directoryHref(organizationId, view, { page: String(next) })} /> : null}
    </ContactIntakeProvider>
  </AppPage>;
}

function Enquiries({ leads, href, timezone, empty }: { leads: Lead[]; href: string; timezone: string; empty: string }) {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, month: 'short', day: 'numeric', year: 'numeric' });
  return <DataTable rows={leads} rowKey={(lead) => lead.id} empty={empty} columns={[
    { key: 'lead', header: 'Enquiry', emphasis: 'primary', cell: (lead) => <Link href={`${href}/${lead.id}`} className="font-medium underline-offset-4 hover:underline">{leadTitle(lead)}</Link> },
    { key: 'reach', header: 'Reach at', cell: (lead) => lead.person.email ?? (lead.person.phone ? formatPhoneForDisplay(lead.person.phone) : '—') },
    { key: 'form', header: 'Form', cell: (lead) => lead.formName },
    { key: 'campaign', header: 'Campaign', cell: (lead) => lead.campaignName ?? '—' },
    { key: 'source', header: 'Source', visibility: 'card-only', cell: (lead) => leadSource(lead) },
    { key: 'status', header: 'Status', cell: (lead) => <Badge tone={lead.status === 'new' ? 'accent' : lead.status === 'handed_off' ? 'success' : 'neutral'}>{LEAD_STATUS_LABEL[lead.status]}</Badge> },
    { key: 'received', header: 'Received', cell: (lead) => day.format(new Date(lead.occurredAt)) },
  ]} />;
}

function Pages({ label, page, last, total, hrefFor }: { label: string; page: number; last: number; total: ReactNode; hrefFor: (page: number) => string }) {
  return <nav aria-label={label} className="flex items-center justify-between gap-3 text-sm text-muted">
    {page > 1 ? <ButtonLink href={hrefFor(page - 1)} tone="secondary">Previous</ButtonLink> : <span />}
    <span>Page {page} of {last} · {total}</span>
    {page < last ? <ButtonLink href={hrefFor(page + 1)} tone="secondary">Next</ButtonLink> : <span />}
  </nav>;
}
