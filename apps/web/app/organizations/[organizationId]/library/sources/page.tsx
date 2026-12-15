import { AppPage } from '@/components/layout/app-page';
import { CollectionHeader } from '@/components/patterns/collection-header';
import { Pager } from '@/components/patterns/pager';
import { ButtonLink } from '@/components/controls/button';
import { SectionHeading } from '@/components/surfaces/section';
import { Card } from '@/components/surfaces/card';
import { LibraryNav } from '@/features/library/library-nav';
import { SourcesTable } from '@/features/integrations/sources/sources-table';
import { ImportRunsTable } from '@/features/integrations/imports/import-runs-table';
import { libraryHref, libraryNewImportHref } from '@/lib/route/library';
import { pageHref, readPageParam } from '@/lib/route/pagination';
import { listResourceNames, listResourcePage } from '@/lib/domain/integrations/resources';
import { listConnections } from '@/lib/domain/integrations/connections';
import { listImportRuns } from '@/lib/domain/integrations/import-runs';
import { requireOrganization } from '@/lib/route/organization';

export const dynamic = 'force-dynamic';

/**
 * Where data comes from, and what was brought in from it. A source is anything outside GildOps the
 * business reads from; an import is one run that brought a source's rows in. They are one page
 * because each import belongs to a source. Sources are read one page at a time, with the exact
 * total, so every source is reachable however many there are.
 */
export default async function LibrarySourcesPage({
  params,
  searchParams,
}: PageProps<'/organizations/[organizationId]/library/sources'>) {
  const { organizationId } = await params;
  const search = await searchParams;
  const { db, organization } = await requireOrganization(organizationId);
  const [resources, connections, runs] = await Promise.all([
    listResourcePage(db, { organizationId, page: readPageParam(search.page), order: 'newest' }),
    listConnections(db, { organizationId }),
    listImportRuns(db, { organizationId }),
  ]);
  // Each import names its source; read those names by id, since the source may be on any page.
  const resourceName = await listResourceNames(db, {
    organizationId,
    resourceIds: runs.flatMap((run) => (run.resourceId ? [run.resourceId] : [])),
  });

  const connectionLabel = new Map(connections.map((c) => [c.id, c.accountLabel ?? c.connectorKey]));
  const connectorLabel = new Map(connections.map((c) => [c.connectorKey, c.accountLabel ?? c.connectorKey]));
  const mayImport = organization.capabilities.includes('integration.manage');
  const path = libraryHref(organizationId, 'sources');

  return (
    <AppPage>
      <CollectionHeader
        title="Sources"
        crumbs={[{ label: 'Library', href: libraryHref(organizationId, 'files') }]}
        meta={<LibraryNav organizationId={organizationId} active="sources" />}
        actions={
          mayImport ? (
            <ButtonLink href={libraryNewImportHref(organizationId)} tone="primary" size="small">
              Import a file
            </ButtonLink>
          ) : null
        }
      />

      <Card as="section" aria-labelledby="sources-heading">
        <SectionHeading id="sources-heading">Sources</SectionHeading>
        <div className="mt-2">
          <SourcesTable
            organizationId={organizationId}
            resources={resources.rows}
            page={resources.page}
            mayImport={mayImport}
            connectionLabel={connectionLabel}
          />
        </div>
        <Pager
          className="mt-3"
          label="Sources pages"
          page={resources.page}
          pageSize={resources.pageSize}
          total={resources.total}
          hrefFor={(page) => pageHref(path, search, page)}
        />
      </Card>

      <Card as="section" aria-labelledby="imports-heading">
        <SectionHeading id="imports-heading">Imports</SectionHeading>
        <div className="mt-2">
          <ImportRunsTable organizationId={organizationId} runs={runs} resourceName={resourceName} connectorLabel={connectorLabel} />
        </div>
      </Card>
    </AppPage>
  );
}
