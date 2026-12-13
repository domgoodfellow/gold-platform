import { LibrarySectionPage } from '@/features/library/library-section-page';
import { KnowledgeSources, type KnowledgeSource } from '@/features/library/knowledge-sources';
import { readAgentResources } from '@/lib/domain/ai/agents';
import { requireOrganization } from '@/lib/route/organization';
import { configurationTargetOffered } from '@/lib/route/workspace-configuration';

export const dynamic = 'force-dynamic';

/**
 * Library owns the list of knowledge sources; AI owns which agent uses which (ADR-064, preview). The
 * list and its agent assignments are shown to the members who could change them before, under the
 * same gate (`ai-agents`: `organization.manage` and the agent-tools entitlement); everybody else sees
 * the section's empty state, as before.
 */
export default async function LibraryKnowledgePage({
  params,
}: PageProps<'/organizations/[organizationId]/library/knowledge'>) {
  const { organizationId } = await params;
  const { db } = await requireOrganization(organizationId);
  const sources = await configurationTargetOffered(organizationId, 'ai-agents') ? await knowledgeSources(db, organizationId) : null;

  return (
    <LibrarySectionPage
      organizationId={organizationId}
      active="knowledge"
      label="Knowledge"
      description="Content made available to the Agent and other retrieval-aware surfaces."
      empty="No knowledge sources yet."
    >
      {sources ? <KnowledgeSources organizationId={organizationId} sources={sources} /> : undefined}
    </LibrarySectionPage>
  );
}

async function knowledgeSources(db: Parameters<typeof readAgentResources>[0], organizationId: string): Promise<KnowledgeSource[]> {
  const { sites, knowledge, agents } = await readAgentResources(db, organizationId);
  const ids = new Set([...sites.map((site) => site.id), ...knowledge.map((entry) => entry.public_site_id)]);
  return [...ids].map((id) => ({
    id,
    // The website has no name of its own; this is the label the agent workbench already uses.
    label: `Website ${id.slice(0, 8)}`,
    published: sites.some((site) => site.id === id && Boolean(site.current_published_revision_id)),
    agents: knowledge.filter((entry) => entry.public_site_id === id).flatMap((entry) => agents.filter((agent) => agent.id === entry.assistant_id).map((agent) => ({ id: agent.id, name: agent.name }))),
  }));
}
