import { AppPage } from '@/components/layout/app-page';
import { CollectionHeader } from '@/components/patterns/collection-header';
import { LibraryNav } from '@/features/library/library-nav';
import { LibrarySectionState } from '@/features/library/library-section-page';
import { KnowledgeSources, type KnowledgeSource } from '@/features/library/knowledge-sources';
import { KnowledgeViews } from '@/features/library/knowledge/knowledge-presentation';
import { readAgentResources } from '@/lib/domain/ai/agents';
import { sectionAccess } from '@/lib/application/library/section-access';
import { configTarget, configTargetOffered } from '@/lib/navigation/workspaces';
import { libraryHref } from '@/lib/route/library';
import { loadConfigurationContext } from '@/lib/route/workspace-configuration';
import { requireOrganization } from '@/lib/route/organization';
import { notFound } from 'next/navigation';

export const dynamic = 'force-dynamic';

/**
 * Library → Knowledge → Websites: the published websites agents answer from, and which agents use
 * each (ADR-064). Library lists the sources; AI owns which agent uses which. Shown to the members who
 * could change them, under the same gate (`ai-agents`). Knowledge articles are never listed here:
 * no agent reads them (ADR-069).
 */
export default async function KnowledgeWebsitesPage({ params }: PageProps<'/organizations/[organizationId]/library/knowledge/websites'>) {
  const { organizationId } = await params;
  await requireOrganization(organizationId);
  const { db, gate } = await loadConfigurationContext(organizationId);
  const access = sectionAccess((g) => configTargetOffered(configTarget('ai-agents'), g), gate);
  if (access === 'none') notFound();
  const sources = access === 'open' ? await knowledgeSources(db, organizationId) : null;

  return (
    <AppPage>
      <CollectionHeader title="Knowledge" crumbs={[{ label: 'Library', href: libraryHref(organizationId, 'files') }]} meta={<LibraryNav organizationId={organizationId} active="knowledge" />} />
      <KnowledgeViews organizationId={organizationId} current="websites" websites />
      {sources ? <KnowledgeSources organizationId={organizationId} sources={sources} /> : <LibrarySectionState empty="" description="" restricted="Your role cannot see knowledge sources." />}
    </AppPage>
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
