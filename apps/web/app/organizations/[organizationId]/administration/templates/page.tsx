import { platformAncestry } from '@/lib/navigation/administration';
import { platformParams, requirePlatformArea } from '@/lib/route/platform';
import { AppPage } from '@/components/layout/app-page';
import { PageHeader } from '@/components/headers/page-header';
import { Badge } from '@/components/display/data';
import { DataTable } from '@/components/display/table';
import { getDb } from '@/lib/db/server';
import { listManagedIndustryTemplates } from '@/lib/domain/configuration/proposals';
import { RenameTemplateSheet, TemplatePublishToggle } from '@/features/administration/templates/template-controls';

export const dynamic = 'force-dynamic';

/**
 * Administration → Starting templates: the business setups new owners may start from. Saved from a
 * business's record under Organizations; published, unpublished, renamed and refiled here. What GildOps
 * offers, not how the platform is built, so it stays with `platform.catalogue` beside plan switch lists
 * rather than in Developer (ADR-062).
 */
export default async function StartingTemplatesPage({ params }: PageProps<'/organizations/[organizationId]/administration/templates'>) {
  const { organizationId: goldId } = await platformParams(params);
  await requirePlatformArea(goldId, 'platform.catalogue');
  const templates = await listManagedIndustryTemplates(await getDb());

  return (
    <AppPage>
      <PageHeader title="Starting templates" crumbs={platformAncestry(goldId, 'templates')} />
      <DataTable
        rows={templates}
        rowKey={(template) => template.key}
        empty="Save a business as a template from its page under Organizations."
        columns={[
          { key: 'name', header: 'Template', emphasis: 'primary', cell: (template) => <span className="font-medium">{template.name}</span> },
          { key: 'category', header: 'Category', cell: (template) => template.category },
          { key: 'state', header: 'Offered', cell: (template) => <Badge tone={template.published ? 'success' : 'neutral'}>{template.published ? 'Published' : 'Unpublished'}</Badge> },
        ]}
        actions={(template) => (
          <div className="flex items-start gap-2">
            <RenameTemplateSheet templateKey={template.key} name={template.name} category={template.category} />
            <TemplatePublishToggle templateKey={template.key} name={template.name} published={template.published} />
          </div>
        )}
      />
    </AppPage>
  );
}
