import { organizationIdFromPath } from '@/lib/route/platform-context';
import { platformSubpath } from '@/lib/navigation/administration';
import { shellHomeItem, topLevelSections, workspaceNavigation, type ContextNavigation, type NavItem, type ShellSection } from '@/lib/navigation/shell';

/**
 * The continuous layout (preview branch), composed from the authorized projection `projectShell`
 * already produced. Like the unified layout it decides arrangement only: every row is a row the
 * contextual layout offers the same person, with the same address and label, so it can never widen
 * what anybody may open.
 *
 * Every workspace's operating pages sit permanently under a plain, non-interactive heading, in the
 * projection's own workspace order. There is no workspace to enter, expand or leave, and no
 * per-workspace Dashboard row: the organization Dashboard (Home's address, named Dashboard here)
 * gathers each workspace's summary and opens its overview. Administration stays its own entered
 * context, unchanged.
 */

export type ContinuousGroup = {
  /** The workspace row's key, unique among groups. */
  key: string;
  /** The workspace's name, drawn as the group's heading. */
  label: string;
  items: NavItem[];
};

export type ContinuousNavigation = {
  /** The entered Administration context, or null for the continuous sidebar. */
  context: ContextNavigation | null;
  groups: ContinuousGroup[];
  /** Administration's entry, drawn apart beneath the workspaces for staff who have it. */
  administration: NavItem[];
  /**
   * The workspace whose overview (its existing Dashboard route) is the current address. There is no
   * row for it, so the organization Dashboard row carries the selection: the overview is a view of it.
   */
  overview: string | null;
};

const workspaceRows = (sections: readonly ShellSection[]) => topLevelSections(sections).find((section) => section.key === 'workspaces')?.items ?? [];

/**
 * A key unique to this group for a row every workspace can have (its Settings), so one selected row
 * never marks another group's. Operating destinations are already unique across workspaces.
 */
function own(group: string, item: NavItem): NavItem {
  return { ...item, key: `${group}/${item.key}` };
}

/**
 * One workspace's rows: its operating destinations, then GildOps' staff design tools where the
 * projection added them. A member who may only configure the workspace has no operating page, so
 * its Settings stand in, keeping the one way in the contextual layout gives them.
 */
function workspaceGroup(row: NavItem): ContinuousGroup | null {
  const pages = (row.destinations ?? []).filter((page) => page.key !== 'workspace-dashboard');
  const items = [
    ...pages,
    ...(row.design ? [row.design] : []),
    ...(pages.length === 0 && row.configuration ? [own(row.key, row.configuration)] : []),
  ];
  return items.length ? { key: row.key, label: row.label, items } : null;
}

/**
 * Administration's landing in the continuous layout. The organization's own row is named Dashboard
 * there, so Administration's landing takes the name the unified layout already gives an entered
 * context's landing (Studio's Overview, ADR-056): in the sidebar, the breadcrumb and the page heading.
 */
export const CONTINUOUS_ADMINISTRATION_LANDING = 'Overview';

/** The organization's landing row, named for what it is in this layout. */
export function continuousHome(sections: readonly ShellSection[]): NavItem | undefined {
  const home = shellHomeItem(sections);
  return home ? { ...home, label: 'Dashboard' } : undefined;
}

/** What the sidebar draws in the continuous layout at `pathname`. */
export function continuousNavigation(sections: readonly ShellSection[], pathname: string): ContinuousNavigation {
  const path = pathname.split(/[?#]/)[0].replace(/\/$/, '');
  const organizationId = organizationIdFromPath(path) ?? organizationIdFromPath(shellHomeItem(sections)?.href ?? '');
  const administration = topLevelSections(sections).find((section) => section.key === 'administration')?.items ?? [];

  if (organizationId && platformSubpath(path) !== null) {
    const entered = workspaceNavigation(sections, path);
    const overview = (item: NavItem): NavItem => (item.key === 'platform-overview' ? { ...item, label: CONTINUOUS_ADMINISTRATION_LANDING } : item);
    if (entered) return { context: { ...entered, sections: entered.sections.map((section) => ({ ...section, items: section.items.map(overview) })) }, groups: [], administration: [], overview: null };
  }

  const rows = workspaceRows(sections);
  const overview = rows.find((row) => row.destinations?.some((page) => page.key === 'workspace-dashboard' && page.href === path))?.key ?? null;
  return {
    context: null,
    groups: rows.map(workspaceGroup).filter((group): group is ContinuousGroup => Boolean(group)),
    administration,
    overview,
  };
}
