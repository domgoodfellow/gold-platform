import type { PlatformCapability } from '@/lib/domain/platform/permissions';

/**
 * GildOps' own interface-design tools (Studio → Interface design). These are development concerns
 * of the platform, never a business's branding: no tenant capability, including
 * `organization.manage`, reaches them.
 *
 * They are engineering the platform, so they take the Developer permission (ADR-062).
 *
 * Which navigation layout a person sees is their own preference (`lib/navigation/layout-preference.ts`),
 * not a staff preview; these tools compare the layouts and set the same browser override.
 */
export const INTERFACE_DESIGN_CAPABILITY: PlatformCapability = 'platform.developer';

export function interfaceDesignHref(organizationId: string): string {
  return `/organizations/${organizationId}/studio/interface/navigation`;
}
