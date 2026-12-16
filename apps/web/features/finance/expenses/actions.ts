'use server';
import { revalidatePath } from 'next/cache';
import { requireOperatingArea } from '@/lib/route/workspace-configuration';
import { DomainError } from '@/lib/domain/errors';
import { initializeCategories, manageExpenseCategory, recordExpense, type ExpenseCommand } from '@/lib/domain/finance/expenses';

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
