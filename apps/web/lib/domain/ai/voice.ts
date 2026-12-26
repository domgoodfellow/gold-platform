import type { AgentConfiguration } from './agents';

/** How an agent sounds. The database refuses any other key or range (`app.valid_agent_voice`). */
export type AgentVoice = {
  voiceId?: string;
  /** The name when it was chosen, shown if the voice can no longer be read. */
  voiceName?: string;
  language?: AgentLanguage;
  additionalLanguages?: AgentLanguage[];
  greeting?: string;
  /** What it says after switching to another language. */
  greetings?: Partial<Record<AgentLanguage, string>>;
  stability?: number;
  similarity?: number;
  speed?: number;
  maxTestSeconds?: number;
};

/** The keys must equal `LANGUAGES` in `app/ai/voice_agents.py`; agent-templates.test.ts holds them together. */
export const AGENT_LANGUAGES = {
  en: 'English',
  'fr-CA': 'Canadian French',
  es: 'Spanish',
} as const;
export type AgentLanguage = keyof typeof AGENT_LANGUAGES;
export const LANGUAGE_KEYS = Object.keys(AGENT_LANGUAGES) as AgentLanguage[];

export const TEST_LENGTHS = [60, 120, 180, 300, 600] as const;
export const DEFAULT_TEST_SECONDS = 180;

export type VoiceSetting = 'stability' | 'similarity' | 'speed';
/** `neutral` is what the voice does when nothing is set. */
export const VOICE_SETTINGS: Record<VoiceSetting, { label: string; min: number; max: number; step: number; neutral: number; low: string; high: string }> = {
  stability: { label: 'Stability', min: 0, max: 1, step: 0.05, neutral: 0.5, low: 'More expressive', high: 'More even' },
  similarity: { label: 'Closeness to the voice', min: 0, max: 1, step: 0.05, neutral: 0.75, low: 'Looser', high: 'Closer' },
  speed: { label: 'Speed', min: 0.7, max: 1.2, step: 0.05, neutral: 1, low: 'Slower', high: 'Faster' },
};

export type VoiceReadinessState =
  | 'ready' | 'not_entitled' | 'not_configured' | 'credential_failed' | 'model_unsupported' | 'no_access' | 'limit_reached' | 'deployment' | 'unreachable';

export type VoiceReadiness = {
  state: VoiceReadinessState;
  detail: string | null;
  /** Whether voices can be looked through, which needs less than a test does. */
  browse: boolean;
  ownVoices: boolean;
  settings: VoiceSetting[];
  languages: AgentLanguage[];
  monthlySeconds: number;
  usedSeconds: number;
};

export type Voice = {
  id: string;
  name: string;
  description: string;
  traits: string[];
  languages: string[];
  previewUrl: string | null;
};
export type VoiceFilters = { search?: string; collection?: string; gender?: string; language?: string; cursor?: string };

/** What the saved draft still needs before it can be spoken to, in the order the editor shows it. */
export function voiceTestBlockers(input: { instructions: string; configuration: AgentConfiguration; languages?: readonly AgentLanguage[] }): string[] {
  const voice = input.configuration.voice ?? {};
  const spoken = [voice.language ?? 'en', ...(voice.additionalLanguages ?? [])];
  const unspoken = input.languages?.length ? spoken.filter((language) => !input.languages!.includes(language)) : [];
  return [
    ...(input.instructions.trim() ? [] : ['Write the core instructions.']),
    ...(voice.greeting?.trim() ? [] : ['Write a greeting.']),
    ...(voice.voiceId ? [] : ['Choose a voice.']),
    ...(unspoken.length ? [`Remove ${unspoken.map((language) => AGENT_LANGUAGES[language]).join(' and ')}. The voice model does not speak it.`] : []),
  ];
}

/** Seconds as a person reads a clock: 0:07, 3:00. */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}
