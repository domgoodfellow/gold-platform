import { describe, expect, it, vi } from 'vitest';
import { AREAS, areaHref } from '@/lib/navigation/workspaces';
import { pageNavigation, projectShell } from '@/lib/navigation/shell';
import { DEFAULT_CHOICE_LAYOUTS, DEFAULT_NAVIGATION_LAYOUT, accountDefaultToSave, defaultChoice, isAccountDefaultLayout, isNavigationLayout, resolveNavigationLayout } from '@/lib/navigation/layout-preference';
import { layoutSampleAddress, workspaceSwitcher } from '@/lib/navigation/workspace-switcher';
import { ALL_CAPABILITIES, type Capability } from '@/lib/domain/tenancy/capabilities';

vi.mock('next/headers', () => ({ cookies: vi.fn() }));
const { navigationOverrideCookie } = await import('@/lib/route/navigation-layout');

/** ADR-063: one person's layout, resolved browser override → account default → application default. */
const ORG = '11111111-1111-4111-8111-111111111111';
const base = `/organizations/${ORG}`;
const project = (capabilities: readonly Capability[] = ALL_CAPABILITIES) => projectShell({
  organizationId: ORG,
  enabledModules: new Set(['reception', 'billing', 'automations', 'assets']),
  featureAvailability: new Set(AREAS.flatMap((area) => area.featureKeys ?? [])),
  capabilities: new Set(capabilities),
  schedulableWork: true,
});

describe('navigation layout resolution', () => {
  it('prefers this browser\'s override, then the account default, then the application default', () => {
    expect(resolveNavigationLayout('unified', 'contextual')).toEqual({ layout: 'unified', accountDefault: 'contextual', browserOverride: 'unified' });
    expect(resolveNavigationLayout(undefined, 'unified')).toEqual({ layout: 'unified', accountDefault: 'unified', browserOverride: null });
    expect(resolveNavigationLayout(undefined, null)).toEqual({ layout: DEFAULT_NAVIGATION_LAYOUT, accountDefault: null, browserOverride: null });
    // The preview branch draws the continuous layout for an account with no choice of its own.
    expect(DEFAULT_NAVIGATION_LAYOUT).toBe('continuous');
  });

  it('offers the continuous layout per browser only: an account default stays one the database accepts', () => {
    expect(resolveNavigationLayout('continuous', 'unified')).toEqual({ layout: 'continuous', accountDefault: 'unified', browserOverride: 'continuous' });
    expect(resolveNavigationLayout(undefined, 'continuous')).toEqual({ layout: DEFAULT_NAVIGATION_LAYOUT, accountDefault: null, browserOverride: null });
    expect(isNavigationLayout('continuous')).toBe(true);
    expect(isAccountDefaultLayout('continuous')).toBe(false);
    expect(['contextual', 'unified'].every(isAccountDefaultLayout)).toBe(true);
  });

  it('offers the application default as a default choice, saved as no stored layout (ADR-068)', () => {
    expect(DEFAULT_CHOICE_LAYOUTS).toEqual(['contextual', 'unified', 'continuous']);
    // An account with nothing saved draws the application default, so that is what its default shows.
    expect(defaultChoice(null)).toBe(DEFAULT_NAVIGATION_LAYOUT);
    expect(defaultChoice('contextual')).toBe('contextual');
    // Choosing it stores nothing; a storable layout is stored as itself. No new stored value exists.
    expect(accountDefaultToSave('continuous')).toBeNull();
    expect(accountDefaultToSave('unified')).toBe('unified');
    expect(resolveNavigationLayout(undefined, accountDefaultToSave('continuous')).layout).toBe('continuous');
  });

  it('treats stale or tampered values as absent, never as an error', () => {
    expect(resolveNavigationLayout('sideways', 'unified').layout).toBe('unified');
    expect(resolveNavigationLayout('', 'nonsense')).toEqual({ layout: DEFAULT_NAVIGATION_LAYOUT, accountDefault: null, browserOverride: null });
    for (const value of [undefined, null, 1, 'UNIFIED', {}]) expect(isNavigationLayout(value)).toBe(false);
  });

  it('keeps one browser override per account, under a name that does not spell out the account', () => {
    const a = navigationOverrideCookie('aaaaaaaa-0000-4000-8000-000000000001');
    const b = navigationOverrideCookie('aaaaaaaa-0000-4000-8000-000000000002');
    expect(a).not.toBe(b);
    expect(a).toBe(navigationOverrideCookie('aaaaaaaa-0000-4000-8000-000000000001'));
    expect(a).toMatch(/^gildops_navigation_[0-9a-f]{16}$/);
    expect(a).not.toContain('aaaaaaaa');
  });
});

describe('direct workspace switching', () => {
  it('offers, in the focused layout, exactly the directory Home offers, with the entered workspace current', () => {
    const sections = project();
    const switcher = workspaceSwitcher(sections, `${base}/crm/contacts`, 'contextual');
    const directory = sections.find((section) => section.key === 'workspaces')!.items.filter((item) => !item.contextOnly);
    expect(switcher.items.map((item) => [item.key, item.href])).toEqual(directory.map((item) => [item.key, item.href]));
    expect(switcher.current).toBe('workspace-crm');
    expect(switcher.items.find((item) => item.key === 'workspace-finance')?.href).toBe(areaHref(ORG, 'finance'));
    expect(workspaceSwitcher(sections, `${base}/home`, 'contextual').current).toBeNull();
  });

  it('offers, in the visible layout, the same workspaces as the focused one, AI and Automations included (ADR-063 point 8)', () => {
    const switcher = workspaceSwitcher(project(), `${base}/ai`, 'unified');
    expect(switcher.items.map((item) => item.key)).toEqual(['workspace-crm', 'workspace-communications', 'workspace-marketing', 'workspace-support', 'workspace-field', 'workspace-finance', 'workspace-automations', 'workspace-ai', 'workspace-studio']);
    expect(switcher.items).toEqual(workspaceSwitcher(project(), `${base}/ai`, 'contextual').items);
    // AI is its own workspace in the visible layout too, not Studio's.
    expect(switcher.current).toBe('workspace-ai');
  });

  it('never offers a workspace the projection withholds, in either layout', () => {
    const full = project().find((section) => section.key === 'workspaces')!.items.map((item) => item.key);
    const restricted = project(['customer.read']);
    const granted = restricted.find((section) => section.key === 'workspaces')!.items;
    expect(granted.length).toBeLessThan(full.length);
    for (const layout of ['contextual', 'unified'] as const) {
      for (const item of workspaceSwitcher(restricted, `${base}/crm/contacts`, layout).items) {
        // Every entry is a row this member's projection holds, at that row's own address.
        expect(granted.some((row) => row.href === item.href)).toBe(true);
      }
    }
  });

  it('adds switching to the phone location menu only inside a workspace, apart from its pages', () => {
    const sections = project();
    const workspaces = workspaceSwitcher(sections, `${base}/crm/contacts`, 'contextual');
    const inside = pageNavigation({ organizationId: ORG, sections, workspaces }, `${base}/crm/contacts`, []);
    expect(inside.workspaces?.items.map((item) => item.key)).toContain('workspace-finance');
    expect(inside.groups.flatMap((group) => group.items).some((item) => item.key === 'workspace-finance')).toBe(false);
    expect(pageNavigation({ organizationId: ORG, sections, workspaces }, `${base}/home`, []).workspaces).toBeUndefined();
  });

  it('draws layout samples at the same page of the person\'s first operating workspace', () => {
    expect(layoutSampleAddress(project())).toBe(areaHref(ORG, 'customers'));
    expect(layoutSampleAddress([])).toBeNull();
  });
});
