import type { PlatformCapability } from '@/lib/domain/platform/permissions';
import { platformHref } from '@/lib/navigation/administration';

/**
 * GildOps' own interface-design tools (Administration → Developer → Navigation design). These are
 * development concerns of the platform, never a business's branding: no tenant capability,
 * including `organization.manage`, reaches them.
 *
 * They are engineering the platform, so they take the Developer permission (ADR-062).
 *
 * Which navigation layout a person sees is their own preference (`lib/navigation/layout-preference.ts`),
 * not a staff preview; these tools compare the layouts and set the same browser override.
 */
export const INTERFACE_DESIGN_CAPABILITY: PlatformCapability = 'platform.developer';

/** Navigation design's address, beneath GildOps' operating organization's Administration. */
export function interfaceDesignHref(organizationId: string): string {
  return platformHref(organizationId, 'developer/navigation');
}

/** Where Navigation design used to be (Studio → Interface design → Navigation); it redirects. */
export function retiredInterfaceDesignHref(organizationId: string): string {
  return `/organizations/${organizationId}/studio/interface/navigation`;
}
