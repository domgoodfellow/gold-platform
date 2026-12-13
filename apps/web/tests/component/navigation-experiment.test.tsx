// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarProvider } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { WorkspaceCrumbsProvider } from '@/components/navigation/workspace-crumbs';
import { NavigationExperimentView } from '@/features/administration/navigation-design/navigation-experiment-view';
import { AREAS } from '@/lib/navigation/workspaces';
import { projectShell, withAdministration } from '@/lib/navigation/shell';
import { interfaceDesignHref } from '@/lib/interface-design';
import { PLATFORM_CAPABILITIES } from '@/lib/domain/platform/permissions';
import { ALL_CAPABILITIES } from '@/lib/domain/tenancy/capabilities';

/** ADR-063/064: Administration's Navigation design draws the real projection in every layout and sets only this person's browser layout. */
const org = '11111111-1111-4111-8111-111111111111';
const route = vi.hoisted(() => ({ pathname: '' }));
const action = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ usePathname: () => route.pathname, useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('next/link', () => ({ default: ({ children, ...props }: { children: ReactNode }) => <a {...props}>{children}</a> }));
vi.mock('@/features/account/navigation-actions', () => ({ saveNavigationAction: action }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
beforeEach(() => {
  route.pathname = interfaceDesignHref(org);
  action.mockReset();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn().mockImplementation((query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const sections = withAdministration(projectShell({ organizationId: org, enabledModules: new Set(['reception', 'billing', 'automations', 'assets']), featureAvailability: new Set(AREAS.flatMap((area) => area.featureKeys ?? [])), capabilities: new Set(ALL_CAPABILITIES), schedulableWork: true }), org, new Set(PLATFORM_CAPABILITIES));
const experiment = (applied: 'contextual' | 'unified' | 'continuous' = 'contextual') => (
  <TooltipProvider><SidebarProvider><WorkspaceCrumbsProvider navigation={{ organizationId: org, sections }}>
    <NavigationExperimentView organizationId={org} applied={applied} />
  </WorkspaceCrumbsProvider></SidebarProvider></TooltipProvider>
);

describe('Administration → Navigation design', () => {
  it('draws all three layouts from the projection at the same simulated address', () => {
    render(experiment());
    const current = within(screen.getByRole('navigation', { name: 'Focus on one workspace preview' }));
    const unified = within(screen.getByRole('navigation', { name: 'Keep workspaces visible preview' }));
    const continuous = within(screen.getByRole('navigation', { name: 'Show every destination preview' }));
    // At this page every layout draws Administration with the Developer tool selected.
    for (const preview of [current, unified, continuous]) expect(preview.getByRole('link', { name: 'Navigation design' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('group', { name: 'Layouts' })).toBeInTheDocument();
    // Studio no longer carries it.
    expect(continuous.queryByRole('link', { name: 'Navigation' })).toBeNull();
  });

  it('follows a link inside the preview without leaving the page', async () => {
    const user = userEvent.setup();
    render(experiment());
    const unified = () => within(screen.getByRole('navigation', { name: 'Keep workspaces visible preview' }));
    const continuous = () => within(screen.getByRole('navigation', { name: 'Show every destination preview' }));
    await user.click(unified().getByRole('link', { name: 'Home' }));
    await user.click(unified().getByRole('link', { name: 'CRM' }));
    expect(unified().getByRole('link', { name: 'CRM' })).toHaveAttribute('aria-current', 'page');
    // The other previews follow the same simulated address: CRM is entered, Dashboard selected.
    expect(within(screen.getByRole('navigation', { name: 'Focus on one workspace preview' })).getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page');
    await user.click(continuous().getByRole('link', { name: 'Cases' }));
    expect(continuous().getByRole('link', { name: 'Cases' })).toHaveAttribute('aria-current', 'page');
    expect(route.pathname).toBe(interfaceDesignHref(org));
  });

  it('shows one layout at a time on request, and the phone width in its own viewport', async () => {
    const user = userEvent.setup();
    render(experiment());
    await user.click(screen.getByRole('button', { name: 'Show every destination' }));
    expect(screen.queryByRole('navigation', { name: 'Focus on one workspace preview' })).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Keep workspaces visible preview' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Phone' }));
    expect(screen.getByTitle('Show every destination preview').tagName).toBe('IFRAME');
    await user.click(screen.getByRole('button', { name: 'Rail' }));
    await user.click(screen.getByRole('button', { name: 'Compare' }));
    expect(screen.getAllByRole('navigation', { name: / preview$/ })).toHaveLength(3);
  });

  it('sets any layout as this browser\'s override, the same one personal Settings writes', async () => {
    const user = userEvent.setup();
    action.mockResolvedValue({ ok: true, preference: { layout: 'continuous', accountDefault: null, browserOverride: 'continuous' } });
    const { rerender } = render(experiment());
    expect(within(screen.getByRole('region', { name: /Focus on one workspace/ })).getByText('In use')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Use in this browser: Show every destination' }));
    await waitFor(() => expect(action).toHaveBeenCalledWith({ browserOverride: 'continuous' }));
    rerender(experiment('continuous'));
    expect(within(screen.getByRole('region', { name: /Show every destination/ })).getByText('In use')).toBeInTheDocument();
    action.mockResolvedValue({ ok: true, preference: { layout: 'unified', accountDefault: null, browserOverride: 'unified' } });
    await user.click(screen.getByRole('button', { name: 'Use in this browser: Keep workspaces visible' }));
    await waitFor(() => expect(action).toHaveBeenLastCalledWith({ browserOverride: 'unified' }));
    expect(screen.getByRole('button', { name: 'Use in this browser: Focus on one workspace' })).toBeInTheDocument();
  });
});
