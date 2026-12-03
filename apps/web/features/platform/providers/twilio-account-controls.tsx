'use client';

import Link from 'next/link';
import { useActionState, useEffect } from 'react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@gold/ui/components/alert';
import { Button } from '@/components/controls/button';
import { ErrorText } from '@/components/controls/inputs';
import {
  reconcileTelephonyAction,
} from '@/app/organizations/[organizationId]/administration/providers/twilio/actions';
import { RECONCILE_INITIAL } from '@/app/organizations/[organizationId]/administration/providers/twilio/action-states';

const HEALTH_LABEL: Record<string, string> = {
  in_sync: 'in sync',
  remote_missing: 'missing at Twilio',
  remote_changed: 'changed at Twilio',
  unchecked: 'not compared',
  not_provisioned: 'not provisioned',
  provisioning: 'provisioning',
  failed: 'failed',
  suspended: 'suspended',
};

/** Compares GOLD's records with the provider. Reports; repairs, adopts and deletes nothing. */
export function ReconcileControl({
  accountId,
  requestId,
  organizationNames,
  subaccountsHref,
}: {
  accountId: string;
  requestId: string;
  organizationNames: Record<string, string>;
  subaccountsHref: string;
}) {
  const [state, run, pending] = useActionState(reconcileTelephonyAction, RECONCILE_INITIAL);
  const openUnmanaged = state.unmanagedOpenTotal??state.unmanaged.filter((row) => row.status !== 'closed').length;
  const attention = ['remote_missing', 'remote_changed', 'failed', 'provisioning', 'suspended'].reduce((total, health) => total + (state.counts[health] ?? 0), 0) + openUnmanaged;
  useEffect(() => {
    if (state.checkedAt) toast.success(attention === 0 ? 'Reconciliation complete. No differences found.' : 'Reconciliation complete. Review the differences.');
  }, [state.checkedAt, attention]);

  return (
    <div className="flex flex-col gap-3">
      <form action={run} className="flex items-center gap-3">
        <input type="hidden" name="accountId" value={accountId} />
        <input type="hidden" name="requestId" value={requestId} />
        <Button type="submit" tone="secondary" size="small" disabled={pending}>
          {pending ? 'Reconciling…' : 'Reconcile with Twilio'}
        </Button>
        {state.checkedAt ? (
          <span className="text-sm text-muted">
            {Object.entries(state.counts)
              .map(([key, n]) => `${n} ${HEALTH_LABEL[key] ?? key}`)
              .join(' · ')}
          </span>
        ) : null}
      </form>
      <ErrorText>{state.error}</ErrorText>
      {state.findings.length > 0 ? (
        <Alert variant="destructive">
          <AlertTitle>Businesses that differ from Twilio</AlertTitle>
          <AlertDescription>
            <ul className="mt-1 list-disc pl-4">
              {state.findings.map((finding) => (
                <li key={finding.organizationId}>
                  {organizationNames[finding.organizationId] ?? finding.organizationId}: {HEALTH_LABEL[finding.health]}
                  {finding.detail ? ` — ${finding.detail}` : ''}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}
      {openUnmanaged > 0 ? (
        <Alert>
          <AlertTitle>{openUnmanaged} open {openUnmanaged === 1 ? 'subaccount is' : 'subaccounts are'} recorded for no organization</AlertTitle>
          <AlertDescription>
            <Link href={subaccountsHref} className="underline underline-offset-4">Review subaccounts</Link>
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
