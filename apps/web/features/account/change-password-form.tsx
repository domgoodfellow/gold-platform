'use client';

import { useActionState, useId, useState } from 'react';
import { Button } from '@/components/controls/button';
import { FormError, FormField } from '@/components/controls/form';
import { Hint, TextInput } from '@/components/controls/inputs';
import { DialogBody, DialogFooterBar, StepHeader } from '@/components/panels/dialog-layout';
import { Dialog, DialogClose, DialogContent, DialogTrigger } from '@/components/ui/dialog';
import { changePasswordAction, requestPasswordCodeAction } from '@/features/account/actions';
import { PASSWORD_MIN } from '@/lib/domain/identity/password-policy';
import { ACCOUNT_FORM_INITIAL } from './account-form-state';

/** Opens the password change. The page itself holds no password field. */
export function ChangePasswordDialog() {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button type="button" tone="secondary" aria-label="Change password">Change</Button></DialogTrigger>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-0 p-0"><ChangePasswordForm /></DialogContent>
    </Dialog>
  );
}

/**
 * Current password, then the new one. A code is asked for only where the sign-in is too old for the
 * change to go through without one; what was typed stays while it is fetched.
 */
function ChangePasswordForm() {
  const formId = useId();
  const [values, setValues] = useState({ currentPassword: '', password: '', passwordConfirmation: '' });
  const [state, action, pending] = useActionState(changePasswordAction, ACCOUNT_FORM_INITIAL);
  const [codeState, codeAction, sendingCode] = useActionState(requestPasswordCodeAction, ACCOUNT_FORM_INITIAL);
  const [codeAsked, setCodeAsked] = useState(false);
  if (state.needsCode && !codeAsked) setCodeAsked(true);
  // Controlled, because a form is reset after its action and a refusal must not empty it.
  const bind = (name: keyof typeof values) => ({ name, value: values[name], onChange: (event: { target: { value: string } }) => setValues((current) => ({ ...current, [name]: event.target.value })) });
  if (state.message) {
    return <>
      <StepHeader title="Password changed" />
      <DialogBody><p role="status" className="text-sm">Use your new password the next time you sign in.</p></DialogBody>
      <DialogFooterBar><DialogClose asChild><Button type="button">Done</Button></DialogClose></DialogFooterBar>
    </>;
  }
  return <>
    <StepHeader title="Change password" />
    <DialogBody>
      <form id={formId} action={action} aria-label="Change password" className="flex flex-col gap-4">
        <FormField id="currentPassword" label="Current password">
          {(field) => <TextInput {...field} {...bind('currentPassword')} type="password" required autoComplete="current-password" />}
        </FormField>
        <FormField id="password" label="New password" hint={`At least ${PASSWORD_MIN} characters.`}>
          {(field) => <TextInput {...field} {...bind('password')} type="password" required minLength={PASSWORD_MIN} autoComplete="new-password" />}
        </FormField>
        <FormField id="passwordConfirmation" label="Confirm new password">
          {(field) => <TextInput {...field} {...bind('passwordConfirmation')} type="password" required autoComplete="new-password" />}
        </FormField>
        {codeAsked ? (
          <FormField id="passwordNonce" label="Verification code">
            {(field) => <TextInput {...field} name="nonce" required autoComplete="one-time-code" inputMode="numeric" />}
          </FormField>
        ) : null}
        <FormError>{state.error}</FormError>
      </form>
      {codeAsked ? (
        <form action={codeAction} className="mt-3 flex flex-wrap items-center gap-3">
          <Button type="submit" tone="secondary" size="small" loading={sendingCode} disabled={pending}>{codeState.message ? 'Send another code' : 'Send code'}</Button>
          {codeState.message ? <Hint role="status">{codeState.message}</Hint> : null}
          <FormError>{codeState.error}</FormError>
        </form>
      ) : null}
    </DialogBody>
    <DialogFooterBar>
      <Button type="submit" form={formId} loading={pending} disabled={sendingCode}>Change password</Button>
      <DialogClose asChild><Button type="button" tone="secondary">Cancel</Button></DialogClose>
    </DialogFooterBar>
  </>;
}
