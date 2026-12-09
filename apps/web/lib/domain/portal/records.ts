import type { Db } from '@/lib/db/types';

/**
 * What a customer's Portal page lists. Each read runs as the Portal session, so row-level security
 * limits it to that one customer's records; the queries name no customer themselves.
 */

/** The business's name and timezone, for headings and dates. */
export function readPortalOrganization(db: Db, organizationId: string) {
  return db.from('organizations').select('name,timezone').eq('id', organizationId).maybeSingle();
}

/** The customer's Work, newest first, with each item's status name. */
export function listPortalWorkItems(db: Db) {
  return db.from('work_items').select('id,title,scheduled_during,status:work_item_statuses!work_items_status_same_org_and_type(name)').order('created_at', { ascending: false });
}

/** The customer's invoices, newest first. */
export function listPortalInvoices(db: Db) {
  return db.from('invoices').select('id,number,issued_at,currency').order('issued_at', { ascending: false });
}
