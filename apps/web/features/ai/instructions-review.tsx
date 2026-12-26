"use client";

import { useEffect, useState } from "react";
import { PageDrawer, PageDrawerBody, PageDrawerContent, PageDrawerHeader, PageDrawerTitle } from "@/components/panels/page-drawer";
import { PanelState } from "@/components/operational/primitives";
import type { EffectiveInstructions } from "@/lib/application/ai/voice";
import { readEffectiveInstructions } from "./voice-actions";

/** Everything the saved draft is told, in order: the business's words, then the rules nobody can edit. */
export function InstructionsReview({ organizationId, agentId, open, onOpenChange }: { organizationId: string; agentId: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <PageDrawer widthKey="ai.agent.effective" open={open} onOpenChange={onOpenChange}>
      <PageDrawerContent>
        <PageDrawerHeader>
          <PageDrawerTitle>Full instructions</PageDrawerTitle>
        </PageDrawerHeader>
        <PageDrawerBody>
          <Review organizationId={organizationId} agentId={agentId} />
        </PageDrawerBody>
      </PageDrawerContent>
    </PageDrawer>
  );
}

function Review({ organizationId, agentId }: { organizationId: string; agentId: string }) {
  const [read, setRead] = useState<{ data?: EffectiveInstructions; error?: string } | null>(null);
  useEffect(() => {
    let active = true;
    readEffectiveInstructions(organizationId, agentId)
      .then((result) => { if (active) setRead(result); })
      .catch(() => { if (active) setRead({ error: "The instructions could not be read. Try again shortly." }); });
    return () => { active = false; };
  }, [organizationId, agentId]);
  if (!read) return <p role="status" className="py-6 text-center text-sm text-muted">Loading…</p>;
  if (!read.data) return <PanelState kind="unavailable">{read.error}</PanelState>;
  const { draft, greeting, business, platform } = read.data;
  return (
    <div className="space-y-6 text-sm">
      <section className="space-y-2">
        <h3 className="font-medium">Greeting</h3>
        <p>{greeting || "Not written yet."}</p>
      </section>
      <section className="space-y-2">
        <h3 className="font-medium">Your instructions, draft {draft}</h3>
        <p className="whitespace-pre-wrap break-words">{business}</p>
      </section>
      <section className="space-y-2">
        <h3 className="font-medium">Platform rules, which cannot be changed</h3>
        <ul className="list-disc space-y-1 pl-5">{platform.map((rule) => <li key={rule}>{rule}</li>)}</ul>
      </section>
    </div>
  );
}
