import { PanelMenu } from '@/components/controls/panel-menu';
import { workspaceConfigureDoors } from '@/features/settings/workspace-configure';
import { BusinessLabel } from '@/lib/context/business-vocabulary';
import { AppPage } from '@/components/layout/app-page';
import { SupportRegistrar } from '@/components/panels/support-registrar';
import { CollectionHeader } from '@/components/patterns/collection-header';
import { CollectionPanel } from '@/components/patterns/collection-toolbar';
import { ButtonLink } from '@/components/controls/button';
import { AddContactsTrigger, ContactIntakeProvider } from '@/features/crm/intake/contact-intake';
import { anyIntake, contactIntakeOptions } from '@/lib/application/crm/contact-intake';
import {
  directoryHref,
  CustomerListToolbar,
  type CustomerDirectoryView,
} from '@/features/crm/customers/customer-list-toolbar';
import {
  CustomerTable,
  INDUSTRY_FIELD_KEY,
  optionalColumnChoices,
} from '@/features/crm/customers/customer-table';
import {
  CONTACT_PAGE_SIZE,
  listContactLocationLabels,
  listContactPage,
  listCompanies,
  listContactLastActivity,
} from '@/lib/domain/contacts/contacts';
import { listCustomerStages } from '@/lib/domain/customers/stages';
import { listFieldDefinitions } from '@/lib/domain/fields/field-definitions';
import { activeModuleKeys, availableFeatureKeys, organizationResolvedFeatureStates } from '@/lib/domain/catalogue/organization-plans';
import { todayInZone } from '@/lib/domain/scheduling/window';
import { areaAvailable } from '@/lib/navigation/workspaces';
import { CustomersInsights } from '@/features/insights/workspace-insights';
import { WorkspaceActivity } from '@/features/timeline/workspace-activity';
import { notFound } from 'next/navigation';
import { requireOrganization } from '@/lib/route/organization';
import { directoryFilter, directoryFiltered } from '@/lib/application/crm/contact-directory';
import { callListAvailable } from '@/lib/application/communications/call-list';
import { ContactSelection, ContactSelectionBar, ContactsPanelMenu } from '@/features/crm/customers/contact-selection';
import { Card } from '@/components/surfaces/card';
import { ContactInspector, ContactInspectorFocusReturn } from '@/features/crm/customers/contact-inspector';
import { loadInspectedContact } from '@/lib/application/crm/contact-inspector';

export const dynamic = 'force-dynamic';

/** A query value read as one string: the first if the URL repeated it. */
function single(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

export default async function CustomersPage({ params, searchParams }: PageProps<'/organizations/[organizationId]/crm/contacts'>) {
  const { organizationId } = await params;
  const query = await searchParams;
  const requestedPage = Number(single(query.page));
  const page = Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const { db, organization } = await requireOrganization(organizationId);
  // Contacts are `customer.read`; the database withholds them too, this refuses before reading anything.
  if (!organization.capabilities.includes('customer.read')) notFound();

  const [definitions, resolvedFeatures, stages] = await Promise.all([
    listFieldDefinitions(db, { organizationId, entityType: 'customer' }),
    organizationResolvedFeatureStates(db, { organizationId }),
    listCustomerStages(db, { organizationId }),
  ]);
  const modules = activeModuleKeys(resolvedFeatures);
  const salesEnabled = modules.has('reception');
  const relationshipBoardAvailable = areaAvailable('pipeline', {enabled:modules,capabilities:new Set(organization.capabilities),featureAvailability:availableFeatureKeys(resolvedFeatures)});
  // Insights is offered only where the reporting workspace is this business's and this role reads it.
  const mayInsight =
    areaAvailable('insights', {
      enabled: modules,
      capabilities: new Set(organization.capabilities),
      featureAvailability: availableFeatureKeys(resolvedFeatures),
    }) && organization.capabilities.includes('report.read');
  const configureItems = (await workspaceConfigureDoors(organizationId, 'crm')).filter(item => item.key === 'sales-stages' || item.key === 'customer-fields');
  const visibleStages = salesEnabled ? stages : [];
  // Adding, importing and synchronizing are offered through one intake dialog; each path follows the
  // capability its destination enforces (`contactIntakeOptions`). Library's file import needs
  // `integration.manage` alone; the Integrations module governs provider Connections, not file imports.
  const intake = await contactIntakeOptions(db, { organizationId, capabilities: organization.capabilities, modules });
  const mayIntake = anyIntake(intake);

  const industryDefinition = definitions.find((definition) => definition.key === INDUSTRY_FIELD_KEY);
  const choices = optionalColumnChoices(definitions);
  const validChoices = new Set(choices.map((choice) => choice.id));
  const view: CustomerDirectoryView = {
    search: single(query.q),
    contactType:single(query.contactType),
    companyId:single(query.companyId),
    sort:single(query.sort),
    group:single(query.group),
    lifecycle: single(query.lifecycle),
    temperature: single(query.temperature),
    stage: single(query.stage),
    industry: single(query.industry),
    website: single(query.website),
    province: single(query.province),
    sourceStatus: single(query.sourceStatus),
    added: single(query.added) === '30d' ? '30d' : undefined,
    review: single(query.review) === '1' ? '1' : undefined,
    archived: single(query.archived) === '1' ? '1' : undefined,
    optional: (Array.isArray(query.column) ? query.column : query.column ? [query.column] : []).filter((id) => validChoices.has(id)),
  };
  const companies=await listCompanies(db,organizationId);
  const filtered = directoryFiltered(view);

  const customers = await listContactPage(db, {
    organizationId,
    filter: { ...directoryFilter(view), page },
  });
  const [locationLabels,lastActivity] = await Promise.all([listContactLocationLabels(db, {
    organizationId,
    customerIds: customers.map((customer) => customer.id),
  }), listContactLastActivity(db,{organizationId,customerIds:customers.map(customer=>customer.id)})]);

  // Not `customers.total === 0` alone: a filter that matches nothing must keep the toolbar, or the
  // person has no way to change it.
  const emptyCollection = customers.total === 0 && !filtered;
  const mayCreate = organization.capabilities.includes('customer.create');
  // Add to (the Dialer's call list) is offered only where the business has the Dialer and this member may manage
  // tasks, and never over archived contacts.
  const mayAddToList = !emptyCollection && !view.archived && customers.total > 0 && await callListAvailable(db, organization);
  // Mark as is offered to whoever may change contacts, and never over archived ones.
  const mayClassify = !view.archived && customers.total > 0 && organization.capabilities.includes('customer.update');
  // The view as the URL states it, without the display-only column choice, so Add to reaches exactly who the filters match.
  const directoryView = { ...view, optional: undefined };

  const hrefFor = (target: number) => directoryHref(organizationId, view, { page: String(target) });
  // One contact beside the directory (`?contact=`): the directory's own address is where closing returns.
  const here = directoryHref(organizationId, view, page > 1 ? { page: String(page) } : {});
  const previewHref = (contactId: string) => `${here}${here.includes('?') ? '&' : '?'}contact=${contactId}`;
  const inspected = await loadInspectedContact(db, { organizationId, contactId: single(query.contact), stages: visibleStages, voice: salesEnabled });
  const lastPage = Math.max(1, Math.ceil(customers.total / CONTACT_PAGE_SIZE));

  return (
    <AppPage>
      <ContactIntakeProvider organizationId={organizationId} definitions={definitions} options={intake} initialType={query.type==='company'?'company':query.type==='person'?'person':''} defaultOpen={mayCreate && query.create === '1'} initialImport={query.import === '1'} initialAccountId={single(query.connection)} oauthError={single(query.oauth_error)}>
        <CollectionHeader location={{}} />
        <SupportRegistrar mode="activity" title="Contact activity" activityContext={{ label: 'Contacts', scope: 'customers' }}>
          <WorkspaceActivity
            db={db}
            organizationId={organizationId}
            timezone={organization.timezone}
            scope="customers"
            emptyMessage="No customer activity yet."
          />
        </SupportRegistrar>
        {mayInsight ? (
          <SupportRegistrar
            mode="insights"
            title="Contact insights"
            widthKey="crm.contacts.insights"
          >
            <CustomersInsights
              db={db}
              organizationId={organizationId}
              today={todayInZone(organization.timezone)}
              salesEnabled={salesEnabled}
            />
          </SupportRegistrar>
            ) : null}
        {/* Contacts owns relationship stages and contact fields; Pipeline owns opportunity stages. */}
        {emptyCollection ? (
          <Card as="section" className="px-5 py-12 text-center gap-0" aria-labelledby="customers-empty-heading">
            <h2 id="customers-empty-heading" className="text-base font-semibold"><BusinessLabel>No contacts yet</BusinessLabel></h2>
            <p className="mx-auto mt-2 w-full max-w-lg text-sm text-muted">
              Add a person or company directly or bring existing contact records into this organization.
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {mayIntake ? <AddContactsTrigger /> : null}
              <PanelMenu label="More for Contacts" settings={configureItems} />
            </div>
          </Card>
        ) : (
          <CollectionPanel label="Contacts" className="[&_section>h2]:px-4 [&_section>h2]:pt-4">
            <CustomerListToolbar
              organizationId={organizationId}
              stages={visibleStages}
              industries={industryDefinition?.options ?? []}
              fields={definitions.map((definition) => definition.key)}
              choices={choices}
              view={view}
              companies={companies}
              panelActions={<>
                {mayIntake ? <AddContactsTrigger /> : null}
                <ContactsPanelMenu
                  organizationId={organizationId}
                  view={directoryView}
                  count={customers.total}
                  mayClassify={mayClassify && filtered}
                  mayAddToList={mayAddToList}
                  links={relationshipBoardAvailable ? [{ key: 'board', label: 'Relationship board', href: `/organizations/${organizationId}/crm/contacts/stages` }] : []}
                  modes={mayInsight ? ['activity', 'insights'] : ['activity']}
                  settings={configureItems}
                />
              </>}
            />
            <ContactSelection pageIds={mayAddToList || mayClassify ? customers.map((customer) => customer.id) : []}>
              {mayAddToList || mayClassify ? <ContactSelectionBar className="border-b border-border px-3 py-2" organizationId={organizationId} mayClassify={mayClassify} mayAddToList={mayAddToList} /> : null}
              <CustomerTable
                organizationId={organizationId}
                // The page controls below state the total, so the table does not repeat it.
                customers={[...customers]}
                groupByCompany={view.group==='company'}
                reviewMode={view.review === '1'}
                definitions={definitions}
                stages={visibleStages}
                locationLabels={locationLabels}
                lastActivity={lastActivity}
                timezone={organization.timezone}
                optional={view.optional}
                empty={filtered ? 'No contacts match these filters.' : 'No contacts yet.'}
                selectable={mayAddToList || mayClassify}
                previewHref={previewHref}
              />
            </ContactSelection>
            {customers.total > CONTACT_PAGE_SIZE ? (
              <nav aria-label="Contact pages" className="flex items-center justify-between gap-3 border-t border-border p-3 text-sm text-muted">
                {page > 1 ? <ButtonLink href={hrefFor(page - 1)} tone="secondary">Previous</ButtonLink> : <span />}
                <span>Page {page} of {lastPage} · {customers.total} contacts</span>
                {page < lastPage ? <ButtonLink href={hrefFor(page + 1)} tone="secondary">Next</ButtonLink> : <span />}
              </nav>
            ) : null}
          </CollectionPanel>
        )}
        <ContactInspectorFocusReturn />
        {inspected ? <ContactInspector key={inspected.contact.id} organizationId={organizationId} inspected={inspected} closeHref={here} mayCall={salesEnabled && organization.capabilities.includes('call.place')} timezone={organization.timezone} /> : null}
      </ContactIntakeProvider>
    </AppPage>
  );
}
