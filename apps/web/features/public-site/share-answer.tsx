'use client';

import { useActionState, useId, useState } from 'react';
import { Button } from '@/components/controls/button';
import { FormError, FormField } from '@/components/controls/form';
import { TextArea, TextInput } from '@/components/controls/inputs';
import { answerShareAction, type ShareAnswerState } from './share-actions';

const INITIAL: ShareAnswerState = { error: null };
type Answer = 'approved' | 'changes_requested';

/** Approve the version, or say what should change. Kept at the foot of the window so it is there on every page. */
export function ShareAnswer({ token, revisionId, recipient, response, respondedName, note }: {
  token: string; revisionId: string; recipient: string | null; response: Answer | null; respondedName: string | null; note: string | null;
}) {
  const id = useId();
  const [choosing, setChoosing] = useState<Answer | null>(null);
  const [state, action, pending] = useActionState(answerShareAction, INITIAL);
  const [processed, setProcessed] = useState(state);
  if (state !== processed) { setProcessed(state); if (state.answered) setChoosing(null); }
  return (
    <>
      <div aria-hidden className="h-20" />
      <section aria-label="Your answer" className="fixed inset-x-0 bottom-0 z-50 border-t border-border bg-surface text-foreground shadow-lg">
        <div className="mx-auto grid w-full max-w-3xl gap-3 px-4 py-3">
          {choosing ? (
            <form action={action} className="grid gap-3">
              <input type="hidden" name="token" value={token} />
              <input type="hidden" name="revisionId" value={revisionId} />
              <input type="hidden" name="response" value={choosing} />
              <FormField id={`${id}-name`} label="Your name">
                {(control) => <TextInput {...control} name="name" defaultValue={respondedName ?? recipient ?? ''} required maxLength={200} autoComplete="name" />}
              </FormField>
              <FormField id={`${id}-note`} label={choosing === 'approved' ? 'Anything to add?' : 'What should change?'} optional={choosing === 'approved'}>
                {(control) => <TextArea {...control} name="note" required={choosing !== 'approved'} maxLength={2000} rows={3} autoFocus defaultValue={response === choosing ? note ?? '' : ''} />}
              </FormField>
              <FormError>{state.error}</FormError>
              <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" tone="secondary" disabled={pending} onClick={() => setChoosing(null)}>Cancel</Button>
                <Button disabled={pending}>{pending ? 'Sending…' : choosing === 'approved' ? 'Approve' : 'Send changes'}</Button>
              </div>
            </form>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p role="status" className="text-sm">{response === 'approved' ? 'You approved this version.' : response ? 'You asked for changes. You will get a new version to look at.' : 'What do you think of it?'}</p>
              <div className="flex gap-2">
                <Button type="button" tone="secondary" onClick={() => setChoosing('changes_requested')}>{response === 'changes_requested' ? 'Edit changes' : 'Ask for changes'}</Button>
                {response === 'approved' ? null : <Button type="button" onClick={() => setChoosing('approved')}>Approve</Button>}
              </div>
            </div>
          )}
        </div>
      </section>
    </>
  );
}
