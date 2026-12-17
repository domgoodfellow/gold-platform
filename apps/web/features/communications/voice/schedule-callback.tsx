'use client';

import { useEffect, useId, useState, useTransition } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { FormError, FormField } from '@/components/controls/form';
import { Hint, TextInput } from '@/components/controls/inputs';
import { SelectField } from '@/components/controls/select-field';
import { DialogBody, DialogFooterBar, StepHeader } from '@/components/panels/dialog-layout';
import { GuardedDialog, useGuardedDialogClose, useGuardedDialogDirty } from '@/components/panels/guarded-dialog';
import { formatPhoneForDisplay } from '@/lib/display/phone';
import { UNKNOWN_CALLER } from '@/lib/domain/tasks/call-list-views';
import { formatCallTime } from './format';
import type { CallbackContext } from '@/lib/domain/tasks/call-list';
import {
  callbackContextAction, reassignCallTaskAction, rescheduleCallTaskAction, scheduleCallbackAction, type CallbackFormContext,
} from './call-list-actions';

type Loaded = { context: CallbackContext; options: NonNullable<CallbackFormContext['options']>; notice?: string };
type Shortcut = 'in15' | 'in60' | 'tomorrow' | 'custom';
const SHORTCUTS: { key: Shortcut; label: string; minutes?: number }[] = [
  { key: 'in15', label: 'In 15 minutes', minutes: 15 },
  { key: 'in60', label: 'In 1 hour', minutes: 60 },
  { key: 'tomorrow', label: 'Tomorrow', minutes: 24 * 60 },
  { key: 'custom', label: 'Custom' },
];

/** A wall time `minutes` later, as `YYYY-MM-DDTHH:mm`. Wall-clock arithmetic: the server checks the result exists in the zone. */
export function laterWallTime(wall: string, minutes: number): string {
  // Checked first: a lenient date parser reads almost anything as some date.
  const naive = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(wall) ? Date.parse(`${wall}:00Z`) : Number.NaN;
  return Number.isFinite(naive) ? new Date(naive + minutes * 60_000).toISOString().slice(0, 16) : wall;
}

/** An instant as the business's wall time, `YYYY-MM-DDTHH:mm`. */
function wallTime(instant: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(instant));
  const part = (key: string) => parts.find(item => item.type === key)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}`;
}

/**
 * Schedule a callback for one call: the one way a callback is made, from the Dialer after a call,
 * the call's own record and call history. It opens on what already exists, read from the server:
 * this call's own callback (then it is edited, never scheduled twice), a closed one (scheduling
 * another is said in so many words), or the contact's call list entry (shown, then moved only when
 * chosen). The number it will ring is the call's own and is never typed here.
 */
export function ScheduleCallback({ organizationId, callId, label = 'Schedule callback', size, onScheduled }: {
  organizationId: string;
  callId: string;
  label?: string;
  size?: 'small';
  /** Told after a callback was scheduled or changed, so the caller reads its lists again. */
  onScheduled?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <Button type="button" tone="secondary" size={size} onClick={() => setOpen(true)}>{label}</Button>
    <GuardedDialog open={open} onOpenChange={setOpen} discardDescription="No callback has been scheduled.">
      {open ? <ScheduleCallbackForm organizationId={organizationId} callId={callId} onDone={() => { setOpen(false); onScheduled?.(); }} /> : null}
    </GuardedDialog>
  </>;
}

function ScheduleCallbackForm({ organizationId, callId, onDone }: { organizationId: string; callId: string; onDone: () => void }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void callbackContextAction(organizationId, callId)
      .then(result => {
        if (!active) return;
        if (result.context && result.options) setLoaded({ context: result.context, options: result.options });
        else setError(result.error ?? 'The call could not be read.');
      })
      .catch(() => { if (active) setError('The call could not be read. Close and try again.'); });
    return () => { active = false; };
  }, [organizationId, callId]);
  const close = useGuardedDialogClose();
  if (!loaded) {
    return <>
      <StepHeader title="Schedule callback" />
      <DialogBody>{error ? <FormError>{error}</FormError> : <p role="status" className="text-sm text-muted">Loading the call…</p>}</DialogBody>
      <DialogFooterBar><Button type="button" tone="secondary" onClick={close}>Cancel</Button></DialogFooterBar>
    </>;
  }
  // Keyed by the callback it opened on, so a callback someone else scheduled meanwhile opens fresh.
  return <CallbackFields key={loaded.context.callback?.id ?? 'new'} organizationId={organizationId} loaded={loaded} onReplace={setLoaded} onDone={onDone} />;
}

function CallbackFields({ organizationId, loaded, onReplace, onDone }: {
  organizationId: string; loaded: Loaded; onReplace: (next: Loaded) => void; onDone: () => void;
}) {
  const id = useId();
  const close = useGuardedDialogClose();
  const { context, options } = loaded;
  const zone = options.timezone;
  const open = context.callback?.status === 'open' ? context.callback : null;
  const closed = context.callback && context.callback.status !== 'open' ? context.callback : null;
  const initialDue = open ? wallTime(open.dueAt, zone) : laterWallTime(options.dueAt, 60);
  const [date, setDate] = useState(initialDue.slice(0, 10));
  const [time, setTime] = useState(initialDue.slice(11, 16));
  const [shortcut, setShortcut] = useState<Shortcut | null>(open ? null : 'in60');
  const [owner, setOwner] = useState(open?.ownerMembershipId ?? '');
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  // The contact's ordinary entry: moved only when the person chooses to.
  const [use, setUse] = useState<'move' | 'separate' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(loaded.notice ?? null);
  const [pending, startTransition] = useTransition();

  const moving = !open && context.entry && use === 'move';
  const dirty = open ? `${date}T${time}` !== initialDue || owner !== (open.ownerMembershipId ?? '') : !!reason.trim() || !!notes.trim() || use !== null || shortcut !== 'in60';
  useGuardedDialogDirty(dirty && !pending);

  const when = (instant: string) => formatCallTime(instant, zone);
  // Date and Time are both read with the business's timezone beneath them.
  const described = (own: string | undefined) => [own, `${id}-zone`].filter(Boolean).join(' ');
  const caller = context.contact?.name ?? UNKNOWN_CALLER;
  const number = context.externalNumber ? formatPhoneForDisplay(context.externalNumber) : 'Withheld number';
  const due = `${date}T${time}`;
  const pick = (key: Shortcut) => {
    setShortcut(key);
    const minutes = SHORTCUTS.find(item => item.key === key)?.minutes;
    if (minutes === undefined) return;
    const next = laterWallTime(options.dueAt, minutes);
    setDate(next.slice(0, 10));
    setTime(next.slice(11, 16));
  };
  const ownerName = (memberId: string | null | undefined) => (memberId ? options.members.find(member => member.id === memberId)?.name ?? 'Member' : 'Unassigned');
  const needsChoice = !open && !!context.entry && use === null;
  const ready = !!date && !!time && !needsChoice && (open ? dirty : moving || !!reason.trim());

  const submit = () => startTransition(async () => {
    setError(null);
    setNotice(null);
    if (open) {
      // Editing this call's callback goes through the call list's own commands: the same task, changed.
      if (due !== initialDue) {
        const moved = await rescheduleCallTaskAction(organizationId, open.id, due);
        if (moved.error) { setError(moved.error); return; }
      }
      if (owner !== (open.ownerMembershipId ?? '')) {
        const given = await reassignCallTaskAction(organizationId, open.id, owner);
        if (given.error) { setError(given.error); return; }
      }
      toast.success(`Callback for ${caller} saved.`);
      onDone();
      return;
    }
    const result = await scheduleCallbackAction(organizationId, context.callId, {
      dueAt: due, reason: moving ? undefined : reason, ownerMembershipId: owner || undefined, notes,
      moveTaskId: moving ? context.entry?.id : undefined, afterClosed: !!closed,
    }).catch(() => ({ error: 'The callback could not be scheduled.' } as { error: string; result?: undefined; context?: undefined; dueAt?: undefined }));
    if (result.error) { setError(result.error); return; }
    if (result.result === 'existing' && result.context) {
      // Someone else scheduled this call's callback first: show theirs rather than overwrite it.
      const theirs = result.context.callback;
      onReplace({ ...loaded, context: result.context,
        notice: theirs ? `A callback was already scheduled for ${when(theirs.dueAt)}${theirs.ownerName ? `, assigned to ${theirs.ownerName}` : ''}.` : 'A callback was already scheduled.' });
      return;
    }
    toast.success(`Callback scheduled for ${when(result.dueAt ?? new Date().toISOString())}.`);
    onDone();
  });

  return <form className="contents" onSubmit={event => { event.preventDefault(); if (ready && !pending) submit(); }}>
    <StepHeader title={open ? 'Callback' : 'Schedule callback'} description={
      <span className="flex flex-col">
        <span className="font-medium text-text">{caller}</span>
        <span className="tabular-nums">{number} · {context.direction === 'inbound' ? 'Called' : 'Rang'} {when(context.startedAt)}</span>
      </span>
    } />
    <DialogBody>
      <div className="flex flex-col gap-4">
        {notice ? <p role="status" className="text-sm">{notice}</p> : null}
        {open ? (
          <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted">Reason</dt><dd className="font-medium">{open.title}</dd>
            <dt className="text-muted">Due</dt><dd className="tabular-nums">{when(open.dueAt)}</dd>
            <dt className="text-muted">Assigned to</dt><dd>{open.ownerName ?? 'Unassigned'}</dd>
          </dl>
        ) : closed ? (
          <p className="text-sm">{closed.status === 'completed'
            ? `This call’s callback was completed${closed.completedAt ? ` ${when(closed.completedAt)}` : ''}.`
            : `This call’s callback was cancelled${closed.cancelReason ? `: ${closed.cancelReason}` : '.'}`}</p>
        ) : null}
        {!context.returnNumber ? <Hint>No number to call back.</Hint> : null}

        {!open && context.entry ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">{caller} is already on the call list</legend>
            <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted">Reason</dt><dd>{context.entry.title}</dd>
              <dt className="text-muted">Due</dt><dd className="tabular-nums">{when(context.entry.dueAt)}</dd>
              <dt className="text-muted">Assigned to</dt><dd>{context.entry.ownerName ?? 'Unassigned'}</dd>
            </dl>
            <label className="flex items-center gap-2 text-sm"><input type="radio" name={`${id}-use`} checked={use === 'move'} onChange={() => setUse('move')} /> Move that call to this time as the callback</label>
            <label className="flex items-center gap-2 text-sm"><input type="radio" name={`${id}-use`} checked={use === 'separate'} onChange={() => setUse('separate')} /> Schedule a separate callback</label>
          </fieldset>
        ) : null}

        <div role="group" aria-label="When" className="flex flex-wrap gap-2">
          {SHORTCUTS.map(item => (
            <Button key={item.key} type="button" size="small" tone={shortcut === item.key ? 'primary' : 'secondary'} aria-pressed={shortcut === item.key} onClick={() => pick(item.key)}>{item.label}</Button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField id={`${id}-date`} label="Date">{props => <TextInput {...props} aria-describedby={described(props['aria-describedby'])} type="date" required value={date} onChange={event => { setShortcut('custom'); setDate(event.target.value); }} />}</FormField>
          <FormField id={`${id}-time`} label="Time">{props => <TextInput {...props} aria-describedby={described(props['aria-describedby'])} type="time" required value={time} onChange={event => { setShortcut('custom'); setTime(event.target.value); }} />}</FormField>
          <Hint id={`${id}-zone`} className="sm:col-span-2 -mt-1">{zone}</Hint>
        </div>
        <FormField id={`${id}-owner`} label="Assigned to">{props => (
          <SelectField {...props} value={owner} onValueChange={setOwner} options={[{ value: '', label: 'Unassigned' }, ...options.members.map(member => ({ value: member.id, label: member.name }))]} />
        )}</FormField>
        {!open && !moving ? <>
          <FormField id={`${id}-reason`} label="Reason for callback">{props => <TextInput {...props} required maxLength={200} value={reason} onChange={event => setReason(event.target.value)} />}</FormField>
          <FormField id={`${id}-notes`} label="Notes" optional>{props => <TextInput {...props} maxLength={2000} value={notes} onChange={event => setNotes(event.target.value)} />}</FormField>
        </> : null}
        {moving ? <p className="text-sm text-muted">Keeps its reason; assigned to {ownerName(owner || context.entry?.ownerMembershipId)}.</p> : null}
        <FormError>{error}</FormError>
      </div>
    </DialogBody>
    <DialogFooterBar>
      <Button type="submit" disabled={!ready || pending}>{pending ? 'Saving…' : open ? 'Save changes' : 'Schedule callback'}</Button>
      <Button type="button" tone="secondary" disabled={pending} onClick={close}>Cancel</Button>
    </DialogFooterBar>
  </form>;
}
