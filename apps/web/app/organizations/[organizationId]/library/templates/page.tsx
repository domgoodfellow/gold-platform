import { LibrarySectionPage } from '@/features/library/library-section-page';
import { TemplateOwners } from '@/features/library/template-owners';
import { templateOwners } from '@/lib/application/library/template-owners';
import { sectionAccess } from '@/lib/application/library/section-access';
import { requireOrganization } from '@/lib/route/organization';
import { loadConfigurationContext } from '@/lib/route/workspace-configuration';

export const dynamic = 'force-dynamic';

/**
 * Library → Templates lists where each kind of template this person may open is kept, each under
 * the same check as its own page; the templates stay with their workspace (ADR-064, preview).
 * Someone whose role opens none of them is told so.
 */
export default async function LibraryTemplatesPage({
  params,
}: PageProps<'/organizations/[organizationId]/library/templates'>) {
  const { organizationId } = await params;
  await requireOrganization(organizationId);
  const { gate } = await loadConfigurationContext(organizationId);
  const owners = templateOwners(organizationId, gate);
  const access = sectionAccess((g) => templateOwners(organizationId, g).length > 0, gate);

  return (
    <LibrarySectionPage
      organizationId={organizationId}
      active="templates"
      label="Templates"
      description="Where each workspace keeps its templates."
      empty="No shared templates yet."
      restricted={access === 'restricted' ? 'Your role cannot open any templates.' : undefined}
    >
      {owners.length ? <TemplateOwners owners={owners} /> : undefined}
    </LibrarySectionPage>
  );
}
