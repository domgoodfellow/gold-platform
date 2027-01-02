'use client';

import { useId } from 'react';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/controls/button';
import { cx } from '@/components/class-names';
import { useTelephoneDevice } from './telephone-device';

/**
 * Whether this browser rings for incoming calls: one switch, the member's own choice for this
 * browser, kept between visits. It has nothing to do with placing calls, which works either way.
 * Turning it off during a call applies to the next incoming call; the current one carries on.
 * The Dialer and the pop-out window both draw it, so the two never word one state two ways.
 */
export function RingThisBrowser({ className }: { className?: string }) {
  const id = useId();
  const { ringHere, ringState, setRingHere } = useTelephoneDevice();
  return (
    <div className={cx('flex items-center gap-2 text-sm', className)}>
      <Switch id={id} checked={ringHere} onCheckedChange={setRingHere} aria-describedby={ringState === 'starting' ? `${id}-state` : undefined} />
      <label htmlFor={id} className="cursor-pointer select-none @max-[40rem]/dialer:py-3">Ring this browser for incoming calls</label>
      {ringState === 'starting' ? <span id={`${id}-state`} role="status" className="text-muted">Connecting…</span> : null}
    </div>
  );
}

/**
 * This browser's telephone, stated only when there is something to say: it is connecting after Call
 * was pressed, or it failed with something the member can act on (a blocked microphone, a lost
 * connection). An idle telephone says nothing; it connects when a call needs it.
 */
export function BrowserPhoneStatus({ className }: { className?: string }) {
  const { status, error, ringState, setRingHere, ringHere } = useTelephoneDevice();
  if (error && (status === 'error' || ringState === 'error')) {
    return (
      <div role="alert" className={cx('flex flex-wrap items-center gap-x-3 gap-y-1 text-sm', className)}>
        <p className="min-w-0 flex-1 text-danger">{error}</p>
        {ringState === 'error' && ringHere ? <Button type="button" tone="secondary" size="small" onClick={() => setRingHere(true)}>Try again</Button> : null}
      </div>
    );
  }
  if (status === 'connecting') return <p role="status" className={cx('text-sm text-muted', className)}>Connecting…</p>;
  return null;
}
