import { PageHeader } from '@/components/headers/page-header';
import { AppPage } from '@/components/layout/app-page';
import { ButtonLink } from '@/components/controls/button';
import { HelpBrowser } from '@/features/help/help-browser';
import { helpIndex } from '@/lib/help/catalog';
import { requireOrganization } from '@/lib/route/organization';

export const dynamic = 'force-dynamic';

/** Help & documentation: how to use GildOps (ADR-069). Not the Support workspace, which is a business serving its own customers. */
export default async function HelpPage({ params }: PageProps<'/organizations/[organizationId]/help'>) {
  const { organizationId } = await params;
  await requireOrganization(organizationId);

  return (
    <AppPage width="reading">
      <PageHeader
        section="Help"
        title="Help & documentation"
        actions={<ButtonLink href={`/organizations/${organizationId}/help/contact`} tone="secondary" size="small">Contact GildOps Support</ButtonLink>}
      />
      <HelpBrowser organizationId={organizationId} entries={helpIndex()} />
    </AppPage>
  );
}
