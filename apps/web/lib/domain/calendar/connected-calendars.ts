import type { Db } from '@/lib/db/types';
import { DomainError } from '@/lib/domain/errors';
import { requireActor } from '@/lib/domain/tenancy/actor';
import type { WorkspaceKey } from '@/lib/navigation/workspaces';
import type { Window } from '@/lib/domain/scheduling/window';

/**
 * Calendars a business connected and selected, and how GildOps treats each (ADR-065). The
 * selection itself stays Library Sources' (`integration_resources`); the mode and conflict policy
 * are `calendar_sync_settings`. Import only is the default for a calendar with no setting.
 */
export type CalendarMode = 'import' | 'publish' | 'two_way';
export type ConflictPolicy = 'flag' | 'origin' | 'latest';
export type ConnectedCalendar = {
  resourceId: string; name: string; mode: CalendarMode; conflictPolicy: ConflictPolicy; workspace: WorkspaceKey | null;
  accessRole: string | null; timeZone: string | null; syncEnabled: boolean;
};

export const CALENDAR_MODE_LABELS: Record<CalendarMode, string> = { import: 'Import only', publish: 'Publish only', two_way: 'Two-way' };
export const CONFLICT_POLICY_LABELS: Record<ConflictPolicy, string> = {
  flag: 'Ask a person', origin: 'Where the event was created wins', latest: 'Latest change wins',
};
/** Google's words for the connected account's access, as people say them. */
export const ACCESS_ROLE_LABELS: Record<string, string> = {
  owner: 'Owner', writer: 'Can change events', reader: 'Can see event details', freeBusyReader: 'Can see free and busy only',
};

function failure(message: string): never { throw new DomainError(message, 'calendar.connected_failed'); }

export async function listConnectedCalendars(db: Db, organizationId: string): Promise<ConnectedCalendar[]> {
  const [resources, settings, syncs] = await Promise.all([
    db.from('integration_resources').select('id,display_name,metadata,status').eq('organization_id', organizationId)
      .eq('resource_type', 'google_calendar').eq('status', 'active').order('display_name'),
    db.from('calendar_sync_settings').select('resource_id,mode,conflict_policy,workspace').eq('organization_id', organizationId),
    db.from('integration_resource_syncs').select('resource_id,enabled').eq('organization_id', organizationId),
  ]);
  if (resources.error || settings.error || syncs.error) failure('Connected calendars could not be loaded.');
  const setting = new Map((settings.data ?? []).map(row => [row.resource_id, row]));
  const enabled = new Map((syncs.data ?? []).map(row => [row.resource_id, row.enabled]));
  return (resources.data ?? []).map(row => {
    const s = setting.get(row.id);
    const metadata = (row.metadata ?? {}) as { access_role?: string; time_zone?: string };
    return {
      resourceId: row.id, name: row.display_name, mode: (s?.mode ?? 'import') as CalendarMode,
      conflictPolicy: (s?.conflict_policy ?? 'flag') as ConflictPolicy, workspace: (s?.workspace ?? null) as WorkspaceKey | null,
      accessRole: metadata.access_role ?? null, timeZone: metadata.time_zone ?? null, syncEnabled: enabled.get(row.id) ?? false,
    };
  });
}

export async function configureCalendarSync(db: Db, input: {
  resourceId: string; mode: CalendarMode; conflictPolicy: ConflictPolicy; workspace: WorkspaceKey | null;
}) {
  await requireActor(db);
  const { error } = await db.rpc('configure_calendar_sync', {
    p_resource_id: input.resourceId, p_mode: input.mode, p_conflict_policy: input.conflictPolicy, p_workspace: input.workspace as string,
  });
  if (error) {
    if ((error.code === '22023' || error.code === '55000') && error.message) failure(error.message);
    failure('This calendar setting could not be saved. Check your access and try again.');
  }
}

/** An event read in place from an import-only calendar; GildOps holds no record of its own for it. */
export type ExternalCalendarEvent = {
  resourceId: string; calendarName: string; externalId: string; title: string; startsAt: string; endsAt: string; allDay: boolean;
};

export async function listExternalCalendarEvents(db: Db, input: { organizationId: string; within: Window }) {
  const { data, error } = await db.rpc('list_calendar_external_events', {
    p_organization_id: input.organizationId, p_from: input.within.startsAt, p_before: input.within.endsAt,
  });
  if (error) failure('Connected calendars could not be read.');
  const rows = data ?? [];
  return {
    events: rows.filter(row => !row.recurring && row.starts_at).map(row => ({
      resourceId: row.resource_id, calendarName: row.calendar_name, externalId: row.external_id, title: row.title,
      startsAt: row.starts_at, endsAt: row.ends_at ?? row.starts_at, allDay: row.all_day,
    }) satisfies ExternalCalendarEvent),
    /** Recurring series are not expanded yet, so they are counted rather than shown at one wrong time. */
    recurringSeries: rows.filter(row => row.recurring).length,
  };
}
