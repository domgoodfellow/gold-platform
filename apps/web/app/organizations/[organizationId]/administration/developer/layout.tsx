import { platformParams, requirePlatformArea } from '@/lib/route/platform';

/**
 * Developer engineers the platform rather than operating it (ADR-062). Every page beneath it is
 * served only to an operator whose `platform_staff` row names `platform.developer`; organization,
 * provider and Finance authority do not reach it. Each page and the database functions behind its
 * actions check again.
 */
export default async function DeveloperLayout({ params, children }: LayoutProps<'/organizations/[organizationId]/administration/developer'>) {
  const { organizationId } = await platformParams(params);
  await requirePlatformArea(organizationId, 'platform.developer');
  return children;
}
