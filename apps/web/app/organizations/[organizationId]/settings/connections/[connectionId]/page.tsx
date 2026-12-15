import { notFound, redirect } from 'next/navigation';
import { ButtonLink } from '@/components/controls/button';
import { ConnectionDetail } from '@/features/integrations/connections/connection-detail';
import { ConnectionFeedback } from '@/features/integrations/connections/connection-feedback';
import { readResourceQuery, resourceFilters, resourceView } from '@/features/integrations/connections/connection-presentation';
import { ConnectionStatusBadge } from '@/features/integrations/connections/connection-status';
import { CheckConnectionForm, DisconnectForm } from '@/features/integrations/connections/connection-controls';
import { getConnection } from '@/lib/domain/integrations/connections';
import { connectorLogoUrl, getConnector, isConnectable, usesSignIn } from '@/lib/domain/integrations/connectors';
import { listParentNames, listResourcePage, listResources, listResourceTypeCounts, type ResourcePage } from '@/lib/domain/integrations/resources';
import { pageHref } from '@/lib/route/pagination';
import { requireOrganization } from '@/lib/route/organization';
import { loadConnectorReadiness } from '@/lib/domain/integrations/readiness';
import { sourceControlReader, type SourceRepository } from '@/lib/adapters/source-control';
import { listGrantedResourceIds } from '@/lib/domain/integrations/assistant-grants';
import { SettingsPageFrame } from '@/features/settings/settings-page-frame';
import { PageHeader } from '@/components/headers/page-header';
import { settingsScopeHref } from '@/lib/route/settings';
import { ConnectionCapabilities } from '@/features/integrations/connections/connection-capabilities';
import { listActiveGrants, listGrantableAgents, listNativeCapabilities } from '@/lib/domain/integrations/tool-access';
import { LibraryReads } from '@/features/integrations/connections/library-controls';
import { importedApplications } from '@/lib/domain/integrations/app-library';

export const dynamic = 'force-dynamic';

export default async function ConnectionDetailPage({
  params,
  searchParams,
}: PageProps<'/organizations/[organizationId]/settings/connections/[connectionId]'>) {
  const { organizationId, connectionId } = await params;
  const search = await searchParams;
  // Announced once by `ConnectionFeedback`, which then removes it from the address.
  const justConnected = search.connected === '1';
  // Signed in, but listing failed when it was made; kept until a check lists it again.
  const listingFailedOnConnect = search.discovery === 'failed';
  const { db, organization } = await requireOrganization(organizationId);

  const connection = await getConnection(db, { organizationId, connectionId });
  if (!connection) notFound();

  const query = readResourceQuery(search);
  // Counted in the database over the whole connection: every type, and how many match the search.
  const [resourceCounts, connector] = await Promise.all([
    listResourceTypeCounts(db, { organizationId, connectionId, search: query.q }),
    getConnector(db, connection.connectorKey),
  ]);
  const path = `/organizations/${organizationId}/settings/connections/${connectionId}`;
  // A source-control connection is shown as the repositories it reaches, never as generic resources.
  const reader = sourceControlReader(connection.connectorKey);
  // Filters before pages, both in the database; only the page shown is read, however large the inventory.
  const filters = resourceFilters(resourceCounts, query, connection.connectorKey, connector?.apps ?? []);
  const page: ResourcePage = reader
    ? { rows: [], total: 0, page: 1, pageSize: 1, pageCount: 1 }
    : await listResourcePage(db, { organizationId, connectionId, resourceTypes: filters.resourceTypes, search: query.q, page: query.page, order: 'status', pastEnd: 'report' });
  // A page past the end (an old link, a shrunk inventory) is sent to the last page, replacing the address
  // rather than adding to history; everything else in the address is kept. The last page always exists, so this cannot loop.
  if (page.page !== query.page) redirect(pageHref(path, search, page.page, { hash: 'resources' }));
  const parents = await listParentNames(db, { organizationId, rows: page.rows });
  const view = resourceView(filters, page, parents);
  const granted = await listGrantedResourceIds(db, { organizationId, resourceIds: view.rows.map((r) => r.id) });
  const mayManage = organization.capabilities.includes('integration.manage');
  const name = connector?.name ?? connection.connectorKey;
  // Reconnect is offered only where this deployment could honour it.
  const readiness = connector ? await loadConnectorReadiness(db, [connector.key]) : new Map();
  // Every active repository, read in one request (the API's row limit bounds it; repositories are not paged yet).
  const repositories: SourceRepository[] | null = reader
    ? (await listResources(db, { organizationId, connectionId, status: 'active', resourceTypes: reader.resourceTypes }))
        .filter((resource) => resource.connectionId !== null)
        .map((resource) =>
          reader.toRepository({
            id: resource.id,
            connectionId: connectionId,
            displayName: resource.displayName,
            metadata: resource.metadata,
          }),
        )
        .filter((repository): repository is SourceRepository => repository !== null)
    : null;
  const connectable = connector !== null && isConnectable(connector, readiness.get(connector.key));
  // What an agent could be given on this connection. Only an active sign-in connection that someone may
  // manage; the API is the authority on what a connector declares, and an unreachable one offers nothing.
  const offersCapabilities = mayManage && connection.status === 'active' && connector !== null && connector.connectionMethod === 'native';
  const [capabilities, agents, grants] = offersCapabilities
    ? await Promise.all([
        listNativeCapabilities(db, { connectorKey: connection.connectorKey }),
        listGrantableAgents(db, { organizationId }),
        listActiveGrants(db, { organizationId }),
      ])
    : [[], [], []];
  // Only the types an agent capability acts on: the resources it can be limited to, and the names of ones already granted.
  const capabilityTypes = [...new Set(capabilities.flatMap((capability) => (capability.resourceType ? [capability.resourceType] : [])))];
  const capabilityResources = capabilityTypes.length ? await listResources(db, { organizationId, connectionId, resourceTypes: capabilityTypes }) : [];
  const needsReconnect = connector !== null && connector.authMethod !== 'none' && connectable && connection.status !== 'active';

  return (
    <SettingsPageFrame width="fluid">
      <ConnectionFeedback connectedName={justConnected ? name : null}>
      {/* A connection has no business noun for the resolver to fall back on, so its trail is written here, matching Settings (A6). */}
      <PageHeader
        title={name}
        recordTitle
        crumbs={[{ label: 'Settings' }, { label: 'Connections', href: settingsScopeHref('connections', organizationId) }]}
        meta={<ConnectionStatusBadge status={connection.status} />}
        actions={
          <>
            {mayManage && connection.status !== 'disconnected' && connector !== null && usesSignIn(connector) ? (
              <CheckConnectionForm
                organizationId={organizationId}
                connectionId={connectionId}
                label={repositories ? 'Refresh repositories' : 'Check connection'}
                checkedMessage={repositories ? 'Repositories refreshed.' : undefined}
              />
            ) : null}
            {mayManage && repositories && connectable && connection.status === 'active' ? (
              <ButtonLink
                href={`/organizations/${organizationId}/settings/connections/connect/${connection.connectorKey}?connection=${connectionId}`}
                tone="secondary"
                size="small"
              >
                Change repository access
              </ButtonLink>
            ) : null}
            {mayManage && needsReconnect ? (
              <ButtonLink
                href={connector?.authMethod==='api_key'?`/organizations/${organizationId}/settings/connections/apps/${importedApplications.find(a=>a.connector_key===connection.connectorKey)?.key}?connection=${connectionId}`:`/organizations/${organizationId}/settings/connections/connect/${connection.connectorKey}?connection=${connectionId}`}
                tone="primary"
                size="small"
              >
                Reconnect
              </ButtonLink>
            ) : null}
            {mayManage && connection.status !== 'disconnected' ? (
              <DisconnectForm organizationId={organizationId} connectionId={connectionId} />
            ) : null}
          </>
        }
      />
      <ConnectionDetail
        organizationId={organizationId}
        connectionId={connectionId}
        connection={connection}
        connector={connector}
        logoUrl={connector?.iconRef ? connectorLogoUrl(db, connector.iconRef) : null}
        timezone={organization.timezone}
        path={path}
        resourceCounts={resourceCounts}
        view={view}
        grantedResourceIds={granted}
        repositories={repositories}
        mayManage={mayManage}
        listingFailedOnConnect={listingFailedOnConnect}
      />
      {offersCapabilities ? (
        <ConnectionCapabilities
          organizationId={organizationId}
          connectionId={connectionId}
          capabilities={capabilities}
          grants={grants.filter((grant) => grant.connectionId === connectionId)}
          agents={agents}
          resources={capabilityResources}
        />
      ) : null}
      {mayManage && connection.status==='active' ? <LibraryReads organizationId={organizationId} connectionId={connectionId}
        applications={importedApplications.filter(a=>a.connector_key===connection.connectorKey)}/> : null}
      </ConnectionFeedback>
    </SettingsPageFrame>
  );
}
