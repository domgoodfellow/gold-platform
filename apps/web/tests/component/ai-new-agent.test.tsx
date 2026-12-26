// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { PagePanel, WorkspaceRailProvider } from '@/components/panels/workspace-right-rail';

/** A Dashboard card's Create agent (`ai/agents?create=1`) opens the existing New agent drawer, once, for a manager. */
const route = vi.hoisted(() => ({ search: '', replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(route.search),
  useRouter: () => ({ push: vi.fn(), replace: route.replace, refresh: vi.fn() }),
  usePathname: () => '/organizations/org/ai/agents',
}));
const { NewAgent } = await import('@/features/ai/new-agent');

function Harness({ children }: { children: ReactNode }) {
  return <TooltipProvider><WorkspaceRailProvider>
    {children}<PagePanel />
  </WorkspaceRailProvider></TooltipProvider>;
}

beforeEach(() => {
  route.search = '';
  route.replace.mockReset();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  window.matchMedia = vi.fn().mockImplementation((media: string) => ({ matches: false, media, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('New agent from an address', () => {
  it('opens for ?create=1 where the page asks it to, and forgets the request on close', async () => {
    route.search = 'create=1';
    render(<Harness><NewAgent organizationId="org" canManage openFromAddress /></Harness>);
    expect(await screen.findByRole('heading', { name: 'New agent' })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Cancel' }));
    expect(route.replace).toHaveBeenCalledWith('/organizations/org/ai/agents', { scroll: false });
  });

  it('chooses a template first, asks only what that template needs, and can go back', async () => {
    const user = userEvent.setup();
    route.search = 'create=1';
    render(<Harness><NewAgent organizationId="org" organizationName="Northwind" canManage openFromAddress /></Harness>);
    await user.click(await screen.findByRole('button', { name: /^Receptionist/ }));
    expect(screen.getByLabelText('Business name')).toHaveValue('Northwind');
    expect(screen.getByLabelText('What the business does')).toBeRequired();
    expect(screen.getByText(/does not answer telephone calls yet/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Templates' }));
    await user.click(screen.getByRole('button', { name: /^Blank Agent/ }));
    expect(screen.queryByLabelText('Business name')).toBeNull();
    expect(screen.getByLabelText('Starting instructions')).toBeInTheDocument();
  });

  it('stays closed without the request, for a second copy on the page, and for someone who may not create', () => {
    render(<Harness><NewAgent organizationId="org" canManage openFromAddress /></Harness>);
    expect(screen.queryByRole('heading', { name: 'New agent' })).toBeNull();
    cleanup();
    route.search = 'create=1';
    render(<Harness><NewAgent organizationId="org" canManage /></Harness>);
    expect(screen.queryByRole('heading', { name: 'New agent' })).toBeNull();
    cleanup();
    render(<Harness><NewAgent organizationId="org" canManage={false} openFromAddress /></Harness>);
    expect(screen.queryByRole('heading', { name: 'New agent' })).toBeNull();
  });
});
