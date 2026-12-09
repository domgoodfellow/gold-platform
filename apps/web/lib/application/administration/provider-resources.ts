import type { ProviderResource } from '@/lib/domain/providers/bindings';
import { TELEPHONY_RESOURCE_TYPES } from '@/lib/adapters/telephony/registry';

/** Ordinary resource views carry identity and lifecycle only, never arbitrary configuration. */
export function providerResourceForDisplay(resource: ProviderResource) {
  const number = resource.config.e164;
  return {
    id: resource.id,
    organizationId: resource.organizationId,
    resourceType: resource.resourceType,
    externalId: resource.externalId,
    status: resource.status,
    lastVerifiedAt: resource.lastVerifiedAt,
    e164: resource.resourceType === TELEPHONY_RESOURCE_TYPES.phoneNumber && typeof number === 'string' && /^\+[1-9]\d{6,14}$/.test(number) ? number : null,
  };
}
