'use server';

import { requireOrganization } from '@/lib/route/organization';
import { listOrganizationActivity, parseActivityFilter, type OrganizationActivity } from '@/lib/domain/timeline/timeline';

export type ActivityResult = { state: 'ready'; data: OrganizationActivity } | { state: 'unavailable' };

/** `filter` arrives from the browser, so only a record or area Activity understands is kept. */
export async function loadOrganizationActivityAction(organizationId: string, limit = 20, filter?: unknown): Promise<ActivityResult> {
  const { db } = await requireOrganization(organizationId);
  try {
    return { state: 'ready', data: await listOrganizationActivity(db, { organizationId, limit, filter: parseActivityFilter(filter) }) };
  } catch {
    return { state: 'unavailable' };
  }
}
