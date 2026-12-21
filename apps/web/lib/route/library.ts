/**
 * Library is one destination with several internal sections — Files, Media, Templates, Knowledge,
 * Collections, Sources and Trash — reached from Library's own popover in the sidebar rather than a
 * second permanent sidebar (`docs/ui-system.md`: Library is shared organization infrastructure, never
 * a workspace). This registry is the one list the popover draws from, so it cannot disagree with the
 * routes about where a section lives. `/library` itself has no overview: it redirects to Files.
 */
export type LibrarySectionKey =
  | 'files'
  | 'media'
  | 'templates'
  | 'knowledge'
  | 'collections'
  | 'sources'
  | 'trash';

export type LibrarySection = {
  key: LibrarySectionKey;
  label: string;
  /** Path segment under `library/`. */
  path: string;
};

export const LIBRARY_SECTIONS: readonly LibrarySection[] = [
  { key: 'files', label: 'Files', path: 'files' },
  { key: 'media', label: 'Media', path: 'media' },
  { key: 'templates', label: 'Templates', path: 'templates' },
  { key: 'knowledge', label: 'Knowledge', path: 'knowledge' },
  { key: 'collections', label: 'Collections', path: 'collections' },
  { key: 'sources', label: 'Sources', path: 'sources' },
  { key: 'trash', label: 'Trash', path: 'trash' },
] as const;

/** The section tab strip on each Library page: every destination, in registry order. */
export const LIBRARY_TABS: readonly LibrarySection[] = LIBRARY_SECTIONS;

/** The section that `/organizations/{id}/library` redirects to: the first destination. */
export const LIBRARY_DEFAULT_SECTION: LibrarySectionKey = 'files';

export function libraryHref(organizationId: string, key: LibrarySectionKey): string {
  const section = LIBRARY_SECTIONS.find((candidate) => candidate.key === key);
  if (!section) throw new Error(`No Library section has the key "${key}".`);
  return `/organizations/${organizationId}/library/${section.path}`;
}

/**
 * One source's page. `view` is the Sources view it was opened from — a page number, or that view's
 * whole query (search, filters, sort and page) — carried in the address so the source's breadcrumb
 * returns to exactly that view; the unfiltered first page needs nothing.
 */
export function librarySourceHref(organizationId: string, resourceId: string, view: number | string = 1): string {
  return `${libraryHref(organizationId, 'sources')}/${resourceId}${viewQuery(view)}`;
}

/** Library → Sources: a page number, or a view's whole query as `librarySourceHref` carries it. */
export function librarySourcesHref(organizationId: string, view: number | string = 1): string {
  return `${libraryHref(organizationId, 'sources')}${viewQuery(view)}`;
}

function viewQuery(view: number | string): string {
  if (typeof view === 'number') return view > 1 ? `?page=${view}` : '';
  const query = view.replace(/^\?/, '');
  return query ? `?${query}` : '';
}

// Imports are Sources' history: their pages live under the Sources area's own path, not a section of their own.
const importsBase = (organizationId: string) => `/organizations/${organizationId}/library/imports`;

export function libraryImportHref(organizationId: string, runId: string, search = ''): string {
  return `${importsBase(organizationId)}/${runId}${search}`;
}

/** What a Library import writes into. */
export type ImportDestination = 'contacts' | 'price_book';

/** The destination an `into` search or form value names; Contacts unless it names the price book. */
export function importDestination(value: unknown): ImportDestination {
  return value === 'price_book' ? 'price_book' : 'contacts';
}

export function libraryNewImportHref(organizationId: string, resourceId?: string, into: ImportDestination = 'contacts'): string {
  const query = new URLSearchParams();
  if (resourceId) query.set('resourceId', resourceId);
  if (into === 'price_book') query.set('into', into);
  const search = query.toString();
  return `${importsBase(organizationId)}/new${search ? `?${search}` : ''}`;
}

/** The Library section a pathname belongs to, Imports included (they are Sources' history). */
export function activeLibrarySection(organizationId: string, pathname: string): LibrarySectionKey | null {
  const path = pathname.replace(/\/$/, '');
  if (path === importsBase(organizationId) || path.startsWith(`${importsBase(organizationId)}/`)) return 'sources';
  const match = LIBRARY_SECTIONS.find((section) => {
    const href = libraryHref(organizationId, section.key);
    return path === href || path.startsWith(`${href}/`);
  });
  return match?.key ?? null;
}

/** Library → Knowledge: native articles (the section's own page) and the websites agents answer from (ADR-069). */
export function knowledgeHref(organizationId: string, view: 'articles' | 'websites' = 'articles', search = ''): string {
  return `${libraryHref(organizationId, 'knowledge')}${view === 'websites' ? '/websites' : ''}${search}`;
}

export function knowledgeNewArticleHref(organizationId: string): string {
  return `${libraryHref(organizationId, 'knowledge')}/new`;
}

/** One article: reading it, editing its draft, or its history (optionally showing one revision). */
export function knowledgeArticleHref(organizationId: string, articleId: string, view?: 'edit' | 'history', revisionId?: string): string {
  const base = `${libraryHref(organizationId, 'knowledge')}/${articleId}`;
  if (view === 'edit') return `${base}/edit`;
  if (view === 'history') return `${base}/history${revisionId ? `?revision=${revisionId}` : ''}`;
  return base;
}
