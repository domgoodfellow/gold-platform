import { areaHref, areaLabel, type WorkspaceKey } from '@/lib/navigation/workspaces';
import { organizationIdFromPath } from '@/lib/route/platform-context';
import { platformSubpath } from '@/lib/navigation/administration';
import { projectedItems, shellHomeItem, topLevelSections, workspaceNavigation, type ContextNavigation, type NavItem, type ShellSection } from '@/lib/navigation/shell';

/**
 * The unified layout (ADR-056), composed from the authorized projection `projectShell` already
 * produced. It decides arrangement only: every row here is a row the contextual layout offers this
 * person too, with the same address, label and selected state. Nothing is added that the projection
 * did not grant, so the layout can never widen what a person may open.
 *
 * Three scopes:
 * - Operations: the six operating workspaces as groups in one persistent sidebar.
 * - Creation: Automations and AI as groups of their own, beneath them, then Studio, an entered
 *   context for its own Experiences and editors (ADR-063 point 8).
 * - Administration: the existing separate context, unchanged.
 *
 * Every workspace sits under the same workspace, with the same name and Dashboard, as in the
 * contextual layout, and the workspace switcher lists the same workspaces in both.
 */

/** The operating workspaces that share one sidebar, in the order they are drawn. */
export const OPERATIONS_WORKSPACES: readonly WorkspaceKey[] = ['crm', 'communications', 'marketing', 'support', 'field', 'finance'];

/** The authoring workspaces drawn as groups beneath the operating ones, before Studio's entry. */
export const CREATION_WORKSPACES: readonly WorkspaceKey[] = ['automations', 'ai'];

export type UnifiedNavigation = {
  /** The entered context (Studio or Administration), or null for the operations sidebar. */
  context: ContextNavigation | null;
  sections: ShellSection[];
  /** The group the current address belongs to. It opens even where no row is selected (a task, a record). */
  owner: string | null;
};

function workspaceRow(sections: readonly ShellSection[], key: WorkspaceKey): NavItem | undefined {
  return projectedItems(sections).find((item) => item.key === `workspace-${key}`);
}

/** Keys are unique within one rendered context, and every workspace has a Dashboard and a Settings row. */
function within(prefix: string, item: NavItem): NavItem {
  return { ...item, key: `${prefix}/${item.key}`, ...(item.children ? { children: item.children.map((child) => within(prefix, child)) } : {}) };
}

/**
 * One workspace as a group. Its heading links to the workspace Dashboard (so Dashboard is
 * not repeated as a child); a member who may only configure the workspace gets a heading with no
 * page of its own. Its pages, then its Settings, then any staff link, follow beneath it.
 */
function workspaceGroup(row: NavItem, section: 'operations' | 'creation'): NavItem {
  const pages = row.destinations ?? [];
  const dashboard = pages.some((page) => page.key === 'workspace-dashboard');
  const children = [
    ...pages.filter((page) => page.key !== 'workspace-dashboard'),
    ...(row.configuration ? [row.configuration] : []),
    ...(row.administration ? [row.administration] : []),
  ].map((child) => within(row.key, child));
  return {
    key: row.key,
    label: row.label,
    href: row.href,
    section,
    ...(dashboard ? { exact: true } : { group: true }),
    ...(children.length ? { children } : {}),
  };
}

const pagesOf = (row: NavItem | undefined) => (row?.destinations ?? []).filter((page) => page.key !== 'workspace-dashboard');

/**
 * Studio's own context: Overview, Experiences (Website, Customer portal, Forms, Templates), GildOps'
 * Interface design for staff, and Studio's links to shared Settings. Each entry is the projection's
 * own row. AI and Automations are workspaces of their own, reached from the sidebar and from this
 * context's heading like every other workspace.
 */
export function studioContext(sections: readonly ShellSection[], organizationId: string): ContextNavigation | null {
  const studio = workspaceRow(sections, 'studio');
  if (!studio) return null;

  const items: NavItem[] = [];
  const overview = studio.destinations?.find((page) => page.key === 'workspace-dashboard');
  if (overview) items.push({ ...overview, label: 'Overview' });
  const experiences = pagesOf(studio);
  if (experiences.length) items.push({ key: 'studio-experiences', label: 'Experiences', href: experiences[0].href, section: 'creation', group: true, children: experiences });
  if (studio.design) items.push(studio.design);
  if (studio.configuration) items.push(studio.configuration);

  return {
    workspace: studio,
    backHref: areaHref(organizationId, 'home'),
    sections: [{ key: 'workspaces', label: studio.label, items }],
  };
}

/** The Studio row of the sidebar: one way into its context, at Studio's own Dashboard. */
function studioEntry(sections: readonly ShellSection[]): NavItem | undefined {
  const studio = workspaceRow(sections, 'studio');
  return studio ? { key: studio.key, label: studio.label, href: studio.href, section: 'creation' } : undefined;
}

/** What the sidebar draws in the unified layout at `pathname`. */
export function unifiedNavigation(sections: readonly ShellSection[], pathname: string): UnifiedNavigation {
  const path = pathname.split(/[?#]/)[0].replace(/\/$/, '');
  const organizationId = organizationIdFromPath(path) ?? organizationIdFromPath(shellHomeItem(sections)?.href ?? '');
  const entered = organizationId ? workspaceNavigation(sections, path) : null;

  // Administration stays its own entered context, with its existing guard and registry.
  if (entered && platformSubpath(path) !== null) return { context: entered, sections: entered.sections, owner: entered.workspace.key };

  if (organizationId && entered?.workspace.key === 'workspace-studio') {
    const studio = studioContext(sections, organizationId);
    if (studio) return { context: studio, sections: studio.sections, owner: 'workspace-studio' };
  }

  const rows = (keys: readonly WorkspaceKey[]) => keys.map((key) => workspaceRow(sections, key)).filter((row): row is NavItem => Boolean(row));
  const groups = rows(OPERATIONS_WORKSPACES).map((row) => workspaceGroup(row, 'operations'));
  const creation = rows(CREATION_WORKSPACES).map((row) => workspaceGroup(row, 'creation'));
  const studio = studioEntry(sections);
  const settings: NavItem | undefined = organizationId ? { key: 'settings', label: areaLabel('settings'), href: areaHref(organizationId, 'settings'), section: 'creation' } : undefined;
  const administration = topLevelSections(sections).filter((section) => section.key === 'administration');

  return {
    context: null,
    sections: [
      ...(groups.length ? [{ key: 'operations' as const, label: null, items: groups }] : []),
      { key: 'creation' as const, label: null, items: [...creation, studio, settings].filter((item): item is NavItem => Boolean(item)) },
      ...administration,
    ].filter((section) => section.items.length > 0),
    owner: entered?.workspace.key ?? null,
  };
}
