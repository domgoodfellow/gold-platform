'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronLeft, Search } from 'lucide-react';
import { Button, ButtonLink } from '@/components/controls/button';
import { TextInput } from '@/components/controls/inputs';
import { DividedList, EmptyState } from '@/components/surfaces/section';
import { MarkdownDocument, externalLinksOnly, type LinkResolver } from '@/components/display/markdown-document';
import { DrawerHeaderBar, HeaderIconButton } from '@/components/panels/drawer-header';
import { useWorkspaceRail } from '@/components/panels/workspace-right-rail';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cx, FOCUS_RING } from '@/components/class-names';
import { DRAWER_ICON_BUTTON } from '@/components/layout/workspace-geometry';
import { useBusinessProfile } from '@/lib/context/business-vocabulary';
import { helpPathname, helpPlaceLabel } from '@/lib/help/context';
import { searchHelp } from '@/lib/help/search';
import type { HelpIndexEntry } from '@/lib/help/article';
import { resolveLocation } from '@/lib/route/page-location';
import { WORKSPACES } from '@/lib/navigation/workspaces';
import { helpPanelAction, helpPanelArticleAction, type HelpPanelArticle, type HelpPanelContext } from './panel-actions';

const REVIEWED = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

type Loaded = { path: string; groups: HelpPanelContext };
type ArticleState = HelpPanelArticle | 'missing' | 'error';

/**
 * Contextual Help (ADR-070): the header Help control's panel. It lists the product Help written for
 * the page on screen, searches all of Help, and reads an article in place — so reading never moves
 * the page underneath, and a draft, an inspector, Agent and a call stay as they were. Nothing loads
 * until Help is first opened; the page's articles are fetched again only when the page has changed
 * and the list is on show, so an article being read is never replaced.
 *
 * Only product Help: never the business's Knowledge, records or AI answers. Leaving for another page
 * (the full article, all of Help, the feature it describes) is an ordinary link, so the page's own
 * unsaved-changes guard still asks first.
 */
export function HelpPanel({ organizationId }: { organizationId: string }) {
  const { showHelp, closeHelp } = useWorkspaceRail();
  const pathname = usePathname();
  const vocabulary = useBusinessProfile();
  const path = helpPathname(organizationId, pathname) ?? `/organizations/${organizationId}`;
  const location = useMemo(() => resolveLocation({ pathname: path, vocabulary }), [path, vocabulary]);
  const placeLabel = helpPlaceLabel(location);
  const workspaceLabel = location.status === 'resolved' && location.owner.workspace
    ? WORKSPACES.find((workspace) => workspace.key === location.owner.workspace)?.label
    : undefined;

  const [index, setIndex] = useState<HelpIndexEntry[] | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(0);
  // The request that failed, so trying again (a new attempt) or another page clears it without an effect.
  const [failure, setFailure] = useState<string | null>(null);
  const failed = failure === `${path}|${attempt}`;
  const [query, setQuery] = useState('');
  // Articles being read, oldest first: Back returns to the one before, then to the list.
  const [reading, setReading] = useState<string[]>([]);
  const [articles, setArticles] = useState<Record<string, ArticleState>>({});
  const body = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const listScroll = useRef(0);
  const returnTo = useRef<string | null>(null);
  const resultsId = useId();
  const current = reading.at(-1);

  // The page's articles: on first open, and again when the list is shown for a page that has changed.
  const needsList = showHelp && !current && (loaded?.path !== path || index === null);
  useEffect(() => {
    if (!needsList) return;
    let active = true;
    helpPanelAction(organizationId, path, index === null).then(
      (result) => {
        if (!active) return;
        if (result.index) setIndex(result.index);
        setLoaded({ path, groups: result.context });
      },
      () => { if (active) setFailure(`${path}|${attempt}`); },
    );
    return () => { active = false; };
    // `index` is read only to ask for it once; receiving it must not start another request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsList, organizationId, path, attempt]);

  const loadArticle = useCallback((slug: string) => {
    helpPanelArticleAction(organizationId, slug).then(
      (article) => setArticles((all) => ({ ...all, [slug]: article ?? 'missing' })),
      () => setArticles((all) => ({ ...all, [slug]: 'error' })),
    );
  }, [organizationId]);

  const open = useCallback((slug: string) => {
    if (reading.at(-1) === slug) return;
    if (!reading.length) {
      listScroll.current = body.current?.scrollTop ?? 0;
      returnTo.current = slug;
    }
    setReading((stack) => [...stack, slug]);
    const known = articles[slug];
    if (!known || known === 'error') {
      setArticles((all) => without(all, slug));
      loadArticle(slug);
    }
  }, [reading, articles, loadArticle]);

  const back = () => setReading((stack) => stack.slice(0, -1));

  // Each view starts at its top, except the list, which comes back where it was left.
  useLayoutEffect(() => {
    if (!body.current) return;
    if (current) {
      body.current.scrollTop = 0;
      heading.current?.focus();
      return;
    }
    body.current.scrollTop = listScroll.current;
    const opened = returnTo.current;
    if (opened) {
      returnTo.current = null;
      (body.current.querySelector<HTMLElement>(`[data-help-slug="${opened}"]`) ?? heading.current)?.focus();
    }
  }, [current]);

  const bySlug = useMemo(() => new Map((index ?? []).map((entry) => [entry.slug, entry])), [index]);
  // Never another page's articles under this page's name: until this page's arrive, the list waits.
  const groups = loaded?.path === path ? loaded.groups : null;
  const pick = (slugs: string[] | undefined) => (slugs ?? []).flatMap((slug) => bySlug.get(slug) ?? []);
  const direct = pick(groups?.direct);
  const workspace = pick(groups?.workspace);
  const general = pick(groups?.general);
  // Search reads all of Help; on an equal match the page's own articles come first.
  const ordered = useMemo(() => {
    const first = new Set([...(groups?.direct ?? []), ...(groups?.workspace ?? []), ...(groups?.general ?? [])]);
    const entries = index ?? [];
    return [...[...first].flatMap((slug) => bySlug.get(slug) ?? []), ...entries.filter((entry) => !first.has(entry.slug))];
  }, [groups, index, bySlug]);
  const searching = query.trim().length > 0;
  const results = searching ? searchHelp(query, ordered) : [];

  const article = current ? articles[current] : undefined;
  const title = current
    ? typeof article === 'object' ? article.title : bySlug.get(current)?.title ?? 'Help'
    : placeLabel ? `Help for ${placeLabel}` : 'Help & documentation';
  const helpBase = `/organizations/${organizationId}/help`;
  const previous = reading.length > 1 ? bySlug.get(reading[reading.length - 2])?.title : undefined;
  const resolveLink: LinkResolver = (href) => {
    if (!href.startsWith('help:')) return externalLinksOnly(href);
    const slug = href.slice(5);
    return bySlug.has(slug) ? { select: () => open(slug) } : null;
  };

  return (
    <>
      <div data-drawer-chrome="" className="z-10 shrink-0 border-b border-border bg-surface">
        <DrawerHeaderBar
          requestClose={closeHelp}
          setExpanded={() => {}}
          back={current ? (
            <HeaderIconButton label={previous ? `Back to ${previous}` : 'Back to help results'} tooltip="Back" onClick={back}>
              <ChevronLeft aria-hidden className="size-4" />
            </HeaderIconButton>
          ) : null}
          actions={(
            <Tooltip>
              <TooltipTrigger asChild>
                <Link href={helpBase} aria-label="Open Help & documentation" className={cx('flex shrink-0 items-center justify-center rounded text-muted hover:bg-hover hover:text-foreground', DRAWER_ICON_BUTTON, FOCUS_RING)}>
                  <BookOpen aria-hidden className="size-4" />
                </Link>
              </TooltipTrigger>
              <TooltipContent>All help</TooltipContent>
            </Tooltip>
          )}
        >
          <h2 ref={heading} tabIndex={-1} className="truncate text-base font-medium text-foreground outline-none">{title}</h2>
        </DrawerHeaderBar>
      </div>
      <div ref={body} className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-6 [scrollbar-width:thin]">
        {current ? (
          <Reading
            article={article}
            helpBase={helpBase}
            resolveLink={resolveLink}
            onOpen={open}
            onRetry={() => { setArticles((all) => without(all, current)); loadArticle(current); }}
          />
        ) : (
          <>
            <div className="sticky top-0 z-[1] bg-background px-4 pt-4 pb-3">
              <div className="relative">
                <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
                <TextInput
                  type="search"
                  aria-label="Search help"
                  aria-controls={searching ? resultsId : undefined}
                  placeholder="Search help"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  className="w-full pl-9"
                />
              </div>
            </div>
            {failed ? (
              <div role="status" className="space-y-3 px-4 text-sm">
                <p>Help is unavailable.</p>
                <Button tone="secondary" onClick={() => setAttempt((value) => value + 1)}>Try again</Button>
              </div>
            ) : !index || !groups ? (
              <p role="status" className="px-4 text-sm text-muted">Loading help...</p>
            ) : searching ? (
              <section id={resultsId} aria-label="Search results">
                <p role="status" className={cx('px-4 pb-2 text-sm', results.length ? 'sr-only' : 'text-muted')}>
                  {results.length === 0 ? <>Nothing in Help matches “{query.trim()}”. <Link href={`${helpBase}/contact?from=${encodeURIComponent(pathname)}`} className={cx('text-accent-text hover:underline', FOCUS_RING)}>Contact GildOps Support</Link></>
                    : results.length === 1 ? '1 article matches.' : `${results.length} articles match.`}
                </p>
                {results.length ? <ArticleList entries={results} onOpen={open} /> : null}
              </section>
            ) : (
              <>
                {direct.length ? <ArticleList entries={direct} onOpen={open} label={`Articles for ${placeLabel ?? 'this page'}`} /> : null}
                {workspace.length ? <ArticleGroup heading={workspaceLabel ? `More in ${workspaceLabel}` : 'More help'} entries={workspace} onOpen={open} /> : null}
                {general.length ? <ArticleGroup heading="Getting started" entries={general} onOpen={open} /> : null}
                {!direct.length && !workspace.length && !general.length ? (
                  <EmptyState className="px-4">Search Help, or <Link href={helpBase} className={cx('text-accent-text hover:underline', FOCUS_RING)}>browse every article</Link>.</EmptyState>
                ) : null}
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}

function without<T>(all: Record<string, T>, key: string): Record<string, T> {
  const next = { ...all };
  delete next[key];
  return next;
}

function ArticleGroup({ heading, entries, onOpen }: { heading: string; entries: HelpIndexEntry[]; onOpen: (slug: string) => void }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="mt-2 border-t border-border">
      <h3 id={id} className="px-4 pb-1 pt-4 text-sm font-semibold">{heading}</h3>
      <ArticleList entries={entries} onOpen={onOpen} />
    </section>
  );
}

function ArticleList({ entries, onOpen, label }: { entries: { slug: string; title: string; summary: string }[]; onOpen: (slug: string) => void; label?: string }) {
  return (
    <DividedList aria-label={label}>
      {entries.map((entry) => (
        <li key={entry.slug}>
          <button type="button" data-help-slug={entry.slug} onClick={() => onOpen(entry.slug)}
            className={cx('flex w-full flex-col gap-0.5 px-4 py-3 text-left hover:bg-hover', FOCUS_RING)}>
            <span className="font-medium">{entry.title}</span>
            <span className="text-sm text-muted">{entry.summary}</span>
          </button>
        </li>
      ))}
    </DividedList>
  );
}

function Reading({ article, helpBase, resolveLink, onOpen, onRetry }: {
  article: ArticleState | undefined;
  helpBase: string;
  resolveLink: LinkResolver;
  onOpen: (slug: string) => void;
  onRetry: () => void;
}) {
  if (!article) return <p role="status" className="px-4 pt-4 text-sm text-muted">Loading article...</p>;
  if (article === 'missing') return <p role="status" className="px-4 pt-4 text-sm">This article is no longer in Help.</p>;
  if (article === 'error') {
    return (
      <div role="status" className="space-y-3 px-4 pt-4 text-sm">
        <p>This article is unavailable.</p>
        <Button tone="secondary" onClick={onRetry}>Try again</Button>
      </div>
    );
  }
  return (
    <article aria-label={article.title} className="flex flex-col gap-4 px-4 pt-4">
      <p className="text-sm text-muted">{article.summary}</p>
      <div className="flex flex-wrap gap-2">
        {article.open ? <ButtonLink href={article.open.href} tone="secondary" size="small">{article.open.label}</ButtonLink> : null}
        <ButtonLink href={`${helpBase}/${article.slug}`} tone="ghost" size="small">Open full page</ButtonLink>
      </div>
      <MarkdownDocument blocks={article.blocks} resolveLink={resolveLink} headingLevel={3} anchors={false} />
      {article.related.length ? (
        <section aria-label="Related articles" className="-mx-4 border-t border-border">
          <h3 className="px-4 pb-1 pt-4 text-sm font-semibold">Related articles</h3>
          <ArticleList entries={article.related} onOpen={onOpen} />
        </section>
      ) : null}
      <p className="text-xs text-muted">Last reviewed {REVIEWED.format(new Date(`${article.reviewed}T00:00:00Z`))}</p>
    </article>
  );
}
