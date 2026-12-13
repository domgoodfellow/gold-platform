import type { Db } from '@/lib/db/types';
import { getContact, type Contact } from '@/lib/domain/contacts/contacts';
import { classificationLabel } from '@/lib/domain/customers/classification';
import type { CustomerStage } from '@/lib/domain/customers/stages';
import { listOpportunities } from '@/lib/domain/opportunities/opportunities';
import { callStatusLabel, listCustomerCalls } from '@/lib/domain/reception/calls';
import { listCustomerTimeline } from '@/lib/domain/timeline/timeline';
import { formatMoney } from '@/lib/domain/work-items/consumption';

/** A part of the panel read on its own: one that fails says so and leaves the rest readable. */
export type InspectedPart<Row> = { state: 'ready'; rows: Row[]; total: number } | { state: 'unavailable' };

/** What the Contacts page read for the contact it is showing beside the directory. Labels are formatted on the server. */
export type InspectedContact = {
  contact: Contact;
  classification: { label: string; value: string }[];
  opportunities: InspectedPart<{ id: string; title: string; stage: string | null; amount: string | null }>;
  /** Absent where the business has no calling. */
  calls?: InspectedPart<{ id: string; label: string; at: string; href: string }>;
  activity: InspectedPart<{ id: string; description: string; at: string; href?: string }>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RELATED = 5;

async function part<Row>(read: () => Promise<{ rows: Row[]; total: number }>): Promise<InspectedPart<Row>> {
  try {
    return { state: 'ready', ...(await read()) };
  } catch {
    return { state: 'unavailable' };
  }
}

/**
 * The contact the Contacts directory shows beside itself, with a bounded preview of what is related to
 * it: the same reads the contact record makes, each limited and each allowed to fail on its own. The
 * caller has already refused a member without `customer.read`; row-level security decides the rest,
 * and a contact this member cannot read is simply not shown.
 */
export async function loadInspectedContact(db: Db, input: { organizationId: string; contactId: string; stages: readonly CustomerStage[]; voice: boolean }): Promise<InspectedContact | null> {
  const { organizationId, contactId } = input;
  if (!UUID.test(contactId)) return null;
  const contact = await getContact(db, { organizationId, customerId: contactId }).catch(() => null);
  if (!contact) return null;
  const stage = contact.stageId ? input.stages.find((candidate) => candidate.id === contact.stageId) : undefined;
  const temperatureRelevant = contact.lifecycle === 'lead' || (contact.leadTemperature && contact.leadTemperature !== 'unrated');
  const [opportunities, calls, activity] = await Promise.all([
    part(async () => {
      const result = await listOpportunities(db, { organizationId, customerId: contactId, limit: RELATED });
      return {
        total: result.total,
        rows: result.map((row) => ({
          id: row.id,
          title: row.title,
          stage: row.stage?.name ?? null,
          amount: row.amountMinor !== null && row.currency ? formatMoney(row.amountMinor, row.currency) : null,
        })),
      };
    }),
    input.voice ? part(async () => {
      const rows = await listCustomerCalls(db, { organizationId, customerId: contactId, limit: 3 });
      return { total: rows.length, rows: rows.map((call) => ({ id: call.id, label: `${call.direction === 'inbound' ? 'Inbound' : 'Outbound'} · ${callStatusLabel(call)}`, at: call.startedAt, href: `/organizations/${organizationId}/calls/${call.id}` })) };
    }) : Promise.resolve(undefined),
    part(async () => {
      const rows = await listCustomerTimeline(db, { organizationId, customerId: contactId, limit: RELATED });
      return { total: rows.length, rows: rows.map((entry) => ({ id: entry.id, description: entry.description, at: entry.occurredAt, ...(entry.href ? { href: entry.href } : {}) })) };
    }),
  ]);
  return {
    contact,
    classification: [
      { label: 'Lifecycle', value: classificationLabel(contact.lifecycle) },
      ...(temperatureRelevant ? [{ label: 'Temperature', value: classificationLabel(contact.leadTemperature ?? 'unrated') }] : []),
      ...(input.stages.length ? [{ label: 'Relationship stage', value: stage?.name ?? 'None' }] : []),
    ],
    opportunities,
    ...(calls ? { calls } : {}),
    activity,
  };
}
