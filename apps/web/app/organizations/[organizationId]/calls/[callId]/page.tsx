import { formatPhoneForDisplay } from '@/lib/display/phone';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Phone } from 'lucide-react';
import { AppPage } from '@/components/layout/app-page';
import { PageHeader } from '@/components/headers/page-header';
import { ButtonLink } from '@/components/controls/button';
import { Badge, DefinitionList, Detail } from '@/components/display/data';
import { CallFollowUpActions } from '@/features/communications/voice/call-follow-up';
import { callListOpen, callListRemovalAvailable } from '@/lib/application/communications/call-list';
import { callbackContext } from '@/lib/domain/tasks/call-list';
import { UNKNOWN_CALLER } from '@/lib/domain/tasks/call-list-views';
import { Hint } from '@/components/controls/inputs';
import { CompactEmptyState, OperationalPanel, StatePill } from '@/components/operational/primitives';
import { Card } from '@/components/surfaces/card';
import { LinkCallContact } from '@/features/communications/voice/link-call-contact';
import { CreateCallContact } from '@/features/communications/voice/create-call-contact';
import { WrapUpCallForm } from '@/features/communications/voice/wrap-up-form';
import {
  NAMELESS_LABEL,
  PARTY_LABEL,
  callTimeline,
  callerName,
  callStatusTone,
  formatCallDuration,
  formatCallTime,
} from '@/features/communications/voice/format';
import { RelatedSupport } from '@/features/support/related';
import { callStatusLabel, getCall } from '@/lib/domain/reception/calls';
import { getPhoneNumber } from '@/lib/domain/reception/numbers';
import { listCallOutcomes } from '@/lib/domain/reception/outcomes';
import { areaLabel, workspaceAncestry } from '@/lib/navigation/workspaces';
import { requireOperatingArea } from '@/lib/route/workspace-configuration';

export const dynamic = 'force-dynamic';

/**
 * One call, as the business sees it (A3 Record Detail). The work done here leads: how it went and
 * who it was with, then its recording and timeline. The call's facts, who was on it and any linked
 * Support Cases sit beside them. Everything is the business's own vocabulary — no carrier
 * identifier is read, so none can be shown. This is a record, not the live call: a call in progress
 * is operated from the Dialer or the call bar.
 */
export default async function CallDetailPage({
  params,
}: PageProps<'/organizations/[organizationId]/calls/[callId]'>) {
  const { organizationId, callId } = await params;
  const { db, organization } = await requireOperatingArea(organizationId, 'calls');

  const call = await getCall(db, { organizationId, callId });
  if (!call) notFound();

  const mayCall = organization.capabilities.includes('call.place');
  const mayPlay = mayCall || organization.capabilities.includes('organization.manage');
  const mayLink = mayCall && organization.capabilities.includes('customer.read');
  const mayCreateContact = organization.capabilities.includes('customer.create');
  // Call back rings a number the business heard from, or a contact the member may view; any other
  // number needs Dial any phone number (`open_call` decides; this only avoids offering a refusal).
  const mayCallBack = mayCall && (call.direction === 'inbound' || organization.capabilities.includes('call.dial_manual') || (call.customerId !== null && organization.capabilities.includes('customer.read')));
  const mayReadFollowUp = mayCall || organization.capabilities.includes('customer.read');
  const [number, outcomes, followUp, listOpen, mayCancel] = await Promise.all([
    call.phoneNumberId ? getPhoneNumber(db, { organizationId, phoneNumberId: call.phoneNumberId }) : Promise.resolve(null),
    listCallOutcomes(db, { organizationId }),
    mayReadFollowUp ? callbackContext(db, { organizationId, callId }) : Promise.resolve(null),
    callListOpen(db, organization),
    callListRemovalAvailable(db, organization),
  ]);
  const mayManageCallbacks = listOpen && organization.capabilities.includes('follow_up.manage');
  // The number a call back would ring, derived by the database from this call: none for a withheld or unusable number.
  const returnNumber = followUp ? followUp.returnNumber : call.externalNumber;
  const missed = call.direction === 'inbound' && (call.status === 'no_answer' || call.status === 'busy' || call.status === 'failed');
  const callback = followUp?.callback ?? null;
  const openCallback = callback?.status === 'open' ? callback : null;
  const callbackOverdue = openCallback ? new Date(openCallback.dueAt) < new Date() : false;
  const awaitingReview = missed && !call.outcome && !callback && !call.followUpDismissedAt;

  const timeZone = organization.timezone;
  const live = call.status === 'ringing' || call.status === 'in_progress';
  const businessNumber = call.direction === 'outbound' ? call.fromNumber : call.toNumber;
  const timeline = callTimeline(call);
  const handRecorded = call.legs.length === 0;

  return (
    <AppPage>
      <PageHeader
        title={call.customerId ? callerName(call) : UNKNOWN_CALLER}
        crumbs={[
          ...workspaceAncestry(organizationId, 'calls'),
          { label: areaLabel('calls'), href: `/organizations/${organizationId}/calls` },
        ]}
        meta={
          <span className="flex flex-wrap items-center gap-2">
            <Badge>{call.direction === 'inbound' ? 'Inbound' : 'Outbound'}</Badge>
            <Badge tone={callStatusTone(call)}>{callStatusLabel(call)}</Badge>
            <span className="tabular-nums">{formatCallTime(call.startedAt, timeZone)}{call.answeredAt ? ` · ${formatCallDuration(call.durationSeconds)}` : ''}</span>
          </span>
        }
        actions={mayCallBack && returnNumber && !live ? (
          // With an open callback the Dialer opens on it, so the call is recorded as an attempt at it.
          <ButtonLink href={`/organizations/${organizationId}/calls?${openCallback && listOpen ? `entry=${openCallback.id}` : `to=${encodeURIComponent(returnNumber)}`}`} tone="secondary"><Phone aria-hidden /> Call back</ButtonLink>
        ) : undefined}
      />

      {live ? (
        // ui-copy-allow: persistent notice for an unresolved condition: a live call no one from the business may be on
        <Card><Hint>
          This call is still going. It is operated from the call bar at the bottom of the screen on the browser that placed it; if that
          browser was closed or reloaded, no one from the business is on it until it ends.
        </Hint></Card>
      ) : null}

      <div className="@container">
        <div className="grid items-start gap-(--page-gap) @min-[56rem]:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)]">
          <div className="flex min-w-0 flex-col gap-(--page-gap)">
            {followUp && !live && (missed || callback) ? (
              <OperationalPanel title="Callback" action={awaitingReview ? <StatePill tone="warning">Needs review</StatePill> : openCallback ? (callbackOverdue ? <StatePill tone="danger">Overdue</StatePill> : <StatePill>Scheduled</StatePill>) : undefined}>
                <div className="flex flex-col gap-3">
                  {callback ? (
                    <DefinitionList className="sm:grid-cols-[minmax(6.5rem,auto)_1fr]">
                      <Detail label="Reason">{callback.title}</Detail>
                      {callback.status === 'open' ? <>
                        <Detail label="Due">{formatCallTime(callback.dueAt, timeZone)}</Detail>
                        <Detail label="Assigned to">{callback.ownerName ?? 'Unassigned'}</Detail>
                      </> : callback.status === 'completed' ? (
                        <Detail label="Completed">{callback.completedAt ? formatCallTime(callback.completedAt, timeZone) : 'Completed'}</Detail>
                      ) : (
                        <Detail label="Cancelled">{callback.cancelReason ?? 'Cancelled'}</Detail>
                      )}
                      <Detail label="Calls made">{followUp.attempts}</Detail>
                      {!returnNumber ? <Detail label="Number">No number to call back</Detail> : null}
                    </DefinitionList>
                  ) : call.followUpDismissedAt ? (
                    <p className="text-sm text-muted">No further action needed · {formatCallTime(call.followUpDismissedAt, timeZone)}</p>
                  ) : null}
                  <CallFollowUpActions organizationId={organizationId} callId={call.id} callbackId={openCallback?.id ?? null}
                    mayManage={mayManageCallbacks}
                    mayCancel={mayCancel} mayDismiss={mayCall && awaitingReview} />
                </div>
              </OperationalPanel>
            ) : null}

            <OperationalPanel title={missed ? 'Outcome' : 'Wrap-up'}>
              {mayCall && (call.status === 'completed' || missed) ? (
                <WrapUpCallForm organizationId={organizationId} callId={call.id} outcomes={outcomes} note={call.note} outcomeId={call.outcome?.id ?? null} askDuration={handRecorded && call.status === 'completed'} />
              ) : (
                <DefinitionList>
                  <Detail label="Outcome">{call.outcome?.name ?? <span className="text-subtle">Not written up</span>}</Detail>
                  <Detail label="Notes">{call.note}</Detail>
                </DefinitionList>
              )}
            </OperationalPanel>

            <OperationalPanel title="Contact">
              {call.customerId ? (
                <p className="text-sm">
                  <Link href={`/organizations/${organizationId}/crm/contacts/${call.customerId}`} className="font-medium underline underline-offset-4">
                    {call.customerName ?? 'Contact'}
                  </Link>
                  {call.externalNumber ? <span className="ml-2 text-muted tabular-nums">{formatPhoneForDisplay(call.externalNumber)}</span> : null}
                </p>
              ) : (
                <div className="flex flex-col gap-3">
                  <div>
                    <p className="font-semibold tabular-nums">{call.externalNumber ? formatPhoneForDisplay(call.externalNumber) : 'Withheld number'}</p>
                    <p className="text-sm text-muted">No linked contact</p>
                  </div>
                  {mayLink ? <LinkCallContact organizationId={organizationId} callId={call.id} /> : null}
                  {mayLink && mayCreateContact ? <CreateCallContact organizationId={organizationId} callId={call.id} number={returnNumber} />
                    // Without the link's permissions: CRM's own Create contact, unchanged.
                    : mayCreateContact ? <ButtonLink href={`/organizations/${organizationId}/crm/contacts?create=1&type=person`} tone="text" size="small">Create contact</ButtonLink> : null}
                </div>
              )}
            </OperationalPanel>

            {call.hasRecording ? (
              <OperationalPanel title="Recording">
                {mayPlay ? (
                  <audio controls preload="none" className="w-full max-w-md" src={`/organizations/${organizationId}/calls/${call.id}/recording`} />
                ) : (
                  <Hint>Your role, {organization.role}, cannot play recordings.</Hint>
                )}
              </OperationalPanel>
            ) : null}

            <OperationalPanel title="Timeline">
              <ol className="flex flex-col gap-1.5 text-sm">
                {timeline.map((entry, index) => (
                  <li key={`${entry.at}-${index}`} className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3">
                    <span className="text-muted tabular-nums">{formatCallTime(entry.at, timeZone)}</span>
                    <span>{entry.text}</span>
                  </li>
                ))}
              </ol>
            </OperationalPanel>
          </div>

          <div className="flex min-w-0 flex-col gap-(--page-gap)">
            <OperationalPanel title="Call">
              <DefinitionList className="sm:grid-cols-[minmax(6.5rem,auto)_1fr]">
                <Detail label="Started">{formatCallTime(call.startedAt, timeZone)}</Detail>
                <Detail label="Answered">{call.answeredAt ? formatCallTime(call.answeredAt, timeZone) : null}</Detail>
                <Detail label="Ended">{call.endedAt ? formatCallTime(call.endedAt, timeZone) : null}</Detail>
                <Detail label="Duration">{call.answeredAt ? formatCallDuration(call.durationSeconds) : null}</Detail>
                <Detail label="Their number">{call.externalNumber ? formatPhoneForDisplay(call.externalNumber) : 'Withheld'}</Detail>
                <Detail label="Our number">
                  {number ? (
                    <Link href={`/organizations/${organizationId}/comms/configuration/numbers/${number.id}`} className="underline underline-offset-4">
                      {number.label ? `${number.label} (${formatPhoneForDisplay(number.e164)})` : formatPhoneForDisplay(number.e164)}
                    </Link>
                  ) : (
                    businessNumber ? formatPhoneForDisplay(businessNumber) : null
                  )}
                </Detail>
                <Detail label="Handled by">{call.handledBy.map((member) => member.name).join(', ')}</Detail>
              </DefinitionList>
            </OperationalPanel>

            <OperationalPanel title="Who was on it" body={handRecorded ? 'edge-to-edge' : undefined}>
              {handRecorded ? (
                <CompactEmptyState>Nobody was connected; this call was written down by hand.</CompactEmptyState>
              ) : (
                <ul className="flex flex-col gap-2 text-sm">
                  {call.legs.map((leg) => (
                    <li key={leg.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-medium">{leg.party === 'customer' ? (call.customerName ?? NAMELESS_LABEL.customer) : (leg.name ?? NAMELESS_LABEL[leg.party])}</span>
                      <Badge>{PARTY_LABEL[leg.party]}</Badge>
                      <span className="text-muted tabular-nums">{leg.joinedAt ? `joined ${formatCallTime(leg.joinedAt, timeZone)}` : 'never connected'}</span>
                    </li>
                  ))}
                </ul>
              )}
            </OperationalPanel>

            <RelatedSupport organizationId={organizationId} kind="call" recordId={callId} customerId={call.customerId} />
          </div>
        </div>
      </div>
    </AppPage>
  );
}
