import type { Db } from '@/lib/db/types';
import { fromDatabaseError } from '@/lib/domain/errors';
import type { FormDefinition } from '@/lib/domain/forms/schema';

/**
 * A lead: somebody who answered one of the business's forms and has not been dealt with yet
 * (ADR-076). CRM works it; Marketing only says which campaign it came from; Studio keeps the
 * response itself. The record is `marketing_inquiries`, whose `handed_off` is a lead with a contact.
 */
export type LeadStatus = 'new' | 'in_review' | 'handed_off' | 'disqualified';
export const LEAD_STATUS_LABEL: Record<LeadStatus, string> = { new: 'New', in_review: 'In review', handed_off: 'Qualified', disqualified: 'Disqualified' };

export type Lead = {
  id: string;
  status: LeadStatus;
  /** Who it is from, read from the answers; any of them may be missing. */
  person: { name: string | null; email: string | null; phone: string | null };
  contactId: string | null;
  contactName: string | null;
  formId: string;
  formName: string;
  submissionId: string;
  campaignId: string | null;
  campaignName: string | null;
  source: string;
  /** The `utm_` values the visitor arrived with. */
  context: Record<string, string>;
  occurredAt: string;
};
export type LeadRecord = Lead & {
  answers: Record<string, unknown>;
  definition: FormDefinition;
  opportunities: { id: string; title: string }[];
  jobs: { id: string; title: string }[];
};

export const LEADS_PAGE = 50;

/** What a lead is called where it is listed: its person, else however they can be reached, else its form. */
export function leadTitle(lead: Pick<Lead, 'person' | 'contactName' | 'formName'>): string {
  return lead.contactName ?? lead.person.name ?? lead.person.email ?? lead.person.phone ?? lead.formName;
}

const SOURCE_LABEL: Record<string, string> = { website: 'Website', hosted: 'Form link', embed: 'Another website' };
/** Where a lead came from, in a few words: what the link said, else which door the form was answered at. */
export function leadSource(lead: Pick<Lead, 'source' | 'context'>): string {
  return [lead.context.utm_source, lead.context.utm_medium].filter(Boolean).join(' · ') || (SOURCE_LABEL[lead.source] ?? lead.source);
}

/** Working a lead: whoever may change contacts, or manage Marketing. The database asks the same (`app.may_access_leads`). */
export function mayWorkLeads(capabilities: readonly string[]): boolean {
  return capabilities.includes('customer.update') || capabilities.includes('marketing.manage');
}

export async function listLeads(db: Db, organizationId: string, filters: Record<string, string> = {}): Promise<{ total: number; leads: Lead[] }> {
  const { data, error } = await db.rpc('read_leads', { p_organization_id: organizationId, p_filters: filters });
  if (error) throw fromDatabaseError(error, 'leads.read_failed');
  return data as unknown as { total: number; leads: Lead[] };
}

export async function getLead(db: Db, organizationId: string, leadId: string): Promise<LeadRecord | null> {
  return ((await listLeads(db, organizationId, { id: leadId })).leads[0] as LeadRecord | undefined) ?? null;
}
