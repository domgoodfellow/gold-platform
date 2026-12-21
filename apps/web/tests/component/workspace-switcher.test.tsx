// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarProvider } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { VisualScope } from '@/components/ui/visual-scope';
import { OrgNav } from '@/features/shell/org-shell';
import { WorkspaceCrumbsProvider, WorkspaceCrumbSlot, PageCrumbs } from '@/components/navigation/workspace-crumbs';
import { AREAS, areaHref } from '@/lib/navigation/workspaces';
import { projectShell } from '@/lib/navigation/shell';
import { workspaceSwitcher } from '@/lib/navigation/workspace-switcher';
import { NavigationLayoutChoice } from '@/features/account/navigation-layout-choice';
import { ALL_CAPABILITIES, type Capability } from '@/lib/domain/tenancy/capabilities';

/** ADR-063: the focused layout's heading switches workspace directly, in the sidebar, the rail and the phone menu. */
const route = vi.hoisted(() => ({ pathname: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => route.pathname }));
vi.mock('next/link', () => ({ default: ({ children, ...props }: { children: ReactNode }) => <a {...props}>{children}</a> }));
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn().mockImplementation((query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const org = '11111111-1111-4111-8111-111111111111';
const base = `/organizations/${org}`;
const sections = (capabilities: readonly Capability[] = ALL_CAPABILITIES) => projectShell({ organizationId: org, enabledModules: new Set(['reception', 'billing', 'automations', 'assets']), featureAvailability: new Set(AREAS.flatMap(area => area.featureKeys ?? [])), capabilities: new Set(capabilities), schedulableWork: true });
const nav = () => within(screen.getByRole('navigation', { name: 'This business' }));
const sidebar = (open = true, layout: 'contextual' | 'unified' = 'contextual', capabilities?: readonly Capability[]) => render(<TooltipProvider><SidebarProvider defaultOpen={open}><OrgNav sections={sections(capabilities)} organizationId={org} layout={layout} /></SidebarProvider></TooltipProvider>);

describe('switching workspace from the focused layout', () => {
  it.each([true, false])('opens another workspace\'s Dashboard from the heading (sidebar open=%s)', async (open) => {
    route.pathname = `${base}/crm/contacts`;
    sidebar(open);
    const user = userEvent.setup();
    const trigger = nav().getByRole('button', { name: 'CRM, switch workspace' });
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    // Home stays its own destination beside the switcher.
    expect(nav().getByRole('link', { name: 'Home' })).toHaveAttribute('href', areaHref(org, 'home'));
    // The heading is identity, not a selected page; Contacts stays the current page.
    expect(trigger).not.toHaveAttribute('aria-current');
    expect(nav().getByRole('link', { name: 'Contacts' })).toHaveAttribute('aria-current', 'page');
    await user.click(trigger);
    const menu = within(screen.getByRole('menu'));
    expect(menu.getByRole('menuitem', { name: 'Finance' })).toHaveAttribute('href', areaHref(org, 'finance'));
    expect(menu.getByRole('menuitem', { name: 'CRM' })).toHaveAttribute('aria-current', 'true');
  });

  it('works by keyboard alone and returns focus to the heading on Escape', async () => {
    route.pathname = `${base}/crm/contacts`;
    sidebar(false);
    const user = userEvent.setup();
    const trigger = nav().getByRole('button', { name: 'CRM, switch workspace' });
    trigger.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('menu')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it('lists only workspaces the member\'s projection holds', async () => {
    route.pathname = `${base}/crm/contacts`;
    const restricted: Capability[] = ['customer.read'];
    sidebar(true, 'contextual', restricted);
    await userEvent.click(nav().getByRole('button', { name: 'CRM, switch workspace' }));
    const offered = within(screen.getByRole('menu')).getAllByRole('menuitem').map(item => item.getAttribute('href'));
    expect(offered).toEqual(workspaceSwitcher(sections(restricted), route.pathname, 'contextual').items.map(item => item.href));
  });

  it('switches from Studio\'s entered context in the visible layout too', async () => {
    route.pathname = `${base}/studio`;
    sidebar(true, 'unified');
    await userEvent.click(nav().getByRole('button', { name: 'Studio, switch workspace' }));
    expect(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Finance' })).toHaveAttribute('href', areaHref(org, 'finance'));
  });

  it('offers the same workspaces, names and Dashboards from either layout', async () => {
    const offered = async (layout: 'contextual' | 'unified', path: string, heading: string) => {
      route.pathname = `${base}/${path}`;
      sidebar(true, layout);
      await userEvent.click(nav().getByRole('button', { name: heading }));
      const items = within(screen.getByRole('menu')).getAllByRole('menuitem').map((item) => [item.textContent, item.getAttribute('href')]);
      cleanup();
      return items;
    };
    const focused = await offered('contextual', 'crm/contacts', 'CRM, switch workspace');
    expect(focused.map(([label]) => label)).toEqual(['CRM', 'Communications', 'Marketing', 'Support', 'Work', 'Finance', 'Automations', 'AI', 'Studio']);
    expect(await offered('unified', 'studio', 'Studio, switch workspace')).toEqual(focused);
    expect(focused).toContainEqual(['AI', areaHref(org, 'ai')]);
    expect(focused).toContainEqual(['Automations', areaHref(org, 'automations')]);
  });

  it('offers switching in the phone location menu, apart from the workspace\'s own pages', async () => {
    route.pathname = `${base}/crm/contacts`;
    const projection = sections();
    render(<WorkspaceCrumbsProvider navigation={{ organizationId: org, sections: projection, workspaces: workspaceSwitcher(projection, route.pathname, 'contextual') }}><WorkspaceCrumbSlot /><PageCrumbs crumbs={[]} current="Contacts" /></WorkspaceCrumbsProvider>);
    await userEvent.click(screen.getByRole('button', { name: 'Navigate within current section or switch workspace' }));
    const workspaces = within(screen.getByRole('group', { name: 'Workspaces' }));
    expect(workspaces.getByRole('menuitem', { name: 'Finance' })).toHaveAttribute('href', areaHref(org, 'finance'));
    expect(workspaces.queryByRole('menuitem', { name: 'Contacts' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'Contacts' })).toHaveAttribute('aria-current', 'page');
  });
});

describe('density is independent of the visual style', () => {
  it('switches on the governed layer only for a preset or shape, never for density alone', () => {
    const scope = (selection: Parameters<typeof VisualScope>[0]['selection']) => render(<VisualScope selection={selection} data-testid="scope" />).getByTestId('scope');
    const density = scope({ density: 'compact' });
    expect(density).not.toHaveAttribute('data-visual-system');
    expect(density).toHaveAttribute('data-density', 'compact');
    expect(density.style.getPropertyValue('--page-gap')).toBe('0.75rem');
    cleanup();
    expect(scope({ preset: 'layered' })).toHaveAttribute('data-visual-system');
    cleanup();
    expect(scope({ shape: 'soft' })).toHaveAttribute('data-visual-system');
    cleanup();
    expect(scope({})).not.toHaveAttribute('data-visual-system');
  });
});

describe('choosing a layout from samples', () => {
  it('names each choice by its layout alone and keeps the samples out of reach', async () => {
    route.pathname = '/settings/account/appearance';
    const onChange = vi.fn();
    render(<TooltipProvider><SidebarProvider><NavigationLayoutChoice legend="My default layout" value="contextual" onChange={onChange} Navigation={OrgNav} sections={sections()} organizationId={org} /></SidebarProvider></TooltipProvider>);
    const group = screen.getByRole('group', { name: 'My default layout' });
    expect(within(group).getAllByRole('radio').map((radio) => radio.getAttribute('aria-labelledby') && document.getElementById(radio.getAttribute('aria-labelledby')!)?.textContent)).toEqual(['One workspace at a time', 'Keep workspaces visible']);
    expect(within(group).getByRole('radio', { name: 'One workspace at a time' })).toBeChecked();
    // Both samples are drawn, but neither offers a link, a button or a navigation landmark.
    expect(group.querySelectorAll('[data-layout-sample]')).toHaveLength(2);
    expect(within(group).queryAllByRole('link')).toHaveLength(0);
    expect(within(group).queryAllByRole('navigation')).toHaveLength(0);
    group.querySelectorAll('[data-layout-sample]').forEach((sample) => {
      expect(sample.closest('[data-slot=radio-card-preview]')).toHaveAttribute('inert');
      expect(sample.closest('[data-slot=radio-card-preview]')).toHaveAttribute('aria-hidden', 'true');
    });
    await userEvent.click(within(group).getByRole('radio', { name: 'Keep workspaces visible' }));
    expect(onChange).toHaveBeenCalledWith('unified');
  });
});

describe('layout samples outside a business', () => {
  it('draws both layouts on one sample business when no business sidebar is at hand', () => {
    route.pathname = '/settings/account/appearance';
    render(<TooltipProvider><SidebarProvider><NavigationLayoutChoice legend="My default layout" value="unified" onChange={vi.fn()} Navigation={OrgNav} /></SidebarProvider></TooltipProvider>);
    const samples = [...document.querySelectorAll('[data-layout-sample]')];
    expect(samples.map((sample) => sample.getAttribute('data-layout-sample'))).toEqual(['contextual', 'unified']);
    // The same workspace and page in both: CRM, with Contacts selected.
    for (const sample of samples) {
      expect(sample.textContent).toContain('CRM');
      expect(sample.querySelector('[aria-current="page"]')?.textContent).toBe('Contacts');
    }
    expect(samples[0]!.querySelector('[data-workspace-switcher]')).not.toBeNull();
    expect(samples[1]!.querySelector('[data-workspace-switcher]')).toBeNull();
  });
});
