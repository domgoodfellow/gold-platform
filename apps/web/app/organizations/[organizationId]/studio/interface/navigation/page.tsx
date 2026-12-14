import { redirect } from 'next/navigation';
import { INTERFACE_DESIGN_CAPABILITY, interfaceDesignHref } from '@/lib/interface-design';
import { requirePlatformArea } from '@/lib/route/platform';

export const dynamic = 'force-dynamic';

/**
 * Navigation design's former address (Studio → Interface design → Navigation). It moved to
 * Administration → Developer (ADR-064); saved links still arrive. The Platform guard runs first, so
 * anybody who could not open the tool still gets not-found rather than learning where it went.
 */
export default async function RetiredNavigationDesignPage({ params }: PageProps<'/organizations/[organizationId]/studio/interface/navigation'>) {
  const { organizationId } = await params;
  await requirePlatformArea(organizationId, INTERFACE_DESIGN_CAPABILITY);
  redirect(interfaceDesignHref(organizationId));
}
