// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Pager } from '@/components/patterns/pager';
import { SourcesTable } from '@/features/integrations/sources/sources-table';
import type { IntegrationResource } from '@/lib/domain/integrations/resources';
import { pageHref } from '@/lib/route/pagination';
import { describeViolations, runAxe } from '@/tests/support/axe';

/**
 * The shared page controls: the range out of the exact total, Previous and Next as real links that
 * keep the rest of the address, and a disabled control where a page leads nowhere.
 */

afterEach(cleanup);

const hrefFor = (page: number) => pageHref('/organizations/org/library/sources', { view: 'all', page: '9' }, page);

describe('Pager', () => {
  it('shows the range out of the total, and only Next on the first page', async () => {
    const { container } = render(<Pager label="Sources pages" page={1} pageSize={25} total={1153} hrefFor={hrefFor} />);
    const nav = screen.getByRole('navigation', { name: 'Sources pages' });
    expect(nav).toHaveTextContent('1–25 of 1,153');
    expect(within(nav).getByRole('button', { name: 'Previous' })).toBeDisabled();
    expect(within(nav).getByRole('link', { name: 'Next' })).toHaveAttribute('href', '/organizations/org/library/sources?view=all&page=2');
    expect(describeViolations(await runAxe(container))).toBe('');
  });

  it('links both ways in the middle, keeping the rest of the address', () => {
    render(<Pager label="Sources pages" page={2} pageSize={25} total={1153} hrefFor={hrefFor} />);
    const nav = screen.getByRole('navigation', { name: 'Sources pages' });
    expect(nav).toHaveTextContent('26–50 of 1,153');
    // Page 1 is written without a page parameter, so the first page has one address.
    expect(within(nav).getByRole('link', { name: 'Previous' })).toHaveAttribute('href', '/organizations/org/library/sources?view=all');
    expect(within(nav).getByRole('link', { name: 'Next' })).toHaveAttribute('href', '/organizations/org/library/sources?view=all&page=3');
  });

  it('says the last page holds the remainder, with Next disabled', () => {
    render(<Pager label="Sources pages" page={47} pageSize={25} total={1153} hrefFor={hrefFor} />);
    const nav = screen.getByRole('navigation', { name: 'Sources pages' });
    expect(nav).toHaveTextContent('1,151–1,153 of 1,153');
    expect(within(nav).getByRole('button', { name: 'Next' })).toBeDisabled();
    expect(within(nav).getByRole('link', { name: 'Previous' })).toHaveAttribute('href', '/organizations/org/library/sources?view=all&page=46');
  });

  it('still says the range on a single page, with no page controls', () => {
    render(<Pager label="Sources pages" page={1} pageSize={25} total={25} hrefFor={hrefFor} />);
    expect(screen.getByText('1–25')).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows nothing for an empty collection, whose empty state already speaks', () => {
    const { container } = render(<Pager label="Sources pages" page={1} pageSize={25} total={0} hrefFor={hrefFor} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('SourcesTable', () => {
  const resource = (id: string): IntegrationResource => ({
    id, connectionId: 'c1', resourceType: 'google_sheet', displayName: `Sheet ${id}`, externalId: id, status: 'active', createdAt: '2026-12-01T00:00:00Z', metadata: {},
  });

  it('opens each source carrying the page it was opened from', () => {
    render(<SourcesTable organizationId="org" resources={[resource('r1')]} page={3} connectionLabel={new Map([['c1', 'planning@example.test']])} />);
    expect(screen.getAllByRole('link', { name: 'Sheet r1' })[0]).toHaveAttribute('href', '/organizations/org/library/sources/r1?page=3');
  });

  it('opens a source from the first page with a plain address', () => {
    render(<SourcesTable organizationId="org" resources={[resource('r1')]} connectionLabel={new Map()} />);
    expect(screen.getAllByRole('link', { name: 'Sheet r1' })[0]).toHaveAttribute('href', '/organizations/org/library/sources/r1');
  });
});
