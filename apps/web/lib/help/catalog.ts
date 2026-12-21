import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { HELP_CATEGORIES } from './categories';
import { helpIndexEntry, readHelpFiles, type HelpArticle, type HelpFile, type HelpIndexEntry } from './article';

/**
 * Product Help as the application serves it (ADR-069): the Markdown files in `content/help/`,
 * read once per server process. Server-only by construction (it reads the file system), so a
 * draft never reaches a browser: pages pass on published articles alone. A file that fails its
 * checks stops the catalog loading rather than being served half-right; the catalog test
 * (`tests/unit/help-catalog.test.ts`) fails on the same problems before anything ships.
 */
export const HELP_CONTENT_DIRECTORY = join(process.cwd(), 'content', 'help');

export function readHelpDirectory(directory = HELP_CONTENT_DIRECTORY): HelpFile[] {
  return readdirSync(directory)
    .filter((name) => name.endsWith('.md'))
    .sort()
    .map((name) => ({ name, source: readFileSync(join(directory, name), 'utf8') }));
}

let cached: HelpArticle[] | null = null;

function allArticles(): HelpArticle[] {
  if (cached) return cached;
  const { articles, problems } = readHelpFiles(readHelpDirectory());
  if (problems.length) throw new Error(`Help content has problems:\n${problems.join('\n')}`);
  const order = new Map<string, number>(HELP_CATEGORIES.map((category, index) => [category.key, index]));
  cached = articles.sort((a, b) => order.get(a.category)! - order.get(b.category)! || a.title.localeCompare(b.title, 'en'));
  return cached;
}

/** Every published article, by category in catalog order, then by title. */
export function publishedHelpArticles(): HelpArticle[] {
  return allArticles().filter((article) => article.status === 'published');
}

/** A published article by its slug; a draft or an unknown slug is not found. */
export function findHelpArticle(slug: string): HelpArticle | undefined {
  return publishedHelpArticles().find((article) => article.slug === slug);
}

/** The searchable index the Help page sends to the browser. */
export function helpIndex(): HelpIndexEntry[] {
  return publishedHelpArticles().map(helpIndexEntry);
}
