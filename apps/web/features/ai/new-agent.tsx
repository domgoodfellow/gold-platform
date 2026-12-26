"use client";

import { useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronRight, Plus } from "lucide-react";
import { Button } from "@/components/controls/button";
import { FormError, FormField } from "@/components/controls/form";
import { TextArea, TextInput } from "@/components/controls/inputs";
import {
  PageDrawer,
  PageDrawerBody,
  PageDrawerContent,
  PageDrawerFooter,
  PageDrawerHeader,
  PageDrawerTitle,
  PageDrawerTrigger,
} from "@/components/panels/page-drawer";
import { TOOL_CATALOGUE } from "@/lib/domain/ai/agents";
import { AGENT_TEMPLATES, agentTemplate, type AgentTemplate, type TemplateField } from "@/lib/domain/ai/templates";
import { createAgent } from "./voice-actions";

const ASKS: Record<TemplateField, { label: string; hint?: string; max: number; long?: boolean; required?: boolean }> = {
  business: { label: "Business name", max: 100, required: true },
  about: { label: "What the business does", hint: "The agent states only this. It says it does not know anything else.", max: 1500, long: true, required: true },
  contact: { label: "Main contact", hint: "Who callers usually ask for.", max: 100 },
};

/** Choose a template, then fill in what only the business knows. The draft opens in the editor. */
export function NewAgent({
  organizationId,
  organizationName = "",
  canManage,
  openFromAddress = false,
}: {
  organizationId: string;
  organizationName?: string;
  canManage: boolean;
  /** Opens at once for `?create=1` (a Dashboard card's Create agent), for one who may create. */
  openFromAddress?: boolean;
}) {
  const search = useSearchParams();
  const router = useRouter();
  const requested = openFromAddress && canManage && search.get("create") === "1";
  const [open, setOpen] = useState(requested);
  const [chosen, setChosen] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const template = agentTemplate(chosen ?? undefined);
  const change = (next: boolean) => {
    setOpen(next);
    if (next) return;
    setChosen(null);
    setError("");
    // Closing forgets the request, so Back or a refresh does not open it again.
    if (requested) router.replace(`/organizations/${organizationId}/ai/agents`, { scroll: false });
  };
  return (
    <PageDrawer widthKey="ai.agent.create" open={open} onOpenChange={change}>
      <PageDrawerTrigger asChild>
        <Button disabled={!canManage}>
          <Plus size={15} />
          New agent
        </Button>
      </PageDrawerTrigger>
      <PageDrawerContent>
        <PageDrawerHeader>
          <PageDrawerTitle>{template ? `New agent: ${template.name}` : "New agent"}</PageDrawerTitle>
        </PageDrawerHeader>
        <PageDrawerBody>
          {template ? (
            <form
              id="new-agent-form"
              className="space-y-5"
              onSubmit={(event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                const answers = { name: "", ...Object.fromEntries([...form].map(([key, value]) => [key, String(value)])) };
                start(async () => {
                  setError("");
                  const result = await createAgent(organizationId, { template: template.key, answers });
                  if (result.error) return setError(result.error);
                  setOpen(false);
                  router.push(`/organizations/${organizationId}/ai/agents/${result.data}`);
                });
              }}
            >
              <TemplateForm template={template} organizationName={organizationName} />
              <FormError>{error}</FormError>
            </form>
          ) : (
            <ul aria-label="Templates" className="divide-y divide-border">
              {AGENT_TEMPLATES.map((option) => (
                <li key={option.key}>
                  <button type="button" className="flex min-h-11 w-full items-center gap-3 rounded-md px-2 py-3 text-left hover:bg-secondary" onClick={() => setChosen(option.key)}>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{option.name}</span>
                      <span className="block text-sm text-muted">{option.description}</span>
                    </span>
                    <ChevronRight aria-hidden className="size-4 shrink-0 text-muted" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </PageDrawerBody>
        <PageDrawerFooter>
          {template ? (
            <Button type="button" tone="secondary" disabled={pending} onClick={() => { setChosen(null); setError(""); }}>
              Templates
            </Button>
          ) : null}
          <Button type="button" tone="secondary" onClick={() => change(false)}>
            Cancel
          </Button>
          {template ? (
            <Button type="submit" form="new-agent-form" disabled={pending}>
              {pending ? "Creating…" : "Create draft"}
            </Button>
          ) : null}
        </PageDrawerFooter>
      </PageDrawerContent>
    </PageDrawer>
  );
}

function TemplateForm({ template, organizationName }: { template: AgentTemplate; organizationName: string }) {
  const suggested = TOOL_CATALOGUE.filter((tool) => (template.suggestedTools as readonly string[]).includes(tool.key)).map((tool) => tool.name);
  return (
    <>
      <FormField id="agent-name" label="Name">
        {(control) => <TextInput {...control} name="name" required maxLength={100} />}
      </FormField>
      {template.asks.map((key) => {
        const ask = ASKS[key];
        const shared = { name: key, required: ask.required, maxLength: ask.max, defaultValue: key === "business" ? organizationName : "" };
        return (
          <FormField key={key} id={`agent-${key}`} label={ask.label} hint={ask.hint} optional={!ask.required}>
            {(control) => (ask.long ? <TextArea {...control} {...shared} /> : <TextInput {...control} {...shared} />)}
          </FormField>
        );
      })}
      {template.key === "blank" ? (
        <>
          <FormField id="agent-description" label="Description">
            {(control) => <TextArea {...control} name="description" maxLength={1000} />}
          </FormField>
          <FormField id="agent-instructions" label="Starting instructions">
            {(control) => <TextArea {...control} name="instructions" maxLength={8000} />}
          </FormField>
        </>
      ) : null}
      {template.limits ? <p className="text-sm">{template.limits}</p> : null}
      {suggested.length ? <p className="text-sm text-muted">Works best with {suggested.join(", ")}. Allow them in Tools & permissions.</p> : null}
      {template.suggestsWebsite ? <p className="text-sm text-muted">Works best with your published website. Add it in Knowledge.</p> : null}
    </>
  );
}
