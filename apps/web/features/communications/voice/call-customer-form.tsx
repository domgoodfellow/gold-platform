'use client';

import { PhoneInput } from '@/components/controls/phone-input';
import { useActionState, useEffect, useRef, useState } from 'react';
import { useFormDirty } from '@/components/controls/use-form-dirty';
import { usePageDrawerUnsavedChanges } from '@/components/panels/page-drawer';
import { Button } from '@/components/controls/button';
import { ErrorText } from '@/components/controls/inputs';
import {
  recordCallAction,
  type FormState,
} from '@/features/communications/voice/actions';
import { useDial } from './use-dial';
import { SelectField } from '@/components/controls/select-field';

const CALL_INITIAL: FormState = { error: null };

/**
 * Ring them, or write down that somebody already did.
 *
 * **Two buttons on one form, and they are two different acts.** Placing a call asks the carrier
 * to ring and fails loudly on a deployment that has none. Recording one is a person saying what
 * happened on their mobile. Collapsing them would mean a button that sometimes dials and
 * sometimes does not, which is the dead end the no-dead-end rule names.
 *
 * **"Call" does two things in sequence rather than one.** `useDial` rings the number into a
 * room and then joins the agent's own browser to that same room through `TelephoneDeviceProvider`,
 * which is the half that used to be missing — a conference with a customer in it and nobody
 * representing the business.
 *
 * Composed by the customer detail page (CRM's own "related communications" surface), but the
 * capability itself belongs to Communications/Voice — this is what CRM consuming Voice without
 * defining it looks like on the customer side of the boundary.
 */
export function CallCustomerForm({
  organizationId,
  customerId,
  customerName,
  phone,
}: {
  organizationId: string;
  customerId: string;
  customerName: string;
  phone: string | null;
}) {
  const { dial, dialing, error: dialError } = useDial(organizationId);
  const [toNumber, setToNumber] = useState(phone ?? '');
  // A written-down call starts a fresh form, so the drawer no longer counts the last one as unsaved.
  const [recorded, setRecorded] = useState(0);

  const call = () => dial({ toNumber, customerId, contactLabel: customerName });

  return (
    // Laid out by its own width, not the screen's: in a drawer the record row stacks rather than squeezing.
    <div className="@container flex flex-col gap-3">
      <div className="flex flex-col gap-2 @md:flex-row">
        <PhoneInput
          value={toNumber}
          onChange={(event) => setToNumber(event.target.value)}
          type="tel"
          required
          placeholder="+14165550142"
          aria-label="Number to call"
          className="flex-1"
        />
        <Button type="button" onClick={() => void call()} disabled={dialing || !toNumber}>
          Call
        </Button>
      </div>

      {dialError ? <ErrorText>{dialError}</ErrorText> : null}

      <RecordCallForm key={recorded} organizationId={organizationId} customerId={customerId} phone={phone} onRecorded={() => setRecorded((count) => count + 1)} />
    </div>
  );
}

/**
 * Writing down a call made elsewhere. Changed fields count as unsaved input in a drawer, so going
 * Back or closing asks first; once the call is written down the form starts afresh.
 */
function RecordCallForm({ organizationId, customerId, phone, onRecorded }: { organizationId: string; customerId: string; phone: string | null; onRecorded: () => void }) {
  const [recordState, recordAction, recording] = useActionState(recordCallAction, CALL_INITIAL);
  const { ref, dirty, onChange } = useFormDirty();
  usePageDrawerUnsavedChanges(dirty);
  const reported = useRef<FormState>(CALL_INITIAL);
  useEffect(() => {
    if (recordState === reported.current) return;
    reported.current = recordState;
    // A refusal resets an action form too (React does), so read it again rather than keep a stale change.
    if (recordState.error) onChange();
    else onRecorded();
  }, [recordState, onRecorded, onChange]);
  return (
    <>
      <form ref={ref} action={recordAction} onChange={onChange} className="flex flex-col gap-2 @2xl:flex-row">
        <input type="hidden" name="organizationId" value={organizationId} />
        <input type="hidden" name="customerId" value={customerId} />
        <SelectField name="direction" defaultValue="outbound" aria-label="Which way" options={[{ value: 'outbound', label: 'We called them' }, { value: 'inbound', label: 'They called us' }]} />
        <PhoneInput
          name="fromNumber"
          type="tel"
          required
          placeholder="From, e.g. +14165550100"
          aria-label="From"
          className="flex-1"
        />
        <PhoneInput
          name="toNumber"
          type="tel"
          required
          defaultValue={phone ?? ''}
          placeholder="To"
          aria-label="To"
          className="flex-1"
        />
        <Button type="submit" tone="secondary" disabled={recording}>
          Write it down
        </Button>
      </form>
      {recordState.error ? <ErrorText>{recordState.error}</ErrorText> : null}
    </>
  );
}
