"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { Play, Search, Square } from "lucide-react";
import { Button } from "@/components/controls/button";
import { ErrorText, FieldLabel, Hint, TextInput } from "@/components/controls/inputs";
import { SelectField } from "@/components/controls/select-field";
import { PageDrawer, PageDrawerBody, PageDrawerContent, PageDrawerHeader, PageDrawerTitle } from "@/components/panels/page-drawer";
import { CompactEmptyState, OperationalPanel, PanelState } from "@/components/operational/primitives";
import type { AgentConfiguration } from "@/lib/domain/ai/agents";
import {
  AGENT_LANGUAGES,
  DEFAULT_TEST_SECONDS,
  LANGUAGE_KEYS,
  TEST_LENGTHS,
  VOICE_SETTINGS,
  clock,
  type AgentLanguage,
  type AgentVoice,
  type Voice,
  type VoiceFilters,
  type VoiceReadiness,
} from "@/lib/domain/ai/voice";
import { platformHref } from "@/lib/navigation/administration";
import { listVoices, readChosenVoice } from "./voice-actions";
import { Field } from "./ui";

/** One sample at a time across everything that shares it, and none once the screen is gone. */
export function useVoiceSample() {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const stop = useCallback(() => {
    audio.current?.pause();
    audio.current = null;
    setPlaying(null);
  }, []);
  const toggle = useCallback((voice: Pick<Voice, "id" | "previewUrl">) => {
    const same = audio.current?.dataset.voice === voice.id;
    stop();
    setFailed(null);
    if (same || !voice.previewUrl) return;
    const next = new Audio(voice.previewUrl);
    next.dataset.voice = voice.id;
    audio.current = next;
    setPlaying(voice.id);
    const ended = (problem: boolean) => {
      if (audio.current !== next) return;
      stop();
      if (problem) setFailed(voice.id);
    };
    next.addEventListener("ended", () => ended(false));
    next.addEventListener("error", () => ended(true));
    next.play().catch(() => ended(true));
  }, [stop]);
  useEffect(() => () => { audio.current?.pause(); audio.current = null; }, []);
  return { playing, failed, toggle, stop };
}
type VoiceSample = ReturnType<typeof useVoiceSample>;

function SampleButton({ voice, sample }: { voice: Voice; sample: VoiceSample }) {
  const playing = sample.playing === voice.id;
  return (
    <Button type="button" tone="secondary" size="small" disabled={!voice.previewUrl} aria-label={`${playing ? "Stop" : "Play"} ${voice.name}`} onClick={() => sample.toggle(voice)}>
      {playing ? <Square aria-hidden size={14} /> : <Play aria-hidden size={14} />}
      {voice.previewUrl ? (playing ? "Stop" : "Play") : "No sample"}
    </Button>
  );
}

/** Why voice cannot be used, with the way to fix it for the one person who can. */
export function VoiceUnavailable({ readiness, administrationHref }: { readiness: VoiceReadiness; administrationHref: string | null }) {
  const setup = ["not_configured", "credential_failed", "model_unsupported"].includes(readiness.state);
  return (
    <PanelState
      kind={setup || readiness.state === "deployment" ? "not-configured" : ["not_entitled", "no_access"].includes(readiness.state) ? "restricted" : "unavailable"}
      action={setup && administrationHref ? <Link className="text-accent-text underline underline-offset-2" href={administrationHref}>Set it up in AI answering</Link> : undefined}
    >
      {readiness.detail}
    </PanelState>
  );
}

const traits = (voice: Voice) => voice.traits.map((trait) => trait.charAt(0).toUpperCase() + trait.slice(1).replaceAll("_", " ")).join(" · ");

export function VoiceSection({
  organizationId,
  config,
  readiness,
  canManage,
  mayConfigurePlatform,
  browsing,
  onBrowsingChange: setBrowsing,
  onChange,
}: {
  organizationId: string;
  config: AgentConfiguration;
  /** Null while it is being read. */
  readiness: VoiceReadiness | null;
  canManage: boolean;
  mayConfigurePlatform: boolean;
  browsing: boolean;
  onBrowsingChange: (open: boolean) => void;
  onChange: (voice: AgentVoice) => void;
}) {
  const voice = config.voice ?? {};
  const primary = voice.language ?? "en";
  const extra = voice.additionalLanguages ?? [];
  const sample = useVoiceSample();
  const set = (change: Partial<AgentVoice>) => onChange({ ...voice, ...change });
  const speaks = (language: AgentLanguage) => !readiness?.languages.length || readiness.languages.includes(language);
  const unspoken = [primary, ...extra].filter((language) => !speaks(language));
  return (
    <OperationalPanel title="Voice">
      <div className="space-y-6">
        {readiness && !readiness.browse ? <VoiceUnavailable readiness={readiness} administrationHref={mayConfigurePlatform ? platformHref(organizationId, "ai-runtime") : null} /> : null}
        <ChosenVoice
          key={voice.voiceId ?? ""}
          organizationId={organizationId}
          voice={voice}
          canRead={readiness?.browse ?? false}
          canManage={canManage}
          sample={sample}
          onBrowse={() => { sample.stop(); setBrowsing(true); }}
        />
        <Field label="Primary language">
          <SelectField
            disabled={!canManage}
            value={primary}
            onValueChange={(next) => set({ language: next as AgentLanguage, additionalLanguages: extra.filter((language) => language !== next) })}
            options={LANGUAGE_KEYS.map((language) => ({ value: language, label: AGENT_LANGUAGES[language], disabled: !speaks(language) && language !== primary }))}
          />
        </Field>
        <fieldset className="space-y-2 text-sm">
          <legend className="font-medium">Also speaks</legend>
          {LANGUAGE_KEYS.filter((language) => language !== primary).map((language) => (
            <label key={language} className="flex min-h-8 items-center gap-3">
              <input
                type="checkbox"
                disabled={!canManage || (!speaks(language) && !extra.includes(language))}
                checked={extra.includes(language)}
                onChange={(event) => set({ additionalLanguages: event.target.checked ? [...extra, language] : extra.filter((item) => item !== language) })}
              />
              {AGENT_LANGUAGES[language]}
            </label>
          ))}
        </fieldset>
        {unspoken.length ? <ErrorText>The voice model does not speak {unspoken.map((language) => AGENT_LANGUAGES[language]).join(" or ")}.</ErrorText> : null}
        {readiness?.settings.map((key) => {
          const setting = VOICE_SETTINGS[key];
          const value = voice[key] ?? setting.neutral;
          return (
            <div key={key} className="grid gap-1 text-sm">
              <div className="flex items-baseline justify-between gap-3">
                <FieldLabel htmlFor={`voice-${key}`}>{setting.label}</FieldLabel>
                <output htmlFor={`voice-${key}`} className="tabular-nums text-muted">{value.toFixed(2)}</output>
              </div>
              <input
                id={`voice-${key}`}
                type="range"
                min={setting.min}
                max={setting.max}
                step={setting.step}
                value={value}
                disabled={!canManage}
                onChange={(event) => set({ [key]: Number(event.target.value) })}
                className="w-full accent-[var(--foreground)]"
              />
              <div className="flex justify-between text-xs text-muted"><span>{setting.low}</span><span>{setting.high}</span></div>
            </div>
          );
        })}
        <Field label="Longest test">
          <SelectField
            disabled={!canManage}
            value={String(voice.maxTestSeconds ?? DEFAULT_TEST_SECONDS)}
            onValueChange={(next) => set({ maxTestSeconds: Number(next) })}
            options={[...new Set([...TEST_LENGTHS, voice.maxTestSeconds ?? DEFAULT_TEST_SECONDS])].sort((a, b) => a - b).map((seconds) => ({ value: String(seconds), label: seconds === 60 ? "1 minute" : seconds % 60 ? clock(seconds) : `${seconds / 60} minutes` }))}
          />
        </Field>
      </div>
      <PageDrawer widthKey="ai.agent.voices" open={browsing} onOpenChange={(open) => { sample.stop(); setBrowsing(open); }}>
        <PageDrawerContent>
          <PageDrawerHeader>
            <PageDrawerTitle>Choose a voice</PageDrawerTitle>
          </PageDrawerHeader>
          <PageDrawerBody>
            <VoiceBrowser
              organizationId={organizationId}
              ownVoices={readiness?.ownVoices ?? false}
              chosen={voice.voiceId}
              sample={sample}
              onChoose={(next) => { sample.stop(); set({ voiceId: next.id, voiceName: next.name }); setBrowsing(false); }}
            />
          </PageDrawerBody>
        </PageDrawerContent>
      </PageDrawer>
    </OperationalPanel>
  );
}

/** The saved choice, read again so a voice that has gone is said to be gone, never swapped for another. */
function ChosenVoice({ organizationId, voice, canRead, canManage, sample, onBrowse }: {
  organizationId: string;
  voice: AgentVoice;
  canRead: boolean;
  canManage: boolean;
  sample: VoiceSample;
  onBrowse: () => void;
}) {
  const id = voice.voiceId;
  const [read, setRead] = useState<{ voice: Voice | null } | { problem: string } | null>(null);
  useEffect(() => {
    if (!id || !canRead) return;
    let active = true;
    readChosenVoice(organizationId, id)
      .then((result) => { if (active) setRead(result.error !== undefined ? { problem: result.error } : { voice: result.data }); })
      .catch(() => { if (active) setRead({ problem: "Voice could not be reached. Try again shortly." }); });
    return () => { active = false; };
  }, [organizationId, id, canRead]);
  const found = read && "voice" in read ? read.voice : null;
  const gone = read !== null && "voice" in read && !read.voice;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 text-sm">
          <p className="font-medium">{id ? found?.name ?? voice.voiceName ?? "Chosen voice" : "No voice chosen"}</p>
          {found?.traits.length ? <p className="text-muted">{traits(found)}</p> : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {found ? <SampleButton voice={found} sample={sample} /> : null}
          <Button type="button" size="small" tone={id ? "secondary" : "primary"} disabled={!canManage || !canRead} onClick={onBrowse}>
            {id ? "Change voice" : "Choose voice"}
          </Button>
        </div>
      </div>
      {gone ? <ErrorText role="status">This voice is no longer available. Choose another.</ErrorText> : null}
      {read && "problem" in read ? <Hint role="status">{read.problem}</Hint> : null}
      {found && sample.failed === found.id ? <ErrorText role="status">The sample could not be played.</ErrorText> : null}
    </div>
  );
}

const LANGUAGE_FILTERS = [{ value: "", label: "Any language" }, { value: "en", label: "English" }, { value: "fr", label: "French" }, { value: "es", label: "Spanish" }];
const GENDER_FILTERS = [{ value: "", label: "Any gender" }, { value: "female", label: "Female" }, { value: "male", label: "Male" }, { value: "neutral", label: "Neutral" }];

export function VoiceBrowser({ organizationId, ownVoices, chosen, sample, onChoose }: {
  organizationId: string;
  ownVoices: boolean;
  chosen?: string;
  sample: VoiceSample;
  onChoose: (voice: Voice) => void;
}) {
  const [filters, setFilters] = useState<VoiceFilters>({ collection: "standard" });
  const [search, setSearch] = useState("");
  const [page, setPage] = useState<{ voices: Voice[]; nextCursor: string | null } | null>(null);
  const [error, setError] = useState("");
  const [loading, start] = useTransition();
  // The newest request wins, so a slow answer never replaces the filters it was not asked for.
  const latest = useRef(0);
  const load = useCallback((asked: VoiceFilters) => {
    const mine = ++latest.current;
    start(async () => {
      const result = await listVoices(organizationId, asked).catch(() => ({ data: undefined, error: "Voice could not be reached. Try again shortly." }));
      if (mine !== latest.current) return;
      if (!result.data) return setError(result.error ?? "Voice could not be reached. Try again shortly.");
      const next = result.data;
      setError("");
      setPage((current) => (asked.cursor && current ? { voices: [...current.voices, ...next.voices.filter((voice) => !current.voices.some((held) => held.id === voice.id))], nextCursor: next.nextCursor } : next));
    });
  }, [organizationId]);
  useEffect(() => { load({ collection: "standard" }); }, [load]);
  function apply(change: Partial<VoiceFilters>) {
    const next = { ...filters, ...change };
    sample.stop();
    setFilters(next);
    setPage(null);
    load(next);
  }
  return (
    <div className="space-y-4">
      <form role="search" className="flex gap-2" onSubmit={(event) => { event.preventDefault(); apply({ search: search.trim() }); }}>
        <TextInput type="search" aria-label="Search voices" placeholder="Search voices" value={search} maxLength={100} onChange={(event) => setSearch(event.target.value)} />
        <Button type="submit" tone="secondary"><Search aria-hidden size={14} />Search</Button>
      </form>
      <div className="flex flex-wrap gap-2">
        <SelectField aria-label="Collection" value={filters.collection ?? "standard"} onValueChange={(collection) => apply({ collection })} options={[{ value: "standard", label: "Standard voices" }, { value: "library", label: "Shared library" }, ...(ownVoices ? [{ value: "own", label: "Your own voices" }] : [])]} />
        <SelectField aria-label="Gender" value={filters.gender ?? ""} onValueChange={(gender) => apply({ gender })} options={GENDER_FILTERS} />
        <SelectField aria-label="Language" value={filters.language ?? ""} onValueChange={(language) => apply({ language })} options={LANGUAGE_FILTERS} />
      </div>
      {error ? (
        <CompactEmptyState kind="unavailable" action={<Button type="button" size="small" tone="secondary" onClick={() => load(filters)}>Try again</Button>}>{error}</CompactEmptyState>
      ) : null}
      {page ? (
        <ul aria-label="Voices" aria-busy={loading} className="divide-y divide-border">
          {page.voices.map((voice) => (
            <li key={voice.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0 flex-1 basis-48 text-sm">
                <p className="font-medium">{voice.name}</p>
                {voice.traits.length ? <p className="text-muted">{traits(voice)}</p> : null}
                {sample.failed === voice.id ? <ErrorText role="status">The sample could not be played.</ErrorText> : null}
              </div>
              <div className="flex gap-2">
                <SampleButton voice={voice} sample={sample} />
                <Button type="button" size="small" tone="secondary" disabled={voice.id === chosen} aria-label={voice.id === chosen ? `${voice.name} is chosen` : `Choose ${voice.name}`} onClick={() => onChoose(voice)}>
                  {voice.id === chosen ? "Chosen" : "Choose"}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : error ? null : <p role="status" className="py-6 text-center text-sm text-muted">Loading voices…</p>}
      {page && !page.voices.length && !loading && !error ? <CompactEmptyState>No voices match.</CompactEmptyState> : null}
      {page?.nextCursor ? <Button type="button" tone="secondary" disabled={loading} onClick={() => load({ ...filters, cursor: page.nextCursor! })}>{loading ? "Loading…" : "Show more"}</Button> : null}
    </div>
  );
}
