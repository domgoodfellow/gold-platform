import { LibrarySectionPage } from '@/features/library/library-section-page';
import { TemplateOwners } from '@/features/library/template-owners';
import { templateOwners } from '@/lib/application/library/template-owners';
import { requireOrganization } from '@/lib/route/organization';
import { loadConfigurationContext } from '@/lib/route/workspace-configuration';

export const dynamic = 'force-dynamic';

/**
 * Library → Templates lists where each kind of template this person may open is kept, each under
 * the same check as its own page; the templates stay with their workspace (ADR-064, preview).
 * Someone who may open none sees the section's empty state.
 */
export default async function LibraryTemplatesPage({
  params,
}: PageProps<'/organizations/[organizationId]/library/templates'>) {
  const { organizationId } = await params;
  await requireOrganization(organizationId);
  const { gate } = await loadConfigurationContext(organizationId);
  const owners = templateOwners(organizationId, gate);

  return (
    <LibrarySectionPage
      organizationId={organizationId}
      active="templates"
      label="Templates"
      description="Reusable templates shared across this business's workspaces."
      empty="No shared templates yet."
    >
      {owners.length ? <TemplateOwners owners={owners} /> : undefined}
    </LibrarySectionPage>
  );
}
