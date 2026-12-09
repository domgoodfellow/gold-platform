// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TenantWorkspaceHeader } from '@/features/administration/tenant-workspace';

vi.mock('next/navigation', () => ({ usePathname: () => '/organizations/gold/administration/organizations/target/providers' }));
beforeEach(() => vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
describe('organization administration scopes', () => {
  it('offers provider staff only their resource view, without organization management or tenant operation', () => {
    render(<TenantWorkspaceHeader goldId="gold" id="target" name="Target business" currency="CAD" permissions={new Set(['platform.providers'])} />);
    const nav = within(screen.getByRole('navigation', { name: 'Business' }));
    expect(nav.getAllByRole('link').map((link) => link.textContent)).toEqual(['Providers']);
    expect(nav.getByRole('link', { name: 'Providers' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('link', { name: 'Open business' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Organizations' })).not.toBeInTheDocument();
  });
  it('offers organization managers bounded diagnostics without provider operations', () => {
    render(<TenantWorkspaceHeader goldId="gold" id="target" name="Target business" currency="CAD" permissions={new Set(['platform.organizations'])} />);
    const nav = within(screen.getByRole('navigation', { name: 'Business' }));
    expect(nav.getAllByRole('link').map((link) => link.textContent)).toEqual(['Overview', 'Connections', 'Usage', 'Failures']);
    expect(nav.queryByRole('link', { name: 'Providers' })).not.toBeInTheDocument();
  });
});
