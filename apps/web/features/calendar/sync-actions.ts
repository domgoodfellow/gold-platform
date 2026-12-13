'use server';
import { revalidatePath } from 'next/cache';
import { requireOrganization } from '@/lib/route/organization';
import { DomainError } from '@/lib/domain/errors';
import { configureCalendarSync, type CalendarMode, type ConflictPolicy } from '@/lib/domain/calendar/connected-calendars';
import { librarySourceHref } from '@/lib/route/library';
import type { WorkspaceKey } from '@/lib/navigation/workspaces';

export type CalendarSyncState = { error: string | null; saved: number };

export async function configureCalendarSyncAction(previous: CalendarSyncState, form: FormData): Promise<CalendarSyncState> {
  const field = (name: string) => String(form.get(name) ?? '');
  try {
    const organizationId = field('organizationId');
    const resourceId = field('resourceId');
    const { db } = await requireOrganization(organizationId);
    const mode = (['import', 'publish', 'two_way'].includes(field('mode')) ? field('mode') : 'import') as CalendarMode;
    const conflictPolicy = (['flag', 'origin', 'latest'].includes(field('conflictPolicy')) ? field('conflictPolicy') : 'flag') as ConflictPolicy;
    await configureCalendarSync(db, { resourceId, mode, conflictPolicy, workspace: (field('workspace') || null) as WorkspaceKey | null });
    revalidatePath(librarySourceHref(organizationId, resourceId));
    revalidatePath(`/organizations/${organizationId}/calendar`);
    return { error: null, saved: previous.saved + 1 };
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, saved: previous.saved };
    throw error;
  }
}
