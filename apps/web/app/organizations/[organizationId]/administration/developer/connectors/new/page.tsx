import { platformParams } from '@/lib/route/platform';
import { requirePlatformArea } from '@/lib/route/platform';
import { platformAncestry, platformHref } from '@/lib/navigation/administration';
import { AppPage } from '@/components/layout/app-page';
import { PageHeader } from '@/components/headers/page-header';
import { ConnectorForm } from '@/features/administration/integrations/connector-form';
import { Card } from '@/components/surfaces/card';

export default async function NewConnectorPage({
  params,
}: PageProps<'/organizations/[organizationId]/administration/developer/connectors/new'>) {
  const { organizationId: goldId } = await platformParams(params);
  await requirePlatformArea(goldId, 'platform.developer');
  return (
    <AppPage>
      <PageHeader title="New connector" crumbs={[...platformAncestry(goldId, 'connectors'), { label: 'Connectors', href: platformHref(goldId, 'developer/connectors') }]} />
      <Card><ConnectorForm connector={null} /></Card>
    </AppPage>
  );
}
