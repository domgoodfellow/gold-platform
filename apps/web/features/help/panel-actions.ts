'use server';

import { findHelpArticle, helpIndex, publishedHelpArticles } from '@/lib/help/catalog';
import { helpForLocation, helpPathname } from '@/lib/help/context';
import { helpDestinationHref } from '@/lib/help/destination';
import type { HelpIndexEntry } from '@/lib/help/article';
import type { MarkdownBlock } from '@/lib/markdown/document';
import { resolveLocation } from '@/lib/route/page-location';
import { requireOrganization } from '@/lib/route/organization';
import { loadConfigurationContext } from '@/lib/route/workspace-configuration';

/** The page's articles by group, as slugs of the published index. */
export type HelpPanelContext = { direct: string[]; workspace: string[]; general: string[] };

export type HelpPanelArticle = {
  slug: string;
  title: string;
  summary: string;
  blocks: MarkdownBlock[];
  related: { slug: string; title: string; summary: string }[];
  /** The article's Open action, only when this member may open it. */
  open: { href: string; label: string } | null;
  reviewed: string;
};

/**
 * The Help panel's reads (ADR-070). Each runs the business guard itself (membership, then service
 * access) and serves published product Help only — never organization Knowledge, records or AI.
 * Only the address's path is used: query values, a selected record and unsaved text never reach
 * here. An address outside this business, in Administration or that nothing recognizes gets
 * general Help.
 */
export async function helpPanelAction(organizationId: string, pathname: string, withIndex: boolean): Promise<{ context: HelpPanelContext; index?: HelpIndexEntry[] }> {
  await requireOrganization(organizationId);
  const path = helpPathname(organizationId, pathname);
  const location = path ? resolveLocation({ pathname: path }) : null;
  const groups = helpForLocation(location, publishedHelpArticles());
  const slugs = (articles: { slug: string }[]) => articles.map((article) => article.slug);
  return {
    context: { direct: slugs(groups.direct), workspace: slugs(groups.workspace), general: slugs(groups.general) },
    ...(withIndex ? { index: helpIndex() } : {}),
  };
}

/** One published article to read in the panel; a draft or unknown slug is not found. */
export async function helpPanelArticleAction(organizationId: string, slug: string): Promise<HelpPanelArticle | null> {
  if (typeof slug !== 'string') return null;
  const { gate } = await loadConfigurationContext(organizationId);
  const article = findHelpArticle(slug);
  if (!article) return null;
  const href = article.destination ? helpDestinationHref(organizationId, article.destination.key, gate) : null;
  return {
    slug: article.slug,
    title: article.title,
    summary: article.summary,
    blocks: article.blocks,
    related: article.related.flatMap((relatedSlug) => {
      const found = findHelpArticle(relatedSlug);
      return found ? [{ slug: found.slug, title: found.title, summary: found.summary }] : [];
    }),
    open: href && article.destination ? { href, label: article.destination.label } : null,
    reviewed: article.reviewed,
  };
}
