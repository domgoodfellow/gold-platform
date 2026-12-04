'use client';

import { useActionState, useCallback, useEffect, useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { CheckboxField } from '@/components/controls/checkbox-field';
import { ConfirmSubmit } from '@/components/controls/confirm-submit';
import { ErrorText, FieldLabel, Hint, TextInput } from '@/components/controls/inputs';
import { SelectField } from '@/components/controls/select-field';
import { GuardedDialog, useGuardedDialogDirty } from '@/components/panels/guarded-dialog';
import { DialogBody, StepHeader } from '@/components/panels/dialog-layout';
import {
  changeCheckAction,
  delegateCheckAction,
  revokeCheckAction,
  runCheckNowAction,
} from '@/app/organizations/[organizationId]/administration/providers/check-actions';
import { CHECK_COMMAND_INITIAL, type CheckCommandState } from '@/app/organizations/[organizationId]/administration/providers/action-states';
import { CHECK_INTERVALS, type ProviderCheckDelegation } from '@/lib/domain/providers/check-delegations';
import { everyLabel } from './labels';

const INTERVAL_OPTIONS = CHECK_INTERVALS.map((minutes) => ({ value: String(minutes), label: everyLabel(minutes) }));

/**
 * A command's refusal stays beside its control; success is a toast and then fresh page data.
 * `onDone` must be stable (`useCallback`), or each re-render would repeat the toast.
 */
function useCheckCommand(action: (state: CheckCommandState, form: FormData) => Promise<CheckCommandState>, onDone?: () => void) {
  const router = useRouter();
  const [state, run, pending] = useActionState(action, CHECK_COMMAND_INITIAL);
  useEffect(() => {
    if (!state.done) return;
    toast.success(state.done);
    onDone?.();
    router.refresh();
  }, [state, router, onDone]);
  return { state, run, pending };
}

export function ScheduledCheckSetup({ accountId, accountLabel, canReconcile }: { accountId: string; accountLabel: string; canReconcile: boolean }) {
  const [open, setOpen] = useState(false);
  const saved = useCallback(() => setOpen(false), []);
  return <>
    <Button size="small" type="button" onClick={() => setOpen(true)}>Set up</Button>
    <GuardedDialog open={open} onOpenChange={setOpen}>
      <StepHeader title="Schedule account check" />
      <DialogBody>
        <SetupForm accountId={accountId} accountLabel={accountLabel} canReconcile={canReconcile} onSaved={saved} />
      </DialogBody>
    </GuardedDialog>
  </>;
}

function SetupForm({ accountId, accountLabel, canReconcile, onSaved }: { accountId: string; accountLabel: string; canReconcile: boolean; onSaved: () => void }) {
  const { state, run, pending } = useCheckCommand(delegateCheckAction, onSaved);
  const [dirty, setDirty] = useState(false);
  useGuardedDialogDirty(dirty);
  const id = useId();
  return <form action={run} onChange={() => setDirty(true)} className="flex flex-col gap-4">
    <input type="hidden" name="accountId" value={accountId} />
    <div className="flex flex-col gap-1">
      <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
      <TextInput id={`${id}-name`} name="name" required maxLength={120} defaultValue={`${accountLabel} check`} />
    </div>
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">Checks</legend>
      <CheckboxField id={`${id}-verify`} name="operations" value="verify" label="Verify connection" defaultChecked />
      {canReconcile ? <CheckboxField id={`${id}-reconcile`} name="operations" value="reconcile" label="Reconcile organizations" defaultChecked /> : null}
    </fieldset>
    <div className="flex flex-col gap-1">
      <FieldLabel htmlFor={`${id}-interval`}>Runs</FieldLabel>
      <SelectField id={`${id}-interval`} name="intervalMinutes" defaultValue="60" options={INTERVAL_OPTIONS} />
    </div>
    <Hint>Runs on your authority and stops if you lose it.</Hint>
    <ErrorText role="alert">{state.error}</ErrorText>
    <Button type="submit" className="w-fit" disabled={pending}>{pending ? 'Saving…' : 'Schedule check'}</Button>
  </form>;
}

export function ScheduledCheckRunNow({ accountId, operations }: { accountId: string; operations: string[] }) {
  const { state, run, pending } = useCheckCommand(runCheckNowAction);
  return <form action={run} className="flex flex-col items-end gap-1">
    <input type="hidden" name="accountId" value={accountId} />
    {operations.map((operation) => <input key={operation} type="hidden" name="operations" value={operation} />)}
    <Button type="submit" tone="secondary" size="small" disabled={pending}>{pending ? 'Running…' : 'Run now'}</Button>
    <ErrorText role="alert">{state.error}</ErrorText>
  </form>;
}

export function ScheduledCheckManage({ delegation, accountLabel }: { delegation: ProviderCheckDelegation; accountLabel: string }) {
  const toggle = useCheckCommand(changeCheckAction);
  const revoke = useCheckCommand(revokeCheckAction);
  const [editing, setEditing] = useState(false);
  const saved = useCallback(() => setEditing(false), []);
  const id = useId().replace(/:/g, '');
  const revokeForm = `revoke-${id}`;
  return <div className="flex flex-col gap-2">
    <div className="flex flex-wrap items-start gap-2">
      <form action={toggle.run}>
        <input type="hidden" name="delegationId" value={delegation.id} />
        <input type="hidden" name="enabled" value={delegation.enabled ? 'false' : 'true'} />
        <Button type="submit" tone="secondary" size="small" disabled={toggle.pending}>
          {delegation.enabled ? (toggle.pending ? 'Pausing…' : 'Pause') : (toggle.pending ? 'Resuming…' : 'Resume')}
        </Button>
      </form>
      <Button type="button" tone="secondary" size="small" onClick={() => setEditing(true)}>Change</Button>
      <form id={revokeForm} action={revoke.run}><input type="hidden" name="delegationId" value={delegation.id} /></form>
      <ConfirmSubmit formId={revokeForm} label="Revoke" confirmLabel="Revoke scheduled check" pending={revoke.pending}
        description={`Scheduled checks stop for ${accountLabel}. Results already recorded are kept.`} />
    </div>
    <ErrorText role="alert">{toggle.state.error ?? revoke.state.error}</ErrorText>
    <GuardedDialog open={editing} onOpenChange={setEditing}>
      <StepHeader title="Change scheduled check" />
      <DialogBody><ChangeForm delegation={delegation} onSaved={saved} /></DialogBody>
    </GuardedDialog>
  </div>;
}

function ChangeForm({ delegation, onSaved }: { delegation: ProviderCheckDelegation; onSaved: () => void }) {
  const { state, run, pending } = useCheckCommand(changeCheckAction, onSaved);
  const [dirty, setDirty] = useState(false);
  useGuardedDialogDirty(dirty);
  const id = useId();
  return <form action={run} onChange={() => setDirty(true)} className="flex flex-col gap-4">
    <input type="hidden" name="delegationId" value={delegation.id} />
    <div className="flex flex-col gap-1">
      <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
      <TextInput id={`${id}-name`} name="name" required maxLength={120} defaultValue={delegation.name} />
    </div>
    <div className="flex flex-col gap-1">
      <FieldLabel htmlFor={`${id}-interval`}>Runs</FieldLabel>
      <SelectField id={`${id}-interval`} name="intervalMinutes" defaultValue={String(delegation.intervalMinutes)}
        options={INTERVAL_OPTIONS.some((option) => option.value === String(delegation.intervalMinutes)) ? INTERVAL_OPTIONS
          : [...INTERVAL_OPTIONS, { value: String(delegation.intervalMinutes), label: everyLabel(delegation.intervalMinutes) }]} />
    </div>
    <ErrorText role="alert">{state.error}</ErrorText>
    <Button type="submit" className="w-fit" disabled={pending}>{pending ? 'Saving…' : 'Save'}</Button>
  </form>;
}
