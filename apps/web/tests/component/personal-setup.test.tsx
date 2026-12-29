// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PersonalSetup } from '@/features/account/personal-setup';

/** ADR-063: the first-run setup saves only what the person chose, and keeps their choices on failure. */
const action = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ refresh }) }));
vi.mock('@/features/account/navigation-actions', () => ({ finishPersonalSetupAction: action }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
beforeEach(() => {
  action.mockReset();
  refresh.mockReset();
  window.sessionStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('first-run personal setup', () => {
  it('uses the defaults without saving any preference, and is not offered again', async () => {
    action.mockResolvedValue({ ok: true });
    render(<PersonalSetup mode="first-run" appearance={{}} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Use defaults' }));
    await waitFor(() => expect(action).toHaveBeenCalledWith({ outcome: 'skipped' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('saves only the navigation the person changed, leaving appearance alone', async () => {
    action.mockResolvedValue({ ok: true });
    render(<PersonalSetup mode="first-run" appearance={{ density: 'compact' }} />);
    await userEvent.click(await screen.findByRole('radio', { name: 'Keep workspaces visible' }));
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(action).toHaveBeenCalledWith({ outcome: 'completed', navigation: 'unified' }));
  });

  it('keeps the selections and stays open when saving fails', async () => {
    action.mockResolvedValue({ ok: false, error: 'Unable to save your navigation. Your choice remains unsaved.' });
    render(<PersonalSetup mode="first-run" appearance={{}} />);
    await userEvent.click(await screen.findByRole('radio', { name: 'Keep workspaces visible' }));
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Your choice remains unsaved.');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('radio', { name: 'Keep workspaces visible' })).toBeChecked();
    action.mockResolvedValue({ ok: true });
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(action).toHaveBeenLastCalledWith({ outcome: 'completed', navigation: 'unified' }));
  });

  it('closing puts it off for this tab only, without recording anything', async () => {
    render(<PersonalSetup mode="first-run" appearance={{}} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(action).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem('gildops.personal-setup.later')).toBe('1');
  });
});

describe('the guided setup reopened from Settings', () => {
  it('starts from the saved choices and cancels without writing', async () => {
    const onOpenChange = vi.fn();
    render(<PersonalSetup mode="replay" open onOpenChange={onOpenChange} navigation={{ layout: 'contextual', accountDefault: 'unified', browserOverride: 'contextual' }} appearance={{}} />);
    expect(screen.getByRole('radio', { name: 'Keep workspaces visible' })).toBeChecked();
    expect(screen.queryByRole('button', { name: 'Use defaults' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(action).not.toHaveBeenCalled();
  });
});
