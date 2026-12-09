import { describe, expect, it } from 'vitest';
import { providerResourceForDisplay } from '@/lib/application/administration/provider-resources';
import type { ProviderResource } from '@/lib/domain/providers/bindings';
import { TELEPHONY_RESOURCE_TYPES } from '@/lib/adapters/telephony/registry';

describe('ordinary resource presentation', () => {
  const resource: ProviderResource = {
    id: 'resource', organizationId: 'organization', bindingId: 'binding',
    resourceType: TELEPHONY_RESOURCE_TYPES.apiKey, externalId: `SK${'1'.repeat(32)}`, status: 'active',
    config: { e164: '+14165550176', secret: 'protected-value', nested: { auth_token: 'protected-value' } },
    lastVerifiedAt: null, createdAt: '2026-12-09', updatedAt: '2026-12-09',
  };
  it('keeps credential identity and recorded lifecycle, excluding configuration and secret references', () => {
    const view = providerResourceForDisplay({ ...resource, secret_id: 'private-vault-reference' } as ProviderResource);
    expect(view.externalId).toBe(resource.externalId);
    expect(view.status).toBe('active');
    expect(view.e164).toBeNull();
    expect(JSON.stringify(view)).not.toMatch(/protected-value|private-vault-reference|auth_token|config/);
    expect(Object.keys(view).sort()).toEqual(['id', 'organizationId', 'resourceType', 'externalId', 'status', 'lastVerifiedAt', 'e164'].sort());
  });
  it('allowlists a valid telephone identity without changing the stored value', () => {
    const phone = { ...resource, resourceType: TELEPHONY_RESOURCE_TYPES.phoneNumber };
    expect(providerResourceForDisplay(phone).e164).toBe('+14165550176');
    expect(phone.config.e164).toBe('+14165550176');
    expect(providerResourceForDisplay({ ...phone, config: { e164: 'protected-value' } }).e164).toBeNull();
  });
});
