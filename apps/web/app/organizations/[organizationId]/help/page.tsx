import Link from 'next/link';
import { PageHeader } from '@/components/headers/page-header';
import { AppPage } from '@/components/layout/app-page';
import { cx, FOCUS_RING } from '@/components/class-names';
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
        actions={<Link href={`/organizations/${organizationId}/help/contact`} className={cx('text-sm text-accent-text hover:underline', FOCUS_RING)}>Contact GildOps Support</Link>}
      />
      <HelpBrowser organizationId={organizationId} entries={helpIndex()} />
    </AppPage>
  );
}
