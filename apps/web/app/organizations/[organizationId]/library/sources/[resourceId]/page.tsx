import { Button, ButtonLink } from '@/components/controls/button';
import { listMappings } from '@/lib/domain/integrations/mappings';
import { listImportRuns } from '@/lib/domain/integrations/import-runs';
import { libraryNewImportHref, libraryImportHref } from '@/lib/route/library';
import { reviewCrmSyncAction, disableCrmSyncAction } from '@/features/integrations/imports/actions';
import {notFound} from 'next/navigation';
import {CollectionHeader} from '@/components/patterns/collection-header';
import {librarySourcesHref} from '@/lib/route/library';
import {readPageParam} from '@/lib/route/pagination';
import { LibraryNav } from '@/features/library/library-nav';
import {requireOrganization} from '@/lib/route/organization';
import {getResource,getResourceSync,listResourceRecords} from '@/lib/domain/integrations/resources';
import {SourceRecordPreview} from '@/features/integrations/sources/record-preview';
import {ResourceSyncControl} from '@/features/integrations/sources/resource-sync-control';
import { Card } from '@/components/surfaces/card';
import { SectionHeading } from '@/components/surfaces/section';
import { CalendarSyncSettings } from '@/features/integrations/sources/calendar-sync-settings';
import { ACCESS_ROLE_LABELS, CALENDAR_MODE_LABELS, CONFLICT_POLICY_LABELS, getConnectedCalendar } from '@/lib/domain/calendar/connected-calendars';

export default async function SourcePage({params,searchParams}:{params:Promise<{organizationId:string;resourceId:string}>;searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const {organizationId,resourceId}=await params;
  // The Sources page this was opened from, so the breadcrumb returns to it.
  const fromPage=readPageParam((await searchParams).page);
  const {db,organization}=await requireOrganization(organizationId);
  // Read by its own id, so a resource is reachable however large the inventory.
  const resource=await getResource(db,{organizationId,resourceId});
  if(!resource)notFound();
  const [sync,records]=await Promise.all([getResourceSync(db,organizationId,resourceId),listResourceRecords(db,organizationId,resourceId)]);
  const [mappings, runs, removed] = await Promise.all([listMappings(db,{organizationId,resourceId}), listImportRuns(db,{organizationId,resourceId}), db.from('integration_resource_records').select('external_id',{count:'exact',head:true}).eq('organization_id',organizationId).eq('resource_id',resourceId).eq('deleted',true)]);
  const connection = resource.connectionId ? await db.from('integration_connections').select('status').eq('organization_id',organizationId).eq('id',resource.connectionId).maybeSingle() : null;
  const connectionStatus = connection?.data?.status ?? (resource.connectionId ? 'unavailable' : 'snapshot');
  const mayImport = organization.capabilities.includes('integration.manage');
  const calendar = resource.resourceType === 'google_calendar' && organization.capabilities.includes('calendar.read')
    ? await getConnectedCalendar(db, organizationId, resourceId) : null;
  const mayConfigureCalendar = organization.capabilities.includes('integration.manage') && organization.capabilities.includes('calendar.configure');
  const supported=['google_calendar','google_drive_folder','google_drive','google_sheet','microsoft_calendar','microsoft_drive_folder','microsoft_drive','microsoft_workbook'].includes(resource.resourceType);
  return <>
    <CollectionHeader title={resource.displayName} crumbs={[{label:'Sources',href:librarySourcesHref(organizationId,fromPage)}]} meta={`${resource.resourceType.replaceAll('_',' ')} · ${resource.status.replaceAll('_',' ')} · Connection: ${connectionStatus}`}/>
    <LibraryNav organizationId={organizationId} active="sources" />
    <Card as="section"><SectionHeading>Sync</SectionHeading>
      <p className="mt-1 text-sm">{sync?`${sync.enabled?'On':'Off'} · ${({idle:'Up to date',pending:'Waiting to sync',running:'Syncing',error:'Last sync failed'} as Record<string,string>)[sync.state] ?? 'Unknown'}`:'Not enabled'}</p>
      {sync?.last_success_at?<p className="text-sm text-muted">Last completed: {new Date(sync.last_success_at).toISOString()}</p>:null}
      {sync?.last_error?<p role="alert" className="mt-2 text-sm">{sync.last_error}</p>:null}
      {supported&&resource.status==='active'&&organization.capabilities.includes('integration.manage')&&(!['google_calendar','microsoft_calendar'].includes(resource.resourceType)||organization.capabilities.includes('calendar.configure'))?<ResourceSyncControl organizationId={organizationId} resourceId={resourceId} type={resource.resourceType} parameters={(sync?.parameters??{}) as Record<string,unknown>} enabled={sync?.enabled??false}/>:null}
    </Card>
    {calendar ? <Card as="section" aria-labelledby="calendar-heading"><SectionHeading id="calendar-heading">Calendar</SectionHeading>
      <p className="mt-1 text-sm">{[calendar.accessRole ? ACCESS_ROLE_LABELS[calendar.accessRole] ?? calendar.accessRole : 'Access not checked yet', calendar.timeZone].filter(Boolean).join(' · ')}</p>
      {mayConfigureCalendar && resource.status === 'active'
        ? <CalendarSyncSettings organizationId={organizationId} resourceId={resourceId} mode={calendar.mode} conflictPolicy={calendar.conflictPolicy} workspace={calendar.workspace}/>
        : <p className="mt-1 text-sm">{CALENDAR_MODE_LABELS[calendar.mode]}{calendar.mode === 'two_way' ? ` · ${CONFLICT_POLICY_LABELS[calendar.conflictPolicy]}` : ''}</p>}
    </Card> : null}
    {mayImport && ['file_upload','google_sheet','microsoft_workbook'].includes(resource.resourceType) ? <Card as="section" className="space-y-3">
      <SectionHeading>CRM Contacts</SectionHeading><ButtonLink tone="secondary" href={libraryNewImportHref(organizationId, resourceId)}>Import into CRM</ButtonLink>
      {removed.count ? <p role="status" className="text-sm">{removed.count} source rows removed. CRM contacts and their history are kept.</p> : null}
      {mappings.filter(mapping => mapping.syncMode === 'sync').map(mapping => {
        const run = runs.find(run => run.mappingId === mapping.id);
        const lastSuccess = runs.find(run => run.mappingId === mapping.id && run.status === 'completed');
        const confirmed = runs.some(run => run.mappingId === mapping.id && ['completed','completed_with_errors'].includes(run.status));
        return <Card key={mapping.id} className="space-y-2 p-3 gap-0">
          <p className="text-sm">Saved CRM synchronization / {run?.status.replaceAll('_',' ') ?? 'Awaiting initial review'}</p>
          <p className="text-sm text-muted">Last successful CRM import: {lastSuccess?.finishedAt ? new Date(lastSuccess.finishedAt).toISOString() : 'Not completed yet'}</p>
          {run ? <ButtonLink tone="text" href={libraryImportHref(organizationId,run.id)}>Review latest run{run.finishedAt ? ` / ${new Date(run.finishedAt).toISOString()}` : ''}</ButtonLink> : null}
          {confirmed && run?.status !== 'pending' && run?.status !== 'running' ? <form action={reviewCrmSyncAction}>
            <input type="hidden" name="organizationId" value={organizationId}/><input type="hidden" name="resourceId" value={resourceId}/><input type="hidden" name="mappingId" value={mapping.id}/>
            <Button type="submit" tone="secondary" disabled={connectionStatus !== 'active' || !sync?.enabled}>Sync now to CRM</Button>
            <p className="mt-1 text-xs text-muted">Sync now refreshes the worksheet and opens a review before applying CRM updates.</p>
          </form> : <p className="text-sm">Confirm the pending import before synchronizing again.</p>}
          <form action={disableCrmSyncAction}><input type="hidden" name="organizationId" value={organizationId}/><input type="hidden" name="resourceId" value={resourceId}/><input type="hidden" name="mappingId" value={mapping.id}/><Button type="submit" tone="text">Stop CRM synchronization</Button></form>
        </Card>;
      })}
    </Card> : null}
    {/* ui-copy-allow: factual bound on the records listed, not a description */}
    <Card as="section"><SectionHeading>Synchronized records</SectionHeading><p className="text-sm text-muted">Showing up to 100 records you have permission to read.</p>
      {records.length?<ul className="mt-3 divide-y divide-border">{records.map(record=><li key={record.external_id} className="py-1"><SourceRecordPreview record={record}/></li>)}</ul>:<p className="mt-3 text-sm text-muted">No synchronized records are available.</p>}
    </Card>
  </>;
}
