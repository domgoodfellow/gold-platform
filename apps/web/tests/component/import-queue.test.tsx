// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApplyImportForm, PrepareImport, QueuedImport } from '@/features/integrations/imports/apply-import-form';

const actions = vi.hoisted(() => ({ apply: vi.fn(), queue: vi.fn(), more: vi.fn() }));
const refresh = vi.hoisted(() => vi.fn());
vi.mock('@/features/integrations/imports/run-actions', () => ({ applyImportRunAction: actions.apply, queueImportRunAction: actions.queue, continueImportStagingAction: actions.more }));
const router = vi.hoisted(() => ({ refresh: () => {} }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
router.refresh = refresh;
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('a large import', () => {
  it('prepares one stretch after another until every row is read', async () => {
    actions.more.mockResolvedValueOnce({ error: null, staged: 8400, total: 27282 }).mockResolvedValueOnce({ error: null, staged: 27282, total: 27282 });
    render(<PrepareImport organizationId="org" runId="run" staged={100} total={27282} />);
    expect(screen.getByText('100 of 27,282 rows')).toBeVisible();
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('progressbar', { name: 'Rows prepared' })).toHaveAttribute('aria-valuenow', '27282');
    expect(actions.more).toHaveBeenCalledTimes(2);
  });

  it('says why preparing stopped and continues when asked, and never repeats a stretch that goes nowhere', async () => {
    actions.more.mockResolvedValueOnce({ error: 'The complete source is unavailable. Upload it again.', staged: 0, total: 0 });
    render(<PrepareImport organizationId="org" runId="run" staged={100} total={300} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('The complete source is unavailable.');
    actions.more.mockResolvedValue({ error: null, staged: 100, total: 300 });
    await userEvent.click(screen.getByRole('button', { name: 'Continue preparing' }));
    expect(await screen.findByText('Preparing stopped before every row was read.')).toBeVisible();
    expect(actions.more).toHaveBeenCalledTimes(3);
  });

  it('imports a few rows at once and queues many', async () => {
    actions.queue.mockResolvedValue({ error: null }); actions.apply.mockResolvedValue({ error: null });
    const user = userEvent.setup();
    const press = async (name: RegExp) => { await user.click(screen.getByRole('button', { name })); const again = screen.getAllByRole('button', { name }); await user.click(again[again.length - 1]); };
    const few = render(<ApplyImportForm organizationId="org" runId="run" readyCount={100} />);
    await press(/Import 100 contacts/);
    await waitFor(() => expect(actions.apply).toHaveBeenCalledTimes(1));
    few.unmount();
    render(<ApplyImportForm organizationId="org" runId="run" readyCount={27282} />);
    await press(/Import 27,282 contacts/);
    await waitFor(() => expect(actions.queue).toHaveBeenCalledTimes(1));
    expect(actions.apply).toHaveBeenCalledTimes(1);
  });

  it('shows how far the queue is and stops it', async () => {
    actions.queue.mockResolvedValue({ error: null });
    render(<QueuedImport organizationId="org" runId="run" done={0} total={27282} />);
    expect(screen.getByText('It starts within a minute. You can leave this page.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Stop importing' }));
    await waitFor(() => expect(actions.queue).toHaveBeenCalledTimes(1));
    expect(actions.queue.mock.calls[0][1].get('stop')).toBe('1');
  });
});
