import type { Database, Db } from "@/lib/db/types";
import { fromDatabaseError } from "@/lib/domain/errors";
import type { Capability } from "@/lib/domain/tenancy/capabilities";
import type { AgentVoice } from "./voice";

export type Agent = Database["public"]["Tables"]["ai_assistants"]["Row"];
export type Deployment =
  Database["public"]["Tables"]["ai_assistant_deployments"]["Row"];
export type Version =
  Database["public"]["Tables"]["ai_assistant_versions"]["Row"];
export type Evaluation =
  Database["public"]["Tables"]["ai_assistant_evaluations"]["Row"];
export type AgentConfiguration = {
  description?: string;
  purpose?: string;
  tone?: string;
  boundaries?: string;
  escalation?: string;
  tools?: string[];
  policy?: string;
  /** Where it is meant to answer. `voice` gives it voice settings and a live test; deploying it is still a separate act. */
  channel?: Channel | "";
  /** The template it was created from, as evidence only: changing a template never changes an agent. */
  template?: { key: string; version: number };
  identity?: string;
  objectives?: string;
  voice?: AgentVoice;
  /** Which suggestions it may make for a person to decide. Absent on agents saved before the choice existed: every one its policy allows. */
  actions?: string[];
};
export const PURPOSES = [
  "General assistant",
  "Customer service",
  "Sales assistant",
  "Support assistant",
  "Scheduling assistant",
  "Receptionist",
  "Finance assistant",
  "Developer",
] as const;
export const CHANNELS = {
  operator_copilot: "Internal Assistant",
  website_chat: "Website",
  sms: "SMS",
  email: "Email",
  support: "Support",
  voice: "Voice",
  customer_portal: "Customer Portal",
} as const;
export type Channel = keyof typeof CHANNELS;
export const TOOL_CATALOGUE = [
  { key: "inspect_provider_accounts", name: "Account status", owner: "Administration", description: "Requires current provider authority in the operating organization.", capability: "platform.providers" },
  { key: "verify_provider_connection", name: "Verify connection", owner: "Administration", description: "Requires current provider authority in the operating organization.", capability: "platform.providers" },
  { key: "reconcile_provider_account", name: "Reconcile account", owner: "Administration", description: "Requires current provider authority in the operating organization.", capability: "platform.providers" },
  { key: "inspect_provider_resources", name: "Resource inventory", owner: "Administration", description: "Requires current provider authority in the operating organization.", capability: "platform.providers" },
  { key: "review_provider_operations", name: "Operation history", owner: "Administration", description: "Requires current provider authority in the operating organization.", capability: "platform.providers" },
  {
    key: "work_at_risk",
    name: "Work at risk",
    owner: "Work",
    description: "Overdue and unassigned work.",
    capability: "assistant.ask",
  },
  {
    key: "customers_not_contacted",
    name: "Customers not contacted",
    owner: "CRM",
    description: "Customers without recent recorded activity.",
    capability: "assistant.ask",
  },
  {
    key: "schedule_ahead",
    name: "Schedule ahead",
    owner: "Work",
    description: "Existing bookings; does not calculate free slots.",
    capability: "assistant.ask",
  },
  {
    key: "invoiced_and_incurred",
    name: "Invoiced and incurred",
    owner: "Finance",
    description: "Canonical totals, kept separate by currency.",
    capability: "assistant.ask",
  },
  {
    key: "work_marked_complete",
    name: "Work marked complete",
    owner: "Work",
    description: "Recorded work completion.",
    capability: "assistant.ask",
  },
  {
    key: "time_committed",
    name: "Time committed",
    owner: "Work",
    description: "Canonical committed time report.",
    capability: "assistant.ask",
  },
  {
    key: "work_type_review",
    name: "Work types review",
    owner: "Work",
    description: "Each Work type with the Work items, catalog items and workflows that use it.",
    capability: "assistant.ask",
  },
  {
    key: "find_contacts",
    name: "Find contacts",
    owner: "CRM",
    description: "Contacts matching a search or filter, and how many match.",
    capability: "assistant.ask",
  },
] as const;

/** What an agent may suggest; each waits for a person, who carries it out with their own permission. */
export const ACTION_CATALOGUE = [
  { key: "propose_work_item", name: "Draft a Work item", owner: "Work", permission: "work_item.create" },
  { key: "propose_reschedule", name: "Move a job", owner: "Work", permission: "work_item.schedule" },
  { key: "propose_calendar_event", name: "Add a calendar event", owner: "Calendar", permission: "calendar.event.create" },
  { key: "propose_contact_classification", name: "Mark contacts", owner: "CRM", permission: "customer.update" },
] as const satisfies readonly { key: string; name: string; owner: string; permission: Capability }[];

/** The actions a configuration lets an agent suggest: none when read only, every one when saved before the choice existed. */
export function allowedActions(config: AgentConfiguration): string[] {
  if (config.policy !== "suggest" && config.policy !== "human_approval") return [];
  return config.actions ?? ACTION_CATALOGUE.map((action) => action.key);
}

export function configuration(agent: Agent | Version): AgentConfiguration {
  return (agent.configuration ?? {}) as AgentConfiguration;
}
export function deploymentReadiness(
  deployment: Pick<Deployment, 'surface' | 'version_id' | 'enabled'>,
  agent: Pick<Agent, "status"> | undefined,
  entitled: boolean,
  runtimeConfigured: boolean,
) {
  if (!["operator_copilot", "website_chat"].includes(deployment.surface))
    return {
      state: "Unavailable",
      reason: deployment.surface === "voice"
        ? "Answering telephone calls is not available yet. A voice agent can be tested from its own page."
        : `${CHANNELS[deployment.surface as Channel]} conversational runtime is not implemented. Configuration only; human-supervised assistance stays in the owning workspace.`,
    };
  if (!entitled)
    return {
      state: "Unavailable",
      reason: "The organization does not hold the Agent entitlement.",
    };
  if (!agent) return { state: "Unavailable", reason: "Agent state is outside this bounded preview. Open the agent to inspect it." };
  if (agent.status !== "active")
    return { state: "Configured", reason: "Publish and activate the agent." };
  if (!deployment.version_id)
    return { state: "Configured", reason: "Select a published agent version." };
  if (!deployment.enabled)
    return { state: "Configured", reason: "Deployment is disabled." };
  if (!runtimeConfigured)
    return {
      state: "Unavailable",
      reason: "The answering service is not configured on this web deployment.",
    };
  return {
    state: "Enabled",
    reason:
      "Enabled; provider health and live channel operation require an integration test.",
  };
}

export async function readAgentResources(
  db: Db,
  organizationId: string,
  search = "",
  status = "",
  agentId?: string,
) {
  let agentsQuery = db
    .from("ai_assistants")
    .select("*")
    .eq("organization_id", organizationId)
    .order("updated_at", { ascending: false })
    .limit(100);
  if (search)
    agentsQuery = agentsQuery.ilike(
      "name",
      `%${search.replace(/[%_\\]/g, "")}%`,
    );
  if (["draft", "active", "disabled"].includes(status))
    agentsQuery = agentsQuery.eq("status", status);
  if (agentId) agentsQuery = agentsQuery.eq("id", agentId);
  const deploymentsQuery = db.from("ai_assistant_deployments").select("*").eq("organization_id", organizationId).order("updated_at", { ascending: false }).limit(200);
  const versionsQuery = db.from("ai_assistant_versions").select("*").eq("organization_id", organizationId).order("version_number", { ascending: false }).limit(200);
  const knowledgeQuery = db.from("ai_assistant_knowledge_sources").select("*").eq("organization_id", organizationId).limit(200);
  const evaluationsQuery = db.from("ai_assistant_evaluations").select("*").eq("organization_id", organizationId).order("created_at", { ascending: false }).limit(30);
  const agentStatesQuery = db.from("ai_assistants").select("id,status").eq("organization_id", organizationId).limit(200);
  const results = await Promise.all([
    agentsQuery,
    agentId ? deploymentsQuery.eq("assistant_id", agentId) : deploymentsQuery,
    agentId ? versionsQuery.eq("assistant_id", agentId) : versionsQuery,
    agentId ? knowledgeQuery.eq("assistant_id", agentId) : knowledgeQuery,
    db.rpc('ai_published_sites', { p_organization_id: organizationId }),
    agentId ? evaluationsQuery.eq("assistant_id", agentId) : evaluationsQuery,
    agentId ? agentStatesQuery.eq("id", agentId) : agentStatesQuery,
  ]);
  for (const result of results)
    if (result.error)
      throw fromDatabaseError(result.error, "ai.read_failed");
  const [agents, deployments, versions, knowledge, sites, evaluations, agentStates] =
    results;
  return {
    agents: agents.data ?? [],
    deployments: deployments.data ?? [],
    versions: versions.data ?? [],
    knowledge: knowledge.data ?? [],
    sites: sites.data ?? [],
    evaluations: evaluations.data ?? [],
    agentStates: agentStates.data ?? [],
  };
}

/** The organization's configured operator agent, if any; the database function decides access. */
export function resolveOperatorAgent(db: Db, organizationId: string) {
  return db.rpc("resolve_operator_agent", { p_organization_id: organizationId });
}

/** A published site's assistant deployment: public display data only. */
export function readPublicAssistantDeployment(db: Db, siteId: string) {
  return db.rpc("public_assistant_deployment", { p_site_id: siteId });
}
