import { notFound } from 'next/navigation';
import CallsPage from '@/app/organizations/[organizationId]/calls/page';
import { DialerPopoutProvider } from '@/features/communications/voice/dialer-popout';
import { OrganizationShell } from '@/features/shell/organization-shell';
import { TestTelephone, type TestTelephoneState } from '@/features/dev/test-telephone';

const STATES: TestTelephoneState[] = ['connected', 'ringing', 'incoming', 'ended', 'idle'];

/**
 * Development fixture: the real organization shell and the real Dialer page for a business the
 * signed-in person belongs to, with a test telephone holding one call in place of the carrier
 * device. `state` chooses the point in the call's life (`connected` by default, or `ringing`,
 * `incoming`, `ended`, or `idle` with no call yet); `customer` is the contact the call is attributed
 * to; `entry` opens the Dialer on that call list entry, as the real page's link does. Authorization
 * is unchanged — every read runs as the viewer. The test telephone itself rings nothing: pressing
 * Call runs the real server path, which reaches a carrier only through the calling service the
 * server is configured with (a browser test points it nowhere).
 * Used by `tests/browser/dialer-console.spec.ts` for live-call rendered evidence and by
 * `tests/browser/callback-lifecycle.spec.ts` for callback attempts.
 */
export default async function DialerFixturePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (process.env.NODE_ENV !== 'development') notFound();
  const { organizationId, callId, contact, customer, state, entry } = await searchParams;
  if (typeof organizationId !== 'string' || typeof callId !== 'string') notFound();
  return (
    <TestTelephone
      callId={callId}
      contactLabel={typeof contact === 'string' ? contact : 'Test caller'}
      customerId={typeof customer === 'string' ? customer : null}
      state={STATES.find((known) => known === state) ?? 'connected'}
    >
      <DialerPopoutProvider organizationId={organizationId}>
        <OrganizationShell organizationId={organizationId}>
          <CallsPage params={Promise.resolve({ organizationId })} searchParams={Promise.resolve(typeof entry === 'string' ? { entry } : {})} />
        </OrganizationShell>
      </DialerPopoutProvider>
    </TestTelephone>
  );
}
