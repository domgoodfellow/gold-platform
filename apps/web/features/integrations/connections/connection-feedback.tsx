'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import type { CheckState } from './actions';

type Feedback = { check: CheckState; report: (state: CheckState) => void };

const FeedbackContext = createContext<Feedback | null>(null);

/** Drops search parameters from the address without a navigation, so a refresh does not repeat what they announced. */
function forget(...names: string[]) {
  const url = new URL(window.location.href);
  if (!names.some((name) => url.searchParams.has(name))) return;
  for (const name of names) url.searchParams.delete(name);
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
}

/**
 * One connection page's feedback. The check control sits in the page header and its outcome is
 * shown in the page body, so the header never grows when a check finishes; this carries the
 * outcome between them. It also announces a fresh connection once: the `connected` flag the
 * sign-in return adds is removed from the address as soon as it is shown.
 */
export function ConnectionFeedback({ connectedName, children }: { connectedName: string | null; children: ReactNode }) {
  const [check, setCheck] = useState<CheckState>({ outcome: 'idle' });
  const announced = useRef(false);

  useEffect(() => {
    if (!connectedName || announced.current) return;
    announced.current = true;
    toast.success(`${connectedName} connected.`, { id: 'connection-connected' });
    forget('connected');
  }, [connectedName]);

  const report = useCallback((state: CheckState) => {
    setCheck(state);
    // A listing that succeeded resolves the one that failed when the connection was made.
    if (state.outcome === 'checked') forget('discovery');
  }, []);

  const value = useMemo(() => ({ check, report }), [check, report]);
  return <FeedbackContext.Provider value={value}>{children}</FeedbackContext.Provider>;
}

/** Null outside a connection page, where a control shows its own outcome instead. */
export function useConnectionFeedback(): Feedback | null {
  return useContext(FeedbackContext);
}

/**
 * The conditions on this connection that are still unresolved, in the page body: a sign-in that
 * does not work, and a listing of resources that failed while the sign-in itself is fine. Each stays
 * until a later check resolves it.
 */
export function ConnectionAlerts({
  needsAttention,
  lastError,
  listingFailedOnConnect,
}: {
  needsAttention: boolean;
  lastError: string | null;
  listingFailedOnConnect: boolean;
}) {
  const check = useConnectionFeedback()?.check ?? { outcome: 'idle' as const };
  const failed = check.outcome === 'failed' ? check.error : null;
  const resolved = check.outcome === 'checked' || check.outcome === 'listing_failed';

  return (
    <>
      {failed || (needsAttention && !resolved) ? (
        <Alert variant="destructive">
          <AlertTitle>This connection needs attention</AlertTitle>
          <AlertDescription className="text-current">
            <p>Reconnect the application or ask an administrator to review its connection.</p>
            {failed ?? lastError ? <p className="break-words">{failed ?? lastError}</p> : null}
          </AlertDescription>
        </Alert>
      ) : null}
      {check.outcome === 'listing_failed' ? (
        <Alert variant="warning">
          <AlertTitle>Resources were not refreshed</AlertTitle>
          <AlertDescription className="text-current">
            <p>The account is signed in, but listing what it reaches failed. The resources below are from the last successful check.</p>
            <p className="break-words">{check.reason}</p>
          </AlertDescription>
        </Alert>
      ) : listingFailedOnConnect && check.outcome === 'idle' ? (
        <Alert variant="warning">
          <AlertTitle>Resources could not be listed</AlertTitle>
          <AlertDescription className="text-current">
            <p>The account is signed in, but listing what it reaches failed. Check the connection to try again.</p>
          </AlertDescription>
        </Alert>
      ) : null}
    </>
  );
}
