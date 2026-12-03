'use client';

import { useActionState, useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { useGuardedDialogDirty } from '@/components/panels/guarded-dialog';
import { Button } from '@/components/controls/button';
import { ErrorText, FieldLabel, Hint, TextInput } from '@/components/controls/inputs';
import { saveTelephonyAccountAction } from '@/app/organizations/[organizationId]/administration/providers/twilio/actions';
import { ACCOUNT_FORM_INITIAL } from '@/app/organizations/[organizationId]/administration/providers/twilio/action-states';
import type { TelephonyCredentialKind } from '@/lib/adapters/telephony';
import { SelectField } from '@/components/controls/select-field';

/**
 * Account identity and credential, one form. The credential field is write-only: on an existing
 * account it is empty and says a value is stored, and leaving it empty keeps that value.
 */
export function TwilioAccountForm({
  kinds,
  account,
  onSaved,
}: {
  onSaved?:()=>void;
  kinds: readonly TelephonyCredentialKind[];
  account?: {
    id: string;
    label: string;
    externalAccountId: string | null;
    credentialKind: string;
    credentialIdentifier: string | null;
    credentialSetAt: string | null;
  };
}) {
  const [state, action, pending] = useActionState(saveTelephonyAccountAction, ACCOUNT_FORM_INITIAL);
  const fieldId=useId();
  const [dirty,setDirty]=useState(false);
  useGuardedDialogDirty(dirty);
  const editing=Boolean(account);
  const [kind, setKind] = useState(account?.credentialKind ?? kinds[0]?.key ?? '');
  const selected = kinds.find((candidate) => candidate.key === kind);

  useEffect(() => {
    if (state.saved) { toast.success(editing ? 'Account saved.' : 'Account added. Verify it to begin provisioning.'); onSaved?.(); }
  }, [state, editing, onSaved]);

  return (
    <form onChange={()=>setDirty(true)} action={action} className="flex flex-col gap-3" autoComplete="off">
      {account ? <input type="hidden" name="accountId" value={account.id} /> : null}
      <div className="flex flex-col gap-1">
        <FieldLabel htmlFor={`${fieldId}-label`}>Account label</FieldLabel>
        <TextInput id={`${fieldId}-label`} name="label" required maxLength={120} defaultValue={account?.label ?? ''} />
      </div>
      <div className="flex flex-col gap-1">
        <FieldLabel htmlFor={`${fieldId}-externalAccountId`}>Account SID</FieldLabel>
        <TextInput id={`${fieldId}-externalAccountId`} name="externalAccountId" required defaultValue={account?.externalAccountId ?? ''} placeholder="AC…" spellCheck={false} />
      </div>
      <div className="flex flex-col gap-1">
        <FieldLabel htmlFor={`${fieldId}-credentialKind`}>Credential type</FieldLabel>
        <SelectField id={`${fieldId}-credentialKind`} name="credentialKind" value={kind} onValueChange={(next) => setKind(next)} options={[...kinds.map((option) => ({ value: option.key, label: option.label }))]} />
      </div>
      {selected?.identifierLabel ? (
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor={`${fieldId}-credentialIdentifier`}>{selected.identifierLabel}</FieldLabel>
          <TextInput id={`${fieldId}-credentialIdentifier`} name="credentialIdentifier" required defaultValue={account?.credentialIdentifier ?? ''} placeholder="SK…" spellCheck={false} />
        </div>
      ) : (
        <input type="hidden" name="credentialIdentifier" value="" />
      )}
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
      <Button type="submit" className="w-fit" disabled={pending}>{pending ? 'Saving…' : account ? 'Save account' : 'Add account'}</Button>
    </form>
  );
}
