import { notFound } from "next/navigation";
import { requireConfigurationTarget } from "@/lib/route/workspace-configuration";
import { loadAiWorkspace } from "@/lib/application/ai/workspace";
import { AgentWorkbench } from "@/features/ai/workbench";
import { requireActor } from "@/lib/domain/tenancy/actor";
import { listAgentTools } from "@/lib/domain/integrations/tool-access";
import { businessReturnPath, FROM_PARAM } from "@/lib/route/return-path";
import { resolveAgentViewing } from "@/features/agent/agent-context";
export const dynamic = "force-dynamic";
export default async function AgentPage({
  params,
  searchParams,
}: {
  params: Promise<{ organizationId: string; agentId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { organizationId, agentId } = await params;
  // Opened from somewhere else in this business (the Agent drawer's Agent settings): the way back,
  // named by the same reading of the address the drawer uses for its Context.
  const from = businessReturnPath((await searchParams)[FROM_PARAM], organizationId);
  const returnTo = from ? { href: from, label: resolveAgentViewing(from).workspace } : null;
  const { db, organization } = await requireConfigurationTarget(organizationId, "ai-agents");
  const actor = await requireActor(db);
  const data = await loadAiWorkspace(db, organizationId, { agentId });
  const result = await db
    .from("ai_assistants")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("id", agentId)
    .maybeSingle();
  if (result.error) throw result.error;
  if (!result.data) notFound();
  // Which agent answers in the Agent drawer now: one per business, maybe not this one.
  const drawer = await db
    .from("ai_assistant_deployments")
    .select("assistant_id, ai_assistants(name)")
    .eq("organization_id", organizationId)
    .eq("surface", "operator_copilot")
    .eq("enabled", true)
    .maybeSingle();
  if (drawer.error) throw drawer.error;
  const internalAssistant = drawer.data
    ? { id: drawer.data.assistant_id, name: (drawer.data.ai_assistants as { name: string } | null)?.name ?? "Another agent" }
    : null;
  // Only people who manage integrations can read grants; for anyone else the list is simply empty.
  const connectedTools = organization.capabilities.includes("integration.manage")
    ? await listAgentTools(db, { organizationId, agentId }).catch(() => [])
    : [];
  return (
    <AgentWorkbench
      key={agentId}
      organizationId={organizationId}
      organizationName={organization.name}
      userId={actor.id}
      agent={result.data}
      data={data}
      connectedTools={connectedTools}
      returnTo={returnTo}
      internalAssistant={internalAssistant}
      canManage={organization.capabilities.includes("organization.manage")}
    />
  );
}
