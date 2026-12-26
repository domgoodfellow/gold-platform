import { SectionHeading } from '@/components/surfaces/section';
import { Card } from '@/components/surfaces/card';
import { AI_CAPABILITIES, AI_CAPABILITY_LABEL, type AiCapability, type AiRuntimeAssignment } from '@/lib/domain/ai/runtime';
import { RuntimeAssignmentRow } from './runtime-assignment-row';
import type { RuntimeAccount, RuntimeService } from './runtime-assignment-form';

/** The voice capabilities each run on one provider's service; the database refuses any other pairing. */
const VOICE_PROVIDER: Partial<Record<AiCapability, string>> = { voice_receptionist: 'voice_agent', voice_agent_test: 'elevenlabs' };

/**
 * The one authoritative surface for AI runtime policy — assignments are never edited from a
 * Provider's own page (which only summarises and links back here), so there is one place a person
 * checks to know what answers a capability, not a copy per provider.
 */
export function AiRuntimeWorkspace({
  assignments,
  services,
  accounts,
}: {
  assignments: AiRuntimeAssignment[];
  services: RuntimeService[];
  accounts: RuntimeAccount[];
}) {
  const byCapability = new Map(assignments.map((assignment) => [assignment.capability, assignment]));

  return (
    <div className="flex flex-col gap-6">
      <Card as="section">
        <SectionHeading>Assignments</SectionHeading>
        <ul className="mt-2 flex flex-col divide-y divide-border">
          {AI_CAPABILITIES.map((capability) => (
            <RuntimeAssignmentRow
              key={capability}
              capability={capability}
              label={AI_CAPABILITY_LABEL[capability]}
              assignment={byCapability.get(capability)}
              services={services.filter((service) => (VOICE_PROVIDER[capability] ? service.providerKey === VOICE_PROVIDER[capability] : !Object.values(VOICE_PROVIDER).includes(service.providerKey)))}
              accounts={accounts}
            />
          ))}
        </ul>
      </Card>
    </div>
  );
}
