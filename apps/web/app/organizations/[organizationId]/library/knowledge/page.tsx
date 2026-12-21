import Link from 'next/link';
import { Suspense } from 'react';
import { AppPage } from '@/components/layout/app-page';
import { CollectionHeader } from '@/components/patterns/collection-header';
import { CollectionToolbar } from '@/components/patterns/collection-toolbar';
import { Pager } from '@/components/patterns/pager';
import { ButtonLink } from '@/components/controls/button';
import { SelectField } from '@/components/controls/select-field';
import { TableFrame } from '@/components/display/table';
import { DividedList, EmptyState } from '@/components/surfaces/section';
import { cx, FOCUS_RING } from '@/components/class-names';
import { LibraryNav } from '@/features/library/library-nav';
import { LibrarySectionState } from '@/features/library/library-section-page';
import { KnowledgeNotice } from '@/features/library/knowledge/article-actions';
import { KnowledgeStatus, KnowledgeViews, STATUS_LABEL, formatKnowledgeDate, knowledgeAccess } from '@/features/library/knowledge/knowledge-presentation';
import { KNOWLEDGE_STATUSES, knowledgeAuthorNames, listKnowledgeArticles, type KnowledgeArticleStatus } from '@/lib/domain/knowledge/articles';
import { sectionAccess } from '@/lib/application/library/section-access';
import { configTarget, configTargetOffered } from '@/lib/navigation/workspaces';
import { pageHref, readPageParam } from '@/lib/route/pagination';
import { knowledgeArticleHref, knowledgeHref, knowledgeNewArticleHref, libraryHref } from '@/lib/route/library';
import { loadConfigurationContext } from '@/lib/route/workspace-configuration';
import { requireOrganization } from '@/lib/route/organization';

export const dynamic = 'force-dynamic';

const one = (value: string | string[] | undefined) => (typeof value === 'string' ? value : '');

/**
 * Library → Knowledge: the organization's own articles (ADR-069). A reader lists published
 * articles; a writer also sees drafts and, when asked, archived ones. Search, filters and paging
 * are applied by the database under the reader's own permissions, so counts and rows agree and a
 * draft never reaches a reader. The websites agents answer from are the section's other view,
 * under their existing gate.
 */
export default async function LibraryKnowledgePage({ params, searchParams }: PageProps<'/organizations/[organizationId]/library/knowledge'>) {
  const { organizationId } = await params;
  const search = await searchParams;
  await requireOrganization(organizationId);
  const { db, organization, gate } = await loadConfigurationContext(organizationId);
  const access = knowledgeAccess(organization.capabilities);
  const websites = sectionAccess((g) => configTargetOffered(configTarget('ai-agents'), g), gate) !== 'none';
  const path = knowledgeHref(organizationId);

  const header = (
    <CollectionHeader
      title="Knowledge"
      crumbs={[{ label: 'Library', href: libraryHref(organizationId, 'files') }]}
      meta={<LibraryNav organizationId={organizationId} active="knowledge" />}
      actions={access.edit ? <ButtonLink href={knowledgeNewArticleHref(organizationId)} tone="primary" size="small">New article</ButtonLink> : null}
    />
  );
  if (!access.read) {
    return <AppPage>{header}<KnowledgeViews organizationId={organizationId} current="articles" websites={websites} /><LibrarySectionState empty="" description="" restricted="Your role cannot see knowledge articles." /></AppPage>;
  }

  const q = one(search.q).trim();
  const requested = one(search.status) as KnowledgeArticleStatus;
  const status = access.edit && KNOWLEDGE_STATUSES.includes(requested) ? requested : '';
  const category = one(search.category).trim();
  const page = await listKnowledgeArticles(db, { organizationId, query: q, status, category, page: readPageParam(search.page) });
  const names = await knowledgeAuthorNames(db, organizationId, page.rows.map((row) => row.updatedBy));
  const filtered = Boolean(q || status || category);
  const active = [
    ...(status ? [{ key: 'status', label: `Status: ${STATUS_LABEL[status]}`, removeHref: pageHref(path, { ...search, status: '' }, 1) }] : []),
    ...(category ? [{ key: 'category', label: `Category: ${category}`, removeHref: pageHref(path, { ...search, category: '' }, 1) }] : []),
  ];

  return (
    <AppPage>
      <Suspense fallback={null}><KnowledgeNotice /></Suspense>
      {header}
      <KnowledgeViews organizationId={organizationId} current="articles" websites={websites} />
      {page.total === 0 && !filtered ? (
        <LibrarySectionState
          empty="No articles yet."
          description={access.edit ? 'Procedures, policies and training material your members read.' : 'Articles appear here once they are published.'}
        />
      ) : (
        <section aria-label="Articles" className="flex flex-col gap-3">
          <CollectionToolbar
            action={path}
            viewId="knowledge"
            search={{ name: 'q', value: q, label: 'Search articles', placeholder: 'Search articles' }}
            filterCount={active.length}
            filters={access.edit || page.categories.length ? <>
              {access.edit ? (
                <label className="flex flex-col gap-1 text-sm">Status
                  <SelectField name="status" aria-label="Status" defaultValue={status} options={[{ value: '', label: 'Draft and published' }, ...KNOWLEDGE_STATUSES.map((value) => ({ value, label: STATUS_LABEL[value] }))]} />
                </label>
              ) : null}
              {page.categories.length ? (
                <label className="flex flex-col gap-1 text-sm">Category
                  <SelectField name="category" aria-label="Category" defaultValue={category} options={[{ value: '', label: 'Any category' }, ...page.categories.map((value) => ({ value, label: value }))]} />
                </label>
              ) : null}
            </> : undefined}
            active={active}
            resetHref={filtered ? path : undefined}
          />
          <TableFrame>
            {page.rows.length ? (
              <DividedList>
                {page.rows.map((row) => (
                  <li key={row.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <Link href={knowledgeArticleHref(organizationId, row.id)} className={cx('font-medium hover:underline', FOCUS_RING)}>{row.title}</Link>
                      {row.summary ? <p className="text-sm text-muted">{row.summary}</p> : null}
                      <p className="mt-0.5 text-xs text-subtle">
                        {[row.category, `Updated ${formatKnowledgeDate(row.updatedAt, organization.timezone)}`, names.get(row.updatedBy)].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    {access.edit ? <KnowledgeStatus status={row.status} hasDraft={row.hasDraft && row.hasPublished} /> : null}
                  </li>
                ))}
              </DividedList>
            ) : (
              <div className="p-4"><EmptyState>No articles match this view.</EmptyState></div>
            )}
          </TableFrame>
          <Pager label="Article pages" page={page.page} pageSize={page.pageSize} total={page.total} hrefFor={(next) => pageHref(path, search, next)} />
        </section>
      )}
    </AppPage>
  );
}
