import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { AppPage } from '@/components/layout/app-page';
import { PageHeader } from '@/components/headers/page-header';
import { ButtonLink } from '@/components/controls/button';
import { Card } from '@/components/surfaces/card';
import { MarkdownDocument } from '@/components/display/markdown-document';
import { KnowledgeArticleChange, KnowledgeNotice } from '@/features/library/knowledge/article-actions';
import { KnowledgeStatus, formatKnowledgeDate, knowledgeAccess } from '@/features/library/knowledge/knowledge-presentation';
import { knowledgeAuthorNames, readKnowledgeArticle } from '@/lib/domain/knowledge/articles';
import { parseMarkdown } from '@/lib/markdown/document';
import { knowledgeArticleHref, knowledgeHref, libraryHref } from '@/lib/route/library';
import { requireOrganization } from '@/lib/route/organization';

export const dynamic = 'force-dynamic';

/**
 * One Knowledge article. A reader sees its published revision and nothing else; a writer also sees
 * whether a draft is waiting, from its status, and can edit it. An article this member may not see is not found,
 * whether or not it exists.
 */
export default async function KnowledgeArticlePage({ params }: PageProps<'/organizations/[organizationId]/library/knowledge/[articleId]'>) {
  const { organizationId, articleId } = await params;
  const { db, organization } = await requireOrganization(organizationId);
  const access = knowledgeAccess(organization.capabilities);
  if (!access.read) notFound();
  const article = await readKnowledgeArticle(db, organizationId, articleId);
  if (!article) notFound();

  // A never-published article is only a draft, and only a writer can open it.
  const shown = article.published ?? article.draft;
  if (!shown) notFound();
  const names = await knowledgeAuthorNames(db, organizationId, [shown.publishedBy ?? shown.updatedBy]);
  const archived = article.status === 'archived';
  const waitingDraft = access.edit && article.published && article.draft;
  const when = shown.publishedAt ?? shown.updatedAt;

  const actions = access.edit ? (
    <div className="flex flex-wrap items-center gap-2">
      {!archived ? <ButtonLink href={knowledgeArticleHref(organizationId, articleId, 'edit')} tone={article.draft ? 'primary' : 'secondary'} size="small">{article.draft ? 'Edit draft' : 'Edit'}</ButtonLink> : null}
      <ButtonLink href={knowledgeArticleHref(organizationId, articleId, 'history')} tone="secondary" size="small">History</ButtonLink>
      {access.publish && article.draft && !archived && !article.published ? <KnowledgeArticleChange organizationId={organizationId} articleId={articleId} version={article.version} operation="publish" /> : null}
      {access.publish && !archived ? <KnowledgeArticleChange organizationId={organizationId} articleId={articleId} version={article.version} operation="archive" /> : null}
      {access.publish && archived ? <KnowledgeArticleChange organizationId={organizationId} articleId={articleId} version={article.version} operation="unarchive" /> : null}
    </div>
  ) : undefined;

  return (
    <AppPage width="reading">
      <Suspense fallback={null}><KnowledgeNotice /></Suspense>
      <PageHeader
        title={shown.title}
        // A long-form article keeps its reading title visible (ui-system.md, Reading title).
        breadcrumbLabel={shown.title}
        crumbs={[{ label: 'Library', href: libraryHref(organizationId, 'files') }, { label: 'Knowledge', href: knowledgeHref(organizationId) }]}
        meta={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
            {access.edit ? <KnowledgeStatus status={article.status} hasDraft={Boolean(waitingDraft)} /> : null}
            <span>{shown.publishedAt ? 'Published' : 'Saved'} {formatKnowledgeDate(when, organization.timezone)} by {names.get(shown.publishedBy ?? shown.updatedBy)}</span>
            {access.edit ? <span>Revision {shown.revisionNumber}</span> : null}
            {shown.category ? <span>{shown.category}</span> : null}
          </span>
        }
        actions={actions}
      />
      <Card as="article" aria-label={shown.title} className="flex flex-col gap-4">
        {shown.summary ? <p className="text-base text-muted">{shown.summary}</p> : null}
        <MarkdownDocument blocks={parseMarkdown(shown.body)} />
      </Card>
    </AppPage>
  );
}
