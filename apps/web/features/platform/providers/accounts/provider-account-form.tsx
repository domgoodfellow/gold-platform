'use client';

import { useActionState, useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { useGuardedDialogDirty } from '@/components/panels/guarded-dialog';
import { Button } from '@/components/controls/button';
import { ErrorText, FieldLabel, Hint, TextInput } from '@/components/controls/inputs';
import type { AccountFormState } from '@/app/organizations/[organizationId]/administration/providers/[providerKey]/action-states';
import { saveProviderAccountAction } from '@/app/organizations/[organizationId]/administration/providers/[providerKey]/actions';

const INITIAL: AccountFormState = { error: null, saved: false };

/**
 * Account label and credential, for a provider adapter that accepts a key or token — no
 * subaccount, no external identifier, no separate credential identifier. `TwilioAccountForm` is
 * the form this generalises; a Provider that ever needs those fields back keeps its own form
 * rather than growing conditionals onto this one.
 *
 * The credential field is write-only, exactly as Twilio's is: empty on an existing account, and
 * leaving it empty on save keeps whatever is already stored.
 */
export function ProviderAccountForm({
  providerKey,
  account,
  onSaved,
}: {
  onSaved?:()=>void;
  providerKey: string;
  account?: { id: string; label: string; credentialSetAt: string | null };
}) {
  const [state, action, pending] = useActionState(saveProviderAccountAction, INITIAL);
  const fieldId=useId();
  const [dirty,setDirty]=useState(false);
  useGuardedDialogDirty(dirty);
  const editing=Boolean(account);

  useEffect(() => {
    if (state.saved) { toast.success(editing ? 'Account saved.' : 'Account added. Verify it to begin using it.'); onSaved?.(); }
  }, [state, editing, onSaved]);

  return (
    <form onChange={()=>setDirty(true)} action={action} className="flex flex-col gap-3" autoComplete="off">
      <input type="hidden" name="providerKey" value={providerKey} />
      {account ? <input type="hidden" name="accountId" value={account.id} /> : null}
      <div className="flex flex-col gap-1">
        <FieldLabel htmlFor={`${fieldId}-label`}>Account label</FieldLabel>
        <TextInput id={`${fieldId}-label`} name="label" required maxLength={120} defaultValue={account?.label ?? ''} placeholder="GildOps account" />
      </div>
      <div className="flex flex-col gap-1">
        <FieldLabel htmlFor={`${fieldId}-secret`}>{account?.credentialSetAt ? 'Replace credential' : 'Credential'}</FieldLabel>
        <TextInput
          id={`${fieldId}-secret`}
          name="secret"
          type="password"
          autoComplete="new-password"
          required={!account}
          placeholder={account?.credentialSetAt ? 'Stored — leave empty to keep it' : ''}
        />
        {account ? <Hint>Leave empty to keep the stored credential.</Hint> : null}
      </div>
      <ErrorText>{state.error}</ErrorText>
      <Button type="submit" className="w-fit" disabled={pending}>
        {pending ? 'Saving…' : account ? 'Save account' : 'Add account'}
      </Button>
    </form>
  );
}
