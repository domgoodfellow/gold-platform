// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpenseDialog } from '@/features/finance/expenses/expense-dialog';
const mocks = vi.hoisted(() => ({ save: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }), useSearchParams: () => new URLSearchParams('q=materials') }));
vi.mock('@/features/finance/expenses/actions', () => ({ initializeExpenseCategories: async () => [{ id: '00000000-0000-4000-8000-000000000001', name: 'Materials', archived_at: null }], saveExpense: mocks.save }));
vi.mock('sonner', () => ({ toast: { success: vi.fn() } }));

async function draft() {
  render(<ExpenseDialog organizationId="org" today="2026-12-15" currency="CAD" />);
  fireEvent.click(screen.getByRole('button', { name: 'Record expense' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Review expense' })).not.toBeDisabled());
  fireEvent.change(screen.getByLabelText('Supplier / payee'), { target: { value: 'Supplier' } });
  fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Materials receipt' } });
  fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '123.45' } });
  fireEvent.click(screen.getByLabelText('Category'));
  fireEvent.click(await screen.findByRole('option', { name: 'Materials' }));
}
describe('expense transaction dialog', () => {
  afterEach(cleanup);
  beforeEach(() => { HTMLElement.prototype.scrollIntoView = vi.fn(); mocks.save.mockReset(); mocks.push.mockReset(); mocks.refresh.mockReset(); });
  it('reviews without writing and saves only after explicit confirmation, retaining collection filters', async () => {
    mocks.save.mockResolvedValue({ id: 'expense', error: null });
    await draft(); fireEvent.click(screen.getByRole('button', { name: 'Review expense' }));
    expect(mocks.save).not.toHaveBeenCalled();
    expect(screen.getByText('Records an incurred expense. No account movement or payment is created.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and save' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(mocks.save.mock.calls[0][0]).toMatchObject({ confirmed: true, mode: 'record', entry: { supplier: 'Supplier', amount: '123.45', currency: 'CAD', classification: 'unclassified' } });
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/organizations/org/finance/expenses?q=materials&expense=expense', { scroll: false }));
  });
  it('retains a refused draft and reuses the request key on retry', async () => {
    mocks.save.mockResolvedValueOnce({ id: null, error: 'Your permission changed.' }).mockResolvedValueOnce({ id: 'expense', error: null });
    await draft(); fireEvent.click(screen.getByRole('button', { name: 'Review expense' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Your permission changed.');
    expect(mocks.push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and save' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
    expect(mocks.save.mock.calls[0][0].requestId).toBe(mocks.save.mock.calls[1][0].requestId);
  });
  it('blocks invalid input before review', async () => {
    await draft(); fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '-10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review expense' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('positive amount');
    expect(mocks.save).not.toHaveBeenCalled();
  });
});
