import { notFound } from 'next/navigation';
import { AppPage } from '@/components/layout/app-page';
import { PageHeader } from '@/components/headers/page-header';
import { Hint } from '@/components/controls/inputs';
import { areaLabel, workspaceAncestry } from '@/lib/navigation/workspaces';
import { NewClientWebsite, WebsiteSwitcher } from '@/features/studio/website/client-websites';
import { WebsiteWorkbench, type ClientProject, type WebsiteFrame } from '@/features/studio/website/website-workbench';
import { logoUrl } from '@/lib/domain/branding/brand';
import { listForms } from '@/lib/domain/forms/forms';
import { listContacts } from '@/lib/domain/contacts/contacts';
import { handOverAccounts } from '@/lib/application/studio/hand-over';
import { requestOrigin } from '@/lib/route/origin';
import { listClientWebsites, listCompositionTemplates, listPageTemplates, listSectionPatterns, listSiteTemplates, siteEditorState, sitePreview } from '@/lib/domain/public-site/public-site';
import { requireOrganization } from '@/lib/route/organization';
import { Card } from '@/components/surfaces/card';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * Studio's Website workbench — where a business creates, edits, reviews and publishes its own
 * website. This is an operating surface, not a Settings form: the page *is* the workbench (a
 * three-pane Structure/Canvas/Inspector layout with a toolbar for its versions), never a card wrapping
 * one more link. A business with no website sees how to create one; creating needs no platform
 * step and no hostname.
 *
 * The domain underneath is the one public-site engine (`lib/domain/public-site/public-site.ts`) —
 * this route, `studio/website/actions.ts` and the private `/preview` route are all callers of it,
 * never a second implementation. Reading here creates nothing: a draft exists only when someone
 * starts one. `?panel=history` opens the versions. `?site=` opens a website being built for a customer,
 * and `?client=` starts one for that contact.
 */
export default async function StudioWebsitePage({ params, searchParams }: PageProps<'/organizations/[organizationId]/studio/website'>) {
  const { organizationId } = await params;
  const { panel, site, client } = await searchParams;
  const { db, organization } = await requireOrganization(organizationId);
  // Publishing is the manager's; editing the website may be somebody else's.
  const mayPublish = organization.capabilities.includes('organization.manage');
  const mayManage = mayPublish || organization.capabilities.includes('website.edit');
  const clients = mayManage ? await listClientWebsites(db, organizationId) : [];
  // A contact that has a website already opens it; `?client=` only starts one that does not.
  const siteId = typeof site === 'string' && UUID.test(site) ? site : clients.find((entry) => entry.customerId === client)?.siteId ?? null;
  const starting = typeof client === 'string' && !siteId ? client : null;
  const mayReadContacts = organization.capabilities.includes('customer.read');
  const [state, forms, siteTemplates, pageTemplates, sectionPatterns, contacts] = mayManage
    ? await Promise.all([
        siteEditorState(db, organizationId, siteId), listForms(db, organizationId),
        listSiteTemplates(db), listPageTemplates(db), listSectionPatterns(db),
        mayReadContacts ? listContacts(db, { organizationId, limit: 500 }).then((page) => [...page]) : [],
      ])
    : [null, [], [], [], [], []];
  if (siteId && mayManage && !state) notFound();
  const taken = new Set(clients.map((entry) => entry.customerId));

  // The frame (profile, brand, logo) comes from the same snapshot the preview reads, so the canvas
  // is drawn with exactly what a visitor would see around the page.
  const shown = state?.working ?? state?.published ?? null;
  // Compositions are offered on GildOps' own website only (the database refuses them elsewhere).
  const compositionTemplates = state?.experience === 'gildops_marketing' ? await listCompositionTemplates(db, organizationId) : null;
  const snapshot = state && shown ? await sitePreview(db, { organizationId, revisionId: shown.id }) : null;
  const frame: WebsiteFrame | null = state && snapshot ? {
    experience: state.experience,
    profile: snapshot.profile,
    brand: snapshot.brand,
    logoSrc: snapshot.brand.logoPath ? logoUrl(db, snapshot.brand.logoPath) : null,
  } : null;

  // Where a client's website can be handed over: the other accounts this person may edit the website of,
  // the one the contact's record links first.
  const project: ClientProject | null = state?.client ? {
    siteId: state.siteId, client: state.client,
    accounts: await handOverAccounts(db, organizationId, state.client.customerId),
  } : null;

  return (
    <AppPage>
      <PageHeader
        title={areaLabel('studio-website')}
        crumbs={workspaceAncestry(organizationId, 'studio-website')}
        actions={mayManage ? <>
          <WebsiteSwitcher organizationId={organizationId} ownName={organization.name} clients={clients} currentId={project?.siteId ?? null} />
          {mayReadContacts ? <NewClientWebsite organizationId={organizationId} templates={siteTemplates} customerId={starting} defaultOpen={starting !== null}
            customers={contacts.filter((entry) => !taken.has(entry.id)).map((entry) => ({ id: entry.id, name: entry.name }))} /> : null}
        </> : undefined}
      />
      {mayManage ? (
        <WebsiteWorkbench
          organizationId={organizationId}
          timezone={organization.timezone}
          hasWebsite={state !== null}
          frame={frame}
          initialPanel={panel === 'history' ? 'history' : null}
          working={state?.working ?? null}
          published={state?.published ?? null}
          mayPublish={mayPublish}
          project={project}
          shares={state?.shares ?? []}
          origin={await requestOrigin()}
          history={state?.history ?? []}
          forms={forms.filter((form) => !form.archived).map((form) => ({ id: form.id, name: form.name, published: form.publishedRevisionNumber !== null }))}
          siteTemplates={siteTemplates}
          pageTemplates={pageTemplates}
          sectionPatterns={sectionPatterns}
          compositionTemplates={compositionTemplates}
        />
      ) : (
        <Card><Hint>{`Your role, ${organization.role}, cannot edit or preview this website.`}</Hint></Card>
      )}
    </AppPage>
  );
}
