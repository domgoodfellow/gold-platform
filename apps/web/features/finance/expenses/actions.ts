'use server';
import { revalidatePath } from 'next/cache';
import { requireOperatingArea } from '@/lib/route/workspace-configuration';
import { DomainError } from '@/lib/domain/errors';
import { initializeCategories, manageExpenseCategory, recordExpense, type ExpenseCommand } from '@/lib/domain/finance/expenses';
import { attributeExpense, attributionChoices, mayAttribute, removeExpenseAttribution, ATTRIBUTION_KINDS, type AttributionKind } from '@/lib/domain/finance/expense-attributions';

async function manager(organizationId: string) {
  const context = await requireOperatingArea(organizationId, 'finance-expenses');
  if (!context.organization.capabilities.includes('financial_record.manage')) throw new DomainError('Your role cannot manage expenses.', 'expenses.forbidden');
  return context;
}
export async function initializeExpenseCategories(organizationId: string) {
  const { db } = await manager(organizationId);
  return initializeCategories(db, organizationId);
}
export async function saveExpense(input: ExpenseCommand) {
  try {
    const { db } = await manager(input.organizationId);
    const id = await recordExpense(db, input);
    revalidatePath(`/organizations/${input.organizationId}/finance/expenses`);
    return { id, error: null };
  } catch (error) {
    if (error instanceof DomainError) return { id: null, error: error.message };
    throw error;
  }
}
export async function saveExpenseCategory(input: { organizationId: string; id?: string; name: string; archived: boolean }) {
  try {
    const { db } = await manager(input.organizationId);
    const categories = await manageExpenseCategory(db, input);
    revalidatePath(`/organizations/${input.organizationId}/finance/expenses`);
    return { error: null, categories };
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, categories: null };
    throw error;
  }
}

/** Records of one kind an expense may be linked to. Reads run with the member's own client, so each record's own permissions apply. */
export async function expenseAttributionChoices(organizationId: string, kind: AttributionKind, q: string) {
  const { db, organization } = await manager(organizationId);
  if (!ATTRIBUTION_KINDS.includes(kind) || !mayAttribute(kind, organization.capabilities)) return { total: 0, rows: [] };
  return attributionChoices(db, organizationId, kind, q);
}
export async function linkExpenseRecord(input: { organizationId: string; expenseId: string; kind: AttributionKind; targetId: string }) {
  try {
    const { db } = await manager(input.organizationId);
    await attributeExpense(db, input);
    revalidatePath(`/organizations/${input.organizationId}/finance/expenses`);
    return { error: null };
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message };
    throw error;
  }
}
export async function unlinkExpenseRecord(input: { organizationId: string; attributionId: string }) {
  try {
    const { db } = await manager(input.organizationId);
    await removeExpenseAttribution(db, input);
    revalidatePath(`/organizations/${input.organizationId}/finance/expenses`);
    return { error: null };
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message };
    throw error;
  }
}
