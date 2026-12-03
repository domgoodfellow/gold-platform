'use client';

import { useActionState, useEffect, useId } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { ConfirmSubmit } from '@/components/controls/confirm-submit';
import { ErrorText } from '@/components/controls/inputs';
import {
  makeProviderAccountDefaultAction,
  setProviderAccountStatusAction,
  verifyProviderAccountAction,
} from '@/app/organizations/[organizationId]/administration/providers/[providerKey]/actions';
import type { AccountCommandState } from '@/app/organizations/[organizationId]/administration/providers/[providerKey]/action-states';

const INITIAL: AccountCommandState = { error: null, done: false };

/** One account-scoped command: a hidden id, a button, the refusal in words, a toast on success. */
function useCommand(action: typeof verifyProviderAccountAction, success: string) {
  const [state, run, pending] = useActionState(action, INITIAL);
  useEffect(() => {
    if (state.done) toast.success(success);
  }, [state, success]);
  return { state, run, pending };
}

export function VerifyProviderAccountButton({ accountId, requestId }: { accountId: string; requestId: string }) {
  const { state, run, pending } = useCommand(verifyProviderAccountAction, 'Credential verified.');
  return (
    <form action={run} className="flex flex-col gap-1">
      <input type="hidden" name="accountId" value={accountId} />
      <input type="hidden" name="requestId" value={requestId} />
      <Button type="submit" tone="secondary" size="small" className="w-fit" disabled={pending}>
        {pending ? 'Verifying…' : 'Verify connection'}
      </Button>
      <ErrorText>{state.error}</ErrorText>
    </form>
  );
}

export function MakeProviderAccountDefaultButton({ accountId }: { accountId: string }) {
  const { state, run, pending } = useCommand(makeProviderAccountDefaultAction, 'Default account changed.');
  return (
    <form action={run} className="flex flex-col gap-1">
      <input type="hidden" name="accountId" value={accountId} />
      <Button type="submit" tone="secondary" size="small" className="w-fit" disabled={pending}>
        Make default
      </Button>
      <ErrorText>{state.error}</ErrorText>
    </form>
  );
}

/** Shared confirmation and command path for every platform provider account. */
export function ProviderAccountStatusControl({ accountId, status }: { accountId: string; status: 'active' | 'disabled' }) {
  const formId = useId();
  const { state, run, pending } = useCommand(setProviderAccountStatusAction,
    status === 'active' ? 'Account disabled.' : 'Account enabled.');
  return (
    <div className="flex flex-col gap-2">
      <form id={formId} action={run}>
        <input type="hidden" name="accountId" value={accountId} />
        <input type="hidden" name="status" value={status === 'active' ? 'disabled' : 'active'} />
        {status === 'disabled' ? <Button type="submit" tone="secondary" size="small" disabled={pending}>Enable account</Button> : null}
      </form>
      {status === 'active' ? <ConfirmSubmit formId={formId} label="Disable account" confirmLabel="Disable account"
        description="Disabling prevents new operations through this account. Existing resources and AI assignments are retained."
        pending={pending} className="w-fit" /> : null}
      <ErrorText role="alert">{state.error}</ErrorText>
    </div>
  );
}
