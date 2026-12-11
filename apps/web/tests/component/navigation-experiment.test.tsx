// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarProvider } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { WorkspaceCrumbsProvider } from '@/components/navigation/workspace-crumbs';
import { ApplyNavigationLayout } from '@/features/studio/interface/navigation-experiment';
import { NavigationExperimentView } from '@/features/studio/interface/navigation-experiment-view';
import { AREAS } from '@/lib/navigation/workspaces';
import { projectShell, withAdministration, withInterfaceDesign } from '@/lib/navigation/shell';
import { interfaceDesignHref } from '@/lib/interface-design';
import { PLATFORM_CAPABILITIES } from '@/lib/domain/platform/permissions';
import { ALL_CAPABILITIES } from '@/lib/domain/tenancy/capabilities';

/** ADR-056/063: Studio's navigation comparison draws the real projection and sets only this person's browser layout. */
const org = '11111111-1111-4111-8111-111111111111';
const base = `/organizations/${org}`;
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

const sections = withInterfaceDesign(withAdministration(projectShell({ organizationId: org, enabledModules: new Set(['reception', 'billing', 'automations', 'assets']), featureAvailability: new Set(AREAS.flatMap((area) => area.featureKeys ?? [])), capabilities: new Set(ALL_CAPABILITIES), schedulableWork: true }), org, new Set(PLATFORM_CAPABILITIES)), org);
const experiment = (applied: 'contextual' | 'unified' = 'contextual') => (
  <TooltipProvider><SidebarProvider><WorkspaceCrumbsProvider navigation={{ organizationId: org, sections }}>
    <ApplyNavigationLayout applied={applied} />
    <NavigationExperimentView organizationId={org} applied={applied} />
  </WorkspaceCrumbsProvider></SidebarProvider></TooltipProvider>
);

describe('the Studio navigation experiment', () => {
  it('draws both layouts from the projection at the same simulated address', () => {
    render(experiment());
    const current = within(screen.getByRole('navigation', { name: 'Focus on one workspace preview' }));
    const unified = within(screen.getByRole('navigation', { name: 'Keep workspaces visible preview' }));
    // At this page both draw Studio as an entered context, with the staff-only Navigation entry selected.
    expect(current.getByRole('link', { name: 'Navigation' })).toHaveAttribute('aria-current', 'page');
    expect(unified.getByRole('link', { name: 'Navigation' })).toHaveAttribute('aria-current', 'page');
    expect(unified.getByRole('link', { name: 'Overview' })).toHaveAttribute('href', `${base}/studio`);
    expect(screen.getByRole('group', { name: 'Layouts' })).toBeInTheDocument();
  });

  it('follows a link inside the preview without leaving the page', async () => {
    const user = userEvent.setup();
    render(experiment());
    const unified = () => within(screen.getByRole('navigation', { name: 'Keep workspaces visible preview' }));
    await user.click(unified().getByRole('link', { name: 'Home' }));
    await user.click(unified().getByRole('link', { name: 'CRM' }));
    expect(unified().getByRole('link', { name: 'CRM' })).toHaveAttribute('aria-current', 'page');
    // The contextual preview follows the same simulated address: CRM is entered, Dashboard selected.
    expect(within(screen.getByRole('navigation', { name: 'Focus on one workspace preview' })).getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page');
    await user.click(unified().getByRole('button', { name: 'Expand Support' }));
    await user.click(unified().getByRole('link', { name: 'Cases' }));
    expect(unified().getByRole('link', { name: 'Cases' })).toHaveAttribute('aria-current', 'page');
    expect(route.pathname).toBe(interfaceDesignHref(org));
  });

  it('shows one layout at a time on request, and the phone width in its own viewport', async () => {
    const user = userEvent.setup();
    render(experiment());
    await user.click(screen.getByRole('button', { name: 'Keep workspaces visible' }));
    expect(screen.queryByRole('navigation', { name: 'Focus on one workspace preview' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Phone' }));
    expect(screen.getByTitle('Keep workspaces visible preview').tagName).toBe('IFRAME');
  });

  it('sets the other layout as this browser\'s override, the same one personal Settings writes', async () => {
    const user = userEvent.setup();
    action.mockResolvedValue({ ok: true, preference: { layout: 'unified', accountDefault: null, browserOverride: 'unified' } });
    const { rerender } = render(experiment());
    await user.click(screen.getByRole('button', { name: 'Use “Keep workspaces visible” in this browser' }));
    await waitFor(() => expect(action).toHaveBeenCalledWith({ browserOverride: 'unified' }));
    rerender(experiment('unified'));
    expect(within(screen.getByRole('region', { name: /Keep workspaces visible/ })).getByText('In use')).toBeInTheDocument();
    action.mockResolvedValue({ ok: true, preference: { layout: 'contextual', accountDefault: null, browserOverride: 'contextual' } });
    await user.click(screen.getByRole('button', { name: 'Use “Focus on one workspace” in this browser' }));
    await waitFor(() => expect(action).toHaveBeenLastCalledWith({ browserOverride: 'contextual' }));
  });
});
