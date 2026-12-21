import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AppPage } from '@/components/layout/app-page';
import { PageHeader } from '@/components/headers/page-header';
import { Badge } from '@/components/display/data';
import { TableFrame } from '@/components/display/table';
import { MarkdownDocument } from '@/components/display/markdown-document';
import { Card } from '@/components/surfaces/card';
import { DividedList } from '@/components/surfaces/section';
import { cx, FOCUS_RING } from '@/components/class-names';
import { RestoreKnowledgeRevision } from '@/features/library/knowledge/article-actions';
import { formatKnowledgeDate, knowledgeAccess } from '@/features/library/knowledge/knowledge-presentation';
import { knowledgeAuthorNames, listKnowledgeRevisions, readKnowledgeArticle } from '@/lib/domain/knowledge/articles';
import { parseMarkdown } from '@/lib/markdown/document';
import { knowledgeArticleHref, knowledgeHref, libraryHref } from '@/lib/route/library';
import { requireOrganization } from '@/lib/route/organization';

export const dynamic = 'force-dynamic';

/**
 * Every revision of an article, newest first, with who wrote it and when. Choosing one shows it;
 * Restore as draft copies it into the draft and leaves the history as it is. Writers only: a
 * reader sees the published revision and nothing behind it.
 */
export default async function KnowledgeArticleHistoryPage({ params, searchParams }: PageProps<'/organizations/[organizationId]/library/knowledge/[articleId]/history'>) {
  const { organizationId, articleId } = await params;
  const { revision: selectedId } = await searchParams;
  const { db, organization } = await requireOrganization(organizationId);
  const access = knowledgeAccess(organization.capabilities);
  if (!access.edit) notFound();
  const article = await readKnowledgeArticle(db, organizationId, articleId);
  if (!article) notFound();
  const revisions = await listKnowledgeRevisions(db, organizationId, articleId);
  const names = await knowledgeAuthorNames(db, organizationId, revisions.flatMap((item) => [item.updatedBy, item.publishedBy ?? '']));
  const title = (article.published ?? article.draft)?.title ?? 'Article';
  const selected = revisions.find((item) => item.id === selectedId) ?? null;
  const date = (value: string) => formatKnowledgeDate(value, organization.timezone);

  const state = (id: string, publishedAt: string | null) =>
    id === article.draft?.id ? <Badge tone="warning">Draft</Badge>
      : id === article.published?.id ? <Badge tone="success">{article.status === 'archived' ? 'Last published' : 'Published'}</Badge>
      : publishedAt ? <Badge>Earlier</Badge> : null;

  return (
    <AppPage width="reading">
      <PageHeader
        title="History"
        crumbs={[
          { label: 'Library', href: libraryHref(organizationId, 'files') },
          { label: 'Knowledge', href: knowledgeHref(organizationId) },
          { label: title, href: knowledgeArticleHref(organizationId, articleId) },
        ]}
      />
      <TableFrame>
        <DividedList aria-label="Revisions">
          {revisions.map((item) => (
            <li key={item.id} className={cx(item.id === selected?.id && 'bg-selected')}>
              <Link href={knowledgeArticleHref(organizationId, articleId, 'history', item.id)} aria-current={item.id === selected?.id ? 'true' : undefined} className={cx('flex flex-wrap items-start justify-between gap-x-4 gap-y-1 px-4 py-3 hover:bg-hover', FOCUS_RING)}>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">Revision {item.revisionNumber}: {item.title}</span>
                  <span className="block text-xs text-subtle">
                    {item.publishedAt
                      ? `Published ${date(item.publishedAt)} by ${names.get(item.publishedBy ?? '')}`
                      : `Saved ${date(item.updatedAt)} by ${names.get(item.updatedBy)}`}
                    {item.changeNote ? ` · ${item.changeNote}` : ''}
                  </span>
                </span>
                {state(item.id, item.publishedAt)}
              </Link>
            </li>
          ))}
        </DividedList>
      </TableFrame>
      {selected ? (
        <section aria-labelledby="revision-heading" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="revision-heading" className="text-base font-semibold">Revision {selected.revisionNumber}</h2>
            {article.status !== 'archived' && selected.id !== article.draft?.id
              ? <RestoreKnowledgeRevision organizationId={organizationId} articleId={articleId} version={article.version} revisionId={selected.id} revisionNumber={selected.revisionNumber} />
              : null}
          </div>
          <Card as="article" aria-label={`Revision ${selected.revisionNumber}`} className="flex flex-col gap-4">
            <p className="text-base font-semibold">{selected.title}</p>
            {selected.summary ? <p className="text-muted">{selected.summary}</p> : null}
            <MarkdownDocument blocks={parseMarkdown(selected.body)} />
          </Card>
        </section>
      ) : null}
    </AppPage>
  );
}
