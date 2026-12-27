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

/** Preview branch: the continuous layout draws every destination under a plain workspace heading. */
const route = vi.hoisted(() => ({ pathname: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => route.pathname }));
vi.mock('next/link', () => ({ default: ({ children, ...props }: { children: ReactNode }) => <a {...props}>{children}</a> }));
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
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
    expect(within(crm).getAllByRole('link').map((link) => link.textContent)).toEqual(['Contacts', 'Leads', 'Pipeline']);
    expect(within(crm).getByRole('link', { name: 'Contacts' })).toHaveAttribute('aria-current', 'page');
    const finance = nav().getByRole('group', { name: 'Finance' });
    expect(within(finance).getByRole('link', { name: 'Invoices' })).toHaveAttribute('href', `${base}/finance/invoices`);
    // No workspace Dashboard rows and no Workspaces directory heading.
    expect(nav().queryAllByRole('link', { name: 'Dashboard' })).toHaveLength(1);
    expect(nav().queryByText('Workspaces')).toBeNull();
  });

  it('draws headings that are labels, never controls', () => {
    route.pathname = `${base}/home`;
    sidebar();
    for (const heading of nav().getAllByRole('heading', { level: 2 })) {
      expect(heading.closest('a, button'), heading.textContent ?? '').toBeNull();
      expect(heading.querySelector('a, button, svg'), heading.textContent ?? '').toBeNull();
    }
    expect(nav().queryByRole('button', { name: /switch workspace|expand|collapse/i })).toBeNull();
  });

  it('selects Dashboard while a workspace overview is open, since the overview has no row of its own', () => {
    route.pathname = `${base}/crm`;
    sidebar();
    expect(nav().getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page');
  });

  it('keeps every destination reachable on the collapsed rail, each with its name', () => {
    route.pathname = `${base}/finance/invoices`;
    sidebar(false);
    expect(nav().getByRole('link', { name: 'Invoices' })).toHaveAttribute('aria-current', 'page');
    expect(nav().getByRole('link', { name: 'Dialer' })).toBeInTheDocument();
  });

  it('draws nothing the person may not open', () => {
    route.pathname = `${base}/home`;
    sidebar(true, ['customer.read', 'customer.create']);
    expect(nav().queryByRole('group', { name: 'Marketing' })).toBeNull();
    expect(nav().queryByRole('link', { name: 'Website' })).toBeNull();
  });
});
