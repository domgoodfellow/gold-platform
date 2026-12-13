import { describe, expect, it } from 'vitest';
import { dashboardViewHref, dashboardViewWorkspace } from '@/lib/application/home/dashboard-view';
import { projectShell, type ShellInput } from '@/lib/navigation/shell';
import { AREAS, MODULES } from '@/lib/navigation/workspaces';
import { ALL_CAPABILITIES, type Capability } from '@/lib/domain/tenancy/capabilities';

/** `/home?view=` names a Dashboard detail view (ADR-064): only a known workspace this person's shell offers. */
const ORG = '11111111-1111-4111-8111-111111111111';
const base = `/organizations/${ORG}`;
const project = (capabilities: readonly Capability[] = ALL_CAPABILITIES, overrides: Partial<ShellInput> = {}) => projectShell({
  organizationId: ORG, enabledModules: new Set(MODULES.map((module) => module.key)), featureAvailability: new Set(AREAS.flatMap((area) => area.featureKeys ?? [])),
  capabilities: new Set(capabilities), schedulableWork: true, ...overrides,
});

describe('Dashboard detail views', () => {
  it('understands workspace keys and the name Work, and nothing else', () => {
    expect(dashboardViewWorkspace('crm')).toBe('crm');
    expect(dashboardViewWorkspace('communications')).toBe('communications');
    expect(dashboardViewWorkspace('work')).toBe('field');
    for (const view of [undefined, '', 'CRM', 'comms', 'home', 'administration', '../settings', ['crm'], 7]) expect(dashboardViewWorkspace(view), String(view)).toBeNull();
  });

  it('opens the business area’s own page from the authorized projection', () => {
    const sections = project();
    expect(dashboardViewHref(ORG, sections, 'crm')).toBe(`${base}/crm`);
    expect(dashboardViewHref(ORG, sections, 'communications')).toBe(`${base}/comms`);
    expect(dashboardViewHref(ORG, sections, 'finance')).toBe(`${base}/finance`);
    expect(dashboardViewHref(ORG, sections, 'ai')).toBe(`${base}/ai`);
    expect(dashboardViewHref(ORG, sections, 'studio')).toBe(`${base}/studio`);
    expect(dashboardViewHref(ORG, sections, 'work')).toBe(`${base}/field`);
  });

  it('offers nothing for a workspace this person or plan does not have, so Home simply stays', () => {
    expect(dashboardViewHref(ORG, project(['customer.read']), 'communications')).toBeNull();
    expect(dashboardViewHref(ORG, project(['customer.read']), 'automations')).toBeNull();
    expect(dashboardViewHref(ORG, project(['customer.read']), 'crm')).toBe(`${base}/crm`);
    expect(dashboardViewHref(ORG, project(ALL_CAPABILITIES, { enabledModules: new Set(), featureAvailability: new Set() }), 'communications')).toBeNull();
    expect(dashboardViewHref(ORG, project(), 'nonsense')).toBeNull();
    // A configuration-only member's row opens settings, which is not a Dashboard view.
    expect(project(ALL_CAPABILITIES, { enabledModules: new Set(), featureAvailability: new Set() }).flatMap((section) => section.items).find((item) => item.key === 'workspace-communications')?.href).toContain('/configuration/');
  });
});
