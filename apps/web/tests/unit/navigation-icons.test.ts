import { describe, expect, it } from 'vitest';
import type { LucideIcon } from 'lucide-react';
import { BarChart3, ChartColumn } from 'lucide-react';
import { NAV_ICONS, SHARED_NAV_ICONS, navIcon } from '@/components/navigation/navigation-icons';
import { AREAS } from '@/lib/navigation/workspaces';
import { projectShell, shellHomeItem, topLevelSections, withAdministration, workspaceNavigation, type NavItem, type ShellSection } from '@/lib/navigation/shell';
import { continuousHome, continuousNavigation } from '@/lib/navigation/continuous-layout';
import { unifiedNavigation } from '@/lib/navigation/unified-layout';
import { PLATFORM_CAPABILITIES } from '@/lib/domain/platform/permissions';
import { ALL_CAPABILITIES } from '@/lib/domain/tenancy/capabilities';

/**
 * Destinations on screen together never share a glyph. The continuous layout draws every
 * destination at once, so the whole authorized projection is one screen there; the other layouts
 * draw one workspace's rows at a time. Documented exceptions live beside the map (`SHARED_NAV_ICONS`).
 */
const ORG = '11111111-1111-4111-8111-111111111111';
const base = `/organizations/${ORG}`;
const everything = (): ShellSection[] => withAdministration(projectShell({
  organizationId: ORG,
  enabledModules: new Set(['billing', 'assets', 'automations', 'reporting', 'reception', 'integrations', 'card_payments', 'portal', 'booking', 'assistant']),
  featureAvailability: new Set(AREAS.flatMap((area) => area.featureKeys ?? [])),
  capabilities: new Set(ALL_CAPABILITIES),
  schedulableWork: true,
}), ORG, new Set(PLATFORM_CAPABILITIES));

const allowed = (a: string, b: string) => SHARED_NAV_ICONS.some((shared) => shared.keys.includes(a) && shared.keys.includes(b));
const base_key = (key: string) => key.slice(key.lastIndexOf('/') + 1);

/** Pairs of rows drawn together with the same icon, apart from the documented exceptions. */
function collisions(rows: readonly NavItem[]): string[] {
  const seen = new Map<LucideIcon, string>();
  const found: string[] = [];
  for (const row of rows) {
    const icon = navIcon(row.key);
    if (!icon) continue;
    const other = seen.get(icon);
    if (other && base_key(other) !== base_key(row.key) && !allowed(base_key(other), base_key(row.key))) found.push(`${other} / ${row.key}`);
    if (!other) seen.set(icon, row.key);
  }
  return found;
}

const primary = (sections: readonly ShellSection[], home: NavItem | undefined) => [
  ...(home ? [home] : []),
  ...topLevelSections(sections).flatMap((section) => section.items).filter((item) => item.key === 'calendar' || item.key === 'library'),
];

describe('navigation icons', () => {
  it('treats one icon exported under two names as the same icon', () => {
    expect(BarChart3).toBe(ChartColumn);
  });

  it('draws every row of the continuous sidebar, Dashboard to Administration, with its own glyph', () => {
    const sections = everything();
    const view = continuousNavigation(sections, `${base}/crm/contacts`);
    const rows = [...primary(sections, continuousHome(sections)), ...view.groups.flatMap((group) => group.items), ...view.administration];
    for (const row of rows) expect(navIcon(row.key), `${row.key} has no icon`).toBeDefined();
    expect(collisions(rows)).toEqual([]);
  });

  it('keeps the known pairs apart: conversations and templates, cases and work, queues, runs, calendars, portal and reports', () => {
    const pairs: [string, string][] = [
      ['comms-inbox', 'automation-messages'], ['support-cases', 'work'], ['support-queue-workbench', 'ai-evaluations'],
      ['support-queue-workbench', 'studio-forms'], ['ai-evaluations', 'studio-forms'], ['ai-activity', 'automation-activity'],
      ['calendar', 'schedule'], ['marketing-audiences', 'studio-portal'], ['marketing-performance', 'finance-reports'],
      ['support-reports', 'finance-reports'],
    ];
    for (const [a, b] of pairs) expect(NAV_ICONS[a], `${a} / ${b}`).not.toBe(NAV_ICONS[b]);
  });

  it('draws each entered workspace and Administration with its own glyphs in the other layouts', () => {
    const sections = everything();
    const homes = topLevelSections(sections).find((section) => section.key === 'workspaces')!.items;
    for (const workspace of homes) {
      const context = workspaceNavigation(sections, workspace.href);
      if (!context) continue;
      const rows = [...primary(sections, shellHomeItem(sections)), ...context.sections.flatMap((section) => section.items)];
      expect(collisions(rows), workspace.key).toEqual([]);
      const unified = unifiedNavigation(sections, workspace.href);
      expect(collisions([...primary(sections, shellHomeItem(sections)), ...unified.sections.flatMap((section) => section.items)]), `${workspace.key} unified`).toEqual([]);
    }
    const administration = workspaceNavigation(sections, `${base}/administration`)!;
    expect(collisions(administration.sections.flatMap((section) => section.items))).toEqual([]);
  });
});
