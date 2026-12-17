'use client';

import { useActionState, useEffect, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { CheckboxField } from '@/components/controls/checkbox-field';
import { ErrorText, FieldLabel, Hint, TextInput } from '@/components/controls/inputs';
import {
  assignNumberAction,
  configureNumberAction,
  releaseAssignmentAction,
  restrictNumberAction,
  shareNumberAction,
  useNumberAsMineAction,
  type NumberFormState,
} from '@/features/communications/numbers/actions';
import { NUMBER_PURPOSES, OUTBOUND_USES, recommendedOutboundUses, usesUndecided, type NumberPurpose, type PhoneNumber } from '@/lib/domain/reception/numbers';
import { OUTBOUND_USE_NAME, PURPOSE_LABEL } from './labels';
import { NumberSection } from './number-section';
import { SelectField } from '@/components/controls/select-field';

const INITIAL: NumberFormState = { error: null };

/** A saved form says so once, as a toast; a refusal stays beside the form. */
function useSavedToast(state: NumberFormState, message: string) {
  useEffect(() => {
    if (state.savedAt) toast.success(message);
  }, [state.savedAt, message]);
}

/**
 * What this business says about how it uses a number, in one save: its own name for it and what
 * it is for (General), and what it may do (Usage) — the channels it takes and places, and the
 * kinds of outbound call it may place. The General fields sit in their own section and belong to
 * the Usage section's form (`form`), so one Save keeps them together. A number GildOps does not
 * hold cannot take calls or texts, so those two boxes are not offered for it rather than offered
 * and refused. Changing the purpose offers that purpose's recommended uses, until the uses are
 * changed by hand. The pause is its own form, after the settings.
 */
export function NumberSettingsSections({ organizationId, number, surface, general }: {
  organizationId: string;
  number: PhoneNumber;
  surface: 'card' | 'plain';
  /** What General shows before the fields: the number and where it came from. */
  general: ReactNode;
}) {
  const [state, formAction, pending] = useActionState(configureNumberAction, INITIAL);
  useSavedToast(state, 'Number saved');
  const formId = `number-settings-${number.id}`;
  const inboundPossible = number.origin === 'provisioned';
  const [purpose, setPurpose] = useState<NumberPurpose>(number.purpose);
  const [usesTouched, setUsesTouched] = useState(false);
  const [usesFor, setUsesFor] = useState<NumberPurpose>(number.purpose);
  const uses = usesFor === number.purpose ? number.outboundUses : recommendedOutboundUses(usesFor);
  const undecided = usesUndecided(number) && purpose === 'general' && !usesTouched;

  return (
    <>
      <NumberSection surface={surface} id={`general-${number.id}`} title="General">
        {general}
        <div className="mt-3 flex max-w-md flex-col gap-3">
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor={`label-${number.id}`}>Name</FieldLabel>
            <TextInput id={`label-${number.id}`} form={formId} name="label" defaultValue={number.label ?? ''} maxLength={120} placeholder="Front desk" />
          </div>
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor={`purpose-${number.id}`}>Used for</FieldLabel>
            <SelectField
              id={`purpose-${number.id}`}
              form={formId}
              name="purpose"
              value={purpose}
              onValueChange={(next) => {
                const chosen = next as NumberPurpose;
                setPurpose(chosen);
                if (!usesTouched) setUsesFor(chosen);
              }}
              options={NUMBER_PURPOSES.map((value) => ({ value, label: PURPOSE_LABEL[value] }))}
            />
          </div>
        </div>
      </NumberSection>

      <NumberSection surface={surface} id={`usage-${number.id}`} title="Usage">
        <div className="flex flex-col gap-6">
          <form id={formId} action={formAction} className="flex max-w-md flex-col gap-3">
            <input type="hidden" name="organizationId" value={organizationId} />
            <input type="hidden" name="phoneNumberId" value={number.id} />

            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm text-subtle">Channels</legend>
              <CheckboxField id={`vi-${number.id}`} name="voiceInbound" label="Take calls" defaultChecked={number.voiceInboundEnabled} disabled={!inboundPossible} />
              <CheckboxField id={`vo-${number.id}`} name="voiceOutbound" label="Place calls" defaultChecked={number.voiceOutboundEnabled} />
              <CheckboxField id={`si-${number.id}`} name="smsInbound" label="Take texts" defaultChecked={number.smsInboundEnabled} disabled={!inboundPossible} />
              <CheckboxField id={`so-${number.id}`} name="smsOutbound" label="Send texts" defaultChecked={number.smsOutboundEnabled} />
              {!inboundPossible ? <Hint>Calls and texts sent to this number do not reach GildOps, so it cannot take them.</Hint> : null}
            </fieldset>

            {/* Keyed by the purpose whose uses it shows, so a new purpose starts from its recommendation. */}
            <fieldset key={usesFor} className="flex flex-col gap-2" onClickCapture={() => setUsesTouched(true)} onKeyDownCapture={() => setUsesTouched(true)}>
              <legend className="mb-1 text-sm text-subtle">Outbound calls it may place</legend>
              <input type="hidden" name="outboundUsesShown" value="1" />
              {OUTBOUND_USES.map((use) => (
                <CheckboxField key={use} id={`use-${use}-${number.id}`} name="outboundUses" value={use} label={OUTBOUND_USE_NAME[use]} defaultChecked={uses.includes(use)} />
              ))}
              {undecided ? <Hint>Sales calls stay off until this is saved.</Hint> : null}
            </fieldset>

            <div className="flex items-center gap-3">
              <Button type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save'}</Button>
              <ErrorText>{state.error}</ErrorText>
            </div>
          </form>
          {number.voiceOutboundEnabled ? <PauseOutboundForm organizationId={organizationId} number={number} /> : null}
        </div>
      </NumberSection>
    </>
  );
}

/**
 * Stop outbound calls from a number, with why, or start them again. Calls to the number still come
 * in, and a call already in progress carries on.
 */
export function PauseOutboundForm({ organizationId, number }: { organizationId: string; number: PhoneNumber }) {
  const [state, formAction, pending] = useActionState(restrictNumberAction, INITIAL);
  const paused = number.outboundRestriction;
  useSavedToast(state, paused ? 'Outbound calls paused' : 'Outbound calls resumed');

  return (
    <form action={formAction} className="flex max-w-md flex-col gap-2">
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="phoneNumberId" value={number.id} />
      {paused ? (
        <>
          <p className="text-sm">Outbound calls paused: {paused.reason}</p>
          <input type="hidden" name="reason" value="" />
          <div className="flex items-center gap-3">
            <Button type="submit" tone="secondary" size="small" disabled={pending}>{pending ? 'Saving…' : 'Resume outbound calls'}</Button>
            <ErrorText>{state.error}</ErrorText>
          </div>
        </>
      ) : (
        <>
          <FieldLabel htmlFor={`pause-${number.id}`}>Reason to pause outbound calls</FieldLabel>
          <TextInput id={`pause-${number.id}`} name="reason" required maxLength={200} placeholder="Calls are being reported as spam" />
          <Hint>Calls to this number still come in.</Hint>
          <div className="flex items-center gap-3">
            <Button type="submit" tone="secondary" size="small" disabled={pending}>{pending ? 'Saving…' : 'Pause outbound calls'}</Button>
            <ErrorText>{state.error}</ErrorText>
          </div>
        </>
      )}
    </form>
  );
}

export function AssignNumberForm({ organizationId, phoneNumberId, members }: {
  organizationId: string;
  phoneNumberId: string;
  members: { id: string; displayName: string }[];
}) {
  const [state, formAction, pending] = useActionState(assignNumberAction, INITIAL);

  return (
    <form action={formAction} className="mt-3 flex flex-wrap items-center gap-2">
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="phoneNumberId" value={phoneNumberId} />
      <SelectField name="memberId" required defaultValue="" aria-label="Assign to" options={[{ value: '', label: 'Assign to…', disabled: true }, ...members.map((member) => ({ value: member.id, label: member.displayName }))]} />
      <CheckboxField id={`default-${phoneNumberId}`} name="isDefault" label="Their default" />
      <Button type="submit" tone="secondary" size="small" disabled={pending}>{pending ? 'Assigning…' : 'Assign'}</Button>
      <ErrorText>{state.error}</ErrorText>
    </form>
  );
}

export function ReleaseAssignmentForm({ organizationId, phoneNumberId, assignmentId }: {
  organizationId: string;
  phoneNumberId: string;
  assignmentId: string;
}) {
  const [state, formAction, pending] = useActionState(releaseAssignmentAction, INITIAL);

  return (
    <form action={formAction} className="inline-flex items-center gap-2">
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="phoneNumberId" value={phoneNumberId} />
      <input type="hidden" name="assignmentId" value={assignmentId} />
      <Button type="submit" tone="text" size="tiny" disabled={pending}>Release</Button>
      <ErrorText>{state.error}</ErrorText>
    </form>
  );
}

/** Share a number with everyone in the business who may place calls, or stop sharing it. */
export function ShareNumberForm({ organizationId, phoneNumberId, shared }: { organizationId: string; phoneNumberId: string; shared: boolean }) {
  const [state, formAction, pending] = useActionState(shareNumberAction, INITIAL);

  return (
    <form action={formAction} className="inline-flex items-center gap-2">
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="phoneNumberId" value={phoneNumberId} />
      <input type="hidden" name="shared" value={shared ? 'false' : 'true'} />
      <Button type="submit" tone={shared ? 'text' : 'secondary'} size={shared ? 'tiny' : 'small'} disabled={pending}>{pending ? 'Saving…' : shared ? 'Stop sharing' : 'Share with everyone who places calls'}</Button>
      <ErrorText>{state.error}</ErrorText>
    </form>
  );
}

export function UseAsMineForm({ organizationId, phoneNumberId }: { organizationId: string; phoneNumberId: string }) {
  const [state, formAction, pending] = useActionState(useNumberAsMineAction, INITIAL);

  return (
    <form action={formAction} className="mt-3 flex items-center gap-2">
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="phoneNumberId" value={phoneNumberId} />
      <Button type="submit" tone="secondary" size="small" disabled={pending}>{pending ? 'Saving…' : 'Dial from this number'}</Button>
      <ErrorText>{state.error}</ErrorText>
    </form>
  );
}
