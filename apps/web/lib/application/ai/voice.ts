import type { Db } from '@/lib/db/types';
import { callDomainCommand, requireAccessToken } from '@/lib/api/client';
import { DomainError } from '@/lib/domain/errors';
import type { AgentLanguage, Voice, VoiceFilters, VoiceReadiness, VoiceReadinessState, VoiceSetting } from '@/lib/domain/ai/voice';

/**
 * An agent's voice, through the API that holds the credential (`/ai/voice`). Everything here forwards
 * the signed-in person's own token, and nothing that comes back names a provider account or a key.
 */
async function ask<Answer>(db: Db, organizationId: string, operation: string, body: Record<string, unknown> = {}, timeoutMs = 20_000): Promise<Answer> {
  return callDomainCommand<Answer>('/ai/voice', { token: await requireAccessToken(db), body: { ...body, operation, organization_id: organizationId }, timeoutMs });
}

type ReadinessAnswer = { state: VoiceReadinessState; detail: string | null; browse: boolean; own_voices: boolean; voice_settings: VoiceSetting[]; languages: AgentLanguage[]; monthly_seconds: number; used_seconds: number };

/** Never throws for an API that is absent or unreachable: that is an answer about voice, not a broken editor. */
export async function voiceReadiness(db: Db, organizationId: string): Promise<VoiceReadiness> {
  try {
    const answer = await ask<ReadinessAnswer>(db, organizationId, 'readiness');
    return {
      state: answer.state, detail: answer.detail, browse: answer.browse, ownVoices: answer.own_voices, settings: answer.voice_settings,
      languages: answer.languages, monthlySeconds: answer.monthly_seconds, usedSeconds: answer.used_seconds,
    };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    const deployment = ['api.unconfigured', 'api.deployment'].includes(error.code);
    return {
      state: deployment ? 'deployment' : 'unreachable',
      detail: deployment ? 'Voice is not available here yet.' : 'Voice could not be reached. Try again shortly.',
      browse: false, ownVoices: false, settings: [], languages: [], monthlySeconds: 0, usedSeconds: 0,
    };
  }
}

type VoiceAnswer = Omit<Voice, 'previewUrl'> & { preview_url: string | null };
const voiceFrom = ({ preview_url, ...voice }: VoiceAnswer): Voice => ({ ...voice, previewUrl: preview_url });

export async function browseVoices(db: Db, organizationId: string, filters: VoiceFilters): Promise<{ voices: Voice[]; nextCursor: string | null }> {
  const answer = await ask<{ voices: VoiceAnswer[]; next_cursor: string | null }>(db, organizationId, 'voices', { filters });
  return { voices: answer.voices.map(voiceFrom), nextCursor: answer.next_cursor };
}

/** The voice, or `null` when it is gone or not this business's to use. */
export async function readVoice(db: Db, organizationId: string, voiceId: string): Promise<Voice | null> {
  const { voice } = await ask<{ voice: VoiceAnswer | null }>(db, organizationId, 'voice', { voice_id: voiceId });
  return voice ? voiceFrom(voice) : null;
}

export type EffectiveInstructions = { draft: number; greeting: string; business: string; platform: string[] };

/** The saved draft exactly as a voice test speaks it. */
export function effectiveInstructions(db: Db, organizationId: string, agentId: string): Promise<EffectiveInstructions> {
  return ask(db, organizationId, 'configuration', { agent_id: agentId });
}

export type VoiceTestTicket = { testId: string; token: string; draft: number; maxSeconds: number };

/** Longer than the API's own requests to the provider put together, so an agent being created is not abandoned here. */
const START_TIMEOUT = 110_000;

export async function startVoiceTest(db: Db, organizationId: string, input: { agentId: string; draft: number; testId: string }): Promise<VoiceTestTicket> {
  const answer = await ask<{ test_id: string; token: string; draft: number; max_seconds: number }>(
    db, organizationId, 'start_test', { agent_id: input.agentId, draft: input.draft, test_id: input.testId }, START_TIMEOUT,
  );
  return { testId: answer.test_id, token: answer.token, draft: answer.draft, maxSeconds: answer.max_seconds };
}

export async function endVoiceTest(db: Db, organizationId: string, testId: string): Promise<{ settled: boolean; reportedSeconds: number | null }> {
  const answer = await ask<{ settled: boolean; reported_seconds: number | null }>(db, organizationId, 'end_test', { test_id: testId });
  return { settled: answer.settled, reportedSeconds: answer.reported_seconds };
}
