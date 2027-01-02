'use client';

import { PhoneInput } from '@/components/controls/phone-input';
import { normalizePhoneNumber, PHONE_INPUT_ERROR } from '@/lib/phone';
import { formatPhoneForDisplay } from '@/lib/display/phone';
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { Delete, Grid3x3, Phone } from 'lucide-react';
import { Button } from '@/components/controls/button';
import { ErrorText, FieldLabel } from '@/components/controls/inputs';
import { useDial } from './use-dial';
import { useDialerPopout } from './dialer-popout-context';
import { useTelephoneDevice } from './telephone-device';
import { SelectField } from '@/components/controls/select-field';
import type { CallingOptions, OutboundLine } from '@/lib/application/communications/calling-options';
import { loadDialerAction } from './dialer-actions';
import { AUTOMATIC_REASON, LINE_GROUP_LABEL, OUTBOUND_USE_LABEL, lineLabel, lineRefusal } from './outbound-line';

/**
 * Start a call. The form owns the two things a call is placed with, the number to ring and the
 * line to ring from, wherever it is drawn: the Dialer's calling workspace or the pop-out window.
 *
 * **The line.** Automatic is the default: the server resolves the number for this person and the
 * first option shows that number, with the reason under the control, so what a call will use is
 * stated once, here, before dialing. The other options are the numbers the server reports this
 * person may use, grouped as theirs or shared; choosing one states an intent that the server
 * checks again when the call is placed. This form adds no selection rule of its own. A chosen
 * number that stops being offered (an assignment released, sharing ended) falls back to Automatic,
 * and a call the server refuses asks whoever drew the form to read the options again.
 *
 * **The kind of call is the server's.** Once the number to ring is known, the form asks the server
 * which numbers may place a call to it, and why Automatic picks the one it does: a return call
 * prefers the number the caller reached, and a number not used for sales calls is shown, marked,
 * and not offered for one. A number the person chose and that may not place this call stays chosen
 * and the call is held, with the reason; it is never swapped for another behind their back.
 *
 * **The number.** With `destination="contact"` the number is the selected contact's and is shown,
 * not edited; `onChangeNumber` is how the operator asks for manual entry instead. Otherwise the
 * number is typed, with a keypad on request; on a phone the device's own keypad is the only one.
 *
 * **Attribution follows the number.** A call is tied to a contact only while the number being
 * dialed is the one that contact was resolved from; any other number is simply a call.
 */
export function NewCallForm({
  organizationId,
  numbers,
  defaultNumber,
  toNumber: initialToNumber = '',
  phoneNumberId: initialPhoneNumberId = '',
  customerId,
  customerName,
  callTaskId,
  resolvedContact,
  presentation = 'console',
  destination = 'entry',
  onChangeNumber,
  numberStatus,
  onDraftChange,
  onDial,
  onRefused,
  formId,
  blockedReason,
  blockedDescriptionId,
}: {
  organizationId: string;
  /** The numbers the server would accept from this person, in its own order. */
  numbers: OutboundLine[];
  /** What the server chooses with nothing named: Automatic. */
  defaultNumber: OutboundLine | null;
  toNumber?: string;
  phoneNumberId?: string;
  customerId?: string;
  customerName?: string;
  /** The call list entry the number belongs to; the call is recorded as an attempt at it while the number is unchanged. */
  callTaskId?: string;
  resolvedContact?: { id: string; name: string; number: string };
  /** `window` is the pop-out: it reports each edit to the window's draft and opens with its keypad out. */
  presentation?: 'console' | 'window';
  /** `contact` shows the number instead of a field to type one in. */
  destination?: 'entry' | 'contact';
  /** Offered beside a contact's number: switch to typing a different one. */
  onChangeNumber?: () => void;
  /** What the typed number resolved to, said under the field. */
  numberStatus?: ReactNode;
  /** Told every change to the number and the chosen line, so a control outside the form can carry the draft. */
  onDraftChange?: (draft: { toNumber: string; phoneNumberId: string }) => void;
  /** Told who a call is being placed to, the moment it is placed. */
  onDial?: (contact: { id: string; name: string } | null) => void;
  /** Told when the server refuses a call, so stale options can be read again. */
  onRefused?: () => void;
  formId?: string;
  /** A server-resolved blocker; whoever draws it owns its visible description. */
  blockedReason?: string;
  blockedDescriptionId?: string;
}) {
  const { dial, dialing, error } = useDial(organizationId);
  const { activeCall, incoming } = useTelephoneDevice();
  const popout = useDialerPopout();
  const id = useId();
  const inWindow = presentation === 'window';
  const [toNumber, setToNumber] = useState(initialToNumber);
  const canonicalNumber = normalizePhoneNumber(toNumber);
  const [chosenLine, setPhoneNumberId] = useState(initialPhoneNumberId);
  const [keypad, setKeypad] = useState(inWindow);

  // The numbers for this destination, as the server reads it. Until it answers, or with no number
  // typed, the numbers drawn with the form stand.
  const attemptFor = canonicalNumber && canonicalNumber === normalizePhoneNumber(initialToNumber) ? callTaskId : undefined;
  const destinationKey = canonicalNumber ? `${canonicalNumber}|${attemptFor ?? ''}` : '';
  const [forDestination, setForDestination] = useState<{ key: string; options: CallingOptions } | null>(null);
  const baseUnavailable = numbers.length === 0 && defaultNumber === null;
  useEffect(() => {
    if (!destinationKey || baseUnavailable) return;
    let current = true;
    const [toNumber, task] = destinationKey.split('|');
    const timer = setTimeout(() => {
      loadDialerAction(organizationId, { toNumber, callTaskId: task || null })
        .then((options) => { if (current) setForDestination({ key: destinationKey, options }); })
        .catch(() => undefined);
    }, 250);
    return () => { current = false; clearTimeout(timer); };
  }, [organizationId, destinationKey, baseUnavailable]);
  const known = forDestination?.key === destinationKey && destinationKey ? forDestination.options : null;
  // Only the number decisions apply here; the role, plan and account were read with the form.
  const decided = known && (known.blocker === null || known.blocker.code === 'no-number-for-this-call' || known.blocker.code === 'numbers-restricted') ? known : null;
  const lines = decided ? decided.numbers : numbers;
  const automaticLine = decided ? decided.defaultNumber : defaultNumber;
  const outboundUse = decided?.outboundUse ?? null;

  // A choice is an intent, not a grant: one the server no longer offers is not sent.
  const chosen = lines.find((number) => number.id === chosenLine) ?? null;
  const phoneNumberId = chosen ? chosenLine : '';
  // Chosen, but not for this call: held, with why, rather than replaced.
  const chosenRefusal = chosen ? lineRefusal(chosen, outboundUse) : null;

  const unavailable = baseUnavailable;
  const busy = dialing || activeCall !== null || incoming !== null;
  const fixed = destination === 'contact';
  const updateDraft = popout?.updateDraft;
  useEffect(() => {
    if (inWindow) updateDraft?.({ toNumber, phoneNumberId });
  }, [inWindow, updateDraft, toNumber, phoneNumberId]);
  useEffect(() => {
    onDraftChange?.({ toNumber, phoneNumberId });
  }, [onDraftChange, toNumber, phoneNumberId]);

  const noLine = !automaticLine && !phoneNumberId;
  const destinationRefusal = !phoneNumberId && decided?.blocker ? decided.blocker.reason : null;
  const lineRefused = chosenRefusal ? `${chosenRefusal}. Choose another number.` : destinationRefusal;
  const disabledCall = busy || !!blockedReason || unavailable || !canonicalNumber || noLine || !!lineRefused;
  const disabledReason = blockedReason
    ?? (unavailable ? 'No outbound line is available.'
      : !toNumber ? (fixed ? null : 'Enter a number to call.')
      : !canonicalNumber ? PHONE_INPUT_ERROR
      : lineRefused ? lineRefused
      : noLine ? 'Choose an outbound line.'
      : busy && !dialing ? 'Finish the current call before starting another.'
      : null);
  const ownsReason = !!disabledReason && !(blockedReason && blockedDescriptionId);
  // A contact with no number says so where the number would be, whatever else is blocking the call.
  const missingNumber = fixed && !toNumber;
  const descriptionId = blockedReason && blockedDescriptionId ? blockedDescriptionId : ownsReason ? `${id}-call-reason` : missingNumber ? `${id}-no-number` : undefined;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabledCall || !canonicalNumber) return;
    const matchesCustomer = canonicalNumber === normalizePhoneNumber(initialToNumber);
    const matched = resolvedContact?.number === canonicalNumber ? resolvedContact : null;
    const contact = matched ? { id: matched.id, name: matched.name } : matchesCustomer && customerId ? { id: customerId, name: customerName ?? toNumber } : null;
    onDial?.(contact);
    void dial({ toNumber: canonicalNumber, contactLabel: contact?.name ?? canonicalNumber, customerId: contact?.id, phoneNumberId: phoneNumberId || null, callTaskId: matchesCustomer ? callTaskId : null }).then((placed) => { if (!placed) onRefused?.(); });
  };

  // One number needs no choosing: Automatic is that number. A number that cannot place this call is
  // listed, marked and not selectable, so a missing number is never a mystery.
  const alternatives = lines.length > 1 || lines.some((line) => !line.eligible) ? lines : [];
  const useNote = outboundUse ? OUTBOUND_USE_LABEL[outboundUse] : null;
  const lineNote = unavailable ? null
    : phoneNumberId ? useNote
    : automaticLine ? [useNote, AUTOMATIC_REASON[automaticLine.source]].filter(Boolean).join(' · ')
    : null;

  return (
    <form id={formId} data-destination={destination} className="@container flex w-full flex-col gap-4" onSubmit={submit}>
      {fixed ? (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          {missingNumber
            ? <p id={`${id}-no-number`} className="text-sm text-muted">No phone number is recorded for this contact.</p>
            : <p data-slot="destination-number" className="text-2xl font-semibold tabular-nums tracking-tight">{formatPhoneForDisplay(toNumber)}</p>}
          {onChangeNumber ? <Button type="button" tone="secondary" size="small" className="@max-[40rem]/dialer:min-h-11" disabled={busy} onClick={onChangeNumber}>Dial a number</Button> : null}
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor={`${id}-to`}>Number to call</FieldLabel>
          <div className="flex gap-2">
            <PhoneInput id={`${id}-to`} value={toNumber} onChange={(event) => setToNumber(event.target.value)} type="tel" inputMode="tel" required disabled={busy} className="h-11 min-w-0 flex-1 text-lg font-medium tabular-nums" autoComplete="off" />
            <Button type="button" tone="secondary" className="h-11 shrink-0 @max-[40rem]/dialer:hidden" aria-pressed={keypad} aria-expanded={keypad} aria-controls={`${id}-pad`} onClick={() => setKeypad((open) => !open)}>
              <Grid3x3 aria-hidden /> Keypad
            </Button>
          </div>
          {numberStatus}
        </div>
      )}

      {keypad && !fixed ? (
        <div id={`${id}-pad`} role="group" aria-label="Dial pad" className="grid w-full max-w-64 grid-cols-3 gap-1.5 self-center">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', '+', '0'].map((digit) => (
            <Button key={digit} type="button" tone="secondary" className="h-11 text-base tabular-nums" disabled={busy} aria-label={`Dial ${digit}`} onClick={() => setToNumber((value) => value + digit)}>{digit}</Button>
          ))}
          <Button type="button" tone="secondary" className="h-11" aria-label="Delete last digit" disabled={busy || !toNumber} onClick={() => setToNumber((value) => value.slice(0, -1))}><Delete aria-hidden /></Button>
        </div>
      ) : null}

      <div className="grid gap-3 @min-[28rem]:grid-cols-[minmax(0,1fr)_auto] @min-[28rem]:items-start">
        <div className="flex min-w-0 flex-col gap-1">
          <FieldLabel htmlFor={`${id}-from`}>Call from</FieldLabel>
          <SelectField
            id={`${id}-from`}
            value={phoneNumberId}
            onValueChange={(next) => setPhoneNumberId(next)}
            disabled={unavailable || busy}
            className="h-11 w-full @max-[40rem]/dialer:[&>button]:min-h-11"
            aria-describedby={lineNote ? `${id}-line-note` : undefined}
            options={[
              { value: '', label: automaticLine ? `Automatic · ${lineLabel(automaticLine)}` : unavailable ? 'No outbound number' : 'Select a number', disabled: !automaticLine },
              ...alternatives.map((number) => {
                const refusal = lineRefusal(number, outboundUse);
                return { value: number.id, label: refusal ? `${lineLabel(number)} · ${refusal}` : lineLabel(number), group: LINE_GROUP_LABEL[number.group], disabled: !!refusal && number.id !== phoneNumberId };
              }),
            ]}
          />
          {lineNote ? <p id={`${id}-line-note`} data-slot="line-note" className="text-xs text-muted">{lineNote}</p> : null}
        </div>
        <Button type="submit" className="h-11 w-full px-8 text-base @min-[28rem]:mt-6 @min-[28rem]:w-auto" disabled={disabledCall} aria-describedby={descriptionId}>
          <Phone aria-hidden /> {dialing ? 'Calling…' : 'Call'}
        </Button>
      </div>
      {ownsReason ? <p id={descriptionId} className="text-sm text-muted">{disabledReason}</p> : null}
      {error ? <ErrorText role="alert">{error}</ErrorText> : null}
    </form>
  );
}
