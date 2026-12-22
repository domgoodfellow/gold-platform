// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpenseAttributions } from '@/features/finance/expenses/expense-attributions';
import type { ExpenseAttribution } from '@/lib/domain/finance/expense-attributions';
const mocks = vi.hoisted(() => ({ choices: vi.fn(), link: vi.fn(), unlink: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh, push: vi.fn() }) }));
vi.mock('@/features/finance/expenses/actions', () => ({ expenseAttributionChoices: mocks.choices, linkExpenseRecord: mocks.link, unlinkExpenseRecord: mocks.unlink }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const links: ExpenseAttribution[] = [
  { id: 'a1', kind: 'work_item', targetId: 'w1', name: 'Roof repair', href: '/organizations/org/work/w1', createdAt: '2026-12-22T00:00:00Z', createdBy: 'u' },
  { id: 'a2', kind: 'contact', targetId: 'c1', name: null, href: null, createdAt: '2026-12-22T00:00:00Z', createdBy: 'u' },
];
describe('expense related records', () => {
  afterEach(cleanup);
  beforeEach(() => { Object.values(mocks).forEach(mock => mock.mockReset()); });
  it('opens readable records and withholds the name and link of an unreadable one, read-only for a reader', () => {
    render(<ExpenseAttributions organizationId="org" expenseId="e" attributions={links} mayManage={false} capabilities={['financial_record.read']} />);
    expect(screen.getByRole('link', { name: 'Roof repair' })).toHaveAttribute('href', '/organizations/org/work/w1');
    expect(screen.getByText('Not available to your role')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Remove|Link record/ })).toBeNull();
  });
  it('links a chosen record of a kind the role can read and removes a link', async () => {
    mocks.choices.mockResolvedValue({ total: 1, rows: [{ id: 'w2', title: 'Gutter job', detail: '' }] });
    mocks.link.mockResolvedValue({ error: null }); mocks.unlink.mockResolvedValue({ error: null });
    render(<ExpenseAttributions organizationId="org" expenseId="e" attributions={links} mayManage capabilities={['financial_record.manage']} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove link to Roof repair' }));
    await waitFor(() => expect(mocks.unlink).toHaveBeenCalledWith({ organizationId: 'org', attributionId: 'a1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Link record' }));
    expect(screen.queryByRole('radio', { name: 'Contact' })).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Campaign' })).toBeNull();
    fireEvent.click(await screen.findByRole('radio', { name: /Gutter job/ }));
    expect(screen.getByText('Costs already recorded on the Work item stay Work costs. Linking does not add this expense to them.')).toBeVisible();
    fireEvent.click(screen.getAllByRole('button', { name: 'Link record' }).at(-1)!);
    await waitFor(() => expect(mocks.link).toHaveBeenCalledWith({ organizationId: 'org', expenseId: 'e', kind: 'work_item', targetId: 'w2' }));
  });
});
