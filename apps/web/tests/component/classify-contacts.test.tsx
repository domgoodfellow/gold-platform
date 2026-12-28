// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chooseOption } from '../support/select-field';
import { ClassifyContacts, ContactSelection, ContactSelectionBar, SelectAllContacts } from '@/features/crm/customers/contact-selection';
import { CustomerListToolbar, directoryHref, type CustomerDirectoryView } from '@/features/crm/customers/customer-list-toolbar';

const classify = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('@/features/crm/customers/contact-actions', () => ({ classifyContactsAction: classify }));
vi.mock('@/features/communications/voice/call-list-actions', () => ({}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
vi.mock('sonner', () => ({ toast }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('Mark as…', () => {
  it('marks the ticked contacts and clears the selection', async () => {
    classify.mockResolvedValue({ error: null, matching: 2, changed: 2 });
    const user = userEvent.setup();
    render(<ContactSelection pageIds={['a', 'b']}><ContactSelectionBar organizationId="tenant" mayClassify mayAddToList={false} /><SelectAllContacts ids={['a', 'b']} /></ContactSelection>);
    await user.click(screen.getByRole('checkbox', { name: 'Select all shown' }));
    expect(screen.queryByRole('button', { name: 'Add to…' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Mark as…' }));
    expect(await screen.findByRole('heading', { name: 'Mark 2 contacts' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await chooseOption(screen.getByRole('combobox', { name: 'Lifecycle' }), 'Lead');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(classify).toHaveBeenCalledWith('tenant', { customerIds: ['a', 'b'] }, { lifecycle: 'lead', temperature: '' }));
    expect(toast.success).toHaveBeenCalledWith('Changed 2 contacts.');
    expect(refresh).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText('2 selected')).toBeNull());
  });

  it('says a view reaches every page, and keeps the dialog open when refused', async () => {
    classify.mockResolvedValue({ error: 'Your role cannot change contacts.', matching: 0, changed: 0 });
    const user = userEvent.setup();
    render(<ClassifyContacts organizationId="tenant" target={{ view: { industry: 'roof' } }} count={1061} />);
    await user.click(screen.getByRole('button', { name: 'Mark as…' }));
    expect(await screen.findByText('Everyone in the current search and filters, on every page.')).toBeVisible();
    await chooseOption(screen.getByRole('combobox', { name: 'Lead temperature' }), 'Warm');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Your role cannot change contacts.')).toBeVisible();
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe('the Leads view of the directory', () => {
  const view: CustomerDirectoryView = { base: 'leads', search: '', stage: '', industry: 'roof', website: 'without', province: 'ON', lifecycle: 'customer', optional: [] };
  it('keeps its own address and never carries a lifecycle', () => {
    expect(directoryHref('tenant', view, { page: '2' })).toBe('/organizations/tenant/crm/leads?industry=roof&website=without&province=ON&page=2');
    expect(directoryHref('tenant', { ...view, base: undefined })).toContain('/crm/contacts?lifecycle=customer');
  });
  it('filters by the fields this business has, without a lifecycle filter', () => {
    render(<CustomerListToolbar organizationId="tenant" stages={[]} industries={[]} choices={[]} view={view} fields={['industry', 'province']} />);
    expect(screen.getByRole('searchbox', { name: 'Search leads' })).toBeInTheDocument();
    expect(screen.getByLabelText('Province')).toHaveValue('ON');
    expect(screen.getByLabelText('Industry')).toHaveValue('roof');
    expect(screen.queryByLabelText('Source status')).toBeNull();
    expect(screen.queryByText('Needs review')).toBeNull();
    expect(screen.queryByLabelText('Filter by lifecycle')).toBeNull();
  });
});
