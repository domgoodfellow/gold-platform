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
import { healthLabel, reconciliationSummary } from './labels';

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
        {state.checkedAt ? <ReconcileSummary counts={state.counts} /> : null}
      </form>
      <ErrorText>{state.error}</ErrorText>
      {state.findings.length > 0 ? (
        <Alert variant="destructive">
          <AlertTitle>Businesses that differ from Twilio</AlertTitle>
          <AlertDescription>
            <ul className="mt-1 list-disc pl-4">
              {state.findings.map((finding) => (
                <li key={finding.organizationId}>
                  {organizationNames[finding.organizationId] ?? 'Unknown organization'}: {healthLabel(finding.health)}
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

/** Differences from Twilio, kept apart from the calling accounts' own provisioning states. */
function ReconcileSummary({ counts }: { counts: Record<string, number> }) {
  const { drift, provisioning } = reconciliationSummary(counts);
  return (
    <span className="flex flex-col text-sm text-muted">
      {drift ? <span>Twilio: {drift}</span> : null}
      {provisioning ? <span>Calling accounts: {provisioning}</span> : null}
    </span>
  );
}
