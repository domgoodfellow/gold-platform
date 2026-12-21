'use client';

import Link from 'next/link';
import { useId, useState } from 'react';
import { Search } from 'lucide-react';
import { TextInput } from '@/components/controls/inputs';
import { DividedList, EmptyState } from '@/components/surfaces/section';
import { TableFrame } from '@/components/display/table';
import { cx, FOCUS_RING } from '@/components/class-names';
import { HELP_CATEGORIES, helpCategoryLabel } from '@/lib/help/categories';
import { searchHelp } from '@/lib/help/search';
import type { HelpIndexEntry } from '@/lib/help/article';

/**
 * The Help index: one search over published articles, and the articles by category while nothing
 * is typed. It receives only the published index (`helpIndex`), never a draft. A category with no
 * article is not drawn.
 */
export function HelpBrowser({ organizationId, entries }: { organizationId: string; entries: readonly HelpIndexEntry[] }) {
  const [query, setQuery] = useState('');
  const headingId = useId();
  const searching = query.trim().length > 0;
  const results = searching ? searchHelp(query, entries) : [];
  const href = (slug: string) => `/organizations/${organizationId}/help/${slug}`;

  return (
    <div className="flex flex-col gap-4">
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
        <TextInput
          type="search"
          aria-label="Search help"
          placeholder="Search help"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="w-full pl-9"
        />
      </div>

      {searching ? (
        <section aria-labelledby={headingId} className="flex flex-col gap-2">
          <h2 id={headingId} className="sr-only">Search results</h2>
          <div role="status">
            {results.length === 0 ? (
              <TableFrame className="p-4">
                <EmptyState>
                  Nothing in Help matches “{query.trim()}”. Try another word, or{' '}
                  <Link href={`/organizations/${organizationId}/help/contact`} className={cx('text-accent-text hover:underline', FOCUS_RING)}>contact GildOps Support</Link>.
                </EmptyState>
              </TableFrame>
            ) : <p className="text-sm text-muted">{results.length === 1 ? '1 article matches.' : `${results.length} articles match.`}</p>}
          </div>
          {results.length === 0 ? null : (
            <TableFrame>
              <DividedList>
                {results.map((entry) => (
                  <li key={entry.slug}>
                    <ArticleLink href={href(entry.slug)} entry={entry} category={helpCategoryLabel(entry.category)} />
                  </li>
                ))}
              </DividedList>
            </TableFrame>
          )}
        </section>
      ) : (
        <TableFrame>
          {HELP_CATEGORIES.map((category) => {
            const inCategory = entries.filter((entry) => entry.category === category.key);
            if (!inCategory.length) return null;
            return (
              <section key={category.key} aria-labelledby={`help-${category.key}`} className="border-b border-border last:border-b-0">
                <h2 id={`help-${category.key}`} className="px-4 pb-1 pt-4 text-sm font-semibold">{category.label}</h2>
                <DividedList>
                  {inCategory.map((entry) => (
                    <li key={entry.slug}><ArticleLink href={href(entry.slug)} entry={entry} /></li>
                  ))}
                </DividedList>
              </section>
            );
          })}
        </TableFrame>
      )}
    </div>
  );
}

function ArticleLink({ href, entry, category }: { href: string; entry: HelpIndexEntry; category?: string }) {
  return (
    <Link href={href} className={cx('flex flex-col gap-0.5 px-4 py-3 hover:bg-hover', FOCUS_RING)}>
      <span className="font-medium">{entry.title}</span>
      <span className="text-sm text-muted">{entry.summary}</span>
      {category ? <span className="text-xs text-subtle">{category}</span> : null}
    </Link>
  );
}
