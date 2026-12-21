import { notFound } from 'next/navigation';
import { AppPage } from '@/components/layout/app-page';
import { PageHeader } from '@/components/headers/page-header';
import { KnowledgeArticleEditor } from '@/features/library/knowledge/article-editor';
import { knowledgeAccess } from '@/features/library/knowledge/knowledge-presentation';
import { knowledgeHref, libraryHref } from '@/lib/route/library';
import { requireOrganization } from '@/lib/route/organization';

export const dynamic = 'force-dynamic';

/** A new Knowledge article, created by its first save as a draft nobody but writers can see. */
export default async function NewKnowledgeArticlePage({ params }: PageProps<'/organizations/[organizationId]/library/knowledge/new'>) {
  const { organizationId } = await params;
  const { organization } = await requireOrganization(organizationId);
  const access = knowledgeAccess(organization.capabilities);
  if (!access.edit) notFound();

  return (
    <AppPage width="form">
      <PageHeader title="New article" crumbs={[{ label: 'Library', href: libraryHref(organizationId, 'files') }, { label: 'Knowledge', href: knowledgeHref(organizationId) }]} />
      <KnowledgeArticleEditor
        organizationId={organizationId}
        initial={{ title: '', summary: '', category: '', body: '', changeNote: '' }}
        mayPublish={false}
        publishedBefore={false}
        cancelHref={knowledgeHref(organizationId)}
      />
    </AppPage>
  );
}
