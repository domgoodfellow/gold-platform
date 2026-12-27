'use server';

import { revalidatePath } from 'next/cache';
import { DomainError } from '@/lib/domain/errors';
import { commandMarketing } from '@/lib/domain/marketing/marketing';
import { mayWorkLeads } from '@/lib/domain/customers/leads';
import { requireOrganization } from '@/lib/route/organization';

export type LeadActionState = { error: string | null; saved: string | null };

/**
 * Works one lead: starts its review, gives it a contact (new or existing) or disqualifies it. The
 * lead keeps its one owner, `marketing_command`, which proves the permission again.
 */
export async function changeLeadAction(_: LeadActionState, form: FormData): Promise<LeadActionState> {
  const field = (key: string) => String(form.get(key) ?? '').trim();
  const organizationId = field('organizationId');
  const { db, organization } = await requireOrganization(organizationId);
  const id = field('leadId');
  let saved: string;
  try {
    if (!mayWorkLeads(organization.capabilities)) throw new DomainError('Your role cannot change leads.', 'leads.forbidden');
    switch (field('intent')) {
      case 'review':
        await commandMarketing(db, organizationId, 'inquiry.review', { id, status: 'in_review' });
        saved = 'Review started.';
        break;
      case 'disqualify':
        await commandMarketing(db, organizationId, 'inquiry.review', { id, status: 'disqualified' });
        saved = 'Lead disqualified.';
        break;
      case 'new-contact':
        if (!field('name')) throw new DomainError('Enter a name.', 'leads.name_required');
        await commandMarketing(db, organizationId, 'inquiry.handoff', { id, create: 'true', name: field('name'), email: field('email'), phone: field('phone') });
        saved = 'Contact added.';
        break;
      case 'existing-contact':
        if (!field('contactId')) throw new DomainError('Choose a contact.', 'leads.contact_required');
        await commandMarketing(db, organizationId, 'inquiry.handoff', { id, customer: field('contactId') });
        saved = 'Contact linked.';
        break;
      default:
        throw new DomainError('That change is not available.', 'leads.change_unknown');
    }
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, saved: null };
    throw error;
  }
  revalidatePath(`/organizations/${organizationId}`, 'layout');
  return { error: null, saved };
}
