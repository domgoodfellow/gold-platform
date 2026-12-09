// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProviderResource } from '@/lib/domain/providers/bindings';
import { TELEPHONY_RESOURCE_TYPES } from '@/lib/adapters/telephony/registry';

vi.mock('next/navigation', () => ({ usePathname: () => '/organizations/gold/administration/organizations/target/providers', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/route/platform', () => ({
  platformParams: async (params: unknown) => params,
  requirePlatformArea: vi.fn(async () => new Set(['platform.providers'])),
}));
vi.mock('@/lib/db/server', () => ({ getDb: async () => ({}) }));
vi.mock('@/lib/domain/platform/tenants', () => ({ getTenant: async () => ({ id: 'target', name: 'Target', currency: 'CAD' }) }));
vi.mock('@/lib/domain/providers/accounts', () => ({ listProviderOrganizationStandings: async () => [], getProviderAccount: vi.fn() }));
vi.mock('@/lib/domain/providers/bindings', () => ({ listProviderBindings: async () => [], listProviderResources: vi.fn() }));
vi.mock('@/features/administration/organizations/forms', () => ({ ProvisionTwilioForm: () => <button>Provision</button> }));

const { listProviderResources } = await import('@/lib/domain/providers/bindings');
const { requirePlatformArea } = await import('@/lib/route/platform');
const { default: TenantProviders } = await import('@/app/organizations/[organizationId]/administration/organizations/[targetOrganizationId]/providers/page');

beforeEach(() => vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('organization provider resource HTML', () => {
  it('renders formatted numbers, masked key identity and status without secret-bearing configuration or status mutation', async () => {
    const resource: ProviderResource = {
      id: 'key', organizationId: 'target', bindingId: 'binding', resourceType: TELEPHONY_RESOURCE_TYPES.apiKey,
      externalId: `SK${'1'.repeat(32)}`, status: 'active', config: { secret: 'protected-generated-secret', secret_id: 'private-vault-reference' },
      lastVerifiedAt: null, createdAt: '2026-12-09', updatedAt: '2026-12-09',
    };
    vi.mocked(listProviderResources).mockResolvedValue([
      resource,
      { ...resource, id: 'number', resourceType: TELEPHONY_RESOURCE_TYPES.phoneNumber, externalId: `PN${'2'.repeat(32)}`, config: { e164: '+14165550176' } },
    ]);
    const { container } = render(await TenantProviders({ params: Promise.resolve({ organizationId: 'gold', targetOrganizationId: 'target' }) } as Parameters<typeof TenantProviders>[0]));
    expect(requirePlatformArea).toHaveBeenCalledWith('gold', 'platform.providers');
    expect(screen.getAllByText('(416)555-0176').length).toBeGreaterThan(0);
    expect(screen.getAllByText('API key').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Active').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('textbox', { name: 'API key identifier' }).every(field => (field as HTMLInputElement).value === 'SK11…1111')).toBe(true);
    expect(screen.queryByRole('combobox', { name: 'Recorded status' })).toBeNull();
    expect(container.innerHTML).not.toMatch(/protected-generated-secret|private-vault-reference/);
    expect(container.innerHTML).not.toContain(resource.externalId);
  });
});
