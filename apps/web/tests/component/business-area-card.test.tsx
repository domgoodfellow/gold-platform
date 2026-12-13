// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BusinessAreaCard } from '@/features/home/business-area-card';
import type { BusinessAreaSummary } from '@/lib/application/home/business-area-summaries';

/** Preview branch: one workspace's card on the organization Dashboard (continuous layout). */
vi.mock('next/link', () => ({ default: ({ children, ...props }: { children: ReactNode }) => <a {...props}>{children}</a> }));
afterEach(cleanup);

const area = (over: Partial<BusinessAreaSummary> = {}): BusinessAreaSummary => ({
  key: 'workspace-crm', label: 'CRM', overviewHref: '/crm', state: 'ready', figures: [], exceptions: [], status: null, shortcuts: [], ...over,
});
const card = () => screen.getByRole('region', { name: 'CRM' });

describe('a business-area card', () => {
  it('shows a zero as 0, and each figure is its own link to its filtered view', () => {
    render(<BusinessAreaCard area={area({ figures: [{ key: 'open', label: 'Open opportunities', value: 0, href: '/crm/opportunities?status=open', definition: 'Open now' }] })} />);
    expect(within(card()).getByRole('link', { name: /Open opportunities\s*0/ })).toHaveAttribute('href', '/crm/opportunities?status=open');
  });

  it('says only that a failed source could not load, with no figure that could be read as zero', () => {
    render(<BusinessAreaCard area={area({ state: 'unavailable' })} />);
    expect(within(card()).getByRole('status')).toHaveTextContent(/^Couldn.t load\.$/);
    expect(within(card()).queryByRole('list')).toBeNull();
  });

  it('shows a warning’s explanation inline, readable without hover, and a healthy status as its label alone', () => {
    const { rerender } = render(<BusinessAreaCard area={area({ status: { key: 'w', label: 'No published website', detail: 'Nothing published yet.', href: '/studio/website', warning: true } })} />);
    const warning = within(card()).getByRole('link', { name: /No published website/ });
    expect(warning).toHaveTextContent('Nothing published yet.');
    expect(within(warning).getByRole('img', { name: 'Needs attention' })).toBeInTheDocument();
    expect(warning).not.toHaveAttribute('title');
    rerender(<BusinessAreaCard area={area({ status: { key: 'h', label: 'Website published', detail: 'Up to date.', href: '/studio/website', warning: false } })} />);
    const healthy = within(card()).getByRole('link', { name: 'Website published' });
    expect(healthy).not.toHaveTextContent('Up to date.');
    expect(healthy).not.toHaveAttribute('title');
  });

  it('draws a card with nothing to summarize as its heading and Overview link only: no divider, no empty body', () => {
    const { container } = render(<BusinessAreaCard area={area({ state: 'none' })} />);
    expect(within(card()).getByRole('link', { name: /Overview/ })).toHaveAttribute('href', '/crm');
    expect(container.querySelector('[data-slot="operational-panel-body"]')).toBeNull();
    expect(container.innerHTML).not.toContain('border-b-0');
    expect(container.querySelector('[data-business-area="workspace-crm"]')).not.toBeNull();
  });
});
