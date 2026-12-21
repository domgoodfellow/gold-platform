import { z } from 'zod';
import { markdownHeadings, markdownLinks, markdownText, parseMarkdown, isSafeExternalHref, type MarkdownBlock } from '@/lib/markdown/document';
import { isHelpCategory, type HelpCategoryKey } from './categories';
import { isHelpDestinationKey } from './destination';

/**
 * One product Help article (ADR-069): a Markdown file in `apps/web/content/help/` whose header
 * says what the article is and who may see it. Pure: reading the files is `catalog.ts`'s, so a
 * test can check any set of files the same way the application does.
 */
export type HelpArticle = {
  id: string;
  slug: string;
  title: string;
  summary: string;
  category: HelpCategoryKey;
  keywords: string[];
  related: string[];
  /** A registered area or settings target (`area:calls`, `settings:team`), never a raw path. */
  destination?: { key: string; label: string };
  status: 'published' | 'draft';
  /** Who it is written for. `operators` are signed-in members; `public` marks an article approved for future public documentation. */
  audience: 'operators' | 'public';
  revision: number;
  /** The date it was last checked against the product, `YYYY-MM-DD`. */
  reviewed: string;
  owner: string;
  locale: 'en';
  blocks: MarkdownBlock[];
};

export type HelpFile = { name: string; source: string };

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const list = z.string().transform((value) => value.split(',').map((item) => item.trim()).filter(Boolean));

const HEADER = z.object({
  id: z.string().regex(/^help-[a-z0-9-]+$/, 'id must start with "help-"'),
  slug: z.string().regex(SLUG, 'slug must be lowercase words joined by hyphens'),
  title: z.string().min(1).max(120),
  summary: z.string().min(1).max(200),
  category: z.string().refine(isHelpCategory, 'category is not one of lib/help/categories.ts'),
  keywords: list.default(''),
  related: list.default(''),
  destination: z.string().refine(isHelpDestinationKey, 'destination must be area:<segment> or settings:<target> that exists').optional(),
  destinationLabel: z.string().min(1).max(60).optional(),
  status: z.enum(['published', 'draft']),
  audience: z.enum(['operators', 'public']),
  revision: z.coerce.number().int().min(1),
  reviewed: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'reviewed must be YYYY-MM-DD'),
  owner: z.string().min(1).max(80),
  locale: z.literal('en'),
}).strict().refine((header) => Boolean(header.destination) === Boolean(header.destinationLabel), 'destination and destinationLabel go together');

/** Splits a file into its header fields and Markdown body. */
export function splitHelpFile(source: string): { fields: Record<string, string>; body: string } | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(source);
  if (!match) return null;
  const fields: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim()) continue;
    const at = line.indexOf(':');
    if (at < 1) return null;
    // A value holding a colon may be quoted, as `title: 'Studio: website and forms'`.
    fields[line.slice(0, at).trim()] = line.slice(at + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return { fields, body: match[2] };
}

/**
 * Reads every file into articles and lists every problem: an article that fails a check is left
 * out, so a problem can never publish half an article. The catalog test fails on any problem.
 */
export function readHelpFiles(files: readonly HelpFile[]): { articles: HelpArticle[]; problems: string[] } {
  const problems: string[] = [];
  const articles: HelpArticle[] = [];
  for (const file of files) {
    const split = splitHelpFile(file.source);
    if (!split) { problems.push(`${file.name}: needs a header between --- lines, one "key: value" per line`); continue; }
    const parsed = HEADER.safeParse(split.fields);
    if (!parsed.success) { problems.push(...parsed.error.issues.map((issue) => `${file.name}: ${issue.path.join('.') || 'header'}: ${issue.message}`)); continue; }
    const header = parsed.data;
    if (file.name !== `${header.slug}.md`) problems.push(`${file.name}: the file name must be ${header.slug}.md`);
    const blocks = parseMarkdown(split.body);
    if (!blocks.length) { problems.push(`${file.name}: the article has no body`); continue; }
    articles.push({
      id: header.id, slug: header.slug, title: header.title, summary: header.summary,
      category: header.category as HelpCategoryKey, keywords: header.keywords, related: header.related,
      destination: header.destination ? { key: header.destination, label: header.destinationLabel! } : undefined,
      status: header.status, audience: header.audience, revision: header.revision, reviewed: header.reviewed,
      owner: header.owner, locale: header.locale, blocks,
    });
  }

  const seen = (key: 'id' | 'slug') => {
    const counts = new Map<string, number>();
    for (const article of articles) counts.set(article[key], (counts.get(article[key]) ?? 0) + 1);
    for (const [value, count] of counts) if (count > 1) problems.push(`${count} articles share the ${key} "${value}"`);
  };
  seen('id');
  seen('slug');

  const bySlug = new Map(articles.map((article) => [article.slug, article]));
  for (const article of articles) {
    for (const slug of article.related) {
      const target = bySlug.get(slug);
      if (!target) problems.push(`${article.slug}: related "${slug}" is not an article`);
      else if (slug === article.slug) problems.push(`${article.slug}: an article is not related to itself`);
      else if (article.status === 'published' && target.status !== 'published') problems.push(`${article.slug}: related "${slug}" is not published`);
    }
    for (const href of markdownLinks(article.blocks)) {
      if (href.startsWith('help:')) {
        const target = bySlug.get(href.slice(5));
        if (!target) problems.push(`${article.slug}: links to "${href}", which is not an article`);
        else if (article.status === 'published' && target.status !== 'published') problems.push(`${article.slug}: links to "${href}", which is not published`);
      } else if (!isSafeExternalHref(href)) {
        problems.push(`${article.slug}: link "${href}" must be help:<slug>, https:// or mailto:`);
      }
    }
  }
  return { articles, problems };
}

/** What the browser receives to search and list Help: published articles only, as plain text. */
export type HelpIndexEntry = {
  slug: string; title: string; summary: string; category: HelpCategoryKey;
  keywords: string[]; headings: string[]; text: string;
};

export function helpIndexEntry(article: HelpArticle): HelpIndexEntry {
  return {
    slug: article.slug, title: article.title, summary: article.summary, category: article.category,
    keywords: article.keywords, headings: markdownHeadings(article.blocks), text: markdownText(article.blocks),
  };
}
