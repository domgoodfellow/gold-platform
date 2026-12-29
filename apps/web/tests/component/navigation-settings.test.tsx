// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarProvider } from '@/components/ui/sidebar';
import { NavigationSettings } from '@/features/account/navigation-settings';
import type { NavigationPreference } from '@/lib/navigation/layout-preference';
import { chooseOption } from '../support/select-field';

/**
 * ADR-068: Settings › Display › Sidebar navigation is the one place the sidebar's arrangement is
 * chosen. The account default and this browser's choice stay apart; stored values are unchanged.
 */
const action = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ usePathname: () => '/settings/account/display', useRouter: () => ({ refresh }) }));
vi.mock('@/features/account/navigation-actions', () => ({ saveNavigationAction: action, finishPersonalSetupAction: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
beforeEach(() => {
  action.mockReset();
  refresh.mockReset();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const show = (preference: NavigationPreference) => render(<NavigationSettings preference={preference} appearance={{}} />);
const defaults = () => within(screen.getByRole('group', { name: 'Default navigation' }));
const browser = () => screen.getByRole('combobox', { name: 'This browser' });

describe('Sidebar navigation settings', () => {
  it('names the section and offers every layout, by what it changes', () => {
    show({ layout: 'continuous', accountDefault: null, browserOverride: null });
    expect(screen.getByRole('heading', { level: 2, name: 'Sidebar navigation' })).toBeInTheDocument();
    expect(defaults().getAllByRole('radio').map((radio) => document.getElementById(radio.getAttribute('aria-labelledby')!)?.textContent))
      .toEqual(['One workspace at a time', 'Keep workspaces visible', 'All destinations']);
    expect(screen.queryByText(/continuous|contextual|unified/i)).toBeNull();
  });

  it('shows what an account with no saved default draws: All destinations, following this browser', () => {
    show({ layout: 'continuous', accountDefault: null, browserOverride: null });
    expect(defaults().getByRole('radio', { name: 'All destinations' })).toBeChecked();
    expect(browser()).toHaveTextContent('Use account default');
  });

  it('keeps an existing saved default and a browser choice as they are', () => {
    show({ layout: 'continuous', accountDefault: 'contextual', browserOverride: 'continuous' });
    expect(defaults().getByRole('radio', { name: 'One workspace at a time' })).toBeChecked();
    expect(browser()).toHaveTextContent('All destinations');
  });

  it('saves a default an account may store, and nothing else', async () => {
    action.mockResolvedValue({ ok: true, preference: { layout: 'contextual', accountDefault: 'contextual', browserOverride: null } });
    show({ layout: 'continuous', accountDefault: null, browserOverride: null });
    await userEvent.click(defaults().getByRole('radio', { name: 'One workspace at a time' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save navigation' }));
    await waitFor(() => expect(action).toHaveBeenCalledWith({ accountDefault: 'contextual' }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it('saves All destinations as the default by clearing the stored layout, with no new stored value', async () => {
    action.mockResolvedValue({ ok: true, preference: { layout: 'continuous', accountDefault: null, browserOverride: null } });
    show({ layout: 'unified', accountDefault: 'unified', browserOverride: null });
    await userEvent.click(defaults().getByRole('radio', { name: 'All destinations' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save navigation' }));
    await waitFor(() => expect(action).toHaveBeenCalledWith({ accountDefault: null }));
  });

  it('sets this browser only, and Use account default removes the browser choice', async () => {
    action.mockResolvedValue({ ok: true, preference: { layout: 'continuous', accountDefault: 'contextual', browserOverride: 'continuous' } });
    show({ layout: 'contextual', accountDefault: 'contextual', browserOverride: null });
    await chooseOption(browser(), 'All destinations');
    await userEvent.click(screen.getByRole('button', { name: 'Save navigation' }));
    await waitFor(() => expect(action).toHaveBeenCalledWith({ browserOverride: 'continuous' }));

    action.mockReset();
    action.mockResolvedValue({ ok: true, preference: { layout: 'contextual', accountDefault: 'contextual', browserOverride: null } });
    await chooseOption(browser(), 'Use account default');
    await userEvent.click(screen.getByRole('button', { name: 'Save navigation' }));
    await waitFor(() => expect(action).toHaveBeenCalledWith({ browserOverride: null }));
  });

  it('keeps the choices unsaved, with the reason, when saving fails', async () => {
    action.mockResolvedValue({ ok: false, error: 'Unable to save your navigation. Your choices remain unsaved.' });
    show({ layout: 'continuous', accountDefault: null, browserOverride: null });
    await userEvent.click(defaults().getByRole('radio', { name: 'Keep workspaces visible' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save navigation' }));
    expect(await screen.findByText('Unable to save your navigation. Your choices remain unsaved.')).toBeInTheDocument();
    expect(defaults().getByRole('radio', { name: 'Keep workspaces visible' })).toBeChecked();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('hides a closed sidebar completely in this browser, without an account write', async () => {
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) });
    render(<SidebarProvider><NavigationSettings preference={{ layout: 'continuous', accountDefault: null, browserOverride: null }} appearance={{}} /></SidebarProvider>);
    await chooseOption(screen.getByRole('combobox', { name: 'When the sidebar is closed' }), 'Hide it completely');
    expect(document.cookie).not.toContain('sidebar_closed=hidden');
    await userEvent.click(screen.getByRole('button', { name: 'Save navigation' }));
    expect(document.cookie).toContain('sidebar_closed=hidden');
    expect(action).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Save navigation' })).toBeDisabled();
  });
});
