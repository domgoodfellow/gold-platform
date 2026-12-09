'use client';

import { useRouter } from 'next/navigation';
import { useActionState, useEffect, useId } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { ConfirmSubmit } from '@/components/controls/confirm-submit';
import { ErrorText } from '@/components/controls/inputs';
import { formatPhoneForDisplay } from '@/lib/display/phone';
import {
  configureNumberAction,
  purchaseNumberAction,
  registerNumberAction,
  releaseNumberAction,
} from '@/features/administration/organizations/actions';
import { NUMBER_COMMAND_INITIAL, type NumberCommandState } from '@/features/administration/organizations/action-states';

function useNumberCommand(action: (state: NumberCommandState, form: FormData) => Promise<NumberCommandState>) {
  const router = useRouter();
  const [state, run, pending] = useActionState<NumberCommandState, FormData>(action, NUMBER_COMMAND_INITIAL);
  useEffect(() => {
    if (state.done) {
      toast.success(state.done);
      router.refresh();
    }
  }, [state, router]);
  return { state, run, pending };
}

/** What can be done with one number, given what the carrier and GildOps each hold. */
export function NumberRowActions({
  organizationId,
  numberSid,
  e164,
  finding,
  assignments,
}: {
  organizationId: string;
  numberSid: string;
  e164: string;
  finding: 'ready' | 'callbacks_wrong' | 'unregistered' | 'missing_at_carrier' | 'released';
  assignments: number;
}) {
  const register = useNumberCommand(registerNumberAction);
  const configure = useNumberCommand(configureNumberAction);
  const release = useNumberCommand(releaseNumberAction);
  const releaseFormId = `release-number-${useId().replace(/:/g, '')}`;
  const hidden = (
    <>
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="numberSid" value={numberSid} />
    </>
  );
  if (finding === 'released') return null;

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap justify-end gap-2">
        {finding === 'unregistered' ? (
          <form action={register.run}>
            {hidden}
            <Button type="submit" size="small" disabled={register.pending}>{register.pending ? 'Registering…' : 'Register'}</Button>
          </form>
        ) : null}
        {finding === 'callbacks_wrong' ? (
          <form action={configure.run}>
            {hidden}
            <Button type="submit" size="small" disabled={configure.pending}>{configure.pending ? 'Setting…' : 'Set callbacks'}</Button>
          </form>
        ) : null}
        <form id={releaseFormId} action={release.run}>{hidden}</form>
        <ConfirmSubmit
          formId={releaseFormId}
          label={finding === 'missing_at_carrier' ? 'Retire' : 'Release'}
          confirmLabel={finding === 'missing_at_carrier' ? 'Retire number' : 'Release number permanently'}
          description={
            finding === 'missing_at_carrier'
              ? `The carrier no longer holds ${formatPhoneForDisplay(e164)}. GildOps stops offering it; its ${assignments} ${assignments === 1 ? 'assignment stays' : 'assignments stay'} as history.`
              : `${formatPhoneForDisplay(e164)} is returned to the carrier and cannot be got back. Calls to it stop reaching this business.${assignments ? ` Its ${assignments} ${assignments === 1 ? 'assignment stays' : 'assignments stay'} as history.` : ''}`
          }
          pending={release.pending}
        />
      </div>
      <ErrorText role="alert">{register.state.error ?? configure.state.error ?? release.state.error}</ErrorText>
    </div>
  );
}

/**
 * Buy one number the carrier offered, after confirming its price. The confirmation names the
 * carrier's own monthly amount, which is what the server checks again before buying; an estimate
 * in GildOps' currency is shown beside it, never instead of it.
 */
export function PurchaseButton(props: {
  organizationId: string;
  e164: string;
  display: string;
  country: string;
  numberType: string;
  monthly: string;
  currency: string;
  priceText: string;
  returnHref: string;
}) {
  const router = useRouter();
  const purchase = useNumberCommand(purchaseNumberAction);
  const formId = `buy-${useId().replace(/:/g, '')}`;
  const { returnHref } = props;
  useEffect(() => {
    if (purchase.state.done) router.push(returnHref);
  }, [purchase.state.done, returnHref, router]);
  return (
    <div className="flex flex-col items-end gap-1">
      <form id={formId} action={purchase.run}>
        <input type="hidden" name="organizationId" value={props.organizationId} />
        <input type="hidden" name="e164" value={props.e164} />
        <input type="hidden" name="country" value={props.country} />
        <input type="hidden" name="numberType" value={props.numberType} />
        <input type="hidden" name="monthly" value={props.monthly} />
        <input type="hidden" name="currency" value={props.currency} />
      </form>
      <ConfirmSubmit
        formId={formId}
        label="Buy"
        tone="primary"
        confirmLabel={`Buy ${props.display}`}
        description={`${props.priceText}, first month charged now. The number is added to this business's calling account with its calls pointed at GildOps.`}
        pending={purchase.pending}
        ariaLabel={`Buy ${props.display}`}
      />
      <ErrorText role="alert">{purchase.state.error}</ErrorText>
    </div>
  );
}
