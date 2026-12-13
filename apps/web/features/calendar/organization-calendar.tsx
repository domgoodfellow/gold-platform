import type { WorkspaceKey } from '@/lib/navigation/workspaces';
import { EventSheet, type EventSheetContext } from './event-sheet';
import { CalendarTimeGrid } from './time-grid';
import Link from 'next/link';
import { CalendarMonth } from '@/components/calendar/calendar-boards';
import { calendarHref, type CalendarFilters, type CalendarView } from '@/components/calendar/calendar-workspace';
import { eventsOnDate, type OrganizationCalendarEvent } from '@/lib/application/calendar/organization-calendar';
import { mayEditCalendarEvent } from '@/lib/domain/calendar/events';
import { FollowUpSheet, type FollowUpOptions } from '@/features/crm/follow-ups/follow-up-sheet';

export type CalendarViewer = { userId: string; membershipId: string | null; capabilities: readonly string[] };

export function OrganizationCalendar({ events, dates, view, month, today, filters, basePath, workspace, viewer, sheet, selectedDate, ...options }: FollowUpOptions & {
  selectedDate: string; workspace?: WorkspaceKey; viewer: CalendarViewer; sheet: EventSheetContext; basePath: string; events: OrganizationCalendarEvent[];
  dates: string[]; view: CalendarView; month: string; today: string; filters: CalendarFilters;
}) {
  const base = `/organizations/${options.organizationId}`;
  const title = (event: OrganizationCalendarEvent) => event.source === 'follow-ups'
    ? <FollowUpSheet {...options} item={event.followUp}>{event.title}</FollowUpSheet>
    : event.source === 'calendar' ? <EventSheet context={sheet} workspace={workspace} event={event.event} startsAt={event.startsAt} mayEdit={mayEditCalendarEvent(event.event, viewer)}>{event.title}</EventSheet>
    : event.source === 'external' ? <span className="font-medium">{event.title}</span>
    : <Link href={`${base}/work/${event.workId}`} className="font-medium hover:underline">{event.title}</Link>;
  const kind = (event: OrganizationCalendarEvent) => event.source === 'work' ? 'Work' : event.source === 'calendar' ? 'Event'
    : event.source === 'external' ? event.context : event.followUp.kind;
  const mayCreate = viewer.capabilities.includes('calendar.event.create');
  if (view === 'month') return <CalendarMonth monthDate={month} today={today} days={dates.map(date => ({
    date, href: calendarHref(basePath, 'day', date, filters),
    entries: eventsOnDate(events, date, options.timezone).map(event => ({ id: event.key, content: <>
      <span className="mr-1">{kind(event)} ·</span>{title(event)}
    </> })),
  }))} />;
  return <CalendarTimeGrid focusDate={selectedDate} events={events} dates={dates} timezone={options.timezone} sheet={mayCreate ? sheet : null} workspace={workspace} renderEvent={title}/>;
}
