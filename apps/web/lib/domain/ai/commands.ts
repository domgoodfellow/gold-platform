import type { Database, Db } from "@/lib/db/types";

/**
 * Agent and deployment commands. Each is one database function (or one evaluation row), returned
 * unchanged so the calling action decides what a person sees; the database functions carry the
 * authorization and the optimistic draft checks.
 */

type Json = Database["public"]["Tables"]["ai_assistants"]["Row"]["configuration"];
type EvaluationInsert = Database["public"]["Tables"]["ai_assistant_evaluations"]["Insert"];

export function deleteAgentRecord(db: Db, organizationId: string, id: string) {
  return db.rpc("delete_ai_assistant", { p_organization_id: organizationId, p_id: id });
}

export function deleteDeploymentRecord(db: Db, organizationId: string, id: string) {
  return db.rpc("delete_ai_deployment", { p_organization_id: organizationId, p_id: id });
}

export function saveAgentDraft(
  db: Db,
  organizationId: string,
  input: { id: string | null; name: string; instructions: string; configuration: Json; draft: number | null },
) {
  return db.rpc("save_ai_assistant", {
    p_organization_id: organizationId,
    p_id: input.id!,
    p_name: input.name,
    p_instructions: input.instructions,
    p_configuration: input.configuration,
    p_expected_draft: input.draft!,
  });
}

export function publishAgentDraft(db: Db, organizationId: string, id: string, draft: number, status: "active" | "disabled") {
  return db.rpc("publish_ai_assistant", {
    p_organization_id: organizationId,
    p_id: id,
    p_status: status,
    p_expected_draft: draft,
  });
}

export function setAgentKnowledge(db: Db, organizationId: string, agentId: string, siteId: string, enabled: boolean) {
  return db.rpc("set_ai_knowledge", {
    p_organization_id: organizationId,
    p_assistant_id: agentId,
    p_site_id: siteId,
    p_enabled: enabled,
  });
}

export function saveDeploymentRecord(
  db: Db,
  organizationId: string,
  input: {
    id: string | null;
    agentId: string;
    versionId: string;
    surface: string;
    siteId: string | null;
    enabled: boolean;
    name: string;
    greeting: string;
    handoff: string;
    configuration: Json;
  },
) {
  return db.rpc("save_ai_deployment", {
    p_organization_id: organizationId,
    p_id: input.id!,
    p_assistant_id: input.agentId,
    p_version_id: input.versionId,
    p_surface: input.surface,
    p_site_id: input.siteId!,
    p_enabled: input.enabled,
    p_display_name: input.name,
    p_greeting: input.greeting,
    p_handoff: input.handoff,
    p_configuration: input.configuration,
  });
}

/** Records one preview run of an agent version. */
export function recordAgentEvaluation(db: Db, evaluation: EvaluationInsert) {
  return db.from("ai_assistant_evaluations").insert(evaluation).select("*").single();
}

/** A person's verdict on one preview run. */
export function setEvaluationVerdict(db: Db, organizationId: string, id: string, verdict: "passed" | "failed") {
  return db.from("ai_assistant_evaluations").update({ verdict }).eq("organization_id", organizationId).eq("id", id);
}
