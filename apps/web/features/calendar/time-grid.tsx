import type { ReactNode } from 'react';
import { CalendarTimeViewport } from '@/components/calendar/calendar-time-viewport';
import { layoutTimeBlocks } from '@/components/calendar/calendar-time-layout';
import { eventsOnDate, type OrganizationCalendarEvent } from '@/lib/application/calendar/organization-calendar';
import { zonedDayRange } from '@/lib/domain/scheduling/window';
import type { WorkspaceKey } from '@/lib/navigation/workspaces';
import { EventSheet, type EventSheetContext } from './event-sheet';

/** `sheet` is null for a person who may not create events: the empty slots then offer nothing. */
export function CalendarTimeGrid({ events, dates, timezone, sheet, workspace, renderEvent, focusDate }: {
  events: OrganizationCalendarEvent[]; dates: string[]; timezone: string; sheet: EventSheetContext | null; workspace?: WorkspaceKey; focusDate: string;
  renderEvent: (event: OrganizationCalendarEvent) => ReactNode;
}) {
  const hour = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  const hourMark = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, hour: 'numeric' });
  const heading = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
  const days = dates.map(date => {
    const range = zonedDayRange(date, timezone);
    const from = Date.parse(range.startsAt), before = Date.parse(range.endsAt);
    return { date, from, before, hours: (before - from) / 3600000, entries: eventsOnDate(events, date, timezone) };
  });
  const minColumn = days.length > 1 ? '10rem' : '16rem';
  // The grid is as wide as its columns, so the time axis stays pinned however far the days scroll.
  // One time axis for every column; the longest day (a DST fall-back day) sets its length.
  const axis = days.reduce((longest, day) => day.hours > longest.hours ? day : longest, days[0]!);
  return <CalendarTimeViewport period={dates.join(',')} columns={dates.length} focusColumn={Math.max(0, dates.indexOf(focusDate))}>
    <div className="grid w-full" style={{ gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(${minColumn}, 1fr))`, minWidth: `calc(3.5rem + ${days.length} * ${minColumn})` }}>
      <div aria-hidden data-calendar-time-axis className="sticky left-0 z-30 border-r border-border bg-surface">
        <div className="sticky top-0 z-10 border-b border-border bg-surface py-2 text-sm">&nbsp;</div>
        <div className="relative" style={{ height: axis.hours * 96 }}>
          {Array.from({ length: Math.ceil(axis.hours) }, (_, index) => <span key={index}
            className={`absolute right-2 whitespace-nowrap text-xs tabular-nums text-muted${index > 0 ? ' -translate-y-1/2' : ''}`} style={{ top: index * 96 }}>
            {hourMark.format(new Date(axis.from + index * 3600000))}
          </span>)}
        </div>
      </div>
      {days.map(day => <section key={day.date} aria-label={day.date} className="min-w-0 border-r border-border last:border-r-0">
        <h2 className="sticky top-0 z-20 border-b border-border bg-surface px-3 py-2 text-sm font-medium">{heading.format(new Date(`${day.date}T12:00:00Z`))}</h2>
        <div className="relative" style={{ height: day.hours * 96 }}>
          {Array.from({ length: Math.ceil(day.hours * 2) }, (_, index) => {
            const instant = new Date(day.from + index * 30 * 60000).toISOString();
            return <div key={instant} className="absolute inset-x-0 h-12 border-t border-border/60" style={{ top: index * 48 }}>
              {sheet ? <EventSheet context={sheet} workspace={workspace} startsAt={instant} slot>
                <span className="sr-only">Add event {day.date} {hour.format(new Date(instant))}</span>
              </EventSheet> : null}
            </div>;
          })}
          {layoutTimeBlocks(day.entries, day.from, day.before).map(block => {
            const event = day.entries.find(item => item.key === block.key)!;
            return <div key={block.key} className="absolute z-10 overflow-auto rounded border border-accent/30 bg-surface p-1.5 text-xs shadow-sm"
              style={{ top: (block.start - day.from) / 3600000 * 96, height: Math.max(30, (block.end - block.start) / 3600000 * 96), left: `calc(2px + (100% - 4px) * ${block.column / block.columns})`, width: `calc((100% - 4px) / ${block.columns} - 2px)` }}>
              {renderEvent(event)}
              <p className="mt-1 text-[10px] text-muted">{event.endsAt ? `${hour.format(new Date(event.startsAt))} – ${hour.format(new Date(event.endsAt))}` : `Due ${hour.format(new Date(event.startsAt))}`}</p>
            </div>;
          })}
        </div>
      </section>)}
    </div>
  </CalendarTimeViewport>;
}
