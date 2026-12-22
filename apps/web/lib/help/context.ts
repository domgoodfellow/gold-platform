import { WORKSPACES, type WorkspaceKey } from '@/lib/navigation/workspaces';
import type { PageLocation } from '@/lib/route/page-location';
import { helpDestinationWorkspace } from './destination';
import type { HelpArticle } from './article';

/**
 * Contextual Help (ADR-070): which product Help articles belong to the page someone is on. Pure, so
 * the server and a test compute the same answer. The page's location (`resolveLocation`) names its
 * owners as registry keys; an article names the destinations it is written for in the same keys
 * (`destination`, then `pages`). Nothing is matched by label, title or address text, and no page keeps
 * its own list of articles.
 *
 * Relevance is decided here; whether this person may open a destination is not. An article about a
 * feature someone cannot use is still documentation they may read — its Open action is gated
 * separately (`helpDestinationHref`).
 */

/** The keys a page answers to, most specific first, and the workspace that owns it. */
export type HelpPlace = { keys: string[]; workspace?: WorkspaceKey };

/** The part of an article relevance reads. */
export type HelpRelevance = Pick<HelpArticle, 'id' | 'category' | 'destination' | 'pages'>;

export type ContextualHelp<A extends HelpRelevance> = {
  /** Written for this page: its destination first, then articles that list it among their pages. */
  direct: A[];
  /** Written for another page of the same workspace. */
  workspace: A[];
  /** Getting-started articles, only when nothing above matched. */
  general: A[];
};

/** The category whose articles are Help's general starting point. */
export const GENERAL_HELP_CATEGORY: HelpArticle['category'] = 'getting-started';

/**
 * A page's keys. A Library section, a configuration target and a destination area are the page's
 * own; a workspace's home area is the workspace itself, so beneath it, it counts as workspace
 * relevance rather than this page's.
 */
export function helpPlace(location: PageLocation | null): HelpPlace {
  if (!location || location.status !== 'resolved' || location.scope === 'platform' || location.scope === 'personal') return { keys: [] };
  const { owner } = location;
  const keys: string[] = [];
  if (owner.librarySection) keys.push(`library:${owner.librarySection}`);
  if (owner.configTarget) keys.push(`settings:${owner.configTarget}`);
  const home = owner.workspace ? WORKSPACES.find((workspace) => workspace.key === owner.workspace)?.home : undefined;
  if (owner.destination && (owner.destination !== home || location.current.kind === 'workspace')) keys.push(`area:${owner.destination}`);
  return { keys, ...(owner.workspace ? { workspace: owner.workspace } : {}) };
}

/**
 * The articles for a page, in a fixed order: exact destination, then listed pages, then the owning
 * workspace, then general Help when nothing else matched. Each article appears once; within a group
 * the page's more specific key comes first, then the catalog's own order.
 */
export function helpForLocation<A extends HelpRelevance>(location: PageLocation | null, articles: readonly A[]): ContextualHelp<A> {
  const place = helpPlace(location);
  const seen = new Set<string>();
  const take = (rank: (article: A) => number) => articles
    .map((article, order) => ({ article, order, rank: seen.has(article.id) ? -1 : rank(article) }))
    .filter((entry) => entry.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .map((entry) => { seen.add(entry.article.id); return entry.article; });

  const byDestination = take((article) => (article.destination ? place.keys.indexOf(article.destination.key) : -1));
  const byPages = take((article) => {
    const ranks = article.pages.map((key) => place.keys.indexOf(key)).filter((rank) => rank >= 0);
    return ranks.length ? Math.min(...ranks) : -1;
  });
  const direct = [...byDestination, ...byPages];
  const workspace = place.workspace
    ? take((article) => ([article.destination?.key, ...article.pages].some((key) => key && helpDestinationWorkspace(key) === place.workspace) ? 0 : -1))
    : [];
  const general = direct.length || workspace.length ? [] : take((article) => (article.category === GENERAL_HELP_CATEGORY ? 0 : -1));
  return { direct, workspace, general };
}

/**
 * The location crumb Help is named after: the page's Library section, configuration target,
 * destination or workspace — never a record's own name. Its label is the bar's, so it follows the
 * business's own words. Null where Help has no page to name.
 */
export function helpPlaceLabel(location: PageLocation | null): string | null {
  if (!location || location.status !== 'resolved' || location.scope === 'platform' || location.scope === 'personal') return null;
  const { owner } = location;
  // Help's own pages are not a page Help is "for".
  if (owner.destination === 'help') return null;
  const ids = [
    owner.librarySection ? `library:${owner.librarySection}` : null,
    owner.configTarget ? `target:${owner.configTarget}` : null,
    owner.destination ? `area:${owner.destination}` : null,
  ].filter((id): id is string => Boolean(id));
  const steps: { id: string; label: string }[] = [...location.trail, location.current];
  for (const id of ids) {
    const step = [...steps].reverse().find((candidate) => candidate.id === id);
    if (step?.label) return step.label;
  }
  // A workspace's own landing is named for the workspace, never "Dashboard".
  const workspace = owner.workspace ? WORKSPACES.find((candidate) => candidate.key === owner.workspace) : undefined;
  return workspace?.label ?? null;
}

/** Only the address's path is read: query values, record selections and fragments never reach Help. */
export function helpPathname(organizationId: string, pathname: unknown): string | null {
  if (typeof pathname !== 'string' || pathname.length > 2048) return null;
  const path = pathname.split(/[?#]/)[0];
  const root = `/organizations/${organizationId}`;
  if (path !== root && !path.startsWith(`${root}/`)) return null;
  if (path === `${root}/administration` || path.startsWith(`${root}/administration/`)) return null;
  return path;
}
