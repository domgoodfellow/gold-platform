"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { PageDrawer, PageDrawerContent, PageDrawerHeader, PageDrawerTitle } from "@/components/panels/page-drawer";
import type { Agent, AgentConfiguration } from "@/lib/domain/ai/agents";
import type { VoiceReadiness } from "@/lib/domain/ai/voice";
import { readVoiceReadiness } from "./voice-actions";

// The conversation library is large and reaches for the microphone, so it loads only when a test is opened.
const VoiceConversation = dynamic(() => import("./voice-conversation").then((module) => module.VoiceConversation), {
  ssr: false,
  loading: () => <p role="status" className="py-6 text-center text-sm text-muted">Loading…</p>,
});

/** Whether voice works for this business. Null until it is known; read again on request. */
export function useVoiceReadiness(organizationId: string, enabled: boolean) {
  const [readiness, setReadiness] = useState<VoiceReadiness | null>(null);
  const mounted = useRef(true);
  const refresh = useCallback(async () => {
    const result = await readVoiceReadiness(organizationId).catch(() => null);
    if (!mounted.current) return;
    setReadiness(result?.data ?? { state: "unreachable", detail: result?.error ?? "Voice could not be reached. Try again shortly.", browse: false, ownVoices: false, settings: [], languages: [], monthlySeconds: 0, usedSeconds: 0 });
  }, [organizationId]);
  useEffect(() => {
    mounted.current = true;
    if (enabled) queueMicrotask(() => void refresh());
    return () => { mounted.current = false; };
  }, [enabled, refresh]);
  return { readiness, refresh };
}

export function VoiceTestDrawer({ open, onOpenChange, ...props }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organizationId: string;
  /** As saved: a test runs the saved draft, never what is only on screen. */
  agent: Agent;
  saved: AgentConfiguration;
  dirty: boolean;
  readiness: VoiceReadiness | null;
  administrationHref: string | null;
  onFinished: () => void;
}) {
  return (
    <PageDrawer widthKey="ai.agent.voice-test" open={open} onOpenChange={onOpenChange}>
      <PageDrawerContent>
        <PageDrawerHeader>
          <PageDrawerTitle>Test {props.agent.name}</PageDrawerTitle>
        </PageDrawerHeader>
        {/* Closing unmounts this, which is what ends a conversation and lets the microphone go. */}
        <VoiceConversation {...props} />
      </PageDrawerContent>
    </PageDrawer>
  );
}
