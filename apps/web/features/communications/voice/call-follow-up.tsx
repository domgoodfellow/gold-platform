'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { FormError, FormField } from '@/components/controls/form';
import { TextInput } from '@/components/controls/inputs';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { completeCallTaskAction, removeFromCallListAction } from './call-list-actions';
import { dismissCallFollowUpAction } from './actions';
import { ScheduleCallback } from './schedule-callback';

/**
 * What can be done about one call's follow-up on its record: schedule or change its callback,
 * complete it (a call reached the person; never implied by a call ending), cancel it with a reason,
 * or say a missed call needs no further action. Each is offered only when the member may do it;
 * the server checks again. None of them changes the call's own status.
 */
export function CallFollowUpActions({ organizationId, callId, callbackId, mayManage, mayCancel, mayDismiss }: {
  organizationId: string;
  callId: string;
  /** This call's open callback, when it has one. */
  callbackId: string | null;
  mayManage: boolean;
  mayCancel: boolean;
  mayDismiss: boolean;
}) {
  const router = useRouter();
  const id = useId();
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const run = (action: () => Promise<{ error: string | null }>, done: string, after?: () => void) => startTransition(async () => {
    setError(null);
    const result = await action().catch(() => ({ error: 'That could not be saved.' }));
    if (result.error) { setError(result.error); if (!cancelling) toast.error(result.error); return; }
    after?.();
    toast.success(done);
    router.refresh();
  });

  return <div className="flex flex-wrap items-center gap-2">
    {mayManage ? <ScheduleCallback organizationId={organizationId} callId={callId} size="small" label={callbackId ? 'Change callback' : 'Schedule callback'} onScheduled={() => router.refresh()} /> : null}
    {mayManage && callbackId ? <Button type="button" tone="secondary" size="small" disabled={pending} onClick={() => run(() => completeCallTaskAction(organizationId, callbackId), 'Callback completed.')}>Complete callback</Button> : null}
    {mayCancel && callbackId ? <Button type="button" tone="secondary" size="small" disabled={pending} onClick={() => { setReason(''); setError(null); setCancelling(true); }}>Cancel callback</Button> : null}
    {mayDismiss && !callbackId ? <Button type="button" tone="secondary" size="small" disabled={pending} onClick={() => run(() => dismissCallFollowUpAction(organizationId, callId), 'Marked as needing no further action.')}>No further action</Button> : null}
    {callbackId ? (
      <Dialog open={cancelling} onOpenChange={open => { if (!pending) setCancelling(open); }}>
        <DialogContent role="alertdialog" showCloseButton={false}>
          <form className="contents" onSubmit={event => { event.preventDefault(); if (reason.trim()) run(() => removeFromCallListAction(organizationId, callbackId, reason), 'Callback cancelled.', () => setCancelling(false)); }}>
            <DialogHeader>
              <DialogTitle>Cancel this callback?</DialogTitle>
              <DialogDescription>The call, its history and any calls already made are kept.</DialogDescription>
            </DialogHeader>
            <FormField id={`${id}-reason`} label="Reason">{props => <TextInput {...props} required maxLength={200} value={reason} onChange={event => setReason(event.target.value)} />}</FormField>
            <FormError>{error}</FormError>
            <DialogFooter>
              <Button type="button" tone="secondary" size="small" disabled={pending} onClick={() => setCancelling(false)}>Keep callback</Button>
              <Button type="submit" tone="danger" size="small" disabled={pending || !reason.trim()}>{pending ? 'Cancelling…' : 'Cancel callback'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    ) : null}
  </div>;
}
