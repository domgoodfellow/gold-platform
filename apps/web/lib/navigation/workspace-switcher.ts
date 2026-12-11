import { projectShell, topLevelSections, workspaceNavigation, type NavItem, type ShellSection } from '@/lib/navigation/shell';
import { AREAS } from '@/lib/navigation/workspaces';
import { ALL_CAPABILITIES } from '@/lib/domain/tenancy/capabilities';
import { unifiedDirectory, unifiedNavigation } from '@/lib/navigation/unified-layout';
import type { NavigationLayout } from '@/lib/navigation/layout-preference';

/**
 * The workspaces a person can switch to directly from wherever they are: the sidebar heading, the
 * collapsed rail and the phone's location menu all draw this one list. Each entry is the projection's
 * own workspace row, so its address is the workspace's Dashboard (or, for a member who may only
 * configure it, its first settings page) and nothing here is offered that the directory at Home
 * does not already offer the same person.
 */
export type WorkspaceSwitcher = { items: NavItem[]; current: string | null };

export function workspaceSwitcher(sections: readonly ShellSection[], pathname: string, layout: NavigationLayout): WorkspaceSwitcher {
  if (layout === 'unified') {
    const owner = unifiedNavigation(sections, pathname).owner;
    const items = unifiedDirectory(sections);
    return { items, current: items.some((item) => item.key === owner) ? owner : null };
  }
  const items = (topLevelSections(sections).find((section) => section.key === 'workspaces')?.items ?? [])
    .map(({ key, label, href, section }) => ({ key, label, href, section }));
  const entered = workspaceNavigation(sections, pathname)?.workspace.key ?? null;
  return { items, current: items.some((item) => item.key === entered) ? entered : null };
}

/**
 * Where a layout sample is drawn: a page inside the person's own first operating workspace (CRM
 * where they have it), so both layouts show the same workspace, labels and selected page. Home where
 * they have no workspace at all.
 */
export function layoutSampleAddress(sections: readonly ShellSection[]): string | null {
  const rows = workspaceRows(sections);
  const row = rows.find((item) => item.key === 'workspace-crm' && !item.configurationOnly) ?? rows.find((item) => !item.configurationOnly);
  if (row) return row.destinations?.find((item) => item.key !== 'workspace-dashboard')?.href ?? row.href;
  return sections.find((section) => section.key === 'home')?.items.find((item) => item.key === 'home')?.href ?? null;
}

const workspaceRows = (sections: readonly ShellSection[]) => topLevelSections(sections).find((section) => section.key === 'workspaces')?.items ?? [];

/** Whether the sections are a business's own, with at least one workspace to draw a sample in. */
export function hasWorkspaceSample(sections: readonly ShellSection[]): boolean {
  return workspaceRows(sections).length > 0;
}

/** Placeholder business for the sample below; its addresses are never followed. */
export const SAMPLE_ORGANIZATION_ID = '00000000-0000-4000-8000-000000000000';

/**
 * A sample business with every workspace, for drawing the layouts where no business's own sidebar is
 * at hand (personal Settings, outside any business). Both layouts draw the same sample.
 */
export function sampleShellSections(): ShellSection[] {
  return projectShell({
    organizationId: SAMPLE_ORGANIZATION_ID,
    enabledModules: new Set(['reception', 'billing', 'automations', 'assets']),
    featureAvailability: new Set(AREAS.flatMap((area) => area.featureKeys ?? [])),
    capabilities: new Set(ALL_CAPABILITIES),
    schedulableWork: true,
  });
}
