'use client';

import { formatPhoneForDisplay } from '@/lib/display/phone';
import Link from 'next/link';
import { DividedList, EmptyState, SectionHeading } from '@/components/surfaces/section';
import { Hint } from '@/components/controls/inputs';
import { configTarget } from '@/lib/navigation/workspaces';
import type { CallOutcome } from '@/lib/domain/reception/outcomes';
import type { Route } from '@/lib/domain/reception/routing';
import { OutboundIdentity } from './outbound-identity';
import { CreateOutcomeForm } from './outcome-settings';
import { RoutingSection } from './routing-section';
import { Card } from '@/components/surfaces/card';

type VoiceSettingsProps = {
  organizationId: string;
  number: string | null;
  outcomes: CallOutcome[];
  routes: Route[];
  numbers: { id: string; e164: string; label: string | null }[];
  members: { id: string; displayName: string }[];
  mayManageIdentity: boolean;
  mayConfigureOutcomes: boolean;
  role: string;
};

export function VoiceSettingsContent({ organizationId, number, outcomes, routes, numbers, members, mayManageIdentity, mayConfigureOutcomes, role }: VoiceSettingsProps) {
 return (
        <div className="space-y-4">
          <Card as="section" id="outcomes" className="scroll-mt-20 p-4 gap-0">
            <SectionHeading>Voice</SectionHeading>
            {outcomes.length === 0 ? <EmptyState className="mt-2">No outcomes named.</EmptyState> : (
              <DividedList className="mt-2">{outcomes.map((outcome) => <li key={outcome.id} className="flex items-center justify-between gap-3 py-2"><span>{outcome.name}</span><span className="text-xs text-muted">{outcome.reached ? 'Reached' : 'Not reached'}</span></li>)}</DividedList>
            )}
            {mayConfigureOutcomes ? <div className="mt-4"><CreateOutcomeForm organizationId={organizationId} /></div> : <Hint className="mt-3">Your role, {role}, cannot change these words.</Hint>}
          </Card>
          <Card as="section" id="routing" className="scroll-mt-20 p-4 gap-0">
            <SectionHeading>Routing</SectionHeading>
            <div className="mt-2">
              {mayConfigureOutcomes ? (
                <RoutingSection organizationId={organizationId} routes={routes} numbers={numbers} members={members} />
              ) : (
                <Hint>Your role, {role}, cannot change routing.</Hint>
              )}
            </div>
          </Card>
          <Card as="section" id="caller-identity" className="scroll-mt-20 p-4 gap-0">
            <SectionHeading>Caller identity</SectionHeading>
            {mayManageIdentity ? <OutboundIdentity organizationId={organizationId} number={number} /> : <Hint className="mt-2">{number ? formatPhoneForDisplay(number) : 'None set.'} Your role, {role}, cannot change it.</Hint>}
          </Card>
          <Card as="section" id="business-hours" className="scroll-mt-20 p-4 gap-0">
            <SectionHeading>Business hours</SectionHeading>
            <Hint className="mt-2">
              Set under <Link href={`/organizations/${organizationId}/${configTarget('schedule-configuration').path}`} className="underline">Working hours</Link>, the one place this business&apos;s week is recorded.
            </Hint>
          </Card>
          <Card as="section" id="recording" className="scroll-mt-20 p-4 gap-0">
            <SectionHeading>Recording & compliance (information)</SectionHeading>
            <Hint className="mt-2">Calls placed here are recorded.</Hint>
          </Card>
          <Card as="section" id="compliance" className="scroll-mt-20 p-4 gap-0">
            <SectionHeading>Compliance (information)</SectionHeading>
            <Hint className="mt-2">No compliance settings here yet.</Hint>
          </Card>
        </div>
 );
}
