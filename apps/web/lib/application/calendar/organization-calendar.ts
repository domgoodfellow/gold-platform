import { listCalendarEvents, type CalendarEvent } from '@/lib/domain/calendar/events';
import type { WorkspaceKey } from '@/lib/navigation/workspaces';
import type { Db } from '@/lib/db/types';
import { getOrganization } from '@/lib/domain/tenancy/organizations';
import { organizationResolvedFeatureStates, availableFeatureKeys } from '@/lib/domain/catalogue/organization-plans';
import { DomainError } from '@/lib/domain/errors';
import { listTasks, type CrmTask, type TaskStatus } from '@/lib/domain/tasks/tasks';
import { listMembers, type Member } from '@/lib/domain/tenancy/members';
import { listWorkItems, type WorkItem } from '@/lib/domain/work-items/work-items';
import { zonedDayRange, type Window } from '@/lib/domain/scheduling/window';
import { listConnectedCalendars, listExternalCalendarEvents, type ConnectedCalendar, type ExternalCalendarEvent } from '@/lib/domain/calendar/connected-calendars';

export type CalendarSource = 'all' | 'follow-ups' | 'work' | 'events' | 'connected';
export function parseCalendarSource(value?: string): CalendarSource {
  return value === 'follow-ups' || value === 'work' || value === 'events' || value === 'connected' ? value : 'all';
}
export type OrganizationCalendarEvent = {
  key: string;
  title: string;
  startsAt: string;
  endsAt?: string;
  context: string;
  status: string;
} & ({ source: 'follow-ups'; followUp: CrmTask } | { source: 'work'; workId: string } | { source: 'calendar'; event: CalendarEvent }
  | { source: 'external'; external: ExternalCalendarEvent });

export function calendarEvents(followUps: CrmTask[], work: WorkItem[]): OrganizationCalendarEvent[] {
  const events: OrganizationCalendarEvent[] = followUps.map(item => ({
    key: `follow-up:${item.id}`, source: 'follow-ups', title: item.title, startsAt: item.dueAt,
    context: [item.customerName, item.opportunityTitle, item.ownerName].filter(Boolean).join(' · '),
    status: item.status, followUp: item,
  }));
  for (const item of work) if (item.window) events.push({
    key: `work:${item.id}`, source: 'work', title: item.title, startsAt: item.window.startsAt,
    endsAt: item.window.endsAt, context: [item.customer?.label, ...item.resources.map(r => r.label)].filter(Boolean).join(' · '),
    status: item.status.label, workId: item.id,
  });
  return events.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || a.key.localeCompare(b.key));
}

export function eventsOnDate(events: OrganizationCalendarEvent[], date: string, timezone: string) {
  const day = zonedDayRange(date, timezone);
  const from = Date.parse(day.startsAt), before = Date.parse(day.endsAt);
  return events.filter(event => event.endsAt
    ? Date.parse(event.startsAt) < before && Date.parse(event.endsAt) > from
    : Date.parse(event.startsAt) >= from && Date.parse(event.startsAt) < before);
}

export async function loadOrganizationCalendar(db: Db, input: {
  organizationId: string; within: Window; source: CalendarSource; owner?: string; workspace?: WorkspaceKey; taskStatus?: TaskStatus;
}) {
  const organization = await getOrganization(db, input.organizationId);
  if (!organization) throw new DomainError('Organization membership required.', 'calendar.forbidden');
  const features = availableFeatureKeys(await organizationResolvedFeatureStates(db, { organizationId: input.organizationId }));
  const notices: string[] = [];
  let members: Member[] = [];
  let followUpsEnabled = false;
  const mayReadCalendar = organization.capabilities.includes('calendar.read');
  // Members are read for the event panel's Assigned to, only for someone who can write an event.
  const mayWriteEvents = (['calendar.event.create', 'calendar.event.manage', 'calendar.event.assign'] as const).some(key => organization.capabilities.includes(key));
  const wantsNative = input.source === 'all' || input.source === 'events';
  // Import-only calendars have no workspace of their own, so a workspace filter leaves them out.
  const wantsConnected = mayReadCalendar && !input.workspace && (input.source === 'all' || input.source === 'connected');
  const [crm, work, native, connected, calendars, everyone] = await Promise.allSettled([
    (async () => {
      if ((input.source !== 'all' && input.source !== 'follow-ups') || (input.workspace && input.workspace !== 'crm')) return [];
      followUpsEnabled = features.has('follow_ups');
      if (!followUpsEnabled) return [];
      const [items, owners] = await Promise.all([
        listTasks(db, { organizationId: input.organizationId, status: input.taskStatus, from: input.within.startsAt,
          before: input.within.endsAt, ownerMembershipId: input.owner === 'unassigned' ? null : input.owner || undefined, limit: 500 }),
        listMembers(db, { organizationId: input.organizationId }),
      ]);
      members = owners;
      if (items.exactCount === null || items.total > items.length) notices.push('Tasks preview may be incomplete. Choose a shorter period or open Tasks for all records.');
      return items;
    })(),
    ((input.source !== 'all' && input.source !== 'work') || (input.workspace && input.workspace !== 'field')) ? Promise.resolve([]) : listWorkItems(db, {
      organizationId: input.organizationId, within: input.within, scheduled: true, sort: 'schedule', limit: 500,
    }).then(items => {
      if (items.exactCount === null || items.total > items.length) notices.push('Scheduled work preview may be incomplete. Choose a shorter period or open Schedule for all records.');
      return items;
    }),
    wantsNative && mayReadCalendar ? listCalendarEvents(db, { organizationId: input.organizationId, within: input.within, workspace: input.workspace }) : Promise.resolve(Object.assign([], {exactCount: 0, total: 0})),
    wantsConnected ? listExternalCalendarEvents(db, { organizationId: input.organizationId, within: input.within }) : Promise.resolve({ events: [], recurringSeries: 0 }),
    mayReadCalendar ? listConnectedCalendars(db, input.organizationId) : Promise.resolve([] as ConnectedCalendar[]),
    mayWriteEvents ? listMembers(db, { organizationId: input.organizationId }) : Promise.resolve(null),
  ]);
  if (native.status === 'rejected') notices.push('Calendar events are unavailable.');
  else if (native.value.exactCount === null || native.value.total > native.value.length) notices.push('Event preview is limited. Choose a shorter period to see all events.');
  if (connected.status === 'rejected') notices.push('Connected calendars are unavailable. Other calendar sources may still be shown.');
  else if (connected.value.recurringSeries > 0) notices.push(`${connected.value.recurringSeries} recurring series from connected calendars ${connected.value.recurringSeries === 1 ? 'is' : 'are'} not shown.`);
  if (crm.status === 'rejected') notices.push('Tasks are unavailable. Other calendar sources may still be shown.');
  if (work.status === 'rejected') notices.push('Scheduled work is unavailable. Other calendar sources may still be shown.');
  const events = calendarEvents(crm.status === 'fulfilled' ? crm.value : [], work.status === 'fulfilled' ? work.value : []);
  if (native.status === 'fulfilled') for (const event of native.value) events.push({ key: `event:${event.id}`, source: 'calendar', event, title: event.title, startsAt: event.startsAt, endsAt: event.endsAt, context: '', status: event.status });
  if (connected.status === 'fulfilled') for (const external of connected.value.events) events.push({ key: `external:${external.resourceId}:${external.externalId}`, source: 'external', external,
    title: external.title, startsAt: external.startsAt, endsAt: external.endsAt, context: external.calendarName, status: 'scheduled' });
  events.sort((a,b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || a.key.localeCompare(b.key));
  const activeMembers = everyone.status === 'fulfilled' && everyone.value ? everyone.value : members;
  return { events,
    notices, members, followUpsEnabled, tasksAvailable: features.has('follow_ups'), mayManageTasks: features.has('follow_ups') && organization.capabilities.includes('follow_up.manage'),
    /** Everyone an event may be assigned to, and the viewer's own membership. */
    assignees: activeMembers.map(member => ({ id: member.id, userId: member.userId, displayName: member.displayName })),
    /** Calendars a new event may also be kept in. */
    publishTargets: calendars.status === 'fulfilled' ? calendars.value.filter(calendar => calendar.mode !== 'import') : [],
    connectedCalendarNames: Object.fromEntries((calendars.status === 'fulfilled' ? calendars.value : []).map(calendar => [calendar.resourceId, calendar.name])) as Record<string, string>,
  };
}
