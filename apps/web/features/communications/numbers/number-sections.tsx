import Link from 'next/link';
import type { NumberManagement } from '@/lib/application/communications/number-management';
import { Badge, DefinitionList, Detail } from '@/components/display/data';
import { Hint } from '@/components/controls/inputs';
import { EmptyState } from '@/components/surfaces/section';
import { NumberSection } from './number-section';
import { formatPhoneForDisplay } from '@/lib/display/phone';
import { OUTBOUND_USES, usesUndecided } from '@/lib/domain/reception/numbers';
import {
  AssignNumberForm,
  NumberSettingsSections,
  ReleaseAssignmentForm,
  ShareNumberForm,
  UseAsMineForm,
} from './number-configuration';
import {
  ORIGIN_EXPLANATION,
  ORIGIN_LABEL,
  OUTBOUND_USE_NAME,
  PURPOSE_LABEL,
  READINESS_EXPLANATION,
  READINESS_LABEL,
  READINESS_TONE,
  capabilitySummary,
} from './labels';

export type NumberSectionsData = NumberManagement;

/**
 * One number's configuration, in the order a manager works through it: General (what it is and
 * what it is called), Usage (what it may do, including the kinds of outbound call it may place and
 * a pause), Assignment (who dials from it), Routing (where its calls go) and Status (whether the
 * carrier has it ready). The Numbers list's drawer and the number's own page draw these same
 * sections, so there is one place a number is configured.
 *
 * Nothing here is a provider identifier, a credential or a cost: what the carrier knows is read as
 * one word.
 */
export function NumberSections({ data, surface }: { data: NumberSectionsData; surface: 'card' | 'plain' }) {
  const { organizationId, number, mayManage } = data;
  const capabilities = capabilitySummary(number);
  const general = (
    <>
      <DefinitionList>
        <Detail label="Number">{formatPhoneForDisplay(number.e164)}</Detail>
        <Detail label="Source">{ORIGIN_LABEL[number.origin]}</Detail>
      </DefinitionList>
      <Hint className="mt-2">{ORIGIN_EXPLANATION[number.origin]}</Hint>
    </>
  );

  return (
    <>
      {mayManage ? (
        <NumberSettingsSections organizationId={organizationId} number={number} surface={surface} general={general} />
      ) : (
        <>
          <NumberSection surface={surface} id={`general-${number.id}`} title="General">
            {general}
            <DefinitionList className="mt-2">
              <Detail label="Name">{number.label}</Detail>
              <Detail label="Used for"><Badge>{PURPOSE_LABEL[number.purpose]}</Badge></Detail>
            </DefinitionList>
          </NumberSection>
          <NumberSection surface={surface} id={`usage-${number.id}`} title="Usage">
            <DefinitionList>
              <Detail label="Can do">{capabilities.length ? capabilities.join(' · ') : 'Nothing is switched on'}</Detail>
              <Detail label="Outbound calls">
                {number.outboundRestriction
                  ? `Paused: ${number.outboundRestriction.reason}`
                  : OUTBOUND_USES.filter((use) => number.outboundUses.includes(use)).map((use) => OUTBOUND_USE_NAME[use]).join(' · ') || 'None'}
              </Detail>
            </DefinitionList>
            {usesUndecided(number) ? <Hint className="mt-2">Sales calls stay off until a manager decides.</Hint> : null}
            <Hint className="mt-2">Your role, {data.roleName}, cannot change how this number is used.</Hint>
          </NumberSection>
        </>
      )}

      <NumberSection surface={surface} id={`assignment-${number.id}`} title="Assignment">
        {data.assignments.length === 0 && !number.outboundShared ? (
          <EmptyState>Nobody is assigned to this number.</EmptyState>
        ) : (
          <ul className="flex flex-col gap-1">
            {number.outboundShared ? (
              <li className="flex flex-wrap items-center gap-2 text-sm">
                <span>Everyone who may place calls</span>
                <Badge>Shared</Badge>
                {mayManage ? <ShareNumberForm organizationId={organizationId} phoneNumberId={number.id} shared /> : null}
              </li>
            ) : null}
            {data.assignments.map((assignment) => (
              <li key={assignment.id} className="flex flex-wrap items-center gap-2 text-sm">
                <span>{assignment.name}</span>
                {assignment.isDefault ? <Badge tone="success">Their default</Badge> : null}
                {mayManage ? <ReleaseAssignmentForm organizationId={organizationId} phoneNumberId={number.id} assignmentId={assignment.id} /> : null}
              </li>
            ))}
          </ul>
        )}
        {mayManage && number.voiceOutboundEnabled ? (
          <AssignNumberForm organizationId={organizationId} phoneNumberId={number.id} members={data.assignable} />
        ) : null}
        {mayManage && number.voiceOutboundEnabled && !number.outboundShared ? (
          <div className="mt-3"><ShareNumberForm organizationId={organizationId} phoneNumberId={number.id} shared={false} /></div>
        ) : null}
        {data.iDialFromIt ? (
          <Hint className="mt-3">This is the number you dial from.</Hint>
        ) : data.iAmAssigned && number.voiceOutboundEnabled ? (
          <UseAsMineForm organizationId={organizationId} phoneNumberId={number.id} />
        ) : null}
      </NumberSection>

      <NumberSection surface={surface} id={`routing-${number.id}`} title="Routing">
        {data.routes.length === 0 ? (
          <Hint>No routing is set for this number. Calls to it are not answered by GildOps yet.</Hint>
        ) : (
          <ul className="text-sm">
            {data.routes.map((route) => <li key={route.id}>{route.name}</li>)}
          </ul>
        )}
        <Hint className="mt-2">
          Routing is set under <Link href={`/organizations/${organizationId}/comms/configuration/calling#routing`} className="underline underline-offset-4">Calling & routing</Link>.
        </Hint>
      </NumberSection>

      <NumberSection surface={surface} id={`status-${number.id}`} title="Status">
        <DefinitionList>
          <Detail label="Carrier"><Badge tone={READINESS_TONE[number.readiness]}>{READINESS_LABEL[number.readiness]}</Badge></Detail>
          <Detail label="Outbound">{number.outboundRestriction ? <Badge tone="danger">Paused</Badge> : number.voiceOutboundEnabled ? 'Places calls' : 'Places no calls'}</Detail>
        </DefinitionList>
        <Hint className="mt-2">{READINESS_EXPLANATION[number.readiness]}</Hint>
      </NumberSection>
    </>
  );
}
