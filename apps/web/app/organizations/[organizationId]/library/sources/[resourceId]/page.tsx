import { notFound } from 'next/navigation';
import { Button, ButtonLink } from '@/components/controls/button';
import { AppPage } from '@/components/layout/app-page';
import { CollectionHeader } from '@/components/patterns/collection-header';
import { Card } from '@/components/surfaces/card';
import { SectionHeading } from '@/components/surfaces/section';
import { reviewCrmSyncAction, disableCrmSyncAction } from '@/features/integrations/imports/actions';
import { IMPORT_STATUS } from '@/features/integrations/imports/import-runs-table';
import { StatusBadge, Timestamp } from '@/features/integrations/resources/resource-display';
import { AVAILABILITY, SYNC_FAILURE, SYNC_STATUS, accountNames, kindLabel } from '@/features/integrations/resources/resource-presentation';
import { CalendarSyncSettings } from '@/features/integrations/sources/calendar-sync-settings';
import { SourceRecordPreview } from '@/features/integrations/sources/record-preview';
import { ResourceSyncControl } from '@/features/integrations/sources/resource-sync-control';
import { SOURCE_PARAMS } from '@/features/integrations/sources/sources-query';
import { LibraryNav } from '@/features/library/library-nav';
import { ACCESS_ROLE_LABELS, CALENDAR_MODE_LABELS, CONFLICT_POLICY_LABELS, getConnectedCalendar } from '@/lib/domain/calendar/connected-calendars';
import { listConnections } from '@/lib/domain/integrations/connections';
import { listConnectorNames } from '@/lib/domain/integrations/connectors';
import { listImportRuns } from '@/lib/domain/integrations/import-runs';
import { listMappings } from '@/lib/domain/integrations/mappings';
import { getResourceSync, getSource, isSyncable, listResourceRecords, syncStatus } from '@/lib/domain/integrations/resources';
import { libraryImportHref, libraryNewImportHref, librarySourcesHref } from '@/lib/route/library';
import { requireOrganization } from '@/lib/route/organization';
import { settingsScopeHref } from '@/lib/route/settings';

/**
 * One source: what it is and where it came from, whether it can be used, its synchronization, what
 * was imported from it and the records it holds. The address carries the Sources view it was opened
 * from (search, filters, sort and page), so the breadcrumb returns to exactly that view.
 */
export default async function SourcePage({ params, searchParams }: { params: Promise<{ organizationId: string; resourceId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { organizationId, resourceId } = await params;
  const search = await searchParams;
  const back = new URLSearchParams();
  for (const key of SOURCE_PARAMS) {
    const value = search[key];
    if (typeof value === 'string' && value) back.set(key, value);
  }
  const { db, organization } = await requireOrganization(organizationId);
  const timeZone = organization.timezone;
  // Read by its own id, with its account and synchronization, so a source is reachable however large the inventory.
  const resource = await getSource(db, { organizationId, resourceId });
  if (!resource) notFound();
  const [sync, records, mappings, runs, removed, connections] = await Promise.all([
    getResourceSync(db, organizationId, resourceId),
    listResourceRecords(db, organizationId, resourceId),
    listMappings(db, { organizationId, resourceId }),
    listImportRuns(db, { organizationId, resourceId }),
    db.from('integration_resource_records').select('external_id', { count: 'exact', head: true }).eq('organization_id', organizationId).eq('resource_id', resourceId).eq('deleted', true),
    listConnections(db, { organizationId }),
  ]);
  const providers = await listConnectorNames(db, connections.map((connection) => connection.connectorKey));
  const account = resource.connectionId ? accountNames(connections, timeZone, providers).get(resource.connectionId) ?? 'Account not shown' : 'Uploaded to GildOps';
  const usable = resource.connectionId === null || resource.connectionStatus === 'active';
  const mayImport = organization.capabilities.includes('integration.manage');
  // A category and its fix, never the provider's own words (`syncFailure`).
  const failure = sync?.failure ? SYNC_FAILURE[sync.failure] : null;
  const calendar = resource.resourceType === 'google_calendar' && organization.capabilities.includes('calendar.read')
    ? await getConnectedCalendar(db, organizationId, resourceId) : null;
  const mayConfigureCalendar = organization.capabilities.includes('integration.manage') && organization.capabilities.includes('calendar.configure');
  const calendarType = ['google_calendar', 'microsoft_calendar'].includes(resource.resourceType);
  const mayControlSync = isSyncable(resource.resourceType) && resource.status === 'active' && mayImport && (!calendarType || organization.capabilities.includes('calendar.configure'));
  const status = syncStatus(resource);

  return (
    <AppPage>
      <CollectionHeader
        title={resource.displayName}
        crumbs={[{ label: 'Sources', href: librarySourcesHref(organizationId, back.toString()) }]}
        meta={
          <div className="flex flex-col gap-3">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>{kindLabel(resource.kindKey)}</span>
              <span aria-hidden>·</span>
              <span className="wrap-break-word">{account}</span>
              {resource.availability !== 'available' ? <StatusBadge status={AVAILABILITY[resource.availability]} /> : null}
            </p>
            <LibraryNav organizationId={organizationId} active="sources" />
          </div>
        }
      />

      <Card as="section" aria-labelledby="sync-heading">
        <SectionHeading id="sync-heading">Sync</SectionHeading>
        <p className="mt-1 text-sm">
          {status === 'not_applicable' ? SYNC_STATUS.not_applicable.label : status === 'failed' ? <StatusBadge status={SYNC_STATUS.failed} /> : SYNC_STATUS[status].label}
        </p>
        {status !== 'not_applicable' ? (
          <p className="text-sm text-muted">
            Last synced: {sync?.last_success_at ? <Timestamp value={sync.last_success_at} timeZone={timeZone} precision="minute" /> : 'Never'}
          </p>
        ) : null}
        {failure ? (
          <p role="alert" className="mt-2 text-sm">
            {failure.message}
            {failure.recovery === 'reconnect' && resource.connectionId && mayImport
              ? <> <ButtonLink tone="text" href={`${settingsScopeHref('connections', organizationId)}/${resource.connectionId}`}>Open the account</ButtonLink></>
              : null}
          </p>
        ) : null}
        {mayControlSync ? <ResourceSyncControl organizationId={organizationId} resourceId={resourceId} type={resource.resourceType} parameters={(sync?.parameters ?? {}) as Record<string, unknown>} enabled={sync?.enabled ?? false} /> : null}
      </Card>

      {calendar ? (
        <Card as="section" aria-labelledby="calendar-heading">
          <SectionHeading id="calendar-heading">Calendar</SectionHeading>
          <p className="mt-1 text-sm">{[calendar.accessRole ? ACCESS_ROLE_LABELS[calendar.accessRole] ?? calendar.accessRole : 'Access not checked yet', calendar.timeZone].filter(Boolean).join(' · ')}</p>
          {mayConfigureCalendar && resource.status === 'active'
            ? <CalendarSyncSettings organizationId={organizationId} resourceId={resourceId} mode={calendar.mode} conflictPolicy={calendar.conflictPolicy} workspace={calendar.workspace} />
            : <p className="mt-1 text-sm">{CALENDAR_MODE_LABELS[calendar.mode]}{calendar.mode === 'two_way' ? ` · ${CONFLICT_POLICY_LABELS[calendar.conflictPolicy]}` : ''}</p>}
        </Card>
      ) : null}

      {mayImport && ['file_upload', 'google_sheet', 'microsoft_workbook'].includes(resource.resourceType) ? (
        <Card as="section" aria-labelledby="crm-heading" className="space-y-3">
          <SectionHeading id="crm-heading">CRM Contacts</SectionHeading>
          <ButtonLink tone="secondary" href={libraryNewImportHref(organizationId, resourceId)}>Import into CRM</ButtonLink>
          {removed.count ? <p role="status" className="text-sm">{removed.count} source rows removed. CRM contacts and their history are kept.</p> : null}
          {mappings.filter((mapping) => mapping.syncMode === 'sync').map((mapping) => {
            const run = runs.find((candidate) => candidate.mappingId === mapping.id);
            const lastSuccess = runs.find((candidate) => candidate.mappingId === mapping.id && candidate.status === 'completed');
            const confirmed = runs.some((candidate) => candidate.mappingId === mapping.id && ['completed', 'completed_with_errors'].includes(candidate.status));
            return (
              <Card key={mapping.id} className="space-y-2 p-3 gap-0">
                <p className="flex flex-wrap items-center gap-2 text-sm">Saved CRM synchronization {run ? <StatusBadge status={IMPORT_STATUS[run.status]} /> : <span className="text-muted">Awaiting initial review</span>}</p>
                <p className="text-sm text-muted">Last successful CRM import: {lastSuccess?.finishedAt ? <Timestamp value={lastSuccess.finishedAt} timeZone={timeZone} precision="minute" /> : 'Not completed yet'}</p>
                {run ? <ButtonLink tone="text" href={libraryImportHref(organizationId, run.id)}>Review latest run</ButtonLink> : null}
                {confirmed && run?.status !== 'pending' && run?.status !== 'running' ? (
                  <form action={reviewCrmSyncAction}>
                    <input type="hidden" name="organizationId" value={organizationId} /><input type="hidden" name="resourceId" value={resourceId} /><input type="hidden" name="mappingId" value={mapping.id} />
                    <Button type="submit" tone="secondary" disabled={!usable || !sync?.enabled}>Sync now to CRM</Button>
                    <p className="mt-1 text-xs text-muted">Sync now refreshes the worksheet and opens a review before applying CRM updates.</p>
                  </form>
                ) : <p className="text-sm">Confirm the pending import before synchronizing again.</p>}
                <form action={disableCrmSyncAction}><input type="hidden" name="organizationId" value={organizationId} /><input type="hidden" name="resourceId" value={resourceId} /><input type="hidden" name="mappingId" value={mapping.id} /><Button type="submit" tone="text">Stop CRM synchronization</Button></form>
              </Card>
            );
          })}
        </Card>
      ) : null}

      <Card as="section" aria-labelledby="records-heading">
        <SectionHeading id="records-heading">Synchronized records</SectionHeading>
        {/* ui-copy-allow: factual bound on the records listed, not a description */}
        <p className="text-sm text-muted">Showing up to 100 records you have permission to read.</p>
        {records.length ? <ul className="mt-3 divide-y divide-border">{records.map((record) => <li key={record.external_id} className="py-1"><SourceRecordPreview record={record} /></li>)}</ul> : <p className="mt-3 text-sm text-muted">No synchronized records are available.</p>}
      </Card>
    </AppPage>
  );
}
