"use server";

import { revalidatePath } from "next/cache";
import { requireOrganization } from "@/lib/route/organization";
import type { Database } from "@/lib/db/types";
import {
  deleteAgentRecord,
  deleteDeploymentRecord,
  publishAgentDraft,
  recordAgentEvaluation,
  saveAgentDraft,
  saveDeploymentRecord,
  setAgentKnowledge,
  setEvaluationVerdict,
} from "@/lib/domain/ai/commands";

type Json =
  Database["public"]["Tables"]["ai_assistants"]["Row"]["configuration"];
export async function deleteAgent(organizationId: string, id: string) {
  const { db } = await requireOrganization(organizationId);
  const { error } = await deleteAgentRecord(db, organizationId, id);
  revalidatePath(`/organizations/${organizationId}/ai`, "layout");
  return { error: error?.message };
}
export async function deleteDeployment(organizationId: string, id: string) {
  const { db } = await requireOrganization(organizationId);
  const { error } = await deleteDeploymentRecord(db, organizationId, id);
  revalidatePath(`/organizations/${organizationId}/ai`, "layout");
  return { error: error?.message };
}
export async function saveAgent(
  organizationId: string,
  input: {
    id: string | null;
    name: string;
    instructions: string;
    configuration: Json;
    draft: number | null;
  },
) {
  const { db } = await requireOrganization(organizationId);
  const result = await saveAgentDraft(db, organizationId, input);
  if (result.error) return { error: result.error.message };
  revalidatePath(`/organizations/${organizationId}/ai`, "layout");
  return { id: result.data };
}
export async function publishAgent(
  organizationId: string,
  id: string,
  draft: number,
  status: "active" | "disabled",
) {
  const { db } = await requireOrganization(organizationId);
  const result = await publishAgentDraft(db, organizationId, id, draft, status);
  if (result.error) return { error: result.error.message };
  revalidatePath(`/organizations/${organizationId}/ai`, "layout");
  return { id: result.data };
}
export async function setKnowledge(
  organizationId: string,
  agentId: string,
  siteId: string,
  enabled: boolean,
) {
  const { db } = await requireOrganization(organizationId);
  const { error } = await setAgentKnowledge(db, organizationId, agentId, siteId, enabled);
  revalidatePath(`/organizations/${organizationId}/ai`, "layout");
  return { error: error?.message };
}
export async function saveDeployment(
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
  const { db } = await requireOrganization(organizationId);
  const result = await saveDeploymentRecord(db, organizationId, input);
  if (result.error) return { error: result.error.message };
  revalidatePath(`/organizations/${organizationId}/ai`, "layout");
  return { id: result.data };
}
export async function testAgent(
  organizationId: string,
  agentId: string,
  versionId: string,
  question: string,
  criterion: string,
) {
  const { db, organization } = await requireOrganization(organizationId);
  if (
    !organization.capabilities.includes("organization.manage") ||
    !organization.capabilities.includes("assistant.ask")
  )
    return {
      error: "Agent testing requires organization management and Agent access.",
    };
  if (
    !question.trim() ||
    question.length > 2000 ||
    !criterion.trim() ||
    criterion.length > 1000
  )
    return {
      error:
        "Enter a question and expected criterion within the supported limits.",
    };
  const { data: session } = await db.auth.getSession();
  const api = process.env.ASSISTANT_API_URL;
  if (!api || !session.session)
    return { error: "The answering service is unavailable." };
  try {
    const response = await fetch(`${api.replace(/\/$/, "")}/ai/ask`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${session.session.access_token}`,
      },
      body: JSON.stringify({
        organization_id: organizationId,
        question,
        preview: { agentId, versionId },
      }),
      signal: AbortSignal.timeout(120000),
    });
    const body = (await response.json()) as {
      error?: string;
      answer?: string;
      outcome?: string;
      detail?: string;
    };
    if (!response.ok) return { error: body.error ?? "Preview failed." };
    const { data, error } = await recordAgentEvaluation(db, {
      organization_id: organizationId,
      assistant_id: agentId,
      version_id: versionId,
      scenario: question,
      criterion,
      answer: (body.answer ?? "").slice(0, 4000),
      outcome: ["answered", "unanswered", "failed"].includes(
        body.outcome ?? "",
      )
        ? body.outcome!
        : "failed",
      detail: body.detail ?? null,
    });
    if (error) return { error: error.message };
    return { evaluation: data };
  } catch {
    return { error: "The preview service could not be reached." };
  }
}
export async function evaluateResult(
  organizationId: string,
  id: string,
  verdict: "passed" | "failed",
) {
  const { db } = await requireOrganization(organizationId);
  const { error } = await setEvaluationVerdict(db, organizationId, id, verdict);
  return { error: error?.message };
}
