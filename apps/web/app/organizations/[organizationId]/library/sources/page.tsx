import { redirect } from 'next/navigation';
import { AppPage } from '@/components/layout/app-page';
import { CollectionHeader } from '@/components/patterns/collection-header';
import { CollectionToolbar } from '@/components/patterns/collection-toolbar';
import { Pager } from '@/components/patterns/pager';
import { ButtonLink } from '@/components/controls/button';
import { TextInput } from '@/components/controls/inputs';
import { SelectField } from '@/components/controls/select-field';
import { SectionHeading } from '@/components/surfaces/section';
import { Card } from '@/components/surfaces/card';
import { LibraryNav } from '@/features/library/library-nav';
import { SourcesTable } from '@/features/integrations/sources/sources-table';
import { ImportRunsTable } from '@/features/integrations/imports/import-runs-table';
import { accountNames } from '@/features/integrations/resources/resource-presentation';
import {
  IMPORTS_PAGE_PARAM,
  SOURCE_SORTS,
  activeFilters,
  filterOptions,
  isCanonical,
  isFiltered,
  pageInput,
  readSourcesQuery,
  sourcesHref,
  viewQueryString,
  type Option,
  type SourceSort,
} from '@/features/integrations/sources/sources-query';
import { libraryHref, libraryNewImportHref } from '@/lib/route/library';
import { pageHref, readPageParam } from '@/lib/route/pagination';
import { listParentNames, listResourcePage, listSourceFacets, listSourceSummaries } from '@/lib/domain/integrations/resources';
import { listConnections } from '@/lib/domain/integrations/connections';
import { listConnectorNames } from '@/lib/domain/integrations/connectors';
import { listImportRunPage } from '@/lib/domain/integrations/import-runs';
import { requireOrganization } from '@/lib/route/organization';

export const dynamic = 'force-dynamic';

const NUMBER = new Intl.NumberFormat('en');

/**
 * Where data comes from, and what was brought in from it. A source is anything outside GildOps the
 * business reads from; an import is one run that brought a source's rows in. They share a page
 * because each import belongs to a source, and each keeps its own page in the address
 * (`page`, `importsPage`). Search, filters and sort are applied by the database before paging, so
 * the count, the rows and the pages always agree however many sources there are.
 */
export default async function LibrarySourcesPage({
  params,
  searchParams,
}: PageProps<'/organizations/[organizationId]/library/sources'>) {
  const { organizationId } = await params;
  const search = await searchParams;
  const { db, organization } = await requireOrganization(organizationId);
  const timeZone = organization.timezone;
  const path = libraryHref(organizationId, 'sources');

  // What this business holds, grouped: a few rows however large the inventory, for options and counts.
  const [connections, facets] = await Promise.all([listConnections(db, { organizationId }), listSourceFacets(db, organizationId)]);
  const context = { accounts: connections, facets };
  const query = readSourcesQuery(search, context);
  const importsPage = readPageParam(search[IMPORTS_PAGE_PARAM]);
  const importsRaw = search[IMPORTS_PAGE_PARAM];
  const importsCanonical = importsRaw === undefined || importsRaw === '' || (importsPage > 1 && importsRaw === String(importsPage));

  // An address that says something that cannot apply is replaced by the one that does, before anything is read.
  const canonical = (sourcesPage: number, runsPage: number) => {
    const kept = new URLSearchParams();
    for (const [key, value] of Object.entries(search)) for (const entry of Array.isArray(value) ? value : value === undefined ? [] : [value]) if (key !== IMPORTS_PAGE_PARAM) kept.append(key, entry);
    if (runsPage > 1) kept.set(IMPORTS_PAGE_PARAM, String(runsPage));
    return sourcesHref(path, kept, query, { page: sourcesPage });
  };
  if (!isCanonical(search, query) || !importsCanonical) redirect(canonical(query.page, importsPage));

  const [resources, runs] = await Promise.all([
    listResourcePage(db, pageInput(organizationId, query, context, timeZone)),
    listImportRunPage(db, { organizationId, page: importsPage }),
  ]);
  // A page past the end goes to the last page there is; nothing was read for the page that does not exist.
  if (resources.page !== query.page || runs.page !== importsPage) redirect(canonical(resources.page, runs.page));

  const [parents, runSources, providers] = await Promise.all([
    listParentNames(db, { organizationId, rows: resources.rows }),
    listSourceSummaries(db, { organizationId, resourceIds: runs.rows.flatMap((run) => (run.resourceId ? [run.resourceId] : [])) }),
    listConnectorNames(db, [...connections.map((connection) => connection.connectorKey), ...runs.rows.map((run) => run.connectorKey)]),
  ]);
  const accounts = accountNames(connections, timeZone, providers);
  const names = { accounts, providers };
  const options = filterOptions(query, context, names);
  const active = activeFilters(path, search, query, names);
  const filtered = isFiltered(query);
  const mayImport = organization.capabilities.includes('integration.manage');

  const inventory = facets.reduce((sum, facet) => sum + facet.total, 0);
  const uploaded = facets.reduce((sum, facet) => sum + (facet.connectionId === null ? facet.total : 0), 0);
  const count = (value: number) => <span className="tabular-nums text-muted">{NUMBER.format(value)}</span>;
  const scope = (key: '' | 'connected' | 'uploaded', label: string, total: number) => ({
    key: key || 'all',
    label: <span className="inline-flex items-center gap-2 whitespace-nowrap">{label} {count(total)}</span>,
    // A scope an upload cannot share (a provider, an account) is dropped by the address's own rules.
    href: sourcesHref(path, search, query, key === 'uploaded' ? { origin: key, provider: '', account: '', app: '', type: '', health: '' } : { origin: key }),
    current: query.origin === key,
  });
  // Reset clears what narrows the view and keeps the sort.
  const resetHref = sourcesHref(path, search, query, {
    q: '', origin: '', provider: '', account: '', app: '', type: '', availability: '', health: '', sync: '', seenFrom: '', seenTo: '', syncedFrom: '', syncedTo: '',
  });
  const select = (name: string, label: string, value: string, any: string, choices: Option[]) => (
    <label className="flex flex-col gap-1 text-sm">
      {label}
      <SelectField name={name} aria-label={label} defaultValue={value} options={[{ value: '', label: any }, ...choices]} />
    </label>
  );
  const day = (name: string, label: string, value: string) => (
    <label className="flex flex-col gap-1 text-sm">
      {label}
      <TextInput name={name} type="date" aria-label={label} defaultValue={value} />
    </label>
  );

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
        {inventory > 0 ? (
          <CollectionToolbar
            className="mt-3"
            action={path}
            viewId="sources"
            scopeLabel="Sources by origin"
            scopes={uploaded > 0 && uploaded < inventory
              ? [scope('', 'All', inventory), scope('connected', 'Connected accounts', inventory - uploaded), scope('uploaded', 'Uploads', uploaded)]
              : undefined}
            search={{ name: 'q', value: query.q, label: 'Search sources', placeholder: 'Resource name' }}
            hidden={{ origin: query.origin || undefined, [IMPORTS_PAGE_PARAM]: importsPage > 1 ? String(importsPage) : undefined }}
            filterCount={active.filter((filter) => filter.key !== 'q').length}
            filters={
              <>
                {query.origin !== 'uploaded' && options.providers.length > 1 ? select('provider', 'Service', query.provider, 'Any service', options.providers) : null}
                {query.origin !== 'uploaded' && options.accounts.length > 1 ? select('account', 'Account', query.account, 'Any account', options.accounts) : null}
                {options.apps.length > 1 ? select('app', 'Application', query.app, 'Any application', options.apps) : null}
                {options.types.length > 1 ? select('type', 'Type', query.type, 'Any type', options.types) : null}
                {select('availability', 'Availability', query.availability, 'Any availability', options.availability)}
                {query.origin !== 'uploaded' ? select('health', 'Connection', query.health, 'Any connection state', options.health) : null}
                {select('sync', 'Synchronization', query.sync, 'Any synchronization', options.sync)}
                {day('seenFrom', 'First seen from', query.seenFrom)}
                {day('seenTo', 'First seen to', query.seenTo)}
                {day('syncedFrom', 'Last synced from', query.syncedFrom)}
                {day('syncedTo', 'Last synced to', query.syncedTo)}
              </>
            }
            sort={
              <SelectField
                name="sort"
                aria-label="Sort sources"
                defaultValue={query.sort}
                className="w-full md:w-56"
                options={(Object.keys(SOURCE_SORTS) as SourceSort[]).map((key) => ({ value: key, label: SOURCE_SORTS[key].label }))}
              />
            }
            active={active}
            resetHref={filtered ? resetHref : undefined}
          />
        ) : null}

        {filtered ? (
          <p role="status" className="mt-3 text-sm text-muted">
            <span className="font-medium tabular-nums text-foreground">{NUMBER.format(resources.total)}</span> of {NUMBER.format(inventory)}{' '}
            {inventory === 1 ? 'source matches' : 'sources match'}
          </p>
        ) : null}

        <div className="mt-3">
          <SourcesTable
            organizationId={organizationId}
            rows={resources.rows}
            timeZone={timeZone}
            accountNames={accounts}
            parents={parents}
            view={viewQueryString(query)}
            mayImport={mayImport}
            sort={{ current: query.sort, hrefFor: (sort) => sourcesHref(path, search, query, { sort }) }}
            empty={inventory === 0
              ? 'No sources yet. Connect an account in Settings or import a file to add one.'
              : 'No sources match this view.'}
          />
        </div>
        <Pager
          className="mt-3"
          label="Sources pages"
          page={resources.page}
          pageSize={resources.pageSize}
          total={resources.total}
          hrefFor={(page) => sourcesHref(path, search, query, { page })}
        />
      </Card>

      <Card as="section" id="imports" aria-labelledby="imports-heading" className="scroll-mt-4">
        <SectionHeading id="imports-heading">Imports</SectionHeading>
        <div className="mt-2">
          <ImportRunsTable organizationId={organizationId} runs={runs.rows} sources={runSources} accountNames={accounts} providers={providers} timeZone={timeZone} />
        </div>
        <Pager
          className="mt-3"
          label="Import pages"
          page={runs.page}
          pageSize={runs.pageSize}
          total={runs.total}
          hrefFor={(page) => pageHref(path, search, page, { param: IMPORTS_PAGE_PARAM, hash: 'imports' })}
        />
      </Card>
    </AppPage>
  );
}
