// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarProvider } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { OrgNav } from '@/features/shell/org-shell';
import { AREAS, areaHref } from '@/lib/navigation/workspaces';
import { projectShell } from '@/lib/navigation/shell';
import { ALL_CAPABILITIES, type Capability } from '@/lib/domain/tenancy/capabilities';

/** Preview branch: the continuous layout draws every destination under its workspace's name, which opens the workspace's Dashboard. */
const route = vi.hoisted(() => ({ pathname: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => route.pathname }));
vi.mock('next/link', () => ({ default: ({ children, ...props }: { children: ReactNode }) => <a {...props}>{children}</a> }));
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
  // Desktop: jsdom's own width is a tablet, where the sidebar starts as the icon rail.
  vi.stubGlobal('innerWidth', 1440);
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn().mockImplementation((query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const org = '11111111-1111-4111-8111-111111111111';
const base = `/organizations/${org}`;
const sections = (capabilities: readonly Capability[] = ALL_CAPABILITIES) => projectShell({ organizationId: org, enabledModules: new Set(['reception', 'billing', 'automations', 'assets']), featureAvailability: new Set(AREAS.flatMap((area) => area.featureKeys ?? [])), capabilities: new Set(capabilities), schedulableWork: true });
const sidebar = (open = true, capabilities?: readonly Capability[]) => render(<TooltipProvider><SidebarProvider defaultOpen={open}><OrgNav sections={sections(capabilities)} organizationId={org} layout="continuous" /></SidebarProvider></TooltipProvider>);
const nav = () => within(screen.getByRole('navigation', { name: 'This business' }));

describe('the continuous sidebar', () => {
  it('opens with Dashboard, Search, Calendar and Library, then every workspace as a labelled group of its pages', () => {
    route.pathname = `${base}/crm/contacts`;
    sidebar();
    expect(nav().getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', areaHref(org, 'home'));
    expect(nav().queryByRole('link', { name: 'Home' })).toBeNull();
    const crm = nav().getByRole('group', { name: 'CRM' });
    expect(within(crm).getAllByRole('link').map((link) => link.textContent)).toEqual(['CRM', 'Contacts', 'Leads', 'Pipeline']);
    expect(within(crm).getByRole('link', { name: 'CRM' })).toHaveAttribute('href', `${base}/crm`);
    expect(within(crm).getByRole('link', { name: 'Contacts' })).toHaveAttribute('aria-current', 'page');
    const finance = nav().getByRole('group', { name: 'Finance' });
    expect(within(finance).getByRole('link', { name: 'Invoices' })).toHaveAttribute('href', `${base}/finance/invoices`);
    // No workspace Dashboard rows and no Workspaces directory heading.
    expect(nav().queryAllByRole('link', { name: 'Dashboard' })).toHaveLength(1);
    expect(nav().queryByText('Workspaces')).toBeNull();
  });

  it('opens a workspace’s Dashboard from its heading, and never collapses or switches from it', () => {
    route.pathname = `${base}/home`;
    sidebar();
    for (const [name, path] of [['CRM', 'crm'], ['Communications', 'comms'], ['Finance', 'finance'], ['Studio', 'studio']]) {
      expect(within(nav().getByRole('heading', { level: 2, name })).getByRole('link')).toHaveAttribute('href', `${base}/${path}`);
    }
    expect(nav().queryByRole('button', { name: /switch workspace|expand|collapse/i })).toBeNull();
  });

  it('selects the workspace’s heading while its Dashboard is open, and only that', () => {
    route.pathname = `${base}/crm`;
    sidebar();
    expect(nav().getByRole('link', { name: 'CRM' })).toHaveAttribute('aria-current', 'page');
    expect(nav().getAllByRole('link').filter((link) => link.hasAttribute('aria-current'))).toHaveLength(1);
  });

  it('keeps every destination reachable on the collapsed rail, each with its name', () => {
    route.pathname = `${base}/finance/invoices`;
    sidebar(false);
    expect(nav().getByRole('link', { name: 'Invoices' })).toHaveAttribute('aria-current', 'page');
    expect(nav().getByRole('link', { name: 'Dialer' })).toBeInTheDocument();
    expect(nav().getByRole('link', { name: 'Finance dashboard' })).toHaveAttribute('href', `${base}/finance`);
  });

  it('draws nothing the person may not open', () => {
    route.pathname = `${base}/home`;
    sidebar(true, ['customer.read', 'customer.create']);
    expect(nav().queryByRole('group', { name: 'Marketing' })).toBeNull();
    expect(nav().queryByRole('link', { name: 'Website' })).toBeNull();
  });
});
