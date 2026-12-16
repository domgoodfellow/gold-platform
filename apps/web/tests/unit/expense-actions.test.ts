import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saveExpense, saveExpenseCategory } from '@/features/finance/expenses/actions';
const context = vi.hoisted(() => ({ rpc: vi.fn(), gate: vi.fn(), invalidate: vi.fn() }));
vi.mock('@/lib/route/workspace-configuration', () => ({ requireOperatingArea: context.gate }));
vi.mock('next/cache', () => ({ revalidatePath: context.invalidate }));
const input = { organizationId: 'org', requestId: '00000000-0000-4000-8000-000000000001', mode: 'record' as const, confirmed: true,
  entry: { supplier: 'Supplier', description: 'Materials', amount: '123.45', currency: 'CAD', incurred_on: '2026-12-15', classification: 'cogs' as const, category_id: '00000000-0000-4000-8000-000000000002' } };
describe('expense application write boundary', () => {
  beforeEach(() => {
    context.rpc.mockReset(); context.invalidate.mockReset(); context.gate.mockReset();
    context.gate.mockResolvedValue({ db: { rpc: context.rpc }, organization: { capabilities: ['financial_record.read', 'financial_record.manage'] } });
    context.rpc.mockResolvedValue({ data: 'record', error: null });
  });
  it('proves the operating area before calling the confirmed database command', async () => {
    expect((await saveExpense(input)).error).toBeNull(); expect(context.gate).toHaveBeenCalledWith('org', 'finance-expenses');
    expect(context.rpc).toHaveBeenCalledWith('record_expense', expect.objectContaining({ p_organization_id: 'org', p_request_id: input.requestId, p_confirmed: true, p_entry: expect.objectContaining({ amount_minor: 12345, currency: 'CAD', classification: 'cogs' }) }));
    expect(context.invalidate).toHaveBeenCalledWith('/organizations/org/finance/expenses');
  });
  it('refuses read-only users before expense or category writes', async () => {
    context.gate.mockResolvedValue({ db: { rpc: context.rpc }, organization: { capabilities: ['financial_record.read'] } });
    expect((await saveExpense(input)).error).toMatch(/cannot manage/);
    expect((await saveExpenseCategory({ organizationId: 'org', name: 'Category', archived: false })).error).toMatch(/cannot manage/);
    expect(context.rpc).not.toHaveBeenCalled();
  });
  it('requires confirmation, valid money and correction reasons before persistence', async () => {
    expect((await saveExpense({ ...input, confirmed: false })).error).toMatch(/confirm/);
    expect((await saveExpense({ ...input, entry: { ...input.entry, amount: '-1' } })).error).toMatch(/positive/);
    expect((await saveExpense({ ...input, mode: 'reverse', originalId: 'original' })).error).toMatch(/reason/);
    expect(context.rpc).not.toHaveBeenCalled();
  });
  it('propagates an unavailable organization gate without attempting a write', async () => {
    context.gate.mockRejectedValue(new Error('NEXT_HTTP_ERROR_FALLBACK;404'));
    await expect(saveExpense(input)).rejects.toThrow('404'); expect(context.rpc).not.toHaveBeenCalled();
  });
  it('returns database refusals without invalidation or success', async () => {
    context.rpc.mockResolvedValue({ data: null, error: { code: '22023', message: 'Expense is already corrected. Reload its history.' } });
    const result = await saveExpense(input); expect(result.id).toBeNull(); expect(result.error).toContain('already corrected'); expect(context.invalidate).not.toHaveBeenCalled();
  });
});
