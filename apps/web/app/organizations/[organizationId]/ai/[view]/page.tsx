import { requireConfigurationTarget } from '@/lib/route/workspace-configuration';
import { WorkspaceConfigure } from "@/features/settings/workspace-configure";
import { notFound, redirect } from "next/navigation";
import { requireOrganization } from "@/lib/route/organization";
import { loadAiWorkspace } from "@/lib/application/ai/workspace";
import { AiWorkspace } from "@/features/ai/workspace";
import { libraryHref } from '@/lib/route/library';
export const dynamic = "force-dynamic";

/** Agents, Deployments and Tools keep the gate of the configuration target they were (ADR-064). */
const MANAGED = ['agents', 'deployments', 'tools'];

export default async function AiCollection({
  params,
  searchParams,
}: {
  params: Promise<{ organizationId: string; view: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { organizationId, view } = await params;
  // Knowledge sources are Library's; an old link lands there, where the same gate decides what shows.
  if (view === 'knowledge') redirect(libraryHref(organizationId, 'knowledge'));
  if (![...MANAGED, "activity", "evaluations"].includes(view)) notFound();
  const { db, organization } = MANAGED.includes(view) ? await requireConfigurationTarget(organizationId, `ai-${view}`) : await requireOrganization(organizationId);
  const query = await searchParams;
  const filters = Object.fromEntries(
    Object.entries(query).map(([key, value]) => [
      key,
      typeof value === "string" ? value : "",
    ]),
  );
  const data = await loadAiWorkspace(db, organizationId, filters);
  return (
    <AiWorkspace
      organizationId={organizationId}
      organizationName={organization.name}
      data={data}
      configure={<WorkspaceConfigure organizationId={organizationId} workspace="ai" />}
      view={view}
      canManage={organization.capabilities.includes("organization.manage")}
    />
  );
}
