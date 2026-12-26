"use server";

import { revalidatePath } from "next/cache";
import { createAgentFromTemplate } from "@/lib/application/ai/agents";
import { browseVoices, effectiveInstructions, endVoiceTest, readVoice, startVoiceTest, voiceReadiness } from "@/lib/application/ai/voice";
import type { Db } from "@/lib/db/types";
import type { TemplateAnswers } from "@/lib/domain/ai/templates";
import type { VoiceFilters } from "@/lib/domain/ai/voice";
import { DomainError } from "@/lib/domain/errors";
import { requireOrganization } from "@/lib/route/organization";

type Outcome<T> = { data: T; error?: undefined; code?: undefined } | { data?: undefined; error: string; code: string };

async function attempt<T>(organizationId: string, work: (db: Db) => Promise<T>): Promise<Outcome<T>> {
  const { db } = await requireOrganization(organizationId);
  try {
    return { data: await work(db) };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return { error: error.message, code: error.code };
  }
}

export async function createAgent(organizationId: string, input: { template: string; answers: TemplateAnswers }) {
  const result = await attempt(organizationId, (db) => createAgentFromTemplate(db, organizationId, input));
  if (result.data) revalidatePath(`/organizations/${organizationId}/ai`, "layout");
  return result;
}
export async function readVoiceReadiness(organizationId: string) {
  return attempt(organizationId, (db) => voiceReadiness(db, organizationId));
}
export async function listVoices(organizationId: string, filters: VoiceFilters) {
  return attempt(organizationId, (db) => browseVoices(db, organizationId, filters));
}
export async function readChosenVoice(organizationId: string, voiceId: string) {
  return attempt(organizationId, (db) => readVoice(db, organizationId, voiceId));
}
export async function readEffectiveInstructions(organizationId: string, agentId: string) {
  return attempt(organizationId, (db) => effectiveInstructions(db, organizationId, agentId));
}
export async function beginVoiceTest(organizationId: string, input: { agentId: string; draft: number; testId: string }) {
  return attempt(organizationId, (db) => startVoiceTest(db, organizationId, input));
}
export async function finishVoiceTest(organizationId: string, testId: string) {
  return attempt(organizationId, (db) => endVoiceTest(db, organizationId, testId));
}
