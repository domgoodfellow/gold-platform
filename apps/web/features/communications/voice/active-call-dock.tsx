'use client';

import { PhoneInput } from '@/components/controls/phone-input';
import { normalizePhoneNumber, PHONE_INPUT_ERROR } from '@/lib/phone';
import { formatPhoneForDisplay } from '@/lib/display/phone';
import { useCallback, useEffect, useId, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { ArrowRightLeft, ChevronDown, ChevronUp, ExternalLink, Grid3x3, Mic, MicOff, Minus, Pause, Phone, PhoneOff, Play, UserPlus, UserX } from 'lucide-react';
import { Button } from '@/components/controls/button';
import { StatePill, type StatusTone } from '@/components/operational/primitives';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { ErrorText, FieldLabel, Hint, TextArea } from '@/components/controls/inputs';
import { cx } from '@/components/class-names';
import {
  addParticipantAction,
  cancelTransferAction,
  coldTransferAction,
  completeTransferAction,
  holdParticipantAction,
  leaveCallAction,
  listCallParticipantsAction,
  removeParticipantAction,
  warmTransferAction,
  type Roster,
} from '@/features/communications/voice/conference-actions';
import { callContactContext, endedCallRecord, wrapUpCallAction, type CallContactContext } from '@/features/communications/voice/actions';
import type { Participant } from '@/lib/domain/reception/conference';
import type { CallContact } from '@/lib/domain/reception/calls';
import { useTelephoneDevice, type DeviceStatus } from './telephone-device';
import { useDialerPopout } from './dialer-popout-context';

/**
 * Where the call stands for the person on the other end. A placed call is `ringing` until the
 * call's own roster says they answered: this browser joins the room first, so its own connection
 * is not evidence that anyone picked up.
 */
type Phase = 'ringing' | 'connected' | 'on-hold';
const PHASE: Record<Phase, { label: string; tone: StatusTone }> = {
  ringing: { label: 'Ringing', tone: 'neutral' },
  connected: { label: 'In call', tone: 'success' },
  'on-hold': { label: 'On hold', tone: 'warning' },
};
/** Said only while a call is live and this browser's telephone is not connected. */
const PHONE_FAULT: Record<Exclude<DeviceStatus, 'ready'>, string> = {
  offline: 'Phone disconnected',
  connecting: 'Reconnecting',
  error: 'Connection failed',
};
const PARTY_LABEL: Record<Participant['party'], string> = {
  agent: 'Colleague',
  customer: 'Caller',
  supervisor: 'Supervisor',
  transfer_target: 'Transfer',
};

function elapsed(startedAt: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}

function initials(label: string | null): string {
  const words = (label ?? '').replace(/[^\p{L}\s]/gu, '').trim().split(/\s+/).filter(Boolean);
  return words.length ? words.slice(0, 2).map((word) => word[0]).join('').toUpperCase() : '#';
}

function legState(participant: Participant): string {
  if (participant.onHold) return 'On hold';
  return participant.status === 'in_progress' ? 'Connected' : 'Ringing';
}

type Panel = 'keypad' | 'add' | 'transfer' | null;

/** How much of the call the floating card shows. Kept while the person moves between pages. */
type CardSize = 'minimized' | 'normal' | 'expanded';

const CARD_MARGIN = 16;
/**
 * The card's distance from the window's right edge: beside the page, so it never covers a docked
 * Agent or page drawer, whose own buttons are in that corner. A page too narrow to hold the card
 * gives way, and the card takes the window's corner.
 */
function cardRight(): number {
  const column = document.querySelector('[data-page-column]')?.getBoundingClientRect();
  return column && column.width >= 384 ? Math.max(CARD_MARGIN, Math.round(window.innerWidth - column.right) + CARD_MARGIN) : CARD_MARGIN;
}
function subscribeToPageColumn(onChange: () => void) {
  const column = document.querySelector('[data-page-column]');
  const observer = column ? new ResizeObserver(onChange) : null;
  if (column) observer?.observe(column);
  window.addEventListener('resize', onChange);
  return () => { observer?.disconnect(); window.removeEventListener('resize', onChange); };
}

/** The note being written on one call: what is typed, and what the call's record held when last read or saved. */
type CallNote = { callId: string; text: string; saved: string };

/**
 * Saves a call's note and nothing else. The record is read again first: an outcome given elsewhere
 * is sent back as it is, and a note somebody else wrote meanwhile is kept above this one.
 */
async function saveCallNote(organizationId: string, note: CallNote): Promise<{ error: string | null; saved: string }> {
  const record = await endedCallRecord(organizationId, note.callId);
  if (!record) return { error: 'This note could not be saved. Try again.', saved: note.saved };
  const text = record.note !== note.saved && record.note.trim() ? `${record.note}\n${note.text}` : note.text;
  const form = new FormData();
  form.set('organizationId', organizationId);
  form.set('callId', note.callId);
  form.set('outcomeId', record.outcome?.id ?? '');
  form.set('note', text);
  const { error } = await wrapUpCallAction({ error: null }, form);
  return { error, saved: error ? note.saved : text };
}

/** Who the call is with and their recent calls, beside the call. */
function CallContactDetails({ organizationId, contact, context }: { organizationId: string; contact: CallContact | null; context: CallContactContext | null }) {
  if (!contact) return <Hint>No contact is linked to this call.</Hint>;
  const facts = [[contact.title, contact.companyName].filter(Boolean).join(', '), contact.phone ? formatPhoneForDisplay(contact.phone) : null, contact.email].filter(Boolean);
  return (
    <div className="flex min-w-0 flex-col gap-1 text-sm">
      {facts.map((fact) => <p key={fact} className="break-words text-muted">{fact}</p>)}
      <Link href={`/organizations/${organizationId}/crm/contacts/${contact.id}`} className="w-fit underline underline-offset-4">Open contact</Link>
      {context?.recentCalls.length ? (
        <ul aria-label="Recent calls" className="mt-1 flex flex-col gap-0.5 text-muted">
          {context.recentCalls.map((call) => <li key={call.id}>{call.status} · {call.detail}</li>)}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * The live call: who is on it, where it stands, how long, and what this person can do to it. One
 * component draws it in each presentation, from the one telephone the organization layout holds:
 *
 * - `dock`: a card floating in the page's lower right corner on every page, so a live call does not
 *   disappear because the operator navigated to look something up mid-conversation. It has three
 *   sizes: minimized (who, the clock, mute and hanging up), normal (every control) and expanded
 *   (the contact's details and a note as well). While the pop-out window is open the same controls
 *   are drawn there instead.
 * - `console`: the Dialer page's calling workspace, where the call is the main surface.
 *
 * **Every control tells the truth about what it did.** A control that reaches the carrier waits for
 * the carrier, and shows the refusal when it refuses; nothing is flagged held, transferred or gone
 * on the strength of a click. The roster is read from the call's own participants, not remembered
 * here, so a person who joins or leaves from somewhere else is shown as they are.
 *
 * **A control is offered only when it can work.** Hold and transfer need a caller who has answered;
 * adding someone needs a call the business's own room holds. A call answered directly in this
 * browser has no room, so it offers mute, the keypad and hanging up.
 *
 * **Leaving and ending are different buttons for the same click.** When a colleague or a transfer
 * destination is staying on, this person's telephone is told not to close the room and the button
 * says *Leave call*; when they are the last one from the business, it hangs up the call and says
 * *End call*.
 *
 * **Not verified against a live carrier.** Mute and the keypad act on this browser's own
 * telephone; hold, add, transfer and removal go through the server to the carrier.
 */
export function ActiveCallDock({ organizationId, placement = 'dock', contactName }: {
  organizationId: string;
  placement?: 'dock' | 'console';
  /** Who the call is with, when whoever draws this has read it from the call's own record. Otherwise the label the call was placed with is shown. */
  contactName?: string | null;
}) {
  const { status, error, activeCall, incoming, hangUp, toggleMute, sendDigits, noteAnswered } = useTelephoneDevice();
  const popout = useDialerPopout();
  // The server and hydration render share a placeholder; the browser clock starts after mount.
  const [now, setNow] = useState<number | null>(null);
  const [roster, setRoster] = useState<(Roster & { callId: string }) | null>(null);
  const [number, setNumber] = useState('');
  const canonicalNumber = normalizePhoneNumber(number);
  const [pending, setPending] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [size, setSize] = useState<CardSize>('normal');
  const [note, setNote] = useState<CallNote | null>(null);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [savingNote, setSavingNote] = useState(false);
  const [context, setContext] = useState<CallContactContext | null>(null);
  const noteId = useId();
  const right = useSyncExternalStore(subscribeToPageColumn, cardRight, () => CARD_MARGIN);
  const container = popout?.container;
  const inWindow = !!container && placement === 'dock';
  // The pop-out window and the Dialer page give the call room; the card is compact.
  const roomy = inWindow || placement === 'console';
  const card = !roomy;
  const minimized = card && size === 'minimized';
  const expanded = card && size === 'expanded';
  const surfaceClass = inWindow
    ? 'order-2 p-4'
    : placement === 'console'
      ? 'p-4 @sm/calling:p-5'
      : 'fixed inset-x-2 bottom-[calc(var(--mobile-nav-height,0px)+env(safe-area-inset-bottom)+0.5rem)] z-50 max-h-[70dvh] overflow-y-auto rounded-xl border border-border bg-surface p-3 shadow-lg md:inset-x-auto md:right-(--call-card-right) md:bottom-4 md:w-88';
  const surfaceStyle = card ? { '--call-card-right': `${right}px` } as CSSProperties : undefined;
  const renderSurface = (content: ReactNode) => inWindow && container ? createPortal(content, container) : content;

  useEffect(() => {
    if (!activeCall) return undefined;
    const firstTick = setTimeout(() => setNow(Date.now()), 0);
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearTimeout(firstTick); clearInterval(interval); };
  }, [activeCall]);

  const activeCallId = activeCall?.callId ?? null;

  useEffect(() => {
    if (!activeCallId) return undefined;
    let cancelled = false;
    const refresh = async () => {
      const result = await listCallParticipantsAction(organizationId, activeCallId);
      if (!cancelled && result.ok) setRoster({ ...result.data, callId: activeCallId });
    };
    void refresh();
    const interval = setInterval(refresh, 3000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [organizationId, activeCallId]);

  // The call's own roster is what says the other person answered, and when. Told to the one
  // telephone session, so talk time starts there in every presentation and survives a change of one.
  const rosterCustomer = roster && roster.callId === activeCallId ? roster.participants.find((participant) => participant.party === 'customer' && participant.leftAt === null) : undefined;
  const customerAnswered = activeCall?.status === 'in_progress' && rosterCustomer?.status === 'in_progress';
  const customerJoinedAt = rosterCustomer?.joinedAt ?? null;
  useEffect(() => {
    if (customerAnswered) noteAnswered?.(customerJoinedAt ? Date.parse(customerJoinedAt) : null);
  }, [customerAnswered, customerJoinedAt, noteAnswered]);

  // What the expanded card adds is read when it is first opened for a call.
  const showDetails = expanded && !!activeCallId && !container && !popout?.inlineHost;
  useEffect(() => {
    if (!showDetails || !activeCallId) return undefined;
    let active = true;
    void callContactContext(organizationId, activeCallId).then((next) => { if (active) setContext(next); }).catch(() => undefined);
    void endedCallRecord(organizationId, activeCallId).then((record) => {
      // What is already being typed on this call stands, and so does an earlier call's note that is still not saved.
      if (active && record) setNote((held) => (held && (held.callId === activeCallId || held.text !== held.saved) ? held : { callId: activeCallId, text: record.note, saved: record.note }));
    }).catch(() => undefined);
    return () => { active = false; };
  }, [organizationId, activeCallId, showDetails]);

  const unsaved = !!note && note.text !== note.saved;
  const persistNote = useCallback(async (written: CallNote) => {
    setSavingNote(true);
    setNoteError(null);
    try {
      const result = await saveCallNote(organizationId, written);
      if (result.error) setNoteError(result.error);
      // Typing carries on while a note saves; only what was sent is counted as saved.
      else setNote((held) => (held?.callId === written.callId ? { ...held, text: held.text === written.text ? result.saved : held.text, saved: result.saved } : held));
    } catch {
      setNoteError('This note could not be saved. Try again.');
    } finally {
      setSavingNote(false);
    }
  }, [organizationId]);
  // Leaving the card with something typed saves it: the call ended, or the Dialer page or the window took over.
  const leftBehind = note && unsaved && !savingNote && !noteError && (note.callId !== activeCallId || !!container || !!popout?.inlineHost) ? note : null;
  useEffect(() => {
    if (!leftBehind) return undefined;
    const timer = setTimeout(() => void persistNote(leftBehind), 0);
    return () => clearTimeout(timer);
  }, [leftBehind, persistNote]);
  const noteEditor = (held: CallNote) => (
    <div className="flex flex-col gap-1">
      <FieldLabel htmlFor={noteId}>Notes</FieldLabel>
      <TextArea id={noteId} rows={3} value={held.text} onChange={(event) => { const text = event.target.value; setNoteError(null); setNote((current) => (current ? { ...current, text } : current)); }} />
      {noteError ? <ErrorText role="alert">{noteError}</ErrorText> : null}
    </div>
  );

  // The call is over and its note could not be saved: the card stays for the note alone, wherever the person is.
  if (placement === 'dock' && note && unsaved && noteError && !activeCall && !incoming) {
    return (
      <section data-slot="call-note" aria-label="Unsaved call note" style={{ '--call-card-right': `${right}px` } as CSSProperties} className="fixed inset-x-2 bottom-[calc(var(--mobile-nav-height,0px)+env(safe-area-inset-bottom)+0.5rem)] z-50 flex flex-col gap-3 rounded-xl border border-border bg-surface p-3 shadow-lg md:inset-x-auto md:right-(--call-card-right) md:bottom-4 md:w-88">
        <p className="font-medium">Your call note is not saved</p>
        {noteEditor(note)}
        <div className="flex gap-2">
          <Button size="small" disabled={savingNote} onClick={() => void persistNote(note)}>{savingNote ? 'Saving…' : 'Save note'}</Button>
          <Button size="small" tone="secondary" disabled={savingNote} onClick={() => { setNote(null); setNoteError(null); }}>Discard</Button>
        </div>
      </section>
    );
  }

  // One live presentation owns the call: the pop-out window when it is open, else the Dialer page when it is hosting, else the dock.
  if (placement === 'dock' && !container && popout?.inlineHost) return null;
  if (placement === 'console' && container) return null;

  if (incoming) {
    const caller = formatPhoneForDisplay(activeCall?.contactLabel ?? 'Unknown caller');
    return renderSurface(
      <section
        data-slot="live-call"
        data-phase="incoming"
        aria-label="Incoming call"
        style={surfaceStyle}
        className={cx(surfaceClass, 'flex flex-wrap items-center justify-between gap-3')}
      >
        <div role="alert" className="min-w-0">
          <p className="text-sm text-muted">Incoming call</p>
          <p className={cx('break-words font-semibold', roomy ? 'text-lg' : undefined)}>{caller}</p>
          {activeCall?.contact ? <p className="break-words text-sm text-muted">{[activeCall.contact.companyName, activeCall.contact.phone ? formatPhoneForDisplay(activeCall.contact.phone) : null].filter(Boolean).join(' · ')}</p> : null}
        </div>
        <div className={card ? 'grid w-full grid-cols-2 gap-2' : 'flex gap-2'}>
          <Button tone="primary" className={roomy ? 'h-11 px-5' : undefined} onClick={incoming.accept}><Phone aria-hidden /> Answer</Button>
          <Button tone="danger" className={roomy ? 'h-11 px-5' : undefined} onClick={incoming.reject}><PhoneOff aria-hidden /> Decline</Button>
        </div>
      </section>
    );
  }

  if (!activeCall) return null;

  const callId = activeCall.callId;
  // A roster read for an earlier call says nothing about this one.
  const known = roster && roster.callId === callId ? roster : null;
  const live = (known?.participants ?? []).filter((participant) => participant.leftAt === null);
  const customer = live.find((participant) => participant.party === 'customer');
  const target = live.find((participant) => participant.party === 'transfer_target');
  const staying = live.some(
    (participant) =>
      participant.party !== 'customer' && participant.status === 'in_progress' && participant.membershipId !== known?.ownMembershipId,
  );
  const transferring = target !== undefined && customer?.onHold === true;
  // Answered needs both ends: this telephone connected, and the roster showing the other person picked up.
  const answered = activeCall.status === 'in_progress' && customer?.status === 'in_progress';
  const phase: Phase = activeCall.status !== 'in_progress' ? 'ringing'
    : customer ? (!answered ? 'ringing' : customer.onHold ? 'on-hold' : 'connected')
    // Placed through the business's room and not yet read back: nobody is known to have answered.
    : callId && !known && activeCall.direction === 'outgoing' ? 'ringing'
    : 'connected';

  const run = async (key: string, action: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) => {
    setPending(key);
    setActionError(null);
    try {
      const result = await action();
      if (!result.ok) setActionError(result.error ?? 'That did not work.');
      else after?.();
    } finally {
      setPending(null);
    }
    if (callId) {
      const refreshed = await listCallParticipantsAction(organizationId, callId);
      if (refreshed.ok) setRoster({ ...refreshed.data, callId });
    }
  };

  const leaveOrEnd = () => {
    if (!callId || !staying) {
      hangUp();
      return;
    }
    void run('leave', () => leaveCallAction(organizationId, { callId }), hangUp);
  };

  const controlSize = roomy ? 'default' : 'small';
  const tile = roomy ? 'h-16 flex-col gap-1 text-xs [&_svg]:size-5' : 'h-14 flex-col gap-1 px-1 text-xs';
  const who = contactName ?? activeCall.contactLabel;
  const name = formatPhoneForDisplay(who ?? (activeCall.direction === 'incoming' ? 'Unknown caller' : 'Call'));
  const direction = activeCall.direction === 'outgoing' ? 'Outgoing' : 'Incoming';
  // Two clocks, never added together: how long it has rung, then how long they have talked.
  const answeredAt = activeCall.answeredAt ?? null;
  const talking = answeredAt !== null;
  const timeLabel = talking ? 'Talk time' : 'Ringing time';
  const duration = now === null ? '—' : elapsed(answeredAt ?? activeCall.startedAt, now);
  const fromLine = activeCall.fromNumber ? `from ${formatPhoneForDisplay(activeCall.fromNumber)}` : null;
  const pills = (
    <>
      <StatePill tone={PHASE[phase].tone}>{PHASE[phase].label}</StatePill>
      {status !== 'ready' ? <StatePill tone="danger">{PHONE_FAULT[status]}</StatePill> : null}
    </>
  );

  return renderSurface(
    <section
      data-slot="live-call"
      data-phase={phase}
      data-size={card ? size : undefined}
      aria-label="Live call"
      style={surfaceStyle}
      className={surfaceClass}
    >
      <div className={roomy ? 'flex flex-col gap-5' : 'flex flex-col gap-3'}>
        {roomy ? (
          // Who, where the call stands and its clock read as one line of identity, as the ended call does.
          <div className="flex min-w-0 items-center gap-4">
            <Avatar className="size-14 shrink-0"><AvatarFallback className="bg-secondary text-lg font-semibold text-muted">{initials(who)}</AvatarFallback></Avatar>
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <p className="min-w-0 truncate text-2xl font-semibold tracking-tight">{name}</p>
                {pills}
              </div>
              <p className="text-sm text-muted tabular-nums">
                <span className="font-medium text-foreground" aria-label={timeLabel} data-slot="call-clock" data-clock={talking ? 'talk' : 'ring'}>{duration}</span>
                <span aria-hidden> {talking ? 'talking' : 'ringing'}</span> · {direction}{fromLine ? ` · ${fromLine}` : ''}
              </p>
            </div>
          </div>
        ) : (
          <div className="flex min-w-0 items-start gap-2">
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium" title={name}>{name}</p>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted tabular-nums">
                <span aria-label={timeLabel} data-slot="call-clock" data-clock={talking ? 'talk' : 'ring'}>{duration}</span>
                {pills}
              </div>
              {!minimized ? <p className="text-sm text-muted">{direction}{fromLine ? ` · ${fromLine}` : ''}</p> : null}
            </div>
            {minimized ? (
              <div role="group" aria-label="Call controls" className="flex shrink-0 gap-1">
                <Button tone="secondary" size="small" onClick={toggleMute} aria-pressed={activeCall.muted} aria-label={activeCall.muted ? 'Unmute' : 'Mute'} title={activeCall.muted ? 'Unmute' : 'Mute'}>{activeCall.muted ? <MicOff aria-hidden /> : <Mic aria-hidden />}</Button>
                <Button tone="danger" size="small" disabled={pending === 'leave'} onClick={leaveOrEnd} aria-label={staying ? 'Leave call' : 'End call'} title={staying ? 'Leave call' : 'End call'}><PhoneOff aria-hidden /></Button>
              </div>
            ) : popout ? (
              <Button tone="ghost" size="small" data-dialer-popout-trigger aria-label="Pop out dialer" title="Pop out dialer" onClick={() => popout.open()}><ExternalLink aria-hidden /></Button>
            ) : null}
            {/* One button in both sizes, so focus stays on it when it is pressed. */}
            <Button key="size" tone="ghost" size="small" aria-label={minimized ? 'Show call controls' : 'Minimize call'} title={minimized ? 'Show call controls' : 'Minimize call'} onClick={() => { setPanel(null); setSize(minimized ? 'normal' : 'minimized'); }}>
              {minimized ? <ChevronUp aria-hidden /> : <Minus aria-hidden />}
            </Button>
          </div>
        )}

        {!minimized ? <div role="group" aria-label="Call controls" className={roomy ? 'grid grid-cols-3 gap-2 @min-[34rem]/calling:grid-cols-6' : 'grid grid-cols-3 gap-2'}>
          <Button tone="secondary" size={controlSize} className={tile} onClick={toggleMute} aria-pressed={activeCall.muted}>
            {activeCall.muted ? <MicOff aria-hidden /> : <Mic aria-hidden />} {activeCall.muted ? 'Unmute' : 'Mute'}
          </Button>

          {callId && customer ? (
            <Button
              tone="secondary"
              size={controlSize}
              className={tile}
              aria-pressed={customer.onHold}
              disabled={pending === 'hold' || !customer.connectable || !answered}
              onClick={() => run('hold', () => holdParticipantAction(organizationId, { callId, participantId: customer.id, hold: !customer.onHold }))}
            >
              {customer.onHold ? <Play aria-hidden /> : <Pause aria-hidden />} {customer.onHold ? 'Resume caller' : 'Hold caller'}
            </Button>
          ) : null}

          <Button tone="secondary" size={controlSize} className={tile} aria-pressed={panel === 'keypad'} onClick={() => setPanel(panel === 'keypad' ? null : 'keypad')}>
            <Grid3x3 aria-hidden /> Keypad
          </Button>
          {callId ? (
            <>
              <Button tone="secondary" size={controlSize} className={tile} aria-pressed={panel === 'add'} onClick={() => setPanel(panel === 'add' ? null : 'add')}>
                <UserPlus aria-hidden /> Add
              </Button>
              <Button tone="secondary" size={controlSize} className={tile} aria-pressed={panel === 'transfer'} disabled={!answered} onClick={() => setPanel(panel === 'transfer' ? null : 'transfer')}>
                <ArrowRightLeft aria-hidden /> Transfer
              </Button>
            </>
          ) : null}

          <Button tone="danger" size={controlSize} className={tile} disabled={pending === 'leave'} onClick={leaveOrEnd}>
            <PhoneOff aria-hidden /> {staying ? 'Leave call' : 'End call'}
          </Button>
        </div> : null}
      </div>

      {transferring && callId && !minimized ? (
        <div role="status" className={cx('flex flex-wrap items-center gap-2 text-sm', roomy ? 'mt-4' : 'mt-2')}>
          <span className="min-w-0 flex-1 text-muted">
            {target.status === 'in_progress' ? 'The person you are transferring to is on the line. The caller is on hold.' : 'Ringing the person you are transferring to. The caller is on hold.'}
          </span>
          <Button
            size="small"
            disabled={target.status !== 'in_progress' || pending === 'complete'}
            onClick={() => run('complete', () => completeTransferAction(organizationId, { callId }), hangUp)}
          >
            Complete handoff
          </Button>
          <Button tone="secondary" size="small" disabled={pending === 'cancel'} onClick={() => run('cancel', () => cancelTransferAction(organizationId, { callId }))}>
            Cancel transfer
          </Button>
        </div>
      ) : null}

      {panel === 'keypad' ? (
        <div role="group" aria-label="Keypad tones" className={roomy ? 'mt-4 grid w-full max-w-60 grid-cols-3 gap-1.5' : 'mt-3 grid w-48 grid-cols-3 gap-1'}>
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'].map((digit) => (
            <Button key={digit} type="button" tone="secondary" size={controlSize} className={roomy ? 'h-10 tabular-nums' : undefined} onClick={() => sendDigits(digit)}>
              {digit}
            </Button>
          ))}
        </div>
      ) : null}

      {callId && (panel === 'add' || (panel === 'transfer' && answered)) ? (
        <div className={cx('flex flex-wrap items-center gap-2', roomy ? 'mt-4' : 'mt-3')}>
          <PhoneInput
            value={number}
            onChange={(event) => setNumber(event.target.value)}
            type="tel"
            inputMode="tel"
            placeholder="+14165550142"
            aria-label={panel === 'add' ? 'Number to add to the call' : 'Number to transfer to'}
            className={roomy ? 'min-w-44 flex-1 @min-[34rem]/calling:max-w-64' : 'w-44'}
          />
          {panel === 'add' ? (
            <Button size="small" disabled={!canonicalNumber || pending === 'add'} onClick={() => run('add', () => addParticipantAction(organizationId, { callId, toNumber: canonicalNumber! }), () => setNumber(''))}>
              Add to call
            </Button>
          ) : (
            <>
              <Button size="small" disabled={!canonicalNumber || pending === 'warm'} onClick={() => run('warm', () => warmTransferAction(organizationId, { callId, toNumber: canonicalNumber! }), () => setNumber(''))}>
                Warm transfer
              </Button>
              <Button
                size="small"
                tone="secondary"
                disabled={!canonicalNumber || pending === 'cold'}
                onClick={() => run('cold', () => coldTransferAction(organizationId, { callId, toNumber: canonicalNumber! }), hangUp)}
              >
                {pending === 'cold' ? 'Waiting for an answer…' : 'Hand off now'}
              </Button>
            </>
          )}
          {number && !canonicalNumber ? <ErrorText role="alert">{PHONE_INPUT_ERROR}</ErrorText> : null}
        </div>
      ) : null}

      {live.length > 0 && !minimized ? (
        <ul className={cx('flex flex-wrap gap-2 text-sm', roomy ? 'mt-4' : 'mt-2')} aria-label="Who is on this call">
          {live.map((participant) => (
            <li key={participant.id} className="flex items-center gap-2 rounded border border-border px-2 py-1">
              <span>{participant.membershipId !== null && participant.membershipId === known?.ownMembershipId ? 'You' : PARTY_LABEL[participant.party]}</span>
              <span className="text-muted">{legState(participant)}</span>
              {callId && (participant.party === 'transfer_target' || participant.party === 'supervisor') ? (
                <Button
                  tone="text"
                  size="tiny"
                  disabled={pending === `remove-${participant.id}`}
                  onClick={() => run(`remove-${participant.id}`, () => removeParticipantAction(organizationId, { callId, participantId: participant.id }))}
                >
                  <UserX aria-hidden /> Remove
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {error || actionError ? <ErrorText role="alert" className="mt-2">{error ?? actionError}</ErrorText> : null}
      {!container && popout?.error && placement === 'dock' ? <ErrorText className="mt-2">{popout.error}</ErrorText> : null}

      {card && !minimized ? (
        <div className="mt-3 flex flex-col gap-3 border-t border-border pt-2">
          <Button tone="ghost" size="small" className="-ml-2 w-fit" aria-expanded={expanded} onClick={() => setSize(expanded ? 'normal' : 'expanded')}>
            {expanded ? <ChevronDown aria-hidden /> : <ChevronUp aria-hidden />} Contact and notes
          </Button>
          {expanded ? (
            <>
              <CallContactDetails organizationId={organizationId} contact={context && context.callId === callId ? context.contact : activeCall.contact ?? null} context={context && context.callId === callId ? context : null} />
              {note && note.callId === callId ? (
                <>
                  {noteEditor(note)}
                  <Button size="small" className="w-fit" disabled={savingNote || !unsaved} onClick={() => void persistNote(note)}>{savingNote ? 'Saving…' : unsaved ? 'Save note' : 'Note saved'}</Button>
                </>
              ) : !callId ? <Hint>Add notes from call history when this call ends.</Hint> : null}
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
