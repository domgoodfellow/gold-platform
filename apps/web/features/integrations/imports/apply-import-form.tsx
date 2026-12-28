'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/controls/button';
import { ConfirmSubmit } from '@/components/controls/confirm-submit';
import { ErrorText, Hint } from '@/components/controls/inputs';
import { IMPORT_BATCH_SIZE } from '@/lib/domain/integrations/import-policy';
import {
  applyImportRunAction,
  continueImportStagingAction,
  queueImportRunAction,
  type ApplyState,
} from '@/features/integrations/imports/run-actions';

const APPLY_INITIAL: ApplyState = { error: null };
const count = (value: number) => value.toLocaleString('en-CA');

/** Imports every ready row: at once when they fit one batch, otherwise through the queue. */
export function ApplyImportForm({
  organizationId,
  runId,
  readyCount,
  blocked = false,
  record = 'contact',
}: {
  organizationId: string;
  runId: string;
  readyCount: number;
  /** Rows still need a decision; the database refuses to apply until they have one. */
  blocked?: boolean;
  record?: 'contact' | 'item';
}) {
  const large = readyCount > IMPORT_BATCH_SIZE;
  const [state, formAction, pending] = useActionState(large ? queueImportRunAction : applyImportRunAction, APPLY_INITIAL);
  const formId = `apply-${runId}`;
  const what = `${count(readyCount)} ${record}${readyCount === 1 ? '' : 's'}`;

  return (
    <form id={formId} action={formAction}>
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="runId" value={runId} />
      <ConfirmSubmit
        formId={formId}
        label={`Import ${what}`}
        confirmLabel={`Import ${what}?`}
        description={`Rows marked Review, Duplicate or Invalid are skipped and stay exactly as they are — nothing about them is written.${large ? ' It runs in the background, so you can leave this page.' : ''}`}
        tone="primary"
        size="default"
        pending={pending}
        disabled={blocked || readyCount === 0}
      />
      <ErrorText>{state.error}</ErrorText>
    </form>
  );
}

function Progress({ label, done, total }: { label: string; done: number; total: number }) {
  return <div className="flex flex-col gap-2">
    <p className="text-sm tabular-nums">{count(done)} of {count(total)} rows</p>
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} className="h-2 overflow-hidden rounded-full bg-secondary">
      <div className="h-full bg-accent" style={{ width: `${total ? Math.min(100, (done / total) * 100) : 0}%` }} />
    </div>
  </div>;
}

/** Prepares the rest of a large import, one stretch after another, for as long as the page is open. */
export function PrepareImport({ organizationId, runId, staged, total }: { organizationId: string; runId: string; staged: number; total: number }) {
  const router = useRouter();
  const [progress, setProgress] = useState({ staged, total });
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let open = true;
    void (async () => {
      let before = -1;
      while (open) {
        const next = await continueImportStagingAction(organizationId, runId).catch(() => ({ error: 'Preparing stopped. Check your connection and try again.', staged: 0, total: 0 }));
        if (!open) return;
        if (next.error) { setError(next.error); return; }
        setProgress(next);
        if (next.staged >= next.total) { router.refresh(); return; }
        // Every stretch stages at least one batch, so standing still is a fault, never something to repeat.
        if (next.staged <= before) { setError('Preparing stopped before every row was read.'); return; }
        before = next.staged;
      }
    })();
    return () => { open = false; };
  }, [organizationId, runId, router, attempt]);
  return <div className="mt-3 flex flex-col gap-3">
    <Progress label="Rows prepared" done={progress.staged} total={progress.total} />
    {error ? <><ErrorText role="alert">{error}</ErrorText><Button type="button" tone="secondary" className="w-fit" onClick={() => { setError(null); setAttempt(value => value + 1); }}>Continue preparing</Button></>
      : <Hint>Keep this page open. If you leave, it continues when you come back.</Hint>}
  </div>;
}

const REFRESH_MS = 5_000;

/** A queued import: how far the worker is, and a way to stop it. */
export function QueuedImport({ organizationId, runId, done, total }: { organizationId: string; runId: string; done: number; total: number }) {
  const router = useRouter();
  const [state, stop, pending] = useActionState(queueImportRunAction, APPLY_INITIAL);
  const refresh = useRef(router.refresh);
  useEffect(() => { refresh.current = router.refresh; }, [router]);
  useEffect(() => { const timer = setInterval(() => refresh.current(), REFRESH_MS); return () => clearInterval(timer); }, []);
  return <div className="mt-3 flex flex-col gap-3">
    <Progress label="Rows imported" done={done} total={total} />
    <Hint>{done ? 'You can leave this page.' : 'It starts within a minute. You can leave this page.'}</Hint>
    <form action={stop}>
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="runId" value={runId} />
      <input type="hidden" name="stop" value="1" />
      <Button type="submit" tone="secondary" disabled={pending}>Stop importing</Button>
      <ErrorText>{state.error}</ErrorText>
    </form>
  </div>;
}
