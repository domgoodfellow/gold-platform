'use server';
import { revalidatePath } from 'next/cache';
import { requireOrganization } from '@/lib/route/organization';
import { DomainError } from '@/lib/domain/errors';
import { saveCalendarEvent, cancelCalendarEvent, resolveCalendarConflict, retryCalendarEventPush, readCalendarEventLink } from '@/lib/domain/calendar/events';
import { syncFromLink, type CalendarOutcome } from '@/features/calendar/action-feedback';
import { localDateTimeToInstant } from '@/lib/domain/scheduling/window';
import { callDomainCommand, requireAccessToken } from '@/lib/api/client';
import type { Db } from '@/lib/db/types';
import type { WorkspaceKey } from '@/lib/navigation/workspaces';

/** `outcome` is set only after the canonical command succeeded; `error` only when it refused. */
export type CalendarActionState = { error: string | null; savedId: string | null; outcome?: CalendarOutcome | null };

/** The command's result plus where Google stands now, read back rather than assumed. */
async function outcome(db: Db, organizationId: string, id: string, action: CalendarOutcome['action']): Promise<CalendarActionState> {
  return { error: null, savedId: id, outcome: { action, ...syncFromLink(await readCalendarEventLink(db, { organizationId, id })) } };
}

/**
 * Sends a just-saved change to its external calendar now rather than at the next scheduled run.
 * Best effort: the change is already recorded as due, and the scheduled run sends it if this
 * cannot (for example when the integration runtime is not configured here).
 */
async function sendNow(db: Db, eventId: string) {
  try {
    await callDomainCommand('/integrations/operate', { token: await requireAccessToken(db), timeoutMs: 20000,
      body: { operation: 'calendar_push', arguments: { event_id: eventId } } });
  } catch { /* the scheduled run retries */ }
}

export async function saveEventAction(_previous: CalendarActionState, form: FormData): Promise<CalendarActionState> {
  const field = (name: string) => String(form.get(name) ?? '');
  try {
    const organizationId = field('organizationId');
    const { db, organization } = await requireOrganization(organizationId);
    const id = field('id');
    const linked = field('linked') === '1';
    if (field('intent') === 'cancel') {
      await cancelCalendarEvent(db, { organizationId, id });
      if (linked) await sendNow(db, id);
      revalidatePath(`/organizations/${organizationId}`, 'layout');
      return outcome(db, organizationId, id, 'cancelled');
    }
    const allDay = field('allDay') === 'on';
    const googleResourceId = field('googleResourceId') || null;
    const savedId = await saveCalendarEvent(db, { organizationId, id: id || undefined, workspace: field('workspace') as WorkspaceKey,
      title: field('title'), notes: field('notes'), allDay,
      assigneeMembershipId: form.has('assignee') ? field('assignee') || null : undefined,
      googleResourceId,
      startsAt: localDateTimeToInstant(field('startsAt'), organization.timezone),
      endsAt: localDateTimeToInstant(field('endsAt'), organization.timezone) });
    if (linked || googleResourceId) await sendNow(db, savedId);
    revalidatePath(`/organizations/${organizationId}`, 'layout');
    return outcome(db, organizationId, savedId, id ? 'updated' : 'created');
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, savedId: null };
    throw error;
  }
}

export async function resolveEventConflictAction(_previous: CalendarActionState, form: FormData): Promise<CalendarActionState> {
  const field = (name: string) => String(form.get(name) ?? '');
  try {
    const organizationId = field('organizationId');
    const { db } = await requireOrganization(organizationId);
    const id = field('id');
    const keep = field('keep') === 'google' ? 'google' : 'gildops';
    await resolveCalendarConflict(db, { organizationId, id, keep });
    if (keep === 'gildops') await sendNow(db, id);
    revalidatePath(`/organizations/${organizationId}`, 'layout');
    return outcome(db, organizationId, id, keep === 'google' ? 'kept_google' : 'kept_gildops');
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, savedId: null };
    throw error;
  }
}

export async function retryEventSendAction(_previous: CalendarActionState, form: FormData): Promise<CalendarActionState> {
  const field = (name: string) => String(form.get(name) ?? '');
  try {
    const organizationId = field('organizationId');
    const { db } = await requireOrganization(organizationId);
    const id = field('id');
    await retryCalendarEventPush(db, { organizationId, id });
    await sendNow(db, id);
    revalidatePath(`/organizations/${organizationId}`, 'layout');
    return outcome(db, organizationId, id, 'sent_again');
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, savedId: null };
    throw error;
  }
}
