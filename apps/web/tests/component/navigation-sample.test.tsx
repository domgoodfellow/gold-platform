// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

// Records the prefetch each link asks the router for; the anchor itself is unchanged.
vi.mock('next/link', () => ({
  default: ({ prefetch, href, children, ...rest }: { prefetch?: boolean | null; href: string; children: React.ReactNode }) => (
    <a href={href} data-prefetch={prefetch === false ? 'off' : 'default'} {...rest}>{children}</a>
  ),
}));

const { NavigationLink, NavigationSampleScope } = await import('@/components/navigation/navigation-sample');

afterEach(cleanup);

describe('a drawing of the navigation requests nothing', () => {
  it('leaves the real navigation’s links to the router as before', () => {
    render(<NavigationLink href="/organizations/x/crm">CRM</NavigationLink>);
    expect(screen.getByRole('link', { name: 'CRM' })).toHaveAttribute('data-prefetch', 'default');
  });

  it('never prefetches a link drawn inside a sample, whatever the link asked for', () => {
    render(
      <NavigationSampleScope>
        <NavigationLink href="/organizations/x/crm">CRM</NavigationLink>
        <NavigationLink href="/organizations/x/finance" prefetch>Finance</NavigationLink>
      </NavigationSampleScope>,
    );
    expect(screen.getByRole('link', { name: 'CRM' })).toHaveAttribute('data-prefetch', 'off');
    expect(screen.getByRole('link', { name: 'Finance' })).toHaveAttribute('data-prefetch', 'off');
  });
});
