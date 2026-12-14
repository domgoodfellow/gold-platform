import { describe, expect, it } from 'vitest';
import { sectionAccess } from '@/lib/application/library/section-access';
import { templateOwners } from '@/lib/application/library/template-owners';
import { configTarget, configTargetOffered, type ConfigGate } from '@/lib/navigation/workspaces';
import type { Capability } from '@/lib/domain/tenancy/capabilities';

/**
 * A Library section says it is restricted only when the person's role is what keeps it empty for
 * them; a business that has nothing there for anyone still reads as empty.
 */
const knowledge = (gate: ConfigGate) => sectionAccess((g) => configTargetOffered(configTarget('ai-agents'), g), gate);
const templates = (gate: ConfigGate) => sectionAccess((g) => templateOwners('org', g).length > 0, gate);
const business = (features: string[], ...capabilities: Capability[]): ConfigGate => ({
  enabledModules: new Set(['automations']),
  featureAvailability: new Set(features),
  schedulableWork: true,
  capabilities: new Set(capabilities),
});

describe('Library section access', () => {
  it('opens Knowledge to someone who may manage agents', () => {
    expect(knowledge(business(['agent_tools'], 'organization.manage'))).toBe('open');
  });

  it('says Knowledge is restricted when agents exist here but the role cannot manage them', () => {
    expect(knowledge(business(['agent_tools'], 'field.manage'))).toBe('restricted');
  });

  it('leaves Knowledge empty, not restricted, where the business has no agent tools', () => {
    expect(knowledge(business([], 'field.manage'))).toBe('none');
    expect(knowledge(business([], 'organization.manage'))).toBe('none');
  });

  it('says Templates is restricted when the role opens none of the pages that keep them', () => {
    expect(templates(business(['rule_authoring']))).toBe('restricted');
    expect(templates(business(['rule_authoring'], 'field.manage'))).toBe('open');
  });
});
