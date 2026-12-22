import { z } from 'zod';
import type { Db } from '@/lib/db/types';
import { DomainError, fromDatabaseError } from '@/lib/domain/errors';

/**
 * Operational attribution of an expense: which record it was incurred for. An attribution is a
 * reference to the expense's root posting with exactly one typed target. It carries no amount, so
 * an expense attributed to several records is still counted once in every organization total, and
 * it never makes an expense a Work cost (`work_item_costs` stays owned by Work).
 *
 * Each kind names the permission that reads its records. A member can link only a record their
 * role can read; a linked record their role cannot read is shown without its name or a link.
 */
export const ATTRIBUTION_KINDS = ['contact', 'work_item', 'work_type', 'campaign'] as const;
export type AttributionKind = typeof ATTRIBUTION_KINDS[number];
export const ATTRIBUTION_LABELS: Record<AttributionKind, string> = { contact: 'Contact', work_item: 'Work item', work_type: 'Work type', campaign: 'Campaign' };
const COLUMN: Record<AttributionKind, 'contact_id' | 'work_item_id' | 'work_item_type_id' | 'marketing_campaign_id'> = {
  contact: 'contact_id', work_item: 'work_item_id', work_type: 'work_item_type_id', campaign: 'marketing_campaign_id',
};

export type ExpenseAttribution = { id: string; kind: AttributionKind; targetId: string; name: string | null; href: string | null; createdAt: string; createdBy: string };
export type AttributionChoice = { id: string; title: string; detail: string };

/** Where a linked record opens. The destination page applies its own workspace and permission checks. */
export function attributionHref(organizationId: string, kind: AttributionKind, id: string) {
  const base = `/organizations/${organizationId}`;
  if (kind === 'contact') return `${base}/crm/contacts/${id}`;
  if (kind === 'work_item') return `${base}/work/${id}`;
  if (kind === 'work_type') return `${base}/work?type=${id}`;
  return `${base}/marketing/campaigns/${id}`;
}

/** Whether a role may link records of this kind. Mirrors `attribute_expense`, which decides. */
export function mayAttribute(kind: AttributionKind, capabilities: readonly string[]) {
  if (kind === 'contact') return capabilities.includes('customer.read');
  if (kind === 'campaign') return capabilities.includes('marketing.read') || capabilities.includes('marketing.manage');
  return true;
}

type Row = { id: string; contact_id: string | null; work_item_id: string | null; work_item_type_id: string | null; marketing_campaign_id: string | null; created_at: string; created_by: string };
function kindOf(row: Row): AttributionKind {
  return (ATTRIBUTION_KINDS.find(kind => row[COLUMN[kind]] !== null))!;
}

/**
 * Names are read through each target's own row-level security with the caller's client, so a
 * record the viewer cannot read keeps its kind but has no name and no link.
 */
async function names(db: Db, organizationId: string, kind: AttributionKind, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const table = kind === 'contact' ? 'contacts' : kind === 'work_item' ? 'work_items' : kind === 'work_type' ? 'work_item_types' : 'marketing_campaigns';
  const label = kind === 'work_item' ? 'title' : 'name';
  const { data, error } = await db.from(table).select(`id,${label}`).eq('organization_id', organizationId).in('id', ids);
  if (error) return new Map();
  return new Map((data as unknown as Record<string, string>[]).map(row => [row.id, row[label]]));
}

export async function listExpenseAttributions(db: Db, organizationId: string, rootId: string): Promise<ExpenseAttribution[]> {
  const { data, error } = await db.from('expense_attributions').select('id,contact_id,work_item_id,work_item_type_id,marketing_campaign_id,created_at,created_by')
    .eq('organization_id', organizationId).eq('expense_id', rootId).order('created_at').order('id').limit(500);
  if (error) throw fromDatabaseError(error, 'expenses.attributions_failed');
  const rows = (data as Row[]).map(row => ({ row, kind: kindOf(row) }));
  const resolved = await Promise.all(ATTRIBUTION_KINDS.map(async kind => [kind, await names(db, organizationId, kind, rows.filter(entry => entry.kind === kind).map(entry => entry.row[COLUMN[kind]]!))] as const));
  const lookup = new Map(resolved);
  return rows.map(({ row, kind }) => {
    const targetId = row[COLUMN[kind]]!;
    const name = lookup.get(kind)?.get(targetId) ?? null;
    return { id: row.id, kind, targetId, name, href: name === null ? null : attributionHref(organizationId, kind, targetId), createdAt: row.created_at, createdBy: row.created_by };
  });
}

/** Up to 25 records of one kind matching a search, with the exact matching total. */
export async function attributionChoices(db: Db, organizationId: string, kind: AttributionKind, q: string): Promise<{ total: number; rows: AttributionChoice[] }> {
  const term = q.trim().replace(/[%_,()]/g, ' ').slice(0, 100);
  if (kind === 'contact') {
    let query = db.from('contacts').select('id,name,email,phone', { count: 'exact' }).eq('organization_id', organizationId).is('archived_at', null);
    if (term) query = query.or(`name.ilike.%${term}%,email.ilike.%${term}%,phone.ilike.%${term}%`);
    const { data, count, error } = await query.order('name').order('id').limit(25);
    if (error) throw fromDatabaseError(error, 'expenses.attribution_choices_failed');
    return { total: count ?? data.length, rows: data.map(row => ({ id: row.id, title: row.name, detail: row.email ?? row.phone ?? '' })) };
  }
  if (kind === 'work_item') {
    let query = db.from('work_items').select('id,title,customer:contacts!work_items_customer_same_org(name)', { count: 'exact' }).eq('organization_id', organizationId);
    if (term) query = query.ilike('title', `%${term}%`);
    const { data, count, error } = await query.order('created_at', { ascending: false }).order('id').limit(25);
    if (error) throw fromDatabaseError(error, 'expenses.attribution_choices_failed');
    return { total: count ?? data.length, rows: (data as unknown as { id: string; title: string; customer: { name: string } | null }[]).map(row => ({ id: row.id, title: row.title, detail: row.customer?.name ?? '' })) };
  }
  const table = kind === 'work_type' ? 'work_item_types' : 'marketing_campaigns';
  let query = db.from(table).select('id,name,archived_at', { count: 'exact' }).eq('organization_id', organizationId);
  if (term) query = query.ilike('name', `%${term}%`);
  const { data, count, error } = await query.order('name').order('id').limit(25);
  if (error) throw fromDatabaseError(error, 'expenses.attribution_choices_failed');
  return { total: count ?? data.length, rows: (data as { id: string; name: string; archived_at: string | null }[]).map(row => ({ id: row.id, title: row.name, detail: row.archived_at ? 'Archived' : '' })) };
}

const attributionInput = z.object({ organizationId: z.string().uuid(), expenseId: z.string().uuid(), kind: z.enum(ATTRIBUTION_KINDS), targetId: z.string().uuid() });
export async function attributeExpense(db: Db, input: z.input<typeof attributionInput>) {
  const parsed = attributionInput.safeParse(input);
  if (!parsed.success) throw new DomainError('Choose a record to link.', 'expenses.attribution_invalid');
  const { data, error } = await db.rpc('attribute_expense', { p_organization_id: parsed.data.organizationId, p_expense_id: parsed.data.expenseId, p_kind: parsed.data.kind, p_target_id: parsed.data.targetId });
  if (error) throw fromDatabaseError(error, 'expenses.attribution_failed');
  return data;
}

export async function removeExpenseAttribution(db: Db, input: { organizationId: string; attributionId: string }) {
  if (!z.string().uuid().safeParse(input.attributionId).success) throw new DomainError('That link was already removed. Reload the expense.', 'expenses.attribution_invalid');
  const { error } = await db.rpc('remove_expense_attribution', { p_organization_id: input.organizationId, p_attribution_id: input.attributionId });
  if (error) throw fromDatabaseError(error, 'expenses.attribution_failed');
}
