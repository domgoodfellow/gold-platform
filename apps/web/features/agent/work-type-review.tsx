'use client';

import { useEffect, useId, useState, useTransition, type FormEvent } from 'react';
import Link from 'next/link';
import { Button, ButtonLink } from '@/components/controls/button';
import { TextArea, TextInput, Hint } from '@/components/controls/inputs';
import { FormActions, FormError, FormField } from '@/components/controls/form';
import { SelectField } from '@/components/controls/select-field';
import { Card, Disclosure } from '@/components/surfaces/card';
import type { AgentRun } from '@/lib/domain/assistant/questions';
import { draftStepList, draftTypeIds } from '@/lib/domain/assistant/actions';
import type { WorkTypeEvidence } from '@/lib/domain/assistant/work-drafts';
import {
  approveWorkDraftAction,
  decideAction,
  workDraftOptionsAction,
  workTypeEvidenceAction,
  type ApproveWorkDraftState,
  type AskActionState,
  type WorkDraftOptionsState,
} from './actions';

const typeHref = (organizationId: string, typeId: string) =>
  `/organizations/${organizationId}/work/configuration?${new URLSearchParams({ type: typeId })}`;

/** Did this run read Work types? Only then is there evidence to show beneath it. */
export function readWorkTypes(run: AgentRun): boolean {
  return run.outcome === 'answered' && run.tools.some((call) => call.tool === 'work_type_review' && !call.error);
}

function usage(type: WorkTypeEvidence): string {
  if (type.workItems === 0) return 'No Work items';
  const open = type.openWorkItems > 0 ? ` · ${type.openWorkItems} open` : '';
  return `${type.workItems} Work ${type.workItems === 1 ? 'item' : 'items'}${open}`;
}

function references(type: WorkTypeEvidence): string[] {
  const out: string[] = [];
  if (type.archived) out.push('Archived');
  if (type.publiclyBookable) out.push('Bookable online');
  if (type.catalogItems) out.push(`${type.catalogItems} catalog ${type.catalogItems === 1 ? 'item' : 'items'}`);
  if (type.workflowActions + type.workflowRules) out.push(`Named in ${type.workflowActions + type.workflowRules} workflow ${type.workflowActions + type.workflowRules === 1 ? 'step' : 'steps'}`);
  if (type.stages === 0) out.push('No stages');
  return out;
}

/** Most worth a look first: similar names, test-like names, then unused, then the rest by name. */
function rank(type: WorkTypeEvidence): number {
  return (type.similar.length ? 0 : 4) + (type.nameSuggestsTest ? 0 : 2) + (type.workItems === 0 ? 0 : 1);
}

function EvidenceList({ organizationId }: { organizationId: string }) {
  const [state, setState] = useState<{ loading: boolean; error: string | null; types: WorkTypeEvidence[] }>({ loading: true, error: null, types: [] });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    workTypeEvidenceAction(organizationId)
      .then((result) => { if (active) setState({ loading: false, error: result.error, types: result.types }); })
      .catch(() => { if (active) setState({ loading: false, error: 'Could not read the Work types. Try again.', types: [] }); });
    return () => { active = false; };
  }, [organizationId, attempt]);

  if (state.loading) return <p role="status" className="text-xs text-muted">Loading…</p>;
  if (state.error) {
    return (
      <div className="flex flex-col gap-2">
        <p role="alert" className="text-xs text-danger">{state.error}</p>
        <Button type="button" tone="secondary" size="small" className="w-fit" onClick={() => { setState((s) => ({ ...s, loading: true })); setAttempt((n) => n + 1); }}>Retry</Button>
      </div>
    );
  }
  const ordered = [...state.types].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col divide-y divide-border text-sm">
        {ordered.map((type) => (
          <li key={type.id} className="flex flex-col gap-0.5 py-2">
            <Link href={typeHref(organizationId, type.id)} className="font-medium text-accent-text underline-offset-2 hover:underline">
              {type.name}
            </Link>
            <span className="text-xs">{usage(type)}</span>
            {references(type).length ? <span className="text-xs text-muted">{references(type).join(' · ')}</span> : null}
            {type.nameSuggestsTest ? <span className="text-xs text-muted">Name looks like a test</span> : null}
            {type.similar.map((other) => (
              <span key={other.id} className="text-xs text-muted">
                Similar to{' '}
                <Link href={typeHref(organizationId, other.id)} className="underline underline-offset-2">{other.name}</Link>
                {other.signal ? ` (${other.signal})` : null}
              </span>
            ))}
          </li>
        ))}
      </ul>
      {/* ui-copy-allow: the coverage gap decides whether "No Work items" can be read as unused. */}
      <Hint>Counted now. Links customers already hold to a bookable type, and outside systems, are not counted.</Hint>
    </div>
  );
}

/** The Work types behind an answer, as they stand now, each opening in Work types. */
export function WorkTypeEvidencePanel({ organizationId }: { organizationId: string }) {
  return (
    <Disclosure summary={<span className="text-xs font-medium">Work types checked</span>} className="max-w-[90%]">
      <EvidenceList organizationId={organizationId} />
    </Disclosure>
  );
}

type Draft = {
  title?: unknown;
  description?: unknown;
  type_ids?: unknown;
  steps?: unknown;
  completion_criterion?: unknown;
};

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/**
 * One Work item the Agent drafted, for the person to edit, cancel or approve. Approving creates it
 * once, under their own permission; a refusal keeps every edit here with the reason beside it.
 */
export function WorkItemDraftReview({
  organizationId,
  conversationId,
  run,
  onDecided,
}: {
  organizationId: string;
  conversationId: string | null;
  run: AgentRun;
  onDecided: (result: AskActionState) => void;
}) {
  const id = useId();
  const draft = (run.proposedAction?.arguments ?? {}) as Draft;
  const referenced = draftTypeIds(draft.type_ids);
  const [options, setOptions] = useState<WorkDraftOptionsState | null>(null);
  const [title, setTitle] = useState(text(draft.title));
  const [steps, setSteps] = useState(() => {
    const given = draftStepList(draft.steps) ?? [];
    return given.join('\n');
  });
  const [doneWhen, setDoneWhen] = useState(text(draft.completion_criterion));
  const [typeId, setTypeId] = useState('');
  const [statusId, setStatusId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    let active = true;
    workDraftOptionsAction(organizationId)
      .then((result) => {
        if (!active) return;
        setOptions(result);
        // Where it is filed is the business's choice; chosen for them only when there is one place.
        if (result.targets.length === 1) {
          setTypeId(result.targets[0].typeId);
          setStatusId(result.targets[0].stages[0]?.id ?? '');
        }
      })
      .catch(() => { if (active) setOptions({ error: 'Could not load the Work types. Try again.', mayCreate: false, targets: [], types: [] }); });
    return () => { active = false; };
  }, [organizationId]);

  const target = options?.targets.find((item) => item.typeId === typeId);
  const nameOf = (typeId: string) => options?.types.find((type) => type.id === typeId);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData();
    form.set('organizationId', organizationId);
    form.set('conversationId', conversationId ?? run.conversationId);
    form.set('runId', run.id);
    form.set('title', title);
    form.set('statusId', statusId);
    form.set('steps', steps);
    form.set('doneWhen', doneWhen);
    setError(null);
    start(async () => {
      const result: ApproveWorkDraftState = await approveWorkDraftAction({ error: null }, form);
      if (result.error) setError(result.error);
      else onDecided(result);
    });
  }

  function cancel() {
    if (pending) return;
    const form = new FormData();
    form.set('organizationId', organizationId);
    form.set('runId', run.id);
    form.set('decision', 'decline');
    setError(null);
    start(async () => {
      const result = await decideAction({ error: null }, form);
      if (result.error) setError(result.error);
      else onDecided(result);
    });
  }

  return (
    <Card as="form" onSubmit={submit} aria-labelledby={`${id}-title`} className="flex max-w-[90%] flex-col gap-3 p-3">
      <p id={`${id}-title`} className="text-sm font-medium">Add this Work item</p>
      {text(draft.description) ? <p className="text-sm whitespace-pre-wrap">{text(draft.description)}</p> : null}
      {referenced.length ? (
        <div className="flex flex-col gap-1 text-sm">
          <span className="text-xs text-muted">About</span>
          <ul className="flex flex-wrap gap-x-3 gap-y-1">
            {referenced.map((typeRef) => {
              const known = nameOf(typeRef);
              return (
                <li key={typeRef}>
                  {known ? (
                    <Link href={typeHref(organizationId, typeRef)} className="text-accent-text underline underline-offset-2">
                      {known.name}{known.archived ? ' (archived)' : ''}
                    </Link>
                  ) : options ? <span className="text-muted">A type not found here</span> : <span className="text-muted">…</span>}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {options && !options.mayCreate ? (
        <p role="status" className="text-sm">Your role cannot add Work items. Someone who can add them can approve a draft like this.</p>
      ) : null}
      {options?.error ? <p role="alert" className="text-sm text-danger">{options.error}</p> : null}

      {options?.mayCreate ? (
        options.targets.length === 0 ? (
          <p className="text-sm">
            No Work type has a stage yet, so there is nowhere to file this.{' '}
            <Link href={`/organizations/${organizationId}/work/configuration`} className="underline underline-offset-2">Open Work types</Link>
          </p>
        ) : (
          <>
            <FormField id={`${id}-name`} label="Title">
              {(field) => <TextInput {...field} value={title} maxLength={300} onChange={(event) => setTitle(event.target.value)} required />}
            </FormField>
            <FormField id={`${id}-type`} label="Work type">
              {(field) => (
                <SelectField
                  {...field}
                  value={typeId}
                  placeholder="Choose a Work type"
                  onValueChange={(next) => {
                    setTypeId(next);
                    setStatusId(options.targets.find((item) => item.typeId === next)?.stages[0]?.id ?? '');
                  }}
                  options={options.targets.map((item) => ({ value: item.typeId, label: item.typeName }))}
                />
              )}
            </FormField>
            {target && target.stages.length > 1 ? (
              <FormField id={`${id}-stage`} label="Stage">
                {(field) => (
                  <SelectField {...field} value={statusId} onValueChange={setStatusId} options={target.stages.map((stage) => ({ value: stage.id, label: stage.name }))} />
                )}
              </FormField>
            ) : null}
            <FormField id={`${id}-steps`} label="Steps" hint="One per line" optional>
              {(field) => <TextArea {...field} value={steps} rows={4} onChange={(event) => setSteps(event.target.value)} />}
            </FormField>
            <FormField id={`${id}-done`} label="Done when">
              {(field) => <TextInput {...field} value={doneWhen} maxLength={189} onChange={(event) => setDoneWhen(event.target.value)} />}
            </FormField>
          </>
        )
      ) : null}

      {error ? <FormError>{error}</FormError> : null}
      <FormActions>
        <Button type="button" tone="secondary" size="small" disabled={pending} onClick={cancel}>
          Cancel draft
        </Button>
        {options?.mayCreate && options.targets.length > 0 ? (
          <Button type="submit" tone="primary" size="small" disabled={pending || !statusId || !title.trim()}>
            {pending ? 'Working…' : 'Approve'}
          </Button>
        ) : null}
      </FormActions>
    </Card>
  );
}

/** The Work item an approved draft created, opening in Work. */
export function CreatedWorkItem({ organizationId, workItemId }: { organizationId: string; workItemId: string }) {
  return (
    <ButtonLink href={`/organizations/${organizationId}/work/${workItemId}`} tone="secondary" size="small" className="w-fit">
      Open the Work item
    </ButtonLink>
  );
}
