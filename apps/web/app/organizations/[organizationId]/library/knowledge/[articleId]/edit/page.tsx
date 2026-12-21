import { Suspense } from 'react';
import { notFound, redirect } from 'next/navigation';
import { AppPage } from '@/components/layout/app-page';
import { PageHeader } from '@/components/headers/page-header';
import { KnowledgeArticleEditor } from '@/features/library/knowledge/article-editor';
import { KnowledgeArticleChange, KnowledgeNotice } from '@/features/library/knowledge/article-actions';
import { KnowledgeStatus, knowledgeAccess } from '@/features/library/knowledge/knowledge-presentation';
import { readKnowledgeArticle } from '@/lib/domain/knowledge/articles';
import { knowledgeArticleHref, knowledgeHref, libraryHref } from '@/lib/route/library';
import { requireOrganization } from '@/lib/route/organization';

export const dynamic = 'force-dynamic';

/**
 * Editing an article's draft. When the article is published and has no draft yet, the editor
 * starts from the published revision, and the first save starts the draft; members keep reading
 * the published revision until the draft is published.
 */
export default async function EditKnowledgeArticlePage({ params }: PageProps<'/organizations/[organizationId]/library/knowledge/[articleId]/edit'>) {
  const { organizationId, articleId } = await params;
  const { db, organization } = await requireOrganization(organizationId);
  const access = knowledgeAccess(organization.capabilities);
  if (!access.edit) notFound();
  const article = await readKnowledgeArticle(db, organizationId, articleId);
  if (!article) notFound();
  if (article.status === 'archived') redirect(knowledgeArticleHref(organizationId, articleId));
  const start = article.draft ?? article.published;
  if (!start) notFound();

  return (
    <AppPage width="form">
      <Suspense fallback={null}><KnowledgeNotice /></Suspense>
      <PageHeader
        title="Edit"
        crumbs={[
          { label: 'Library', href: libraryHref(organizationId, 'files') },
          { label: 'Knowledge', href: knowledgeHref(organizationId) },
          { label: start.title, href: knowledgeArticleHref(organizationId, articleId) },
        ]}
        meta={<KnowledgeStatus status={article.status} hasDraft={Boolean(article.draft && article.published)} />}
        actions={article.draft && article.published
          ? <KnowledgeArticleChange organizationId={organizationId} articleId={articleId} version={article.version} operation="discard" />
          : undefined}
      />
      {/* Never keyed on the version: a save refused because someone else saved first can arrive
          with the page drawn again from their text, and the editor must keep what was typed. */}
      <KnowledgeArticleEditor
        organizationId={organizationId}
        articleId={articleId}
        version={article.version}
        initial={{ title: start.title, summary: start.summary, category: start.category, body: start.body, changeNote: article.draft?.changeNote ?? '' }}
        mayPublish={access.publish}
        publishedBefore={Boolean(article.published)}
        cancelHref={knowledgeArticleHref(organizationId, articleId)}
      />
    </AppPage>
  );
}
