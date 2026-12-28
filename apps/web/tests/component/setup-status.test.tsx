// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountMenu } from '@/components/navigation/account-menu';
import { AppShell } from '@/components/layout/app-shell';
import { WorkspaceHeader } from '@/components/headers/workspace-header';
import { WorkspaceRailProvider } from '@/components/panels/workspace-right-rail';
import { Sidebar, SidebarFooter } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { showsSetupStatus } from '@/lib/navigation/shell';

/**
 * What left the header is in the account menu, at every width: Finish setup while the business is
 * in SETUP, and Activity and Help for this page, whose panels open beside the page with focus in
 * them and hand it back when closed.
 */
const ORG = '11111111-1111-4111-8111-111111111111';
vi.mock('next/navigation', () => ({ usePathname: () => '/organizations/11111111-1111-4111-8111-111111111111/crm' }));

const width = (value: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, value });
beforeEach(() => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({ matches: window.innerWidth < 768, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function Shell({ setup, panels = true }: { setup?: { required: number | null }; panels?: boolean }) {
  return <TooltipProvider><WorkspaceRailProvider organizationActivity={panels ? <p>Recent history</p> : undefined} organizationHelp={panels ? <h2 tabIndex={-1}>Help for CRM</h2> : undefined}>
    <AppShell header={<WorkspaceHeader navigationTrigger />} sidebar={<Sidebar collapsible="icon" mobileSide="right"><SidebarFooter><AccountMenu email="owner@example.test" displayName="Owner" signOutAction={vi.fn()} setup={setup} /></SidebarFooter></Sidebar>}><p>Page</p></AppShell>
  </WorkspaceRailProvider></TooltipProvider>;
}
const account = () => screen.getByRole('button', { name: /^O\s*Owner/ });

describe('the account menu holds what the header no longer does', () => {
  it('links to Setup with the required steps left, and only while the business is in SETUP', async () => {
    width(1440);
    const user = userEvent.setup();
    const view = render(<Shell setup={{ required: 2 }} />);
    await user.click(account());
    const setup = screen.getByRole('menuitem', { name: /^Finish setup\s*2 left$/ });
    expect(setup).toHaveAttribute('href', `/organizations/${ORG}/setup`);
    await user.keyboard('{Escape}');
    view.rerender(<Shell setup={{ required: null }} />);
    await user.click(account());
    expect(screen.getByRole('menuitem', { name: 'Finish setup' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    view.rerender(<Shell />);
    await user.click(account());
    expect(screen.queryByRole('menuitem', { name: /setup/i })).toBeNull();
  });

  it.each([['Activity', 'Organization activity'], ['Help for this page', 'Help']])('opens %s with focus in its panel, and closing returns focus to the menu', async (row, name) => {
    width(1440);
    const user = userEvent.setup();
    render(<Shell />);
    await user.click(account());
    await user.click(screen.getByRole('menuitem', { name: row }));
    const panel = await screen.findByRole('dialog', { name });
    await waitFor(() => expect(panel.contains(document.activeElement)).toBe(true));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name })).toBeNull();
    expect(account()).toHaveFocus();
  });

  it('on a phone closes the Menu first, and closing the panel returns focus to Menu', async () => {
    width(390);
    const user = userEvent.setup();
    render(<Shell />);
    await user.click(screen.getByRole('button', { name: 'Menu' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Sidebar' })).getByRole('button', { name: /Owner/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Activity' }));
    const panel = await screen.findByRole('dialog', { name: 'Organization activity' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Sidebar' })).toBeNull());
    await waitFor(() => expect(panel.contains(document.activeElement)).toBe(true));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Menu' })).toHaveFocus();
  });

  it('offers neither panel where the shell supplies none: Administration and recovery', async () => {
    width(1440);
    const user = userEvent.setup();
    render(<Shell panels={false} />);
    await user.click(account());
    expect(screen.queryByRole('menuitem', { name: 'Activity' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Help for this page' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'Help & documentation' })).toBeInTheDocument();
  });
});

describe('where first-run personal setup may open', () => {
  it('belongs to this business’s own pages only', () => {
    expect(showsSetupStatus(`/organizations/${ORG}/home`, ORG)).toBe(true);
    expect(showsSetupStatus(`/organizations/${ORG}/settings/branding?x=1`, ORG)).toBe(true);
    expect(showsSetupStatus(`/organizations/${ORG}/crm/contacts/`, ORG)).toBe(true);
  });
  it('never opens in Administration, on the Setup pages, on account pages or for another business', () => {
    expect(showsSetupStatus(`/organizations/${ORG}/administration`, ORG)).toBe(false);
    expect(showsSetupStatus(`/organizations/${ORG}/administration/organizations`, ORG)).toBe(false);
    expect(showsSetupStatus(`/organizations/${ORG}/setup`, ORG)).toBe(false);
    expect(showsSetupStatus(`/organizations/${ORG}/setup/proposal`, ORG)).toBe(false);
    expect(showsSetupStatus('/settings/account', ORG)).toBe(false);
    expect(showsSetupStatus('/organizations/org-2/home', ORG)).toBe(false);
  });
});
