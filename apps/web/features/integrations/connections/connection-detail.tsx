import Link from 'next/link';
import { Hint } from '@/components/controls/inputs';
import { SelectField } from '@/components/controls/select-field';
import { Badge, DefinitionList, Detail } from '@/components/display/data';
import { DataTable } from '@/components/display/table';
import { CollectionToolbar, type ActiveFilter } from '@/components/patterns/collection-toolbar';
import { CardSection, Disclosure } from '@/components/surfaces/card';
import { DividedList } from '@/components/surfaces/section';
import { ImplementationStateBadge } from '@/features/catalogue/implementation-state';
import type { SourceRepository } from '@/lib/adapters/source-control';
import type { IntegrationConnection } from '@/lib/domain/integrations/connections';
import type { Connector } from '@/lib/domain/integrations/connectors';
import type { ResourceTypeCount } from '@/lib/domain/integrations/resources';
import { librarySourceHref } from '@/lib/route/library';
import { Pager } from '@/components/patterns/pager';
import { ConnectorAppIcon } from '../catalogue/connector-app-icons';
import { ConnectorIcon } from '../catalogue/connector-icon';
import { AssistantAccessForm } from './connection-controls';
import { ConnectionAlerts } from './connection-feedback';
import {
  accessGroups,
  resourceApp,
  resourceHref,
  resourceTypeLabel,
  type ResourceView,
} from './connection-presentation';
import { AVAILABILITY } from '../resources/resource-presentation';
import { StatusBadge } from '../resources/resource-display';

/**
 * One connection's content: who it signed in as and when, what the account granted and what
 * discovery found, grouped by application, then its Resources — the same "route loads, feature
 * presents" split Locations and Assets already use. The route keeps `PageHeader` itself
 * (`workspace-shell.test.ts`'s one-page-identity rule); this owns only the body below it.
 * Authorizing a connection never grants the assistant access to a Resource by itself; that stays a
 * per-Resource switch (`AssistantAccessForm`). Synchronization is set on each Resource's Library
 * source page, never here.
 */
export function ConnectionDetail({
  organizationId,
  connectionId,
  connection,
  connector,
  logoUrl,
  timezone,
  path,
  resourceCounts,
  view,
  grantedResourceIds,
  repositories,
  mayManage,
  listingFailedOnConnect,
}: {
  organizationId: string;
  connectionId: string;
  connection: IntegrationConnection;
  connector: Connector | null;
  logoUrl: string | null;
  /** The organization's time zone, for every date shown. */
  timezone: string;
  /** This page's own path, for the inventory's filters and pages. */
  path: string;
  /** How many resources of each type discovery found on this connection, counted over the whole inventory before any filter. */
  resourceCounts: ResourceTypeCount[];
  view: ResourceView;
  /** Granted ids among the rows shown. */
  grantedResourceIds: Set<string>;
  /** Set only for a source-control connection: what it reaches, as repositories rather than generic resources. */
  repositories: SourceRepository[] | null;
  mayManage: boolean;
  listingFailedOnConnect: boolean;
}) {
  const name = connector?.name ?? connection.connectorKey;
  const when = (iso: string) => (
    <time dateTime={iso}>{new Intl.DateTimeFormat('en-CA', { timeZone: timezone || undefined, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))}</time>
  );
  const groups = accessGroups({
    connectorKey: connection.connectorKey,
    connectorName: name,
    scopes: connection.scopes,
    resourceCounts: repositories ? [] : resourceCounts,
    catalogue: connector?.apps ?? [],
  });

  return (
    <>
      <ConnectionAlerts
        needsAttention={connection.status === 'needs_attention' || connection.lastError !== null}
        lastError={connection.lastError}
        listingFailedOnConnect={listingFailedOnConnect}
      />

      <CardSection title="Overview">
        <DefinitionList className="mt-3">
          <Detail label="Account">
            <span className="flex min-w-0 items-center gap-2">
              {connector ? <ConnectorIcon connector={connector} logoUrl={logoUrl} variant="symbol" size="small" /> : null}
              <span className="min-w-0 break-words font-medium">{connection.accountLabel ?? name}</span>
            </span>
          </Detail>
          <Detail label="Connected">{when(connection.createdAt)}</Detail>
          <Detail label="Last verified">{connection.lastVerifiedAt ? when(connection.lastVerifiedAt) : 'Not yet'}</Detail>
        </DefinitionList>
      </CardSection>

      {groups.length > 0 || connection.scopes.length > 0 ? (
        <CardSection title="Access">
          {groups.length > 0 ? (
            <DividedList className="mt-2">
              {groups.map((group) => (
                <li key={group.appKey ?? 'account'} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="mt-0.5 shrink-0">
                      {group.appKey ? (
                        <ConnectorAppIcon connectorKey={connection.connectorKey} appKey={group.appKey} label={group.name} size="small" />
                      ) : connector ? (
                        <ConnectorIcon connector={connector} logoUrl={logoUrl} variant="symbol" size="small" />
                      ) : null}
                    </span>
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 font-medium">
                        {group.name}
                        {group.support ? <ImplementationStateBadge state={group.support} /> : null}
                      </p>
                      {group.permissions.length > 0 ? (
                        <ul aria-label={`Permissions for ${group.name}`} className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
                          {group.permissions.map((permission) => <li key={permission}>{permission}</li>)}
                        </ul>
                      ) : (
                        <p className="mt-1 text-sm text-muted">No permission granted</p>
                      )}
                    </div>
                  </div>
                  {group.resources > 0 ? (
                    <Link
                      href={resourceHref(path, { app: group.appKey ?? undefined })}
                      className="shrink-0 text-sm tabular-nums underline-offset-4 hover:underline sm:pt-0.5"
                    >
                      {group.resources} {group.resources === 1 ? 'resource' : 'resources'}
                      <span className="sr-only"> in {group.name}</span>
                    </Link>
                  ) : null}
                </li>
              ))}
            </DividedList>
          ) : null}
          {connection.scopes.length > 0 ? (
            <Disclosure summary={<span className="text-sm">Technical scopes</span>} className="mt-3">
              <ul className="flex flex-col gap-1 font-mono text-xs break-all">
                {connection.scopes.map((scope) => <li key={scope}>{scope}</li>)}
              </ul>
            </Disclosure>
          ) : null}
        </CardSection>
      ) : null}

      {repositories ? (
        <RepositoriesSection repositories={repositories} connectionStatus={connection.status} />
      ) : (
        <ResourcesSection
          organizationId={organizationId}
          connectionId={connectionId}
          connectorKey={connection.connectorKey}
          path={path}
          inventory={resourceCounts.reduce((sum, count) => sum + count.total, 0)}
          view={view}
          grantedResourceIds={grantedResourceIds}
          mayManage={mayManage}
        />
      )}
    </>
  );
}

/** Counts read the same way the page controls write them (1,153). */
const NUMBER = new Intl.NumberFormat('en');

/**
 * Everything discovery found, searchable and filtered by application and type, then paged — each
 * step in the database, so counts and pages cover the whole inventory, not a capped list. The
 * address is the one view model: the toolbar is a GET form and every scope, chip and page is a
 * link, so a filtered view survives a refresh and can be shared. Each name opens the resource's
 * Library source page, where its synchronization is set.
 */
function ResourcesSection({
  organizationId,
  connectionId,
  connectorKey,
  path,
  inventory,
  view,
  grantedResourceIds,
  mayManage,
}: {
  organizationId: string;
  connectionId: string;
  connectorKey: string;
  path: string;
  inventory: number;
  view: ResourceView;
  grantedResourceIds: Set<string>;
  mayManage: boolean;
}) {
  const { applied, total } = view;
  const filtered = Boolean(applied.q || applied.app || applied.type);
  const active: ActiveFilter[] = [
    ...(applied.q ? [{ key: 'q', label: `Search: ${applied.q}`, removeHref: resourceHref(path, { app: applied.app, type: applied.type }) }] : []),
    ...(applied.type
      ? [{ key: 'type', label: `Type: ${resourceTypeLabel(applied.type)}`, removeHref: resourceHref(path, { q: applied.q, app: applied.app }) }]
      : []),
  ];
  const count = (value: number) => <span className="tabular-nums text-muted">{NUMBER.format(value)}</span>;

  return (
    <CardSection id="resources" title="Resources" className="scroll-mt-4">
      {inventory > 0 ? (
        <CollectionToolbar
          className="mt-3"
          action={`${path}#resources`}
          viewId="connection-resources"
          scopeLabel="Applications"
          scopes={
            view.apps.length > 0
              ? [
                  { key: 'all', label: <span className="inline-flex items-center gap-2 whitespace-nowrap">All {count(view.apps.reduce((sum, app) => sum + app.count, 0))}</span>, href: resourceHref(path, { q: applied.q }), current: !applied.app },
                  ...view.apps.map((app) => ({
                    key: app.key,
                    label: (
                      <span className="inline-flex items-center gap-2 whitespace-nowrap">
                        <ConnectorAppIcon connectorKey={connectorKey} appKey={app.key} label={app.label} size="small" />
                        {app.label} {count(app.count)}
                      </span>
                    ),
                    href: resourceHref(path, { q: applied.q, app: app.key }),
                    current: applied.app === app.key,
                  })),
                ]
              : undefined
          }
          search={{ name: 'q', value: applied.q, label: 'Search resources', placeholder: 'Resource name' }}
          hidden={{ app: applied.app || undefined }}
          filters={
            view.types.length > 0 ? (
              <label className="flex flex-col gap-1 text-sm">
                Type
                <SelectField
                  name="type"
                  aria-label="Filter by type"
                  defaultValue={applied.type}
                  options={[{ value: '', label: 'Any type' }, ...view.types.map((type) => ({ value: type.key, label: `${type.label} (${type.count})` }))]}
                />
              </label>
            ) : undefined
          }
          filterCount={applied.type ? 1 : 0}
          active={active}
          resetHref={filtered ? resourceHref(path, {}) : undefined}
        />
      ) : null}

      {/* The pager says which rows show out of how many; only a filtered view adds how many the whole connection holds. */}
      {inventory > 0 && filtered ? (
        <p role="status" className="mt-3 text-sm text-muted">
          <span className="font-medium tabular-nums text-foreground">{NUMBER.format(total)}</span> of {NUMBER.format(inventory)}{' '}
          {inventory === 1 ? 'resource matches' : 'resources match'}
        </p>
      ) : null}

      <div className="mt-2">
        <DataTable
          rows={view.rows}
          rowKey={(resource) => resource.id}
          empty={inventory === 0 ? 'No resources found on this account.' : 'No resources match this view.'}
          columns={[
            {
              key: 'name',
              header: 'Resource',
              emphasis: 'primary',
              cell: (resource) => {
                const parent = view.parentName(resource);
                return (
                  <span className="block min-w-0">
                    <Link href={librarySourceHref(organizationId, resource.id)} className="break-words underline-offset-4 hover:underline">
                      {resource.displayName}
                    </Link>
                    {parent ? <span className="block break-words text-xs font-normal text-muted">in {parent}</span> : null}
                  </span>
                );
              },
            },
            {
              key: 'type',
              header: 'Type',
              cell: (resource) => {
                const app = resourceApp(resource.resourceType);
                return (
                  <span className="inline-flex items-center gap-2 whitespace-nowrap">
                    {app ? <ConnectorAppIcon connectorKey={connectorKey} appKey={app} label={resourceTypeLabel(resource.resourceType)} size="small" /> : null}
                    {resourceTypeLabel(resource.resourceType)}
                  </span>
                );
              },
            },
            {
              key: 'status',
              header: 'Status',
              // Its connection's health included, so nothing on a disconnected account reads as available.
              cell: (resource) => <StatusBadge status={AVAILABILITY[resource.availability]} />,
            },
            {
              key: 'assistant',
              header: 'Assistant',
              cell: (resource) =>
                mayManage ? (
                  <AssistantAccessForm
                    organizationId={organizationId}
                    connectionId={connectionId}
                    resourceId={resource.id}
                    resourceName={resource.displayName}
                    allowed={grantedResourceIds.has(resource.id)}
                  />
                ) : grantedResourceIds.has(resource.id) ? (
                  'May read'
                ) : (
                  'No access'
                ),
            },
          ]}
        />
      </div>

      <Pager
        className="mt-3"
        label="Resource pages"
        page={applied.page}
        pageSize={view.pageSize}
        total={total}
        hrefFor={(page) => resourceHref(path, { ...applied, page })}
      />

      {inventory > 0 ? (
        <Hint className="mt-2">Connecting does not let the assistant read any of it — turn that on for each resource.</Hint>
      ) : null}
    </CardSection>
  );
}

/**
 * What a source-control connection reaches, in the words a person chose it with: repositories, and
 * only those. GildOps may read these and nothing else on the account; the way to change the set is
 * the vendor's own picker, reached by *Change repository access*. Archived and visibility are
 * facts the vendor reported, shown as they came.
 */
function RepositoriesSection({
  repositories,
  connectionStatus,
}: {
  repositories: SourceRepository[];
  connectionStatus: IntegrationConnection['status'];
}) {
  return (
    <CardSection title="Repositories">
      {connectionStatus === 'active' ? null : (
        <Hint role="status" className="mt-1">This connection is not active, so none of them is available to use until it is reconnected.</Hint>
      )}
      <div className="mt-3">
        <DataTable
          rows={repositories}
          rowKey={(repository) => repository.id}
          empty="No repository is shared with GildOps yet. Choose Change repository access to pick some."
          columns={[
            {
              key: 'name',
              header: 'Repository',
              emphasis: 'primary',
              cell: (repository) =>
                repository.url ? (
                  <a href={repository.url} target="_blank" rel="noreferrer" className="underline-offset-4 hover:underline">
                    {repository.fullName}
                  </a>
                ) : (
                  repository.fullName
                ),
            },
            { key: 'visibility', header: 'Visibility', cell: (repository) => <Badge>{repository.visibility}</Badge> },
            { key: 'branch', header: 'Default branch', cell: (repository) => repository.defaultBranch ?? '—' },
            {
              key: 'state',
              header: 'State',
              cell: (repository) => (repository.archived ? <Badge>archived</Badge> : <span className="text-muted">Active</span>),
            },
          ]}
        />
      </div>
    </CardSection>
  );
}
