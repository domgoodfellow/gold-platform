// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptySource, homePeriod, type HomeData, type HomeMetric, type HomeResult, type HomeSourceData } from '@/lib/application/home/contracts';
import type { NavItem, ShellSection } from '@/lib/navigation/shell';
import type { NavigationLayout } from '@/lib/navigation/layout-preference';

/**
 * Preview branch: in the continuous layout Home is the organization Dashboard, with one card per
 * workspace. A figure a shown card holds leaves the overview row; a figure no shown card holds stays
 * there, so hiding a card brings its figures back. The other layouts keep Home exactly as before.
 */
const shell = vi.hoisted(() => ({ layout: 'contextual' as NavigationLayout, sections: [] as ShellSection[] }));
vi.mock('next/link', () => ({ default: ({ children, ...props }: { children: ReactNode }) => <a {...props}>{children}</a> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/organizations/org/home', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/components/panels/workspace-right-rail', () => ({ useWorkspaceRail: () => ({ toggleAgent: vi.fn() }), useOptionalWorkspaceRail: () => null }));
vi.mock('@/features/home/command-center', () => ({
  QuickActions: () => <button type="button">Quick actions</button>,
  useHomeCommands: () => ({ publish: vi.fn(), openSearch: vi.fn(), displayName: 'Ada Lovelace' }),
}));
vi.mock('@/features/shell/org-shell', async (original) => ({ ...(await original<typeof import('@/features/shell/org-shell')>()), useNavigationLayout: () => shell.layout }));
vi.mock('@/components/navigation/workspace-crumbs', async (original) => ({
  ...(await original<typeof import('@/components/navigation/workspace-crumbs')>()),
  useLocationNavigation: () => ({ organizationId: 'org', sections: shell.sections }),
}));
const { HomeDashboard } = await import('@/features/home/home-dashboard');

const NOW = '2026-11-21T15:00:00.000Z';
const metric = (key: string, label: string, value: number): HomeMetric => ({ key, label, value, definition: `${label} definition`, href: `/organizations/org/${key}` });
const ready = (source: HomeSourceData['source'], data: Partial<HomeSourceData> = {}): HomeResult => ({ source, state: 'ready', data: { ...emptySource(source), ...data } });
const page = (key: string, label: string, href: string): NavItem => ({ key, label, href, section: 'workspaces' });
// Only CRM is a workspace this person has: Work's figure has no card to sit in.
const crmOnly: ShellSection[] = [{ key: 'workspaces', label: null, items: [{
  ...page('workspace-crm', 'CRM', '/organizations/org/crm'),
  destinations: [page('workspace-dashboard', 'Dashboard', '/organizations/org/crm'), page('contacts', 'Contacts', '/organizations/org/crm/contacts')],
}] }];
const opportunities = metric('opportunities', 'Open opportunities', 3);
const activeWork = metric('active-work', 'Active Work', 2);
const data = (): HomeData => ({
  organizationId: 'org', membershipId: 'member', date: '2026-11-21', timezone: 'UTC', refreshedAt: NOW,
  query: { when: 'today', scope: 'organization', attention: 'all', schedule: 'today' }, period: homePeriod('2026-11-21', 'UTC', 'today'),
  results: [ready('CRM', { metrics: [opportunities], activity: [{ key: 'CRM:event:1', source: 'CRM', title: 'Contact added', at: NOW, href: '/c' }] }), ready('Work', { metrics: [activeWork] })],
  kpis: [opportunities, activeWork], quickActions: [], search: [], agentPrompts: [],
});
const overviewRow = () => screen.queryByRole('region', { name: 'Business overview' });

beforeEach(() => {
  shell.layout = 'contextual';
  shell.sections = crmOnly;
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn().mockImplementation((media: string) => ({ matches: false, media, addEventListener: vi.fn(), removeEventListener: vi.fn() })) });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); sessionStorage.clear(); localStorage.clear(); });

describe('Home in the focused and visible layouts', () => {
  it.each(['contextual', 'unified'] as const)('keeps every overview figure, draws no workspace cards and stays named Home (%s)', (layout) => {
    shell.layout = layout;
    render(<HomeDashboard data={data()} />);
    expect(within(overviewRow()!).getByRole('link', { name: /Open opportunities/ })).toBeInTheDocument();
    expect(within(overviewRow()!).getByRole('link', { name: /Active Work/ })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'CRM' })).toBeNull();
    expect(screen.getByRole('button', { name: /Refresh Home$/ })).toBeInTheDocument();
  });
});

describe('the organization Dashboard in the continuous layout', () => {
  beforeEach(() => { shell.layout = 'continuous'; });

  it('moves a figure into its workspace card and keeps one no card shows in the overview row', () => {
    render(<HomeDashboard data={data()} />);
    expect(within(screen.getByRole('region', { name: 'CRM' })).getByRole('link', { name: /Open opportunities\s*3/ })).toBeInTheDocument();
    expect(within(overviewRow()!).queryByRole('link', { name: /Open opportunities/ })).toBeNull();
    expect(within(overviewRow()!).getByRole('link', { name: /Active Work/ })).toBeInTheDocument();
  });

  it('draws no overview row when every figure is in a card', () => {
    const all = data();
    render(<HomeDashboard data={{ ...all, kpis: [opportunities] }} />);
    expect(overviewRow()).toBeNull();
  });

  it('hides and restores a card with the grid editor, its figures returning to the overview row while it is hidden', async () => {
    const user = userEvent.setup();
    render(<HomeDashboard data={data()} />);
    expect(screen.getByRole('button', { name: /Refresh Dashboard$/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Customize dashboard' }));
    // Needs attention is never hideable; a card is.
    expect(within(screen.getByRole('group', { name: 'Arrange Needs attention' })).queryByRole('button', { name: /Hide/ })).toBeNull();
    await user.click(within(screen.getByRole('group', { name: 'Arrange CRM' })).getByRole('button', { name: 'Hide CRM' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(screen.queryByRole('region', { name: 'CRM' })).toBeNull();
    expect(within(overviewRow()!).getByRole('link', { name: /Open opportunities/ })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Needs attention' })).toBeInTheDocument();
    // Saved in this browser: drawn the same way again.
    cleanup();
    render(<HomeDashboard data={data()} />);
    expect(screen.queryByRole('region', { name: 'CRM' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Customize dashboard' }));
    await user.click(screen.getByRole('button', { name: 'Show CRM' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(screen.getByRole('region', { name: 'CRM' })).toBeInTheDocument();
    expect(within(overviewRow()!).queryByRole('link', { name: /Open opportunities/ })).toBeNull();
  });

  it('resets to the default arrangement, and a later save is not refused as a conflict', async () => {
    const user = userEvent.setup();
    render(<HomeDashboard data={data()} />);
    await user.click(screen.getByRole('button', { name: 'Customize dashboard' }));
    await user.click(screen.getByRole('button', { name: 'Hide CRM' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await user.click(screen.getByRole('button', { name: 'Customize dashboard' }));
    await user.click(screen.getByRole('button', { name: 'Reset to default' }));
    expect(screen.getByRole('region', { name: 'CRM' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Customize dashboard' }));
    await user.click(screen.getByRole('button', { name: 'Hide CRM' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('region', { name: 'CRM' })).toBeNull();
  });

  it('never offers a card for a workspace this person does not have, whatever is stored', () => {
    localStorage.setItem('gildops:home:layout:v1:org:member', JSON.stringify({ revision: 3, customized: true, layout: { version: 1, widgets: [{ id: 'area:workspace-finance', span: 4, height: 'standard' }] } }));
    render(<HomeDashboard data={data()} />);
    expect(screen.queryByRole('region', { name: 'Finance' })).toBeNull();
    expect(screen.getByRole('region', { name: 'CRM' })).toBeInTheDocument();
  });
});
