// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TenantWorkspaceHeader } from '@/features/administration/tenant-workspace';
import { CopyField } from '@/components/controls/copy-field';
import userEvent from '@testing-library/user-event';

const route = vi.hoisted(() => ({ pathname: '/organizations/gold/administration/organizations/target/providers' }));
vi.mock('next/navigation', () => ({ usePathname: () => route.pathname }));
beforeEach(() => vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
describe('organization administration scopes', () => {
  it('masks a credential identifier at rest and copies its full public identity deliberately', async () => {
    const user = userEvent.setup();
    const copy = vi.spyOn(navigator.clipboard, 'writeText');
    const identity = `SK${'1'.repeat(32)}`;
    render(<CopyField value={identity} label="API key identifier" masked mono />);
    expect(screen.getByRole('textbox', { name: 'API key identifier' })).toHaveValue('SK11…1111');
    expect(screen.queryByDisplayValue(identity)).toBeNull();
    await user.click(screen.getByRole('button', { name: /^Copy / }));
    expect(copy).toHaveBeenCalledWith(identity);
  });
  it.each([{ permissions: ['platform.providers'] as const }, { permissions: ['platform.providers', 'platform.organizations'] as const }])('retains the Providers tab through nested acquisition and back navigation for $permissions', ({ permissions }) => {
    const header = <TenantWorkspaceHeader goldId="gold" id="target" name="Target business" currency="CAD" permissions={new Set(permissions)} />;
    const { rerender } = render(header);
    for (const suffix of ['/providers/numbers', '/providers', '/providers/numbers', '/providers']) {
      route.pathname = `/organizations/gold/administration/organizations/target${suffix}`;
      rerender(<TenantWorkspaceHeader goldId="gold" id="target" name="Target business" currency="CAD" permissions={new Set(permissions)} />);
      expect(within(screen.getByRole('navigation', { name: 'Business' })).getByRole('link', { name: 'Providers' })).toHaveAttribute('aria-current', 'page');
    }
  });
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
