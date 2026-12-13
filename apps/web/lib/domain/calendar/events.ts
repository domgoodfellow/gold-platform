import type { Db } from '@/lib/db/types';
import { DomainError } from '@/lib/domain/errors';
import { requireActor } from '@/lib/domain/tenancy/actor';
import { counted } from '@/lib/domain/counted';
import { WORKSPACES, type WorkspaceKey } from '@/lib/navigation/workspaces';
import type { Window } from '@/lib/domain/scheduling/window';

/** Where an event's copy in an external calendar stands (ADR-065). */
export type CalendarLinkState = 'pending_push' | 'in_sync' | 'conflict' | 'error' | 'external_deleted' | 'detached';
export type CalendarEventLink = {
  resourceId: string;
  state: CalendarLinkState;
  lastError: string | null;
  /** Google's version while a person must choose; only what GildOps holds, in GildOps' terms. */
  conflict: { title: string | null; startsAt: string | null; endsAt: string | null; startDate: string | null; endDate: string | null; allDay: boolean; deleted: boolean } | null;
};
export type ActingPrincipal = 'person' | 'assistant' | 'automation' | 'synchronization';
export type CalendarEvent = {
  id: string; organizationId: string; workspace: WorkspaceKey; title: string; startsAt: string; endsAt: string;
  allDay: boolean; notes: string | null; status: 'scheduled' | 'cancelled';
  /** The accountable person; null only for an event that arrived from an external calendar. */
  createdBy: string | null;
  assigneeMembershipId: string | null;
  origin: 'gildops' | 'external';
  actingPrincipal: ActingPrincipal;
  link: CalendarEventLink | null;
};
export type CalendarEventInput = {
  organizationId: string; workspace: WorkspaceKey; title: string; startsAt: string; endsAt: string; notes?: string;
  allDay?: boolean; assigneeMembershipId?: string | null; googleResourceId?: string | null;
  /** A person acts directly, or confirms what the assistant proposed. */
  actingPrincipal?: 'person' | 'assistant';
};

function failure(message: string): never { throw new DomainError(message, 'calendar.failed'); }

/** The database's own sentence for a refusal a person can act on; a permission refusal stays generic. */
function refused(error: { code?: string; message?: string } | null, fallback: string): never {
  if (error && (error.code === '22023' || error.code === '55000') && error.message) failure(error.message);
  failure(fallback);
}

function checked(input: CalendarEventInput) {
  if (!WORKSPACES.some(workspace => workspace.key === input.workspace)) failure('Choose a workspace.');
  const title = input.title.trim();
  if (!title || title.length > 200) failure('Enter a title up to 200 characters.');
  if ((input.notes?.length ?? 0) > 10000) failure('Notes must be 10,000 characters or fewer.');
  const start = Date.parse(input.startsAt), end = Date.parse(input.endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || (!input.allDay && end <= start)) failure('End must be after start.');
  return { title, startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString() };
}

type ConflictRow = { title?: string | null; starts_at?: string | null; ends_at?: string | null; start_date?: string | null; end_date?: string | null; all_day?: boolean; deleted?: boolean };
type LinkRow = { event_id: string; resource_id: string; state: string; last_error: string | null; conflict: unknown };

function toLink(row: LinkRow | undefined): CalendarEventLink | null {
  if (!row) return null;
  const c = row.conflict as ConflictRow | null;
  return {
    resourceId: row.resource_id, state: row.state as CalendarLinkState, lastError: row.last_error,
    conflict: c ? { title: c.title ?? null, startsAt: c.starts_at ?? null, endsAt: c.ends_at ?? null, startDate: c.start_date ?? null,
      endDate: c.end_date ?? null, allDay: Boolean(c.all_day), deleted: Boolean(c.deleted) } : null,
  };
}

export async function listCalendarEvents(db: Db, input: { organizationId: string; workspace?: WorkspaceKey; within: Window }) {
  let query = db.from('calendar_events').select('*', { count: 'exact' }).eq('organization_id', input.organizationId)
    .eq('status', 'scheduled').lt('starts_at', input.within.endsAt).gt('ends_at', input.within.startsAt);
  if (input.workspace) query = query.eq('workspace', input.workspace);
  const { data, error, count } = await query.order('starts_at').order('id').limit(500);
  if (error) failure('Calendar events could not be loaded.');
  const ids = (data ?? []).map(row => row.id);
  const links = new Map<string, LinkRow>();
  if (ids.length) {
    const found = await db.from('calendar_event_links').select('event_id,resource_id,state,last_error,conflict')
      .eq('organization_id', input.organizationId).in('event_id', ids);
    if (found.error) failure('Calendar events could not be loaded.');
    for (const row of found.data ?? []) links.set(row.event_id, row);
  }
  return counted((data ?? []).map(row => ({
    id: row.id, organizationId: row.organization_id, workspace: row.workspace as WorkspaceKey, title: row.title,
    startsAt: row.starts_at, endsAt: row.ends_at, allDay: row.all_day, notes: row.notes, status: row.status as CalendarEvent['status'],
    createdBy: row.created_by, assigneeMembershipId: row.assignee_membership_id, origin: row.origin as CalendarEvent['origin'],
    actingPrincipal: row.acting_principal as ActingPrincipal, link: toLink(links.get(row.id)),
  })), count);
}

/** Creates or edits through `save_calendar_event`, which checks every permission and logs the change. */
export async function saveCalendarEvent(db: Db, input: CalendarEventInput & { id?: string }) {
  await requireActor(db);
  const values = checked(input);
  // Generated argument types cannot say "null"; the database function takes null for each of these.
  const { data, error } = await db.rpc('save_calendar_event', {
    p_organization_id: input.organizationId, p_id: (input.id ?? null) as string, p_workspace: input.workspace, p_title: values.title,
    p_starts_at: values.startsAt, p_ends_at: values.endsAt, p_all_day: input.allDay ?? false, p_notes: (input.notes?.trim() || null) as string,
    p_assignee_membership_id: (input.assigneeMembershipId ?? null) as string, p_google_resource_id: (input.googleResourceId ?? null) as string,
    p_acting_principal: input.actingPrincipal ?? 'person',
  });
  if (error || !data) refused(error, 'This event could not be saved. Check your access and try again.');
  return data;
}

export async function cancelCalendarEvent(db: Db, input: { organizationId: string; id: string }) {
  await requireActor(db);
  const { error } = await db.rpc('cancel_calendar_event', { p_organization_id: input.organizationId, p_id: input.id });
  if (error) refused(error, 'This event could not be cancelled. Check your access and try again.');
}

export async function assignCalendarEvent(db: Db, input: { organizationId: string; id: string; assigneeMembershipId: string | null }) {
  await requireActor(db);
  const { error } = await db.rpc('assign_calendar_event', {
    p_organization_id: input.organizationId, p_id: input.id, p_assignee_membership_id: input.assigneeMembershipId as string,
  });
  if (error) refused(error, 'This event could not be assigned. Check your access and try again.');
}

export async function resolveCalendarConflict(db: Db, input: { organizationId: string; id: string; keep: 'gildops' | 'google' }) {
  await requireActor(db);
  const { error } = await db.rpc('resolve_calendar_conflict', { p_organization_id: input.organizationId, p_event_id: input.id, p_keep: input.keep });
  if (error) refused(error, 'This choice could not be saved. Check your access and try again.');
}

export async function retryCalendarEventPush(db: Db, input: { organizationId: string; id: string }) {
  await requireActor(db);
  const { error } = await db.rpc('retry_calendar_event_push', { p_organization_id: input.organizationId, p_event_id: input.id });
  if (error) refused(error, 'This event could not be sent again. Check your access and try again.');
}

/**
 * Where one event's external copy stands now, as the database records it after a send attempt.
 * `undefined` when it could not be read: the caller must not then claim the provider was updated.
 */
export async function readCalendarEventLink(db: Db, input: { organizationId: string; id: string }): Promise<CalendarEventLink | null | undefined> {
  const { data, error } = await db.from('calendar_event_links').select('event_id,resource_id,state,last_error,conflict')
    .eq('organization_id', input.organizationId).eq('event_id', input.id).maybeSingle();
  if (error) return undefined;
  return toLink(data ?? undefined);
}

/** Whether the person may change this event; the database decides again on every write. */
export function mayEditCalendarEvent(event: CalendarEvent, viewer: { userId: string; membershipId: string | null; capabilities: readonly string[] }) {
  if (event.origin === 'external' && event.link?.state === 'detached') return false;
  if (viewer.capabilities.includes('calendar.event.manage')) return true;
  return viewer.capabilities.includes('calendar.event.create')
    && (event.createdBy === viewer.userId || (viewer.membershipId !== null && event.assigneeMembershipId === viewer.membershipId));
}
