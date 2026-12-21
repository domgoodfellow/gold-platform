import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/headers/page-header';
import { ButtonLink } from '@/components/controls/button';
import { AppPage } from '@/components/layout/app-page';
import { Card } from '@/components/surfaces/card';
import { DividedList } from '@/components/surfaces/section';
import { TableFrame } from '@/components/display/table';
import { MarkdownDocument, externalLinksOnly, type LinkResolver } from '@/components/display/markdown-document';
import { cx, FOCUS_RING } from '@/components/class-names';
import { findHelpArticle } from '@/lib/help/catalog';
import { helpDestinationHref } from '@/lib/help/destination';
import { loadConfigurationContext } from '@/lib/route/workspace-configuration';
import { requireOrganization } from '@/lib/route/organization';

export const dynamic = 'force-dynamic';

const REVIEWED = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/**
 * One Help article. Only a published article is found; a draft's slug is not found. Its Open
 * action is offered only when this member could open the destination, by the same check the
 * sidebar and the page apply, so reading about a feature never becomes a way into it.
 */
export default async function HelpArticlePage({ params }: PageProps<'/organizations/[organizationId]/help/[slug]'>) {
  const { organizationId, slug } = await params;
  await requireOrganization(organizationId);
  const { gate } = await loadConfigurationContext(organizationId);
  const article = findHelpArticle(slug);
  if (!article) notFound();

  const base = `/organizations/${organizationId}/help`;
  const destination = article.destination ? helpDestinationHref(organizationId, article.destination.key, gate) : null;
  const related = article.related.flatMap((relatedSlug) => {
    const found = findHelpArticle(relatedSlug);
    return found ? [found] : [];
  });
  const resolveLink: LinkResolver = (href) => {
    if (!href.startsWith('help:')) return externalLinksOnly(href);
    const target = findHelpArticle(href.slice(5));
    return target ? { href: `${base}/${target.slug}`, external: false } : null;
  };

  return (
    <AppPage width="reading">
      {/* The phone's Up control accepts only sidebar destinations, and Help is not one, so below the
          width where the trail shows, the way back to Help is this link. */}
      <Link href={base} className={cx('self-start text-sm text-accent-text hover:underline md:hidden', FOCUS_RING)}>All help articles</Link>
      <PageHeader
        title={article.title}
        // A long-form article keeps its reading title visible (ui-system.md, Reading title); the Help
        // crumb in the bar is the way back from tablet width up.
        breadcrumbLabel={article.title}
        crumbs={[{ label: 'Help', href: base }]}
        meta={article.summary}
        actions={destination && article.destination ? <ButtonLink href={destination} tone="secondary" size="small">{article.destination.label}</ButtonLink> : undefined}
      />
      <Card as="article" aria-label={article.title}>
        <MarkdownDocument blocks={article.blocks} resolveLink={resolveLink} />
      </Card>
      {related.length ? (
        <section aria-labelledby="related-help" className="flex flex-col gap-2">
          <h2 id="related-help" className="text-base font-semibold">Related articles</h2>
          <TableFrame>
            <DividedList>
              {related.map((item) => (
                <li key={item.slug}>
                  <Link href={`${base}/${item.slug}`} className={cx('flex flex-col gap-0.5 px-4 py-3 hover:bg-hover', FOCUS_RING)}>
                    <span className="font-medium">{item.title}</span>
                    <span className="text-sm text-muted">{item.summary}</span>
                  </Link>
                </li>
              ))}
            </DividedList>
          </TableFrame>
        </section>
      ) : null}
      <p className="text-xs text-muted">Last reviewed {REVIEWED.format(new Date(`${article.reviewed}T00:00:00Z`))}</p>
    </AppPage>
  );
}
