import { platformParams, requirePlatformArea } from '@/lib/route/platform';

/** Serves starting templates only to an operator whose `platform_staff` row names `platform.catalogue`. */
export default async function StartingTemplatesLayout({ params, children }: LayoutProps<'/organizations/[organizationId]/administration/templates'>) {
  const { organizationId } = await platformParams(params);
  await requirePlatformArea(organizationId, 'platform.catalogue');
  return children;
}
