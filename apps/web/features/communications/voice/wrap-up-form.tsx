'use client';

import { useActionState, useEffect, useId, useRef } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { ErrorText, FieldLabel, TextArea, TextInput } from '@/components/controls/inputs';
import { FormError } from '@/components/controls/form';
import { useDrawerFormSubmit } from '@/components/controls/use-drawer-form-submit';
import { useFormDirty } from '@/components/controls/use-form-dirty';
import { usePageDrawerUnsavedChanges } from '@/components/panels/page-drawer';
import type { CallOutcome } from '@/lib/domain/reception/outcomes';
import {
  wrapUpCallAction,
  type FormState,
} from '@/features/communications/voice/actions';
import { SelectField } from '@/components/controls/select-field';

const INITIAL: FormState = { error: null };

/**
 * How it went, filled in after the call rather than during it.
 *
 * Calls `wrapUpCallAction`, which forwards this to
 * `apps/api/app/domains/communications/voice/wrap_up.py::wrap_up_call` — the FastAPI-authoritative
 * write for this act. See that module's own comment for why it replaced two round trips
 * (`recordCallOutcome`, formerly in `lib/domain/reception/calls.ts`) with one transaction.
 */
export function WrapUpCallForm({
  organizationId,
  callId,
  outcomes,
  note,
  outcomeId,
  askDuration = false,
  onSaved,
  formId,
  onPendingChange,
}: {
  organizationId: string;
  callId: string;
  outcomes: CallOutcome[];
  note: string;
  outcomeId: string | null;
  /**
   * Offers the call's length, for a call written down by hand. The database keeps the carrier's
   * figure for any call it connected, so the field is not shown for one.
   */
  askDuration?: boolean;
  /** Told once each time the outcome is saved. */
  onSaved?: () => void;
  /**
   * In a drawer, the drawer's footer holds Save: the form takes this id so the footer's button
   * submits it, reports pending to `onPendingChange`, keeps what was typed after a refusal and asks
   * before its changes are discarded. Without it the form carries its own Save button.
   */
  formId?: string;
  onPendingChange?: (pending: boolean) => void;
}) {
  const id = useId();
  const [state, formAction, pending] = useActionState(wrapUpCallAction, INITIAL);
  const inDrawer = formId !== undefined;
  const { ref, dirty, onChange } = useFormDirty();
  usePageDrawerUnsavedChanges(inDrawer && dirty);
  const { onSubmit, errorRef } = useDrawerFormSubmit(formAction, state, pending, inDrawer ? onPendingChange : undefined);
  // Each submission answers with a new state object; a saved one has no error.
  const reported = useRef<FormState>(INITIAL);
  useEffect(() => {
    if (state === reported.current) return;
    reported.current = state;
    if (state.error) return;
    toast.success('Outcome saved.');
    onSaved?.();
  }, [state, onSaved]);

  return (
    <form {...(inDrawer ? { id: formId, ref, onSubmit, onChange } : { action: formAction })} className="@container flex flex-col gap-3">
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="callId" value={callId} />

      <div className="grid gap-3 @min-[28rem]:grid-cols-[minmax(0,1fr)_auto]">
        <div className="flex min-w-0 flex-col gap-1">
          <FieldLabel htmlFor={`${id}-outcome`}>Outcome</FieldLabel>
          <SelectField id={`${id}-outcome`} name="outcomeId" defaultValue={outcomeId ?? ''} className="w-full" options={[{ value: '', label: 'Not written up' }, ...outcomes.map((outcome) => ({ value: outcome.id, label: outcome.name }))]} />
        </div>
        {askDuration ? (
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor={`${id}-duration`}>Length (seconds)</FieldLabel>
            <TextInput id={`${id}-duration`} name="durationSeconds" type="number" min={0} className="w-32" />
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-1">
        <FieldLabel htmlFor={`${id}-note`}>Notes</FieldLabel>
        <TextArea id={`${id}-note`} name="note" rows={3} defaultValue={note} />
      </div>

      {inDrawer ? (
        <div ref={errorRef} tabIndex={-1} className="outline-none"><FormError>{state.error}</FormError></div>
      ) : (
        <>
          <Button type="submit" disabled={pending} className="w-fit">
            {pending ? 'Saving…' : 'Save outcome'}
          </Button>
          {state.error ? <ErrorText>{state.error}</ErrorText> : null}
        </>
      )}
    </form>
  );
}
