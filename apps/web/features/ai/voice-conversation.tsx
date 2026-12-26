"use client";

import { useEffect, useRef, useState } from "react";
import { ConversationProvider, useConversation } from "@elevenlabs/react";
import { Mic, MicOff, PhoneOff, Play } from "lucide-react";
import { Button } from "@/components/controls/button";
import { ErrorText, Hint } from "@/components/controls/inputs";
import { StatePill } from "@/components/operational/primitives";
import { configuration, type Agent, type AgentConfiguration } from "@/lib/domain/ai/agents";
import { DEFAULT_TEST_SECONDS, clock, voiceTestBlockers, type VoiceReadiness } from "@/lib/domain/ai/voice";
import { beginVoiceTest, finishVoiceTest } from "./voice-actions";
import { VoiceUnavailable } from "./voice-section";

type Phase = "ready" | "microphone" | "connecting" | "live" | "ended" | "disconnected" | "failed";
type Line = { id: number; who: "caller" | "agent"; text: string };
type Props = {
  organizationId: string;
  agent: Agent;
  saved: AgentConfiguration;
  dirty: boolean;
  readiness: VoiceReadiness | null;
  administrationHref: string | null;
  onFinished: () => void;
};

/** When to ask what a finished test used: at once, which also says it is over, then while the report is being prepared. */
const REPORT_AFTER = [0, 4_000, 10_000, 15_000];
/** The provider ends the conversation at the limit; this is only in case that never reaches the browser. */
const GRACE_SECONDS = 5;

export function VoiceConversation(props: Props) {
  // Held here so a new conversation always begins unmuted, whatever the last one was.
  const [muted, setMuted] = useState(false);
  return (
    <ConversationProvider isMuted={muted} onMutedChange={setMuted}>
      <Conversation {...props} muted={muted} setMuted={setMuted} />
    </ConversationProvider>
  );
}

function microphoneProblem(error: unknown): string {
  const name = error instanceof DOMException || error instanceof Error ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "The microphone is blocked. Allow it for this site in your browser, then try again.";
  if (name === "NotFoundError") return "No microphone was found. Connect one, then try again.";
  return "The microphone could not be used. Close other apps that are using it, then try again.";
}

/** Asks for the microphone and lets it go again: the conversation opens its own. */
async function requestMicrophone(): Promise<void> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("unsupported");
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  stream.getTracks().forEach((track) => track.stop());
}

function Conversation({ organizationId, agent, saved, dirty, readiness, administrationHref, onFinished, muted, setMuted }: Props & { muted: boolean; setMuted: (muted: boolean) => void }) {
  const voice = saved.voice ?? {};
  const [phase, setPhase] = useState<Phase>("ready");
  const [problem, setProblem] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [elapsed, setElapsed] = useState(0);
  const [running, setRunning] = useState<{ draft: number; maxSeconds: number } | null>(null);
  const [reported, setReported] = useState<number | null | "pending">(null);
  // The attempt in hand. Whatever happens to it happens once, and an answer to an abandoned one is dropped.
  const attempt = useRef<{ testId: string; admitted: boolean; started: boolean; settled: boolean } | null>(null);
  const mounted = useRef(true);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const transcript = useRef<HTMLOListElement>(null);
  const clearTimers = () => { timers.current.forEach(clearTimeout); timers.current = []; };

  const session = useConversation({
    onConnect: () => {
      if (attempt.current?.started && !attempt.current.settled) setPhase("live");
    },
    onMessage: ({ message, role }) => {
      if (message.trim()) setLines((current) => [...current, { id: current.length, who: role === "agent" ? "agent" : "caller", text: message }]);
    },
    // A session being replaced may still report its own end, which says nothing about the next one.
    onError: () => {
      if (attempt.current?.started && phase !== "live") finish("failed", "The conversation could not be started. Try again.");
    },
    onDisconnect: (details) => {
      if (!attempt.current?.started) return;
      if (details.reason === "error") finish("disconnected", "The connection was lost.");
      else finish("ended");
    },
  });

  async function report(testId: string, step = 0) {
    const result = await finishVoiceTest(organizationId, testId).catch(() => null);
    if (!mounted.current || attempt.current?.testId !== testId) return;
    if (result?.data?.settled) {
      setReported(result.data.reportedSeconds);
      onFinished();
    } else if (step + 1 < REPORT_AFTER.length) timers.current.push(setTimeout(() => void report(testId, step + 1), REPORT_AFTER[step + 1]));
    else setReported(null);
  }

  function finish(next: Phase, why = "") {
    const current = attempt.current;
    if (!current || current.settled) return;
    current.settled = true;
    clearTimers();
    session.endSession();
    if (!mounted.current) return;
    setPhase(next);
    setProblem(why);
    if (current.admitted) {
      setReported("pending");
      void report(current.testId);
    }
  }

  async function begin() {
    if (attempt.current && !attempt.current.settled) return;
    clearTimers();
    const mine = { testId: crypto.randomUUID(), admitted: false, started: false, settled: false };
    attempt.current = mine;
    setLines([]);
    setElapsed(0);
    setProblem("");
    setReported(null);
    setRunning(null);
    setPhase("microphone");
    try {
      await requestMicrophone();
    } catch (error) {
      return finish("failed", microphoneProblem(error));
    }
    if (mine.settled || !mounted.current) return;
    setPhase("connecting");
    const result = await beginVoiceTest(organizationId, { agentId: agent.id, draft: agent.draft_number, testId: mine.testId }).catch(() => null);
    if (result?.data) mine.admitted = true;
    if (mine.settled || !mounted.current) {
      // Stopped while it was being prepared: nobody will use the token, so say so.
      if (mine.admitted) void finishVoiceTest(organizationId, mine.testId).catch(() => null);
      return;
    }
    if (!result?.data) return finish("failed", result?.error ?? "Voice could not be reached. Try again shortly.");
    setRunning({ draft: result.data.draft, maxSeconds: result.data.maxSeconds });
    mine.started = true;
    setMuted(false);
    session.startSession({ conversationToken: result.data.token, connectionType: "webrtc" });
  }

  const finishLatest = useRef(finish);
  useEffect(() => { finishLatest.current = finish; });

  // The clock runs only while connected, and stops the test if the limit passes unnoticed.
  useEffect(() => {
    if (phase !== "live") return;
    const began = Date.now();
    const timer = setInterval(() => {
      const seconds = Math.floor((Date.now() - began) / 1000);
      setElapsed(seconds);
      if (running && seconds >= running.maxSeconds + GRACE_SECONDS) finishLatest.current("ended");
    }, 500);
    return () => clearInterval(timer);
  }, [phase, running]);

  // Closing the drawer, leaving the page or losing the component ends the conversation. The provider
  // component releases the microphone and speakers as it goes.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimers();
      const current = attempt.current;
      if (current && !current.settled) {
        current.settled = true;
        if (current.admitted) void finishVoiceTest(organizationId, current.testId).catch(() => null);
      }
    };
  }, [organizationId]);

  useEffect(() => { transcript.current?.lastElementChild?.scrollIntoView({ block: "nearest" }); }, [lines]);

  const blockers = [
    ...(dirty ? ["Save the draft. A test uses only what is saved."] : []),
    ...voiceTestBlockers({ instructions: agent.instructions, configuration: configuration(agent), languages: readiness?.languages }),
  ];
  const busy = phase === "microphone" || phase === "connecting";
  const active = busy || phase === "live";
  const unavailable = readiness !== null && readiness.state !== "ready";
  const newer = active && running && agent.draft_number !== running.draft && !dirty;
  const limit = running?.maxSeconds ?? voice.maxTestSeconds ?? DEFAULT_TEST_SECONDS;
  const status: { label: string; tone: "neutral" | "success" | "warning" | "danger" } =
    phase === "live" ? { label: session.isSpeaking ? "Speaking" : "Listening", tone: "success" }
    : phase === "microphone" ? { label: "Waiting for the microphone", tone: "neutral" }
    : phase === "connecting" ? { label: "Connecting", tone: "neutral" }
    : phase === "ended" ? { label: "Ended", tone: "neutral" }
    : phase === "disconnected" ? { label: "Disconnected", tone: "warning" }
    : phase === "failed" ? { label: "Failed", tone: "danger" }
    : readiness === null ? { label: "Checking", tone: "neutral" }
    : unavailable || blockers.length ? { label: "Not ready", tone: "warning" }
    : { label: "Ready", tone: "success" };

  return (
    <div className="space-y-5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <StatePill tone="neutral">Test</StatePill>
          <span role="status"><StatePill tone={status.tone}>{status.label}</StatePill></span>
        </div>
        <span className="tabular-nums text-muted" aria-label="Elapsed time and limit">{clock(elapsed)} / {clock(limit)}</span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        <dt className="text-muted">Voice</dt>
        <dd>{voice.voiceName ?? (voice.voiceId ? "Chosen voice" : "None")}</dd>
        <dt className="text-muted">Running</dt>
        <dd>Draft {running?.draft ?? agent.draft_number}</dd>
      </dl>

      {unavailable && !active ? <VoiceUnavailable readiness={readiness} administrationHref={administrationHref} /> : null}
      {!unavailable && !active && blockers.length ? <ul className="list-disc space-y-1 pl-5">{blockers.map((blocker) => <li key={blocker}>{blocker}</li>)}</ul> : null}
      <ErrorText role="alert">{problem}</ErrorText>
      {newer ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p>Draft {agent.draft_number} is saved. This conversation still uses draft {running.draft}.</p>
          <Button type="button" size="small" tone="secondary" onClick={() => { finish("ended"); void begin(); }}>Restart with draft {agent.draft_number}</Button>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {active ? (
          <>
            <Button type="button" tone="danger" onClick={() => finish("ended")}><PhoneOff aria-hidden size={14} />End test</Button>
            <Button type="button" tone="secondary" disabled={phase !== "live"} aria-pressed={muted} onClick={() => setMuted(!muted)}>
              {muted ? <MicOff aria-hidden size={14} /> : <Mic aria-hidden size={14} />}
              {muted ? "Unmute" : "Mute"}
            </Button>
          </>
        ) : (
          <Button type="button" disabled={readiness?.state !== "ready" || blockers.length > 0} onClick={() => void begin()}>
            <Play aria-hidden size={14} />
            {phase === "failed" || phase === "disconnected" ? "Try again" : phase === "ended" ? "Start again" : "Start test"}
          </Button>
        )}
      </div>
      <Hint>Use made-up details. Nothing is sent, booked or transferred.</Hint>

      {lines.length ? (
        <section className="space-y-2">
          <h3 className="font-medium">Transcript</h3>
          <ol ref={transcript} aria-live="polite" className="space-y-2">
            {lines.map((line) => (
              <li key={line.id}><span className="font-medium">{line.who === "agent" ? agent.name : "You"}: </span>{line.text}</li>
            ))}
          </ol>
        </section>
      ) : null}

      {reported === "pending" ? <Hint role="status">Waiting for the reported length…</Hint>
        : reported !== null ? <Hint role="status">Reported length {clock(reported)}.</Hint>
        : null}
      {readiness?.state === "ready" ? <Hint>{Math.ceil(readiness.usedSeconds / 60)} of {Math.floor(readiness.monthlySeconds / 60)} minutes of voice testing used this month.</Hint> : null}
    </div>
  );
}
