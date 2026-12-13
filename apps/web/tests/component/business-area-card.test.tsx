// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BusinessAreaCard } from '@/features/home/business-area-card';
import { TooltipProvider } from '@/components/ui/tooltip';
import { PagePanel, useWorkspaceRail, WorkspaceRailProvider } from '@/components/panels/workspace-right-rail';
import type { BusinessAreaSummary } from '@/lib/application/home/business-area-summaries';

/** Preview branch: one workspace's card on the organization Dashboard (continuous layout, ADR-064). */
vi.mock('next/link', () => ({ default: ({ children, ...props }: { children: ReactNode }) => <a {...props}>{children}</a> }));
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn().mockImplementation((query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const area = (over: Partial<BusinessAreaSummary> = {}): BusinessAreaSummary => ({
  key: 'workspace-crm', label: 'CRM', overviewHref: '/crm', href: '/crm', state: 'ready', condition: 'healthy', figures: [], exceptions: [], statuses: [], action: null, shortcuts: [], ...over,
});
const card = () => screen.getByRole('region', { name: 'CRM' });

describe('a business-area card', () => {
  it('is entered by its title, with no separate Overview link', () => {
    render(<BusinessAreaCard area={area({ figures: [{ key: 'open', label: 'Open opportunities', value: 3, href: '/crm/opportunities', definition: 'Open now' }] })} />);
    const heading = within(card()).getByRole('heading', { level: 2 });
    expect(within(heading).getByRole('link', { name: 'CRM' })).toHaveAttribute('href', '/crm');
    expect(within(card()).queryByRole('link', { name: /Overview/ })).toBeNull();
  });

  it('shows a zero as 0, and each figure is its own link to its filtered view', () => {
    render(<BusinessAreaCard area={area({ figures: [{ key: 'open', label: 'Open opportunities', value: 0, href: '/crm/opportunities?status=open', definition: 'Open now' }] })} />);
    expect(within(card()).getByRole('link', { name: /Open opportunities\s*0/ })).toHaveAttribute('href', '/crm/opportunities?status=open');
  });

  it('says only that a failed source could not load, with no figure that could be read as zero', () => {
    render(<BusinessAreaCard area={area({ state: 'unavailable', condition: 'unavailable' })} />);
    expect(within(card()).getByRole('status')).toHaveTextContent(/^Couldn.t load\.$/);
    expect(within(card()).queryByRole('list')).toBeNull();
  });

  it('shows every warning’s explanation inline beside an exception, and a healthy status as its label alone', () => {
    const { rerender } = render(<BusinessAreaCard area={area({
      condition: 'attention',
      exceptions: [{ key: 'follow-up', label: 'Tasks due by today', total: 4, href: '/crm/tasks' }],
      statuses: [{ key: 'w', label: 'No published website', detail: 'Nothing published yet.', href: '/studio/website', warning: true }],
    })} />);
    expect(within(card()).getByRole('link', { name: /Tasks due by today/ })).toBeInTheDocument();
    const warning = within(card()).getByRole('link', { name: /No published website/ });
    expect(warning).toHaveTextContent('Nothing published yet.');
    expect(within(warning).getByRole('img', { name: 'Needs attention' })).toBeInTheDocument();
    expect(warning).not.toHaveAttribute('title');
    // The condition is said in words beside the title, never by colour alone.
    expect(within(card()).getByText('Needs attention', { selector: 'span' })).toBeInTheDocument();
    rerender(<BusinessAreaCard area={area({ statuses: [{ key: 'h', label: 'Website published', detail: 'Up to date.', href: '/studio/website', warning: false }] })} />);
    const healthy = within(card()).getByRole('link', { name: 'Website published' });
    expect(healthy).not.toHaveTextContent('Up to date.');
    expect(within(card()).queryByText('Needs attention')).toBeNull();
  });

  it('offers its one next step as an action, and its pages only when it has nothing else', () => {
    const { rerender } = render(<BusinessAreaCard area={area({ condition: 'setup', action: { key: 'agents-empty', label: 'Create agent', href: '/ai/agents?create=1' } })} />);
    expect(within(card()).getByRole('link', { name: 'Create agent' })).toHaveAttribute('href', '/ai/agents?create=1');
    expect(within(card()).getByText('Needs setup')).toBeInTheDocument();
    rerender(<BusinessAreaCard area={area({ state: 'none', condition: 'restricted', shortcuts: [{ key: 'customers', label: 'Contacts', href: '/crm/contacts', section: 'workspaces' }] })} />);
    expect(within(card()).getByRole('navigation', { name: 'CRM pages' })).toBeInTheDocument();
  });

  it('draws a card with nothing to say as its linked heading only: no divider, no empty body', () => {
    const { container } = render(<BusinessAreaCard area={area({ state: 'none', condition: 'restricted' })} />);
    expect(within(card()).getByRole('link', { name: 'CRM' })).toHaveAttribute('href', '/crm');
    expect(container.querySelector('[data-slot="operational-panel-body"]')).toBeNull();
    expect(container.querySelector('[data-business-area="workspace-crm"]')).toHaveAttribute('data-condition', 'restricted');
  });

  it('links a configuration-only member’s card to that configuration rather than drawing it without a way in', () => {
    render(<BusinessAreaCard area={area({ overviewHref: null, href: '/comms/configuration/messaging', state: 'none', condition: 'restricted' })} />);
    expect(within(card()).getByRole('link', { name: 'CRM' })).toHaveAttribute('href', '/comms/configuration/messaging');
  });

  it('opens organization Activity narrowed to its business area, where Activity is offered', async () => {
    function Probe() { const { activityFilter } = useWorkspaceRail(); return <p data-testid="filter">{JSON.stringify(activityFilter)}</p>; }
    render(<TooltipProvider><WorkspaceRailProvider organizationActivity={<Probe />}><BusinessAreaCard area={area()} /><PagePanel /></WorkspaceRailProvider></TooltipProvider>);
    await userEvent.setup().click(within(card()).getByRole('button', { name: 'CRM activity' }));
    expect(JSON.parse(screen.getByTestId('filter').textContent!)).toEqual({ label: 'CRM', area: 'crm' });
    cleanup();
    render(<BusinessAreaCard area={area()} />);
    expect(within(card()).queryByRole('button', { name: 'CRM activity' })).toBeNull();
  });
});
