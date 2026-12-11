// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { LayoutMenuItems } from '@/features/account/layout-menu';
import type { NavigationPreference } from '@/lib/navigation/layout-preference';

/** ADR-063: the account menu changes this browser's layout in place, without leaving the page. */
const action = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());
const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push }) }));
vi.mock('@/features/account/navigation-actions', () => ({ saveNavigationAction: action }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
beforeEach(() => {
  action.mockReset();
  refresh.mockReset();
  push.mockReset();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function open(navigation: NavigationPreference) {
  render(
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger>Account</DropdownMenuTrigger>
      <DropdownMenuContent><LayoutMenuItems navigation={navigation} /></DropdownMenuContent>
    </DropdownMenu>,
  );
}

describe('the account menu layout choice', () => {
  it('shows whether this browser follows the account default', () => {
    open({ layout: 'unified', accountDefault: 'unified', browserOverride: null });
    expect(screen.getByRole('menuitemradio', { name: 'Use my default' })).toHaveAttribute('aria-checked', 'true');
  });

  it('sets only this browser’s layout and redraws the current page', async () => {
    action.mockResolvedValue({ ok: true, preference: { layout: 'unified', accountDefault: null, browserOverride: 'unified' } });
    open({ layout: 'contextual', accountDefault: null, browserOverride: null });
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Keep workspaces visible' }));
    await waitFor(() => expect(action).toHaveBeenCalledWith({ browserOverride: 'unified' }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(push).not.toHaveBeenCalled();
  });

  it('clears the browser choice to follow the account default again', async () => {
    action.mockResolvedValue({ ok: true, preference: { layout: 'contextual', accountDefault: 'contextual', browserOverride: null } });
    open({ layout: 'unified', accountDefault: 'contextual', browserOverride: 'unified' });
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Use my default' }));
    await waitFor(() => expect(action).toHaveBeenCalledWith({ browserOverride: null }));
  });

  it('keeps the page as it was when saving fails', async () => {
    action.mockResolvedValue({ ok: false, error: 'Unable to save your navigation.' });
    open({ layout: 'contextual', accountDefault: null, browserOverride: null });
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Keep workspaces visible' }));
    await waitFor(() => expect(action).toHaveBeenCalled());
    expect(refresh).not.toHaveBeenCalled();
  });
});
