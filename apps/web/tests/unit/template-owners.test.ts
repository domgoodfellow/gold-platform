import { describe, expect, it } from 'vitest';
import { templateOwners } from '@/lib/application/library/template-owners';
import type { Capability } from '@/lib/domain/tenancy/capabilities';

/** Library → Templates points to each workspace's own templates, only where the person may open them. */
const everything = {
  enabledModules: new Set(['automations']),
  featureAvailability: new Set(['rule_authoring']),
  schedulableWork: true,
};
const with_ = (...capabilities: Capability[]) => ({ ...everything, capabilities: new Set(capabilities) });

describe('Library template owners', () => {
  it('lists every kind of template, each linked to the workspace that owns it', () => {
    expect(templateOwners('org', with_('automation.manage', 'organization.manage', 'field.manage'))).toEqual([
      { key: 'message-templates', label: 'Message templates', owner: 'Automations', href: '/organizations/org/automations/messages' },
      { key: 'studio-templates', label: 'Website, page, section and form templates', owner: 'Studio', href: '/organizations/org/studio/templates' },
      { key: 'checklist-steps', label: 'Checklist steps by work type', owner: 'Work', href: '/organizations/org/work/configuration' },
    ]);
  });

  it('leaves out each owner the person may not open there', () => {
    expect(templateOwners('org', with_('field.manage')).map((entry) => entry.key)).toEqual(['checklist-steps']);
    expect(templateOwners('org', with_('automation.manage')).map((entry) => entry.key)).toEqual(['message-templates']);
    expect(templateOwners('org', with_())).toEqual([]);
  });

  it('leaves out message templates when the business has no Automations', () => {
    const gate = { ...with_('automation.manage', 'organization.manage', 'field.manage'), featureAvailability: new Set<string>(), enabledModules: new Set<string>() };
    expect(templateOwners('org', gate).map((entry) => entry.key)).toEqual(['studio-templates', 'checklist-steps']);
  });

});
