import { platformParams } from '@/lib/route/platform';
import { requirePlatformArea } from '@/lib/route/platform';
import { platformAncestry, platformHref } from '@/lib/platform-navigation';
import { AppPage } from '@/components/layout/app-page';
import { PageHeader } from '@/components/headers/page-header';
import { ConnectorForm } from '@/features/platform/integrations/connector-form';

export default async function NewConnectorPage({
  params,
}: PageProps<'/organizations/[organizationId]/administration/developer/connectors/new'>) {
  const { organizationId: goldId } = await platformParams(params);
  await requirePlatformArea(goldId, 'platform.developer');
  return (
    <AppPage>
      <PageHeader title="New connector" crumbs={[...platformAncestry(goldId, 'connectors'), { label: 'Connectors', href: platformHref(goldId, 'developer/connectors') }]} />
      <ConnectorForm connector={null} />
    </AppPage>
  );
}
