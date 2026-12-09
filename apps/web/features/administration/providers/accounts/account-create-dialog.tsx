'use client';

import { useCallback, useState } from 'react';
import { Button } from '@/components/controls/button';
import { GuardedDialog } from '@/components/panels/guarded-dialog';
import { StepHeader, DialogBody } from '@/components/panels/dialog-layout';
import type { TelephonyCredentialKind } from '@/lib/adapters/telephony';
import { TwilioAccountForm } from '../twilio-account-form';
import { ProviderAccountForm } from './provider-account-form';

/** Bounded account creation; the existing full settings address remains available for deep links. */
export function AccountCreateDialog({providerKey,label,kinds}:{providerKey:string;label:string;kinds?:readonly TelephonyCredentialKind[]}) {
  const [open,setOpen]=useState(false);
  const saved=useCallback(()=>setOpen(false),[]);
  return <>
    <Button size="small" type="button" onClick={()=>setOpen(true)}>Add account</Button>
    <GuardedDialog open={open} onOpenChange={setOpen}>
      <StepHeader title={`Add ${label} account`} />
      <DialogBody>
        {kinds?<TwilioAccountForm kinds={kinds} onSaved={saved} />:<ProviderAccountForm providerKey={providerKey} onSaved={saved} />}
      </DialogBody>
    </GuardedDialog>
  </>;
}
