import { notFound } from 'next/navigation';
import { ButtonLink } from '@/components/controls/button';
import { ConnectionDetail } from '@/features/integrations/connections/connection-detail';
import { ConnectionFeedback } from '@/features/integrations/connections/connection-feedback';
import { readResourceQuery, resourceView } from '@/features/integrations/connections/connection-presentation';
import { ConnectionStatusBadge } from '@/features/integrations/connections/connection-status';
import { CheckConnectionForm, DisconnectForm } from '@/features/integrations/connections/connection-controls';
import { getConnection } from '@/lib/domain/integrations/connections';
import { connectorLogoUrl, getConnector, isConnectable, usesSignIn } from '@/lib/domain/integrations/connectors';
import { listResources } from '@/lib/domain/integrations/resources';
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

  const [resources, connector] = await Promise.all([
    listResources(db, { organizationId, connectionId }),
    getConnector(db, connection.connectorKey),
  ]);
  const path = `/organizations/${organizationId}/settings/connections/${connectionId}`;
  // Filters before pages; only the page shown is asked about, however large the inventory.
  const view = resourceView(resources, readResourceQuery(search), connection.connectorKey, connector?.apps ?? []);
  const granted = await listGrantedResourceIds(db, { organizationId, resourceIds: view.rows.map((r) => r.id) });
  const mayManage = organization.capabilities.includes('integration.manage');
  const name = connector?.name ?? connection.connectorKey;
  // Reconnect is offered only where this deployment could honour it.
  const readiness = connector ? await loadConnectorReadiness(db, [connector.key]) : new Map();
  // A source-control connection is shown as the repositories it reaches, never as generic resources.
  const reader = sourceControlReader(connection.connectorKey);
  const repositories: SourceRepository[] | null = reader
    ? resources
        .filter((resource) => resource.connectionId !== null && reader.resourceTypes.includes(resource.resourceType) && resource.status === 'active')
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
        resources={resources}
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
          resources={resources}
        />
      ) : null}
      {mayManage && connection.status==='active' ? <LibraryReads organizationId={organizationId} connectionId={connectionId}
        applications={importedApplications.filter(a=>a.connector_key===connection.connectorKey)}/> : null}
      </ConnectionFeedback>
    </SettingsPageFrame>
  );
}
