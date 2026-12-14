'use client';

import { useActionState, useEffect } from 'react';
import { toast } from 'sonner';
import { ConfirmSubmit } from '@/components/controls/confirm-submit';
import { Button } from '@/components/controls/button';
import { ErrorText } from '@/components/controls/inputs';
import {
  checkConnectionAction,
  disconnectAction,
  setAssistantAccessAction,
  type AccessState,
  type CheckState,
  type DisconnectState,
} from '@/features/integrations/connections/actions';
import { useConnectionFeedback } from './connection-feedback';

const DISCONNECT_INITIAL: DisconnectState = { error: null };

export function DisconnectForm({
  organizationId,
  connectionId,
}: {
  organizationId: string;
  connectionId: string;
}) {
  const [state, formAction, pending] = useActionState(disconnectAction, DISCONNECT_INITIAL);
  const formId = `disconnect-${connectionId}`;

  return (
    <form id={formId} action={formAction}>
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="connectionId" value={connectionId} />
      <ConfirmSubmit
        formId={formId}
        label="Disconnect"
        confirmLabel="Disconnect this connection?"
        description="GildOps stops using it. Every customer already imported through it stays exactly as it is — nothing is deleted."
        tone="secondary"
        size="small"
        pending={pending}
      />
      <ErrorText>{state.error}</ErrorText>
    </form>
  );
}

const CHECK_INITIAL: CheckState = { outcome: 'idle' };

/**
 * Checks the sign-in and lists what it reaches again. Success is a toast, each time: every result is
 * a new value, so a second successful check in a row confirms again. A sign-in that failed, or a
 * listing that failed, is an unresolved condition and is shown in the page body by
 * `ConnectionAlerts`, so the header never changes height. The label stays the same while it runs,
 * so nothing beside it moves either.
 */
export function CheckConnectionForm({
  organizationId,
  connectionId,
  label = 'Check connection',
  checkedMessage,
}: {
  organizationId: string;
  connectionId: string;
  label?: string;
  /** The toast after a successful check; by default it says how many resources were found. */
  checkedMessage?: string;
}) {
  const [state, formAction, pending] = useActionState(checkConnectionAction, CHECK_INITIAL);
  const feedback = useConnectionFeedback();
  const report = feedback?.report;

  useEffect(() => {
    if (state.outcome === 'idle') return;
    report?.(state);
    if (state.outcome === 'checked') {
      toast.success(checkedMessage ?? `Connection checked. ${state.resources} ${state.resources === 1 ? 'resource' : 'resources'} found.`);
    }
  }, [state, report, checkedMessage]);

  return (
    <form action={formAction}>
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="connectionId" value={connectionId} />
      <Button type="submit" tone="secondary" size="small" loading={pending}>
        {label}
      </Button>
      {/* Outside a connection page there is no body to report to, so the outcome stays here. */}
      {feedback ? null : (
        <ErrorText role="alert">{state.outcome === 'failed' ? state.error : state.outcome === 'listing_failed' ? state.reason : null}</ErrorText>
      )}
    </form>
  );
}

const ACCESS_INITIAL: AccessState = { error: null, allowed: null, at: 0 };

/** One resource's switch for the assistant. Off unless somebody turned it on. */
export function AssistantAccessForm({
  organizationId,
  connectionId,
  resourceId,
  resourceName,
  allowed,
}: {
  organizationId: string;
  connectionId: string;
  resourceId: string;
  resourceName: string;
  allowed: boolean;
}) {
  const [state, formAction, pending] = useActionState(setAssistantAccessAction, ACCESS_INITIAL);

  useEffect(() => {
    if (state.error !== null || state.allowed === null) return;
    toast.success(state.allowed ? `The assistant can read ${resourceName}.` : `The assistant can no longer read ${resourceName}.`);
  }, [state, resourceName]);

  return (
    <form action={formAction}>
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="connectionId" value={connectionId} />
      <input type="hidden" name="resourceId" value={resourceId} />
      <input type="hidden" name="allowed" value={allowed ? 'false' : 'true'} />
      <Button type="submit" tone="text" size="small" loading={pending}>
        {allowed ? 'Stop assistant reading' : 'Let assistant read'}
      </Button>
      <ErrorText role="alert">{state.error}</ErrorText>
    </form>
  );
}
