import { z } from 'zod';
import type { Db } from '@/lib/db/types';
import { DomainError, fromDatabaseError } from '@/lib/domain/errors';
import { parseMoneyInput } from '@/lib/domain/pricing/money-input';
import { EXPENSE_CLASSIFICATIONS } from '@/lib/domain/reporting/recorded-profitability';
import { readPageParam } from '@/lib/route/pagination';
import { listExpenseAttributions } from './expense-attributions';

export const CLASSIFICATION_LABELS = { cogs: 'COGS', opex: 'OpEx', capex: 'CapEx', other: 'Other', unclassified: 'Unclassified' } as const;
export const EXPENSE_SORTS = { newest: 'Incurred, newest', oldest: 'Incurred, oldest', amount: 'Amount, highest', description: 'Description, A–Z' } as const;
export const expenseDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value, 'Enter a valid incurred date.');
export const expenseEntrySchema = z.object({
  supplier: z.string().trim().min(1).max(200), description: z.string().trim().min(1).max(500),
  amount: z.string(), currency: z.string().regex(/^[A-Z]{3}$/), incurred_on: expenseDay,
  classification: z.enum(EXPENSE_CLASSIFICATIONS), category_id: z.string().uuid(),
  source_reference: z.string().trim().max(500).default(''), document_id: z.union([z.string().uuid(), z.literal('')]).default(''),
  notes: z.string().max(4000).default(''), reason: z.string().trim().max(1000).default(''),
});
export type ExpenseDraft = z.input<typeof expenseEntrySchema>;
export type ExpenseCommand = { organizationId: string; requestId: string; mode: 'record' | 'correct' | 'reverse' | 'reclassify'; originalId?: string; confirmed: boolean; entry: ExpenseDraft };
export function expenseEntry(input: ExpenseDraft) {
  const entry = expenseEntrySchema.safeParse(input);
  if (!entry.success) throw new DomainError('Complete the expense fields with a supplier, description, category and valid date.', 'expenses.invalid');
  const amount_minor = parseMoneyInput(entry.data.amount, entry.data.currency);
  if (!Number.isSafeInteger(amount_minor) || amount_minor <= 0) throw new DomainError('Enter a positive amount in the recorded currency.', 'expenses.amount');
  return { ...entry.data, amount_minor };
}

export function expenseQuery(params: Record<string, string | string[] | undefined>) {
  const one = (key: string) => typeof params[key] === 'string' ? params[key] as string : '';
  const day = (key: string) => expenseDay.safeParse(one(key)).success ? one(key) : '';
  return { q: one('q').slice(0, 100), classification: EXPENSE_CLASSIFICATIONS.includes(one('classification') as typeof EXPENSE_CLASSIFICATIONS[number]) ? one('classification') : '',
    category: z.string().uuid().safeParse(one('category')).success ? one('category') : '',
    currency: /^[A-Z]{3}$/.test(one('currency')) ? one('currency') : '', from: day('from'), to: day('to'),
    sort: Object.hasOwn(EXPENSE_SORTS, one('sort')) ? one('sort') : 'newest', page: readPageParam(params.page) };
}
export type ExpenseQuery = ReturnType<typeof expenseQuery>;
export type ExpenseCategory = { id: string; name: string; archived_at: string | null };
export type ExpenseRecord = {
  id: string; root_id: string; supplier: string; description: string; amount_minor: number; currency: string; incurred_on: string;
  classification: keyof typeof CLASSIFICATION_LABELS; category_id: string; category_name: string;
  source_reference: string | null; document_id: string | null; notes: string; reason: string;
  created_at: string; created_by: string; correction_of: string | null; replacement_of: string | null; reversed?: boolean;
};
export async function expenseCategories(db: Db, organizationId: string): Promise<ExpenseCategory[]> {
  const rows: ExpenseCategory[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await db.from('expense_categories').select('id,name,archived_at').eq('organization_id', organizationId).order('name').order('id').range(offset, offset + 499);
    if (error) throw fromDatabaseError(error, 'expenses.categories_failed');
    rows.push(...data);
    if (data.length < 500) return rows;
  }
}
export async function initializeCategories(db: Db, organizationId: string) {
  const { error } = await db.rpc('seed_expense_categories', { p_organization_id: organizationId });
  if (error) throw fromDatabaseError(error, 'expenses.categories_failed');
  return expenseCategories(db, organizationId);
}
export async function recordExpense(db: Db, input: ExpenseCommand) {
  if (!input.confirmed || !z.string().uuid().safeParse(input.requestId).success) throw new DomainError('Review and confirm the expense.', 'expenses.confirmation');
  if (input.mode !== 'record' && (!input.originalId || !input.entry.reason?.trim())) throw new DomainError('Enter a correction reason.', 'expenses.reason');
  const entry = input.mode === 'reverse' ? { reason: input.entry.reason ?? '' } : expenseEntry(input.entry);
  const { data, error } = await db.rpc('record_expense', { p_organization_id: input.organizationId, p_request_id: input.requestId, p_entry: entry,
    p_original_id: input.originalId, p_mode: input.mode, p_confirmed: true });
  if (error) throw fromDatabaseError(error, 'expenses.save_failed');
  return data;
}
export async function manageExpenseCategory(db: Db, input: { organizationId: string; id?: string; name: string; archived: boolean }) {
  if (!input.name.trim() || input.name.trim().length > 100) throw new DomainError('Enter a category name of up to 100 characters.', 'expenses.category_name');
  const { error } = await db.rpc('manage_expense_category', { p_organization_id: input.organizationId, p_name: input.name.trim(), p_id: input.id, p_archived: input.archived });
  if (error) throw fromDatabaseError(error, 'expenses.category_failed');
  return expenseCategories(db, input.organizationId);
}
export async function listExpenses(db: Db, organizationId: string, query: ExpenseQuery) {
  const { data, error } = await db.rpc('expense_collection', { p_organization_id: organizationId, p_filter: query });
  if (error) throw fromDatabaseError(error, 'expenses.read_failed');
  return data as unknown as { rows: ExpenseRecord[]; total: number; totals: { currency: string; classification: keyof typeof CLASSIFICATION_LABELS; amount_minor: string }[] };
}
export async function inspectExpense(db: Db, organizationId: string, id: string) {
  if (!z.string().uuid().safeParse(id).success) return null;
  const { data: row, error } = await db.from('expenses').select('*').eq('organization_id', organizationId).eq('id', id).maybeSingle();
  if (error) throw fromDatabaseError(error, 'expenses.read_failed');
  if (!row) return null;
  const history: ExpenseRecord[] = [];
  // Full history, rather than a silently capped PostgREST result.
  for (let offset = 0; ; offset += 500) {
    const result = await db.from('expenses').select('*').eq('organization_id', organizationId).eq('root_id', row.root_id).order('created_at').order('id').range(offset, offset + 499);
    if (result.error) throw fromDatabaseError(result.error, 'expenses.history_failed');
    history.push(...result.data as ExpenseRecord[]);
    if (result.data.length < 500) break;
  }
  const attributions = await listExpenseAttributions(db, organizationId, row.root_id);
  return { row: row as ExpenseRecord, history, reversed: history.some(entry => entry.correction_of === id), attributions };
}
