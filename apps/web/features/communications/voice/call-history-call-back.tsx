'use client';

import { useState, useTransition } from 'react';
import { Phone } from 'lucide-react';
import { Button } from '@/components/controls/button';
import { ErrorText } from '@/components/controls/inputs';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatPhoneForDisplay } from '@/lib/display/phone';
import { callListEntryName } from '@/lib/domain/tasks/call-list-views';
import type { DialerQueueEntry } from '@/lib/application/communications/dialer-queue';
import { callBackChoicesAction } from './call-list-actions';
import { useDialerReturn } from './dialer-return-context';

/**
 * Call back on a call history row in the Dialer. It prepares the return call in the calling
 * workspace and never places it. The call's own open callback is prepared as that entry, so the
 * call is recorded as an attempt at it. When the number has other open call list entries and none
 * is this call's own, the member chooses one, or the number alone; nothing is attributed by
 * guessing. The number is the call's own return number, read on the server, so a withheld caller
 * has none. Outside the Dialer it draws nothing.
 */
export function CallHistoryCallBack({ organizationId, callId }: { organizationId: string; callId: string }) {
  const dialer = useDialerReturn();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [choice, setChoice] = useState<{ number: string; entries: DialerQueueEntry[] } | null>(null);
  if (!dialer) return null;

  const open = () => start(async () => {
    setError(null);
    const result = await callBackChoicesAction(organizationId, callId)
      .catch(() => ({ error: 'The call back could not be prepared. Try again.', number: null, own: null, others: [] }));
    if (result.error || !result.number) { setError(result.error ?? 'There is no number to call back.'); return; }
    if (result.own) { dialer.callBack({ entry: result.own }); return; }
    if (!result.others.length) { dialer.callBack({ number: result.number }); return; }
    setChoice({ number: result.number, entries: result.others });
  });
  const pick = (target: { entry: DialerQueueEntry } | { number: string }) => {
    setChoice(null);
    dialer.callBack(target);
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <Button type="button" tone="secondary" size="small" disabled={pending || dialer.live} onClick={open}>
        <Phone aria-hidden /> Call back
      </Button>
      {error ? <ErrorText role="alert">{error}</ErrorText> : null}
      <Dialog open={choice !== null} onOpenChange={(isOpen) => { if (!isOpen) setChoice(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Call back {choice ? formatPhoneForDisplay(choice.number) : ''}</DialogTitle>
            <DialogDescription>{choice && choice.entries.length > 1 ? 'This number is on the call list more than once.' : 'This number is on the call list.'}</DialogDescription>
          </DialogHeader>
          <ul aria-label="Call list entries for this number" className="divide-y divide-border">
            {choice?.entries.map((entry) => (
              <li key={entry.task.id} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{callListEntryName(entry)}</span>
                  <span className="block truncate text-xs text-muted">{entry.origin ? 'Callback · ' : ''}{entry.task.title}</span>
                </span>
                <Button type="button" tone="secondary" size="small" onClick={() => pick({ entry })}>Prepare</Button>
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button type="button" tone="text" onClick={() => setChoice(null)}>Cancel</Button>
            <Button type="button" tone="secondary" onClick={() => choice && pick({ number: choice.number })}>Call without an entry</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
