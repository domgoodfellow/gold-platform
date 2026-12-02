import { platformParams } from '@/lib/route/platform';
import { requirePlatformScope } from '@/lib/route/platform';

/** Each organization view checks its own authority; provider operations do not grant tenant management. */
export default async function PlatformAreaLayout({ params, children }: LayoutProps<'/organizations/[organizationId]/administration/organizations'>) {
  const { organizationId } = await platformParams(params);
  await requirePlatformScope(organizationId);
  return children;
}
