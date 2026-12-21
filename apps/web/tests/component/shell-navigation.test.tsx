// @vitest-environment jsdom
import { useEffect, type ReactNode } from 'react';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar';
import { NavigationActivityContext } from '@/components/navigation/activity-context';
import { AccountMenu } from '@/components/navigation/account-menu';
import { SettingsNav } from '@/components/navigation/settings-nav';
import { projectSettingsNav } from '@/lib/navigation/settings';
import { NAV_ICONS, OrgNav } from '@/features/shell/org-shell';
import { TelephoneDeviceProvider, useTelephoneDevice } from '@/features/communications/voice/telephone-device';
import { projectShell, withAdministration } from '@/lib/navigation/shell';
import { PLATFORM_CAPABILITIES } from '@/lib/domain/platform/permissions';
import { AREAS } from '@/lib/navigation/workspaces';
import { ALL_CAPABILITIES } from '@/lib/domain/tenancy/capabilities';
import { TooltipProvider } from '@/components/ui/tooltip';
import { CompactContextSwitcher } from '@/components/navigation/context-switcher';
import { WorkspaceCrumbsProvider, WorkspaceCrumbSlot, PageCrumbs } from '@/components/navigation/workspace-crumbs';
import { PageHeader } from '@/components/headers/page-header';
import { CollectionHeader } from '@/components/patterns/collection-header';
import { WorkspaceHeader } from '@/components/headers/workspace-header';
import { WorkspaceRailProvider } from '@/components/panels/workspace-right-rail';

const route = vi.hoisted(() => ({ pathname: '/organizations/11111111-1111-4111-8111-111111111111/home' }));
const telephone = vi.hoisted(() => ({ created: vi.fn(), destroyed: vi.fn() }));
vi.mock('@/features/communications/voice/conference-actions', () => ({
  mintBrowserTokenAction: vi.fn().mockResolvedValue({ ok: true, data: { token: 'offline-test-token' } }),
}));
vi.mock('@twilio/voice-sdk', () => ({ Device: class {
  handlers = new Map<string, () => void>();
  constructor() { telephone.created(); }
  on(event: string, handler: () => void) { this.handlers.set(event, handler); }
  async register() { this.handlers.get('registered')?.(); }
  async connect() { return { on: vi.fn(), disconnect: vi.fn() }; }
  destroy() { telephone.destroyed(); }
} }));
vi.mock('next/navigation', () => ({ usePathname: () => route.pathname }));
vi.mock('next/link', () => ({ default: ({ children, ...props }: { children: ReactNode }) => <a {...props}>{children}</a> }));
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn().mockImplementation((query: string) => ({
    matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  })) });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const gold = { id: 'gold', name: 'GildOps', role: 'Owner', operationalState: 'live' as const };
const pneu = { id: 'pneu', name: 'Pneu3L', role: 'Admin', operationalState: 'live' as const };
describe('the context menu lists organizations only', () => {
  it('names GildOps as the current organization and offers only real businesses', async () => {
    const user = userEvent.setup();
    render(<CompactContextSwitcher mark={<span>G</span>} current={{ kind: 'business', organizationId: 'gold', name: 'GildOps', role: 'Owner' }} organizations={[gold, pneu]} />);
    await user.click(screen.getByRole('button', { name: /Switch context - currently GildOps/ }));
    expect(screen.getByText('Businesses')).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Pneu3L/ })).toHaveAttribute('href', '/organizations/pneu/home');
    expect(screen.queryByRole('menuitem', { name: /GildOps/ })).not.toBeInTheDocument();
    expect(screen.queryByText('System')).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /Platform|Administration/ })).not.toBeInTheDocument();
  });
});

describe('Administration inside GildOps', () => {
  it.each([1440, 390])('keeps organization provider navigation scoped at %i pixels across nested routes and back', async width => {
    const user = userEvent.setup();
    vi.stubGlobal('innerWidth', width);
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn().mockImplementation((query: string) => ({ matches: width < 768, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) });
    for (const fullAccess of [true, false]) {
      const sections = withAdministration(business(), org, new Set(fullAccess ? PLATFORM_CAPABILITIES : ['platform.providers'] as const));
      const element = () => <TooltipProvider><SidebarProvider><SidebarTrigger /><OrgNav sections={sections} organizationId={org} /></SidebarProvider></TooltipProvider>;
      route.pathname = `${base}/administration/organizations/target/providers`;
      const { rerender } = render(element());
      if (width < 768) await user.click(screen.getByRole('button', { name: 'Menu' }));
      for (const suffix of ['providers', 'providers/numbers', 'providers']) {
        route.pathname = `${base}/administration/organizations/target/${suffix}`;
        rerender(element());
        expect(screen.getByRole('link', { name: fullAccess ? 'Organizations' : 'Providers' })).toHaveAttribute('aria-current', 'page');
        if (!fullAccess) expect(screen.queryByRole('link', { name: 'Organizations' })).toBeNull();
      }
      cleanup();
    }
  });
  it('uses the shared workspace identity row and the same Dashboard icon as other workspaces', () => {
    route.pathname = `${base}/administration`;
    render(view(withAdministration(business(), org, new Set(PLATFORM_CAPABILITIES))));
    const heading = screen.getByRole('heading', {name:'Administration'});
    expect(heading.closest('[data-workspace-heading]')).not.toBeNull();
    expect(heading.querySelector('[data-workspace-icon]')).not.toBeNull();
    expect(NAV_ICONS['platform-overview']).toBe(NAV_ICONS['workspace-dashboard']);
    expect(screen.getByRole('link', {name:'Dashboard'})).toHaveAttribute('aria-current','page');
  });
  const org = '11111111-1111-4111-8111-111111111111';
  const base = `/organizations/${org}`;
  const business = () => projectShell({ organizationId: org, enabledModules: new Set(['reception', 'billing']), featureAvailability: new Set(AREAS.flatMap((area) => area.featureKeys ?? [])), capabilities: new Set(ALL_CAPABILITIES) });
  const view = (sections: ReturnType<typeof business>) => <TooltipProvider><SidebarProvider><OrgNav sections={sections} organizationId={org} /></SidebarProvider></TooltipProvider>;

  it('is one private row among the workspaces, and absent without platform authority', () => {
    route.pathname = `${base}/home`;
    const { rerender } = render(view(withAdministration(business(), org, new Set(PLATFORM_CAPABILITIES))));
    expect(screen.getAllByRole('link', { name: 'Administration' })).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Administration' })).toHaveAttribute('href', `${base}/administration`);
    expect(screen.queryByRole('link', { name: 'Providers' })).not.toBeInTheDocument();
    rerender(view(business()));
    expect(screen.queryByRole('link', { name: 'Administration' })).not.toBeInTheDocument();
  });

  it('opens a contextual hierarchy with a way back, the current page marked and keyboard disclosure', async () => {
    const user = userEvent.setup();
    route.pathname = `${base}/administration/providers/twilio`;
    render(view(withAdministration(business(), org, new Set(PLATFORM_CAPABILITIES))));
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', `${base}/home`);
    expect(screen.queryByRole('link', { name: 'CRM' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Providers' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('link', { name: 'Meters' })).not.toBeInTheDocument();
    const expand = screen.getByRole('button', { name: 'Expand Developer' });
    expand.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('link', { name: 'Meters' })).toHaveAttribute('href', `${base}/administration/developer/meters`);
    await user.click(screen.getByRole('button', { name: 'Collapse Infrastructure' }));
    expect(screen.queryByRole('link', { name: 'Providers' })).not.toBeInTheDocument();
    // No plan, price or cost page is in Administration: they are GildOps' Finance (ADR-057).
    for (const name of ['Plans', 'Billing', 'Vendor rates', 'Usage & economics', 'Package economics', 'Portfolio economics']) {
      expect(screen.queryByRole('link', { name })).not.toBeInTheDocument();
    }
  });

  it('keeps GildOps’ money in Finance, inside the same shell as Administration', () => {
    route.pathname = `${base}/finance/subscriptions`;
    render(view(withAdministration(business(), org, new Set(PLATFORM_CAPABILITIES))));
    expect(screen.getByRole('link', { name: 'Subscriptions' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Costs' })).toHaveAttribute('href', `${base}/finance/costs`);
    expect(screen.getByRole('link', { name: 'Economics' })).toHaveAttribute('href', `${base}/finance/economics`);
    expect(screen.queryByRole('link', { name: 'Administration' })).not.toBeInTheDocument();
  });
});

describe('workspace header icon utilities', () => {
  it('keeps visible controls icon-only, accessible and keyboard operable', async () => {
    const user = userEvent.setup();
    render(
      <TooltipProvider delayDuration={0}>
        <WorkspaceRailProvider>
          <WorkspaceHeader utilities={[
            { key: 'team', label: 'Team', href: '/organizations/gold/settings/access' },
            { key: 'connections', label: 'Connections', href: '/organizations/gold/settings/connections' },
          ]} />
        </WorkspaceRailProvider>
      </TooltipProvider>,
    );
    const team = screen.getByRole('link', { name: 'Team' });
    const connections = screen.getByRole('link', { name: 'Connections' });
    const agent = screen.getByRole('button', { name: 'Agent' });
    expect(agent).not.toHaveAttribute('href');
    expect(agent.querySelector('svg')).toHaveClass('lucide-bot');
    expect(screen.queryByRole('link', { name: 'Agent' })).not.toBeInTheDocument();
    for (const control of [team, connections, agent]) {
      expect(control.textContent).toBe('');
      expect(control.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
      await user.tab();
      expect(control).toHaveFocus();
    }
    expect(team).toHaveAttribute('href', '/organizations/gold/settings/access');
    expect(connections).toHaveAttribute('href', '/organizations/gold/settings/connections');
    await user.keyboard('{Enter}');
    expect(agent).toHaveAttribute('aria-pressed', 'true');
    await user.keyboard(' ');
    expect(agent).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Settings' })).not.toBeInTheDocument();
  });
});


describe('contextual sidebar rendering', () => {
  it('selects Contacts or Pipeline for CRM editors without a duplicate Settings branch', () => {
    vi.stubGlobal('innerWidth', 1440);
    const org = '11111111-1111-4111-8111-111111111111';
    const sections = projectShell({ organizationId: org, enabledModules: new Set(['reception']), featureAvailability: new Set(AREAS.flatMap(area => area.featureKeys ?? [])), capabilities: new Set(ALL_CAPABILITIES) });
    for (const [suffix, owner] of [['relationship-stages', 'Contacts'], ['fields', 'Contacts'], ['opportunity-stages', 'Pipeline']]) {
      route.pathname = `/organizations/${org}/crm/configuration/${suffix}`;
      render(<TooltipProvider><SidebarProvider><OrgNav sections={sections} organizationId={org} /></SidebarProvider></TooltipProvider>);
      expect(screen.getByRole('link', { name: new RegExp(`^${owner}$`) })).toHaveAttribute('aria-current', 'page');
      expect(screen.queryByRole('button', { name: 'Settings' })).toBeNull();
      expect(screen.queryByRole('link', { name: 'Settings' })).toBeNull();
      cleanup();
    }
    vi.unstubAllGlobals();
  });

  it('changes navigation on route updates while retaining the registered telephone runtime', async () => {
    const org = '11111111-1111-4111-8111-111111111111';
    const sections = projectShell({ organizationId: org, enabledModules: new Set(['reception']), featureAvailability: new Set(AREAS.flatMap((area) => area.featureKeys ?? [])), capabilities: new Set(ALL_CAPABILITIES) });
    const mounted = vi.fn();
    const unmounted = vi.fn();
    function RuntimeProbe() {
      const device = useTelephoneDevice();
      useEffect(() => { mounted(); return unmounted; }, []);
      return <button data-testid="runtime" onClick={() => void device.connectToRoom('test-room', { callId: 'call-1', contactLabel: 'Local SDK fixture' })}>{device.status} {device.activeCall?.callId}</button>;
    }
    const view = () => <TelephoneDeviceProvider organizationId={org}><TooltipProvider><SidebarProvider><RuntimeProbe /><OrgNav sections={sections} organizationId={org} /></SidebarProvider></TooltipProvider></TelephoneDeviceProvider>;
    route.pathname = `/organizations/${org}/home`;
    const { rerender } = render(view());
    telephone.created.mockClear();
    telephone.destroyed.mockClear();
    const runtime = screen.getByTestId('runtime');
    await userEvent.click(runtime);
    await waitFor(() => expect(runtime).toHaveTextContent('ready'));
    expect(screen.getByRole('link', { name: 'CRM' })).toHaveAttribute('href', `/organizations/${org}/crm`);
    expect(screen.queryByRole('link', { name: 'Contacts' })).not.toBeInTheDocument();
    route.pathname = `/organizations/${org}/crm/contacts/123`;
    rerender(view());
    expect(screen.getByRole('link', { name: 'Contacts' })).toHaveAttribute('aria-current', 'page');
    // ADR-047: the workspace heading is the way to CRM's Home, and it is not current on a child page.
    expect(screen.queryByRole('link', { name: 'Overview' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', `/organizations/${org}/crm`);
    expect(screen.getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', `/organizations/${org}/home`);
    route.pathname = `/organizations/${org}/calls`;
    rerender(view());
    expect(screen.getByRole('link', { name: 'Dialer' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('link', { name: 'Contacts' })).not.toBeInTheDocument();
    for (const path of ['comms/configuration/calling', 'settings/general']) { route.pathname = `/organizations/${org}/${path}`; rerender(view()); expect(runtime).toHaveTextContent('call-1'); }
    route.pathname = `/organizations/${org}/home`;
    rerender(view());
    expect(screen.getByRole('button', { name: 'Library' })).toBeInTheDocument();
    expect(screen.getByTestId('runtime')).toBe(runtime);
    expect(mounted).toHaveBeenCalledTimes(1);
    expect(unmounted).not.toHaveBeenCalled();
    expect(runtime).toHaveTextContent('ready call-1');
    expect(telephone.created).toHaveBeenCalledTimes(1);
    expect(telephone.destroyed).not.toHaveBeenCalled();
  });
});


describe('responsive breadcrumb interaction', () => {
  const org = '11111111-1111-4111-8111-111111111111';
  const base = `/organizations/${org}`;
  const navigation = { organizationId: org, sections: projectShell({ organizationId: org, enabledModules: new Set(['assets']), featureAvailability: new Set(AREAS.flatMap((area) => area.featureKeys ?? [])), capabilities: new Set(ALL_CAPABILITIES) }) };
  function Location({ current = 'Schedule' }: { current?: string }) {
    return <WorkspaceCrumbsProvider navigation={navigation}><WorkspaceCrumbSlot /><PageCrumbs crumbs={[{ label: 'Work', href: `${base}/field` }]} current={current} /></WorkspaceCrumbsProvider>;
  }
  it('shares page labels, links to a semantic parent, and marks the active destination', async () => {
    route.pathname = `${base}/schedule`;
    render(<Location />);
    expect(screen.getByRole('link', { name: 'Back to parent' })).toHaveAttribute('href', `${base}/field`);
    const trigger = screen.getByRole('button', { name: 'Navigate within current section' });
    await userEvent.click(trigger);
    expect(screen.getByRole('menuitem', { name: 'Schedule' })).toHaveAttribute('aria-current', 'page');
    // ADR-047: the phone menu reaches Work's Home through its heading, not an Overview item.
    expect(screen.queryByRole('menuitem', { name: 'Overview' })).not.toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Dashboard' })).toHaveAttribute('href', `${base}/field`);
    expect(screen.getByRole('menuitem', { name: 'Dashboard' })).not.toHaveAttribute('aria-current');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });
  it('closes the dropdown on route changes and does not add records to the menu', async () => {
    route.pathname = `${base}/assets/123`;
    const view = render(<Location current="A very long actual asset name" />);
    await userEvent.click(screen.getByRole('button', { name: 'Navigate within current section' }));
    expect(screen.queryByRole('menuitem', { name: 'A very long actual asset name' })).not.toBeInTheDocument();
    route.pathname = `${base}/resources`;
    view.rerender(<Location current="Resources" />);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });
  it('names an Administration page by its own label, never by the group heading that opens it', () => {
    route.pathname = `${base}/administration/providers/twilio`;
    const administration = { organizationId: org, sections: withAdministration(navigation.sections, org, new Set(PLATFORM_CAPABILITIES)) };
    render(<WorkspaceCrumbsProvider navigation={administration}><WorkspaceCrumbSlot /><PageCrumbs crumbs={[{ label: 'Administration', href: `${base}/administration` }, { label: 'Infrastructure' }, { label: 'Providers', href: `${base}/administration/providers` }]} current="Twilio" /></WorkspaceCrumbsProvider>);
    const trail = screen.getByRole('navigation', { name: 'breadcrumb' });
    expect(within(trail).getByRole('link', { name: 'Providers' })).toHaveAttribute('href', `${base}/administration/providers`);
    expect(within(trail).queryByRole('link', { name: 'Infrastructure' })).not.toBeInTheDocument();
  });
  it('does not render an empty dropdown or back arrow at organization Home', () => {
    route.pathname = `${base}/home`;
    render(<WorkspaceCrumbsProvider navigation={navigation}><WorkspaceCrumbSlot /><PageCrumbs crumbs={[]} current="Home" /></WorkspaceCrumbsProvider>);
    expect(screen.queryByRole('button', { name: 'Navigate within current section' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Back to parent' })).not.toBeInTheDocument();
  });
});


describe('persistent application controls and Settings', () => {
  const org = '11111111-1111-4111-8111-111111111111';
  const wrap = (children: ReactNode) => <TooltipProvider><SidebarProvider defaultOpen={false}>{children}</SidebarProvider></TooltipProvider>;
  it('keeps a live business activity in its tab when entering another organization or personal Settings', async () => {
    const user = userEvent.setup();
    route.pathname = `/organizations/${org}/calls`;
    const other = { id: '22222222-2222-4222-8222-222222222222', name: 'Other', role: 'Owner', operationalState: 'live' as const };
    render(wrap(<NavigationActivityContext.Provider value={true}><CompactContextSwitcher mark={<span>G</span>} current={{ kind: 'business', organizationId: org, name: 'Business', role: 'Owner' }} organizations={[other]} /><SettingsNav organizationId={org} organizationName="Business" sections={projectSettingsNav(org, { capabilities: new Set(ALL_CAPABILITIES) })} search={[]} returnHrefs={[]} /></NavigationActivityContext.Provider>));
    await user.click(screen.getByRole('button', { name: /Switch context/ }));
    expect(screen.getByRole('menuitem', { name: /Other/ })).toHaveAttribute('target', '_blank');
    await user.keyboard('{Escape}');
    expect(screen.getByRole('link', { name: 'Appearance' })).toHaveAttribute('target', '_blank');
    expect(screen.getByRole('link', { name: 'General' })).not.toHaveAttribute('target');
  });
  it('keeps Settings, Help, Contact Support and Sign out in the account menu, closed until opened', async () => {
    const user = userEvent.setup();
    route.pathname = `/organizations/${org}/calls`;
    const { rerender } = render(wrap(<AccountMenu email="person@example.test" signOutAction={vi.fn()} />));
    expect(screen.queryByRole('menuitem', { name: 'Settings' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Platform|Help/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /person@example.test/ }));
    expect(screen.getByRole('menuitem', { name: 'Settings' })).toHaveAttribute('href', `/organizations/${org}/settings`);
    expect(screen.getByRole('menuitem', { name: 'Help & documentation' })).toHaveAttribute('href', `/organizations/${org}/help`);
    expect(screen.getByRole('menuitem', { name: 'Contact GildOps Support' })).toHaveAttribute('href', expect.stringContaining(`/organizations/${org}/help/contact`));
    expect(screen.getByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Platform' })).not.toBeInTheDocument();
    // The sidebar's layout is chosen in Settings, never in this menu (ADR-068).
    expect(screen.queryAllByRole('menuitemradio')).toHaveLength(0);
    await user.keyboard('{Escape}');
    rerender(wrap(<AccountMenu email="person@example.test" signOutAction={vi.fn()} locked />));
    await user.click(screen.getByRole('button', { name: /person@example.test/ }));
    expect(screen.getByRole('menuitem', { name: 'Settings' })).toHaveAttribute('href', `/organizations/${org}/settings/plan`);
  });
  it('offers only Settings and Sign out where no organization is in context', async () => {
    const user = userEvent.setup();
    route.pathname = '/settings/account';
    render(wrap(<AccountMenu email="person@example.test" signOutAction={vi.fn()} />));
    await user.click(screen.getByRole('button', { name: /person@example.test/ }));
    expect(screen.getByRole('menuitem', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /Help|Contact/ })).not.toBeInTheDocument();
  });
  it('renders every authorized Settings destination with a real icon and validates return paths', () => {
    route.pathname = `/settings/account/appearance`;
    const sections = projectSettingsNav(org, { capabilities: new Set(ALL_CAPABILITIES) });
    sessionStorage.setItem(`gildops.lastAppPath.${org}`, `/platform/providers`);
    const { rerender } = render(wrap(<SettingsNav organizationId={org} organizationName="Test" sections={sections} search={[]} returnHrefs={[`/organizations/${org}/calls`]} />));
    for (const item of sections.flatMap(section => section.items)) {
      const link = screen.getByRole('link', { name: item.label });
      expect(link).toHaveAttribute('href', item.href);
      expect(link.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    }
    expect(screen.getByRole('link', { name: 'Appearance' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Back to app' })).toHaveAttribute('href', `/organizations/${org}`);
    sessionStorage.setItem(`gildops.lastAppPath.${org}`, `/organizations/${org}/calls/record`);
    rerender(wrap(<SettingsNav organizationId={org} organizationName="Test" sections={sections} search={[]} returnHrefs={[`/organizations/${org}/calls`]} />));
    expect(screen.getByRole('link', { name: 'Back to app' })).toHaveAttribute('href', `/organizations/${org}/calls/record`);
  });
});


describe('workspace header controls', () => {
  // ADR-048 retired the header destination strip: the entered-workspace sidebar owns workspace
  // navigation. The test that measured the strip yielding space to actions is replaced by the
  // contract that replaced it — actions and page-support modes, in order, and no destination list.
  it('carries the page actions and support modes in order, and never the workspace destinations', () => {
    const org = '11111111-1111-4111-8111-111111111111';
    route.pathname = `/organizations/${org}/marketing`;
    const sections = projectShell({ organizationId: org, enabledModules: new Set(), featureAvailability: new Set(), capabilities: new Set(ALL_CAPABILITIES) });
    const { container } = render(<WorkspaceRailProvider><WorkspaceCrumbsProvider navigation={{ organizationId: org, sections }}>
      <PageHeader title="Marketing" actions={<button>Create</button>} activity insights configure />
    </WorkspaceCrumbsProvider></WorkspaceRailProvider>);
    const row = container.querySelector('[data-header-controls]') as HTMLElement;
    expect(within(row).queryByRole('navigation')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Marketing destinations' })).toBeNull();
    for (const destination of ['Campaigns', 'Audiences', 'Leads', 'Performance']) expect(within(row).queryByRole('link', { name: destination })).toBeNull();
    expect(within(row).getAllByRole('button').map((button) => button.textContent)).toEqual(['Create', 'Activity', 'Insights', 'Settings']);
  });

  it('publishes one collection heading without repeating its global-header identity', () => {
    render(<CollectionHeader title="Invoices" actions={<button>Create invoice</button>} />);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'Invoices' }).parentElement).toHaveClass('sr-only');
    expect(screen.getByRole('button', { name: 'Create invoice' })).toBeVisible();
  });
});


it('keeps distinct collection detail headings visible when a shorter location label is published', () => {
  render(<CollectionHeader title="Invoice #123" breadcrumbLabel="Invoice" />);
  expect(screen.getByRole('heading', { name: 'Invoice #123', level: 1 }).parentElement).not.toHaveClass('sr-only');
});


describe('unified operations navigation (ADR-056)', () => {
  const org = '11111111-1111-4111-8111-111111111111';
  const base = `/organizations/${org}`;
  const sections = () => projectShell({ organizationId: org, enabledModules: new Set(['reception', 'billing', 'automations', 'assets']), featureAvailability: new Set(AREAS.flatMap((area) => area.featureKeys ?? [])), capabilities: new Set(ALL_CAPABILITIES), schedulableWork: true });
  const view = (open = true) => <TooltipProvider><SidebarProvider defaultOpen={open}><OrgNav sections={sections()} organizationId={org} layout="unified" /></SidebarProvider></TooltipProvider>;
  const nav = () => within(screen.getByRole('navigation', { name: 'This business' }));

  it('opens Communications → Dialer from Contacts without replacing the sidebar', async () => {
    const user = userEvent.setup();
    route.pathname = `${base}/crm/contacts`;
    const { rerender } = render(view());
    expect(nav().getByRole('link', { name: 'Contacts' })).toHaveAttribute('aria-current', 'page');
    expect(nav().getByRole('link', { name: 'CRM' })).toHaveAttribute('href', `${base}/crm`);
    expect(nav().queryByRole('link', { name: 'Dashboard' })).toBeNull();
    await user.click(nav().getByRole('button', { name: 'Expand Communications' }));
    expect(nav().getByRole('link', { name: 'Dialer' })).toHaveAttribute('href', `${base}/calls`);
    route.pathname = `${base}/calls`;
    rerender(view());
    expect(nav().getByRole('link', { name: 'Dialer' })).toHaveAttribute('aria-current', 'page');
    // CRM is still drawn, and still open: navigating did not swap the sidebar for Communications'.
    expect(nav().getByRole('link', { name: 'Contacts' })).not.toHaveAttribute('aria-current');
    expect(nav().getByRole('link', { name: 'Studio' })).toHaveAttribute('href', `${base}/studio`);
  });

  it.each([['support/cases', 'Support', 'Cases'], ['schedule', 'Work', 'Schedule'], ['finance/invoices/123', 'Finance', 'Invoices']])('expands the owning group at %s and selects its page', (path, owner, page) => {
    route.pathname = `${base}/${path}`;
    render(view());
    expect(nav().getByRole('button', { name: `Collapse ${owner}` })).toBeInTheDocument();
    expect(nav().getByRole('link', { name: page })).toHaveAttribute('aria-current', 'page');
    expect(nav().getByRole('button', { name: 'Expand CRM' })).toBeInTheDocument();
  });

  it('lets an inactive group collapse without changing the address', async () => {
    const user = userEvent.setup();
    route.pathname = `${base}/crm/contacts`;
    const { rerender } = render(view());
    route.pathname = `${base}/calls`;
    rerender(view());
    await user.click(nav().getByRole('button', { name: 'Collapse CRM' }));
    expect(nav().queryByRole('link', { name: 'Contacts' })).toBeNull();
    expect(nav().getByRole('link', { name: 'Dialer' })).toHaveAttribute('aria-current', 'page');
    expect(route.pathname).toBe(`${base}/calls`);
  });

  it('marks the heading current only on the Dashboard itself', () => {
    route.pathname = `${base}/crm`;
    render(view());
    expect(nav().getByRole('link', { name: 'CRM' })).toHaveAttribute('aria-current', 'page');
    expect(nav().getAllByRole('link').filter((link) => link.getAttribute('href') === `${base}/crm`)).toHaveLength(1);
  });

  it('marks the owning group on the collapsed rail without calling it the current page', () => {
    route.pathname = `${base}/support/cases`;
    render(view(false));
    const support = nav().getByRole('link', { name: 'Support' });
    expect(support).toHaveAttribute('data-active', 'true');
    expect(support).not.toHaveAttribute('aria-current');
    expect(nav().getByRole('link', { name: 'CRM' })).not.toHaveAttribute('data-active', 'true');
  });

  it('keeps every group heading reachable on the collapsed rail', () => {
    route.pathname = `${base}/home`;
    render(view(false));
    for (const label of ['CRM', 'Communications', 'Marketing', 'Support', 'Work', 'Finance', 'Automations', 'AI', 'Studio', 'Settings']) expect(nav().getByRole('link', { name: label })).toBeInTheDocument();
  });

  it('opens AI and Automations as workspaces of their own, beside the operating groups', async () => {
    route.pathname = `${base}/ai/agents/123`;
    render(view());
    expect(nav().getByRole('link', { name: 'AI' })).toHaveAttribute('href', `${base}/ai`);
    expect(nav().getByRole('link', { name: 'Agents' })).toHaveAttribute('aria-current', 'page');
    expect(nav().queryByRole('link', { name: 'Overview' })).toBeNull();
    await userEvent.click(nav().getByRole('button', { name: 'Expand Automations' }));
    expect(nav().getByRole('link', { name: 'Workflows' })).toHaveAttribute('href', `${base}/automations/workflows`);
    expect(nav().getByRole('link', { name: 'CRM' })).toHaveAttribute('href', `${base}/crm`);
  });

  it('enters Studio as its own context for its editors and leaves through Home', () => {
    route.pathname = `${base}/studio/forms/123`;
    render(view());
    expect(nav().getByLabelText('Studio, switch workspace').closest('[data-workspace-heading]')).not.toBeNull();
    expect(nav().getByRole('link', { name: 'Overview' })).toHaveAttribute('href', `${base}/studio`);
    expect(nav().getByRole('link', { name: 'Forms' })).toHaveAttribute('aria-current', 'page');
    expect(nav().queryByRole('link', { name: 'Agents' })).toBeNull();
    expect(nav().queryByRole('link', { name: 'Contacts' })).toBeNull();
    expect(nav().getByRole('link', { name: 'Home' })).toHaveAttribute('href', `${base}/home`);
  });

  it('keeps the registered telephone runtime while moving between groups', async () => {
    const mounted = vi.fn();
    const unmounted = vi.fn();
    function RuntimeProbe() {
      const device = useTelephoneDevice();
      useEffect(() => { mounted(); return unmounted; }, []);
      return <button data-testid="runtime" onClick={() => void device.connectToRoom('test-room', { callId: 'call-1', contactLabel: 'Local SDK fixture' })}>{device.status} {device.activeCall?.callId}</button>;
    }
    const shell = () => <TelephoneDeviceProvider organizationId={org}><TooltipProvider><SidebarProvider><RuntimeProbe /><OrgNav sections={sections()} organizationId={org} layout="unified" /></SidebarProvider></TooltipProvider></TelephoneDeviceProvider>;
    route.pathname = `${base}/calls`;
    const { rerender } = render(shell());
    const runtime = screen.getByTestId('runtime');
    await userEvent.click(runtime);
    await waitFor(() => expect(runtime).toHaveTextContent('call-1'));
    for (const path of ['crm/contacts/123', 'support/cases', 'studio', 'schedule']) { route.pathname = `${base}/${path}`; rerender(shell()); expect(screen.getByTestId('runtime')).toBe(runtime); }
    expect(runtime).toHaveTextContent('call-1');
    expect(mounted).toHaveBeenCalledTimes(1);
    expect(unmounted).not.toHaveBeenCalled();
  });
});
