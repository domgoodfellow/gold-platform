import { describe, expect, it } from 'vitest';
import { AREAS, areaHref } from '@/lib/navigation/workspaces';
import { activeItemKey, projectShell, reachableItems, withAdministration, withInterfaceDesign, type NavItem, type ShellInput, type ShellSection } from '@/lib/navigation/shell';
import { CREATION_WORKSPACES, OPERATIONS_WORKSPACES, unifiedNavigation } from '@/lib/navigation/unified-layout';
import { workspaceSwitcher } from '@/lib/navigation/workspace-switcher';
import { workspaceNavigation } from '@/lib/navigation/shell';
import { interfaceDesignHref } from '@/lib/interface-design';
import { PLATFORM_CAPABILITIES, type PlatformCapability } from '@/lib/domain/platform/permissions';
import { ALL_CAPABILITIES, type Capability } from '@/lib/domain/tenancy/capabilities';

/** ADR-056: the unified layout arranges the authorized projection; it never widens it. */
const ORG = '11111111-1111-4111-8111-111111111111';
const base = `/organizations/${ORG}`;
const MODULES = ['billing', 'assets', 'automations', 'reporting', 'reception', 'integrations', 'card_payments'];
const gate = (capabilities: readonly Capability[] = ALL_CAPABILITIES, overrides: Partial<ShellInput> = {}): ShellInput => ({
  organizationId: ORG, enabledModules: new Set(MODULES), featureAvailability: new Set(AREAS.flatMap((area) => area.featureKeys ?? [])), capabilities: new Set(capabilities), schedulableWork: true, ...overrides,
});
const project = (capabilities?: readonly Capability[], overrides?: Partial<ShellInput>) => projectShell(gate(capabilities, overrides));
const flat = (sections: readonly ShellSection[]): NavItem[] => {
  const walk = (item: NavItem): NavItem[] => [item, ...(item.children ?? []).flatMap(walk)];
  return sections.flatMap((section) => section.items.flatMap(walk));
};
const group = (sections: readonly ShellSection[], key: string) => sections.flatMap((section) => section.items).find((item) => item.key === key);

describe('the operations sidebar', () => {
  const view = unifiedNavigation(project(), `${base}/crm/contacts`);

  it('keeps the six operating workspaces as groups in one sidebar, then Automations, AI, Studio and Settings', () => {
    expect(view.context).toBeNull();
    expect(view.sections.map((section) => section.key)).toEqual(['operations', 'creation']);
    expect(view.sections[0].items.map((item) => item.key)).toEqual(OPERATIONS_WORKSPACES.map((key) => `workspace-${key}`));
    expect(view.sections[1].items.map((item) => [item.key, item.href])).toEqual([
      ['workspace-automations', `${base}/automations`], ['workspace-ai', `${base}/ai`], ['workspace-studio', `${base}/studio`], ['settings', `${base}/settings`],
    ]);
  });

  it('links each heading to its Dashboard exactly once, and never repeats Dashboard as a child', () => {
    for (const row of [...view.sections[0].items, ...view.sections[1].items.filter((item) => item.children)]) {
      expect(row.exact, row.key).toBe(true);
      expect(row.children?.some((child) => child.href === row.href), row.key).toBe(false);
      expect(row.children?.some((child) => child.label === 'Dashboard'), row.key).toBe(false);
    }
    expect(group(view.sections, 'workspace-crm')).toMatchObject({ label: 'CRM', href: `${base}/crm` });
    expect(group(view.sections, 'workspace-crm')!.children!.map((child) => child.label)).toEqual(['Contacts', 'Pipeline']);
    expect(group(view.sections, 'workspace-communications')!.children!.map((child) => child.label).slice(0, 2)).toEqual(['Dialer', 'Conversations']);
    expect(group(view.sections, 'workspace-field')!.children!.map((child) => child.label)).toEqual(['Work items', 'Schedule', 'Resources', 'Locations', 'Equipment & Assets']);
    expect(group(view.sections, 'workspace-finance')!.children!.map((child) => child.label)).toEqual(['Catalog & Pricing', 'Subscriptions', 'Quotes', 'Invoices', 'Payments', 'Costs', 'Economics', 'Financial reports']);
  });

  it('keeps keys unique within the sidebar, so one selected row never marks another workspace', () => {
    const keys = flat(view.sections).map((item) => item.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('offers no address the contextual projection does not already offer this person', () => {
    for (const capabilities of [ALL_CAPABILITIES, ['customer.read'], ['field.manage'], ['call.place'], [] as Capability[]] as const) {
      const sections = project(capabilities);
      const offered = new Set(reachableItems(sections).flatMap((item) => [item.href, ...(item.activeHrefs ?? [])]));
      for (const path of ['crm/contacts', 'ai/agents', 'automations/workflows']) {
        for (const item of flat(unifiedNavigation(sections, `${base}/${path}`).sections)) {
          if (item.key === 'settings') continue;
          expect(offered.has(item.href), `${capabilities.join(',')} ${path}: ${item.href}`).toBe(true);
        }
      }
    }
  });

  it.each([
    ['crm/contacts/123', 'workspace-crm', 'workspace-crm/customers'],
    ['crm/opportunities/123', 'workspace-crm', 'workspace-crm/opportunity-pipeline'],
    ['calls', 'workspace-communications', 'workspace-communications/calls'],
    ['support/cases', 'workspace-support', 'workspace-support/support-cases'],
    ['schedule', 'workspace-field', 'workspace-field/schedule'],
    ['work/123', 'workspace-field', 'workspace-field/work'],
    ['crm/configuration/fields', 'workspace-crm', 'workspace-crm/customers'],
    ['crm', 'workspace-crm', 'workspace-crm'],
  ])('at %s, opens %s and selects %s', (path, owner, active) => {
    const navigation = unifiedNavigation(project(), `${base}/${path}`);
    expect(navigation.owner).toBe(owner);
    expect(activeItemKey(navigation.sections, `${base}/${path}`)).toBe(active);
  });

  it('opens the owning group for a contextual page that has no row of its own', () => {
    const navigation = unifiedNavigation(project(), `${base}/crm/tasks`);
    expect(navigation.owner).toBe('workspace-crm');
    expect(activeItemKey(navigation.sections, `${base}/crm/tasks`)).toBeNull();
  });

  it('filters entitlement, role and shape exactly as the contextual layout does', () => {
    const noContacts = unifiedNavigation(project(ALL_CAPABILITIES.filter((capability) => capability !== 'customer.read')), `${base}/home`);
    // Contacts is withheld; its editors stay reachable through CRM's Settings, as in the contextual layout.
    expect(group(noContacts.sections, 'workspace-crm')!.children!.map((child) => child.label)).toEqual(['Pipeline', 'Settings']);
    const noMarketing = unifiedNavigation(project(ALL_CAPABILITIES.filter((capability) => !capability.startsWith('marketing.'))), `${base}/home`);
    expect(group(noMarketing.sections, 'workspace-marketing')).toBeUndefined();
    const noReception = unifiedNavigation(project(ALL_CAPABILITIES, { enabledModules: new Set(), featureAvailability: new Set() }), `${base}/home`);
    // Not entitled to calling or messaging: no Dashboard, Dialer or Conversations, only the settings a manager still owns.
    const comms = group(noReception.sections, 'workspace-communications')!;
    expect(comms.group).toBe(true);
    expect(flat([{ key: 'operations', label: null, items: [comms] }]).some((item) => [`${base}/comms`, `${base}/calls`, `${base}/comms/inbox`].includes(item.href))).toBe(false);
    const notScheduled = unifiedNavigation(project(ALL_CAPABILITIES, { schedulableWork: false }), `${base}/home`);
    expect(group(notScheduled.sections, 'workspace-field')!.children!.map((child) => child.label)).not.toContain('Schedule');
  });

  it('gives a configuration-only member a heading with no Dashboard link', () => {
    const navigation = unifiedNavigation(project(['field.manage']), `${base}/comms/configuration/calling`);
    const comms = group(navigation.sections, 'workspace-communications')!;
    expect(comms.group).toBe(true);
    expect(comms.exact).toBeUndefined();
    expect(flat(navigation.sections).some((item) => item.href === `${base}/comms`)).toBe(false);
    expect(navigation.owner).toBe('workspace-communications');
  });

  it('keeps another organization’s address out of the selection', () => {
    const navigation = unifiedNavigation(project(), '/organizations/22222222-2222-4222-8222-222222222222/crm/contacts');
    expect(navigation.context).toBeNull();
    expect(navigation.owner).toBeNull();
    expect(activeItemKey(navigation.sections, '/organizations/22222222-2222-4222-8222-222222222222/crm/contacts')).toBeNull();
  });
});

describe('Studio, the creation context', () => {
  it.each(['studio', 'studio/forms/123', 'studio/website'])('enters Studio at %s, with Studio’s own tools only', (path) => {
    const navigation = unifiedNavigation(project(), `${base}/${path}`);
    expect(navigation.context?.workspace).toMatchObject({ key: 'workspace-studio', label: 'Studio', href: `${base}/studio` });
    expect(navigation.context!.sections[0].items.map((item) => item.key)).toEqual(['workspace-dashboard', 'studio-experiences', 'workspace-configuration']);
  });

  it('links the existing editors without moving their routes', () => {
    const items = unifiedNavigation(project(), `${base}/studio/forms/123`).context!.sections[0].items;
    expect(items[0]).toMatchObject({ label: 'Overview', href: `${base}/studio` });
    expect(group([{ key: 'creation', label: null, items }], 'studio-experiences')!.children!.map((child) => child.href)).toEqual(['studio/website', 'studio/portal', 'studio/forms', 'studio/templates'].map((path) => `${base}/${path}`));
  });

  it.each([
    ['ai', 'workspace-ai', 'workspace-ai'],
    ['ai/agents/123', 'workspace-ai', 'workspace-ai/ai-agents'],
    ['automations', 'workspace-automations', 'workspace-automations'],
    ['automations/workflows/new', 'workspace-automations', 'workspace-automations/automation-rules'],
  ])('opens %s in the shared sidebar under its own workspace, not Studio', (path, owner, active) => {
    const navigation = unifiedNavigation(project(), `${base}/${path}`);
    expect(navigation.context).toBeNull();
    expect(navigation.owner).toBe(owner);
    expect(activeItemKey(navigation.sections, `${base}/${path}`)).toBe(active);
    const ai = group(navigation.sections, 'workspace-ai')!;
    expect(ai).toMatchObject({ label: 'AI', href: `${base}/ai`, exact: true });
    // The same pages, in the same places, as the focused layout's AI: agent tools stay under AI's Settings.
    expect(ai.children!.map((child) => child.label)).toEqual(['Agent activity', 'Evaluations', 'Settings']);
    expect(flat([{ key: 'creation', label: null, items: [ai] }]).filter((item) => !item.children).map((item) => item.href)).toEqual(expect.arrayContaining(['ai/agents', 'ai/deployments', 'ai/knowledge', 'ai/tools'].map((page) => `${base}/${page}`)));
    const automations = group(navigation.sections, 'workspace-automations')!;
    expect(automations).toMatchObject({ label: 'Automations', href: `${base}/automations`, exact: true });
    expect(automations.children!.map((child) => child.href)).toEqual(['automations/workflows', 'automations/messages', 'automations/runs'].map((page) => `${base}/${page}`));
  });

  it('gives a member with AI but none of Studio’s editors AI as a workspace, and Studio only its Overview', () => {
    const member = project(['customer.read', 'call.place']);
    expect(unifiedNavigation(member, `${base}/studio`).context!.sections[0].items.map((item) => item.key)).toEqual(['workspace-dashboard']);
    const operations = unifiedNavigation(member, `${base}/ai/activity`);
    expect(operations.context).toBeNull();
    expect(group(operations.sections, 'workspace-ai')!.children!.map((child) => child.key)).toEqual(['workspace-ai/ai-activity', 'workspace-ai/ai-evaluations']);
    expect(group(operations.sections, 'workspace-automations')).toBeUndefined();
    expect(flat(unifiedNavigation(member, `${base}/studio`).sections).some((item) => item.key.startsWith('studio-interface'))).toBe(false);
  });
});

/**
 * ADR-063 point 8: for the same person and business, both layouts offer the same workspaces, by the
 * same names, in the same order, with the same Dashboard, and each workspace's pages under that
 * workspace — never under another.
 */
describe('one workspace identity in both layouts', () => {
  const people: [string, readonly Capability[], Partial<ShellInput>][] = [
    ['owner', ALL_CAPABILITIES, {}],
    ['contacts and calls', ['customer.read', 'call.place'], {}],
    ['field manager', ['field.manage'], {}],
    ['no Automations module', ALL_CAPABILITIES, { enabledModules: new Set(MODULES.filter((key) => key !== 'automations')), featureAvailability: new Set(AREAS.flatMap((area) => area.featureKeys ?? []).filter((key) => !['rule_authoring', 'domain_event_trigger', 'email_action', 'run_history'].includes(key))) }],
  ];
  const leaves = (items: readonly NavItem[]) => flat([{ key: 'workspaces', label: null, items: [...items] }]).filter((item) => !item.children).map((item) => item.href).sort();

  it.each(people)('%s: the switcher lists the same workspaces, names, order and Dashboards', (_, capabilities, overrides) => {
    const sections = project(capabilities, overrides);
    for (const path of ['home', 'crm/contacts', 'ai', 'studio']) {
      expect(workspaceSwitcher(sections, `${base}/${path}`, 'unified').items, path).toEqual(workspaceSwitcher(sections, `${base}/${path}`, 'contextual').items);
    }
  });

  it.each(people)('%s: every workspace keeps its own pages under its own name in both layouts', (_, capabilities, overrides) => {
    const sections = project(capabilities, overrides);
    for (const row of workspaceSwitcher(sections, `${base}/home`, 'contextual').items) {
      const contextual = workspaceNavigation(sections, row.href);
      if (!contextual) continue; // A configuration-only workspace is entered at a settings page, covered above.
      const unified = unifiedNavigation(sections, row.href);
      const drawn = unified.context ? { ...unified.context.workspace, children: unified.context.sections[0].items } : group(unified.sections, row.key)!;
      expect(drawn, row.key).toMatchObject({ label: row.label, href: row.href });
      expect(unified.owner, row.key).toBe(row.key);
      const unifiedPages = unified.context || !drawn.exact ? leaves(drawn.children ?? []) : [row.href, ...leaves(drawn.children ?? [])].sort();
      expect(unifiedPages, row.key).toEqual(leaves(contextual.sections[0].items));
    }
  });

  it('draws every switcher workspace as a sidebar group or Studio’s entry', () => {
    const view = unifiedNavigation(project(), `${base}/home`);
    expect([...OPERATIONS_WORKSPACES, ...CREATION_WORKSPACES, 'studio'].map((key) => `workspace-${key}`).sort())
      .toEqual(workspaceSwitcher(project(), `${base}/home`, 'unified').items.map((item) => item.key).sort());
    for (const item of workspaceSwitcher(project(), `${base}/home`, 'unified').items) expect(group(view.sections, item.key), item.key).toMatchObject({ label: item.label, href: item.href });
  });
});

describe('GildOps-only interface design', () => {
  const staff = (permissions: readonly PlatformCapability[]) => withInterfaceDesign(withAdministration(project(), ORG, new Set(permissions)), ORG);

  it('adds Interface design → Navigation to Studio, and only there', () => {
    const sections = staff(PLATFORM_CAPABILITIES);
    const studio = unifiedNavigation(sections, interfaceDesignHref(ORG));
    expect(studio.context!.sections[0].items.map((item) => item.key)).toContain('studio-interface');
    expect(activeItemKey(studio.sections, interfaceDesignHref(ORG))).toBe('studio-interface-navigation');
    expect(flat(unifiedNavigation(sections, `${base}/home`).sections).some((item) => item.key.startsWith('studio-interface'))).toBe(false);
    expect(flat(unifiedNavigation(project(), `${base}/studio`).sections).some((item) => item.key.startsWith('studio-interface'))).toBe(false);
  });

  it('keeps Administration a separate entered context of the same shell, with its existing registry', () => {
    const sections = staff(PLATFORM_CAPABILITIES);
    const operations = unifiedNavigation(sections, `${base}/home`);
    expect(operations.sections.at(-1)!.items.map((item) => [item.key, item.href])).toEqual([['administration', `${base}/administration`]]);
    const inside = unifiedNavigation(sections, `${base}/administration/providers`);
    expect(inside.context?.workspace.key).toBe('administration');
    expect(activeItemKey(inside.sections, `${base}/administration/providers`)).toBe('platform-providers');
    expect(flat(inside.sections).some((item) => item.key.startsWith('workspace-'))).toBe(false);
    expect(flat(unifiedNavigation(project(), `${base}/home`).sections).some((item) => item.key === 'administration')).toBe(false);
  });
});

it('resolves every workspace group to its registered Dashboard', () => {
  for (const row of unifiedNavigation(project(), `${base}/home`).sections.flatMap((section) => section.items).filter((item) => item.key.startsWith('workspace-'))) {
    expect(row.href.startsWith(`${base}/`)).toBe(true);
    expect(AREAS.some((area) => areaHref(ORG, area.segment) === row.href)).toBe(true);
  }
});
