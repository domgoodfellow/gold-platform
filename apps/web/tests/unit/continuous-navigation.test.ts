import { describe, expect, it } from 'vitest';
import { AREAS, areaHref } from '@/lib/navigation/workspaces';
import { activeItemKey, projectShell, reachableItems, withAdministration, type NavItem, type ShellInput } from '@/lib/navigation/shell';
import { interfaceDesignHref } from '@/lib/interface-design';
import { continuousHome, continuousNavigation } from '@/lib/navigation/continuous-layout';
import { workspaceSwitcher } from '@/lib/navigation/workspace-switcher';
import { PLATFORM_CAPABILITIES } from '@/lib/domain/platform/permissions';
import { ALL_CAPABILITIES, type Capability } from '@/lib/domain/tenancy/capabilities';

/** Preview branch: the continuous layout arranges the authorized projection; it never widens it. */
const ORG = '11111111-1111-4111-8111-111111111111';
const base = `/organizations/${ORG}`;
const MODULES = ['billing', 'assets', 'automations', 'reporting', 'reception', 'integrations', 'card_payments'];
const gate = (capabilities: readonly Capability[] = ALL_CAPABILITIES, overrides: Partial<ShellInput> = {}): ShellInput => ({
  organizationId: ORG, enabledModules: new Set(MODULES), featureAvailability: new Set(AREAS.flatMap((area) => area.featureKeys ?? [])), capabilities: new Set(capabilities), schedulableWork: true, ...overrides,
});
const project = (capabilities?: readonly Capability[], overrides?: Partial<ShellInput>) => projectShell(gate(capabilities, overrides));
const rows = (view: ReturnType<typeof continuousNavigation>): NavItem[] => {
  const walk = (item: NavItem): NavItem[] => [item, ...(item.children ?? []).flatMap(walk)];
  return view.groups.flatMap((group) => group.items.flatMap(walk));
};
const asSections = (view: ReturnType<typeof continuousNavigation>) => view.groups.map((group) => ({ key: 'workspaces' as const, label: null, items: group.items }));

describe('the continuous sidebar', () => {
  const view = continuousNavigation(project(), `${base}/crm/contacts`);

  it('draws every workspace, in the projection’s order, under its own name, with nothing to enter', () => {
    expect(view.context).toBeNull();
    expect(view.groups.map((group) => [group.key, group.label])).toEqual(
      workspaceSwitcher(project(), `${base}/home`, 'contextual').items.map((item) => [item.key, item.label]),
    );
  });

  it('lists each workspace’s operating pages directly, with no Dashboard row and no workspace Settings for an operator', () => {
    expect(view.groups.find((group) => group.key === 'workspace-crm')!.items.map((item) => item.label)).toEqual(['Contacts', 'Leads', 'Pipeline']);
    expect(view.groups.find((group) => group.key === 'workspace-communications')!.items.map((item) => item.label)).toEqual(['Dialer', 'Conversations']);
    expect(view.groups.find((group) => group.key === 'workspace-field')!.items.map((item) => item.label)).toEqual(['Work items', 'Schedule', 'Resources', 'Locations', 'Equipment & Assets']);
    for (const item of rows(view)) {
      expect(item.key, item.label).not.toMatch(/workspace-dashboard|workspace-configuration/);
    }
  });

  it('keeps Tasks, relationship stages and other contextual pages out of the sidebar', () => {
    const labels = rows(view).map((item) => item.label);
    for (const contextual of ['Tasks', 'Relationship stages', 'Opportunities', 'Numbers', 'Search CRM']) expect(labels).not.toContain(contextual);
  });

  it('adds nothing the projection does not already offer the same person', () => {
    for (const capabilities of [ALL_CAPABILITIES, ['customer.read', 'call.place'] as Capability[], ['field.manage'] as Capability[]]) {
      const sections = project(capabilities);
      const offered = new Set(reachableItems(sections).map((item) => item.href));
      for (const item of rows(continuousNavigation(sections, `${base}/home`))) expect(offered.has(item.href), item.href).toBe(true);
    }
  });

  it('selects the page an address belongs to, including its records and the editors it owns', () => {
    expect(activeItemKey(asSections(view), `${base}/crm/contacts/22222222-2222-4222-8222-222222222222`)).toBe('customers');
    expect(activeItemKey(asSections(view), `${base}/crm/contacts/stages`)).toBe('customers');
    expect(activeItemKey(asSections(view), `${base}/crm/opportunities/22222222-2222-4222-8222-222222222222`)).toBe('opportunity-pipeline');
    expect(activeItemKey(asSections(view), `${base}/finance/invoices`)).toBe('finance-invoices');
  });

  it('treats a workspace Dashboard as a view of the organization Dashboard, never as a row of its own', () => {
    expect(continuousNavigation(project(), `${base}/crm`).overview).toBe('workspace-crm');
    expect(continuousNavigation(project(), `${base}/finance`).overview).toBe('workspace-finance');
    expect(continuousNavigation(project(), `${base}/crm/contacts`).overview).toBeNull();
    expect(continuousHome(project())).toMatchObject({ key: 'home', label: 'Dashboard', href: areaHref(ORG, 'home') });
  });

  it('hides a workspace with nothing in it for this person, and leaves Marketing out without its permission', () => {
    const limited = continuousNavigation(project(['customer.read', 'customer.create']), `${base}/home`);
    expect(limited.groups.map((group) => group.key)).not.toContain('workspace-marketing');
    for (const group of limited.groups) expect(group.items.length, group.key).toBeGreaterThan(0);
  });

  it('keeps a configuration-only member’s one way in: the workspace’s Settings', () => {
    const navigation = continuousNavigation(project(['field.manage']), `${base}/home`);
    const comms = navigation.groups.find((group) => group.key === 'workspace-communications')!;
    expect(comms.items.map((item) => item.key)).toEqual(['workspace-communications/workspace-configuration']);
    expect(rows(navigation).some((item) => item.href === `${base}/comms`)).toBe(false);
    const keys = rows(navigation).map((item) => item.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('leaves Schedule out where the business has no scheduled work', () => {
    const navigation = continuousNavigation(project(ALL_CAPABILITIES, { schedulableWork: false }), `${base}/home`);
    expect(rows(navigation).map((item) => item.label)).not.toContain('Schedule');
  });
});

describe('Administration and staff tools', () => {
  const staff = withAdministration(project(), ORG, new Set(PLATFORM_CAPABILITIES));

  it('keeps Administration a separate entry beneath the workspaces, and an entered context of its own', () => {
    const outside = continuousNavigation(staff, `${base}/home`);
    expect(outside.administration.map((item) => item.key)).toEqual(['administration']);
    expect(rows(outside).some((item) => item.section === 'administration')).toBe(false);
    const inside = continuousNavigation(staff, `${base}/administration`);
    expect(inside.context?.workspace.key).toBe('administration');
    expect(inside.groups).toEqual([]);
    // One row named Dashboard: the organization's. Administration's landing is its Overview here.
    const labels = inside.context!.sections.flatMap((section) => section.items.map((item) => item.label));
    expect(labels).toContain('Overview');
    expect(labels).not.toContain('Dashboard');
  });

  it('draws Navigation design in Administration’s Developer group for staff who hold it, never under Studio', () => {
    const studio = continuousNavigation(staff, `${base}/home`).groups.find((group) => group.key === 'workspace-studio')!;
    expect(studio.items.some((item) => item.key.startsWith('studio-interface'))).toBe(false);
    const inside = continuousNavigation(staff, interfaceDesignHref(ORG));
    expect(inside.context?.workspace.key).toBe('administration');
    expect(activeItemKey(inside.context!.sections, interfaceDesignHref(ORG))).toBe('platform-navigation-design');
    const healthOnly = withAdministration(project(), ORG, new Set(['platform.health'] as const));
    expect(reachableItems(healthOnly).some((item) => item.key === 'platform-navigation-design')).toBe(false);
  });
});
