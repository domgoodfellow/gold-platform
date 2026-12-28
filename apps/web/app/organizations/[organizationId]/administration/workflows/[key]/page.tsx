import { notFound } from 'next/navigation';
import { ManagedWorkflowView } from '@/features/automations/managed/managed-workflow';
import { WORKFLOW_SOURCES } from '@/lib/application/automations/workflow-sources';
import { systemWorkflowView, systemWorkflowsFor } from '@/lib/domain/automation/registry';
import { platformAncestry, platformHref } from '@/lib/navigation/administration';
import { platformParams, requirePlatformArea } from '@/lib/route/platform';

export default async function PlatformWorkflowPage({ params }: PageProps<'/organizations/[organizationId]/administration/workflows/[key]'>) {
  const { organizationId, key } = await platformParams(params);
  const permissions = await requirePlatformArea(organizationId, 'platform.health');
  const definition = systemWorkflowsFor(permissions).find((entry) => entry.key === decodeURIComponent(key));
  if (!definition) notFound();
  const routes = WORKFLOW_SOURCES[definition.key]?.routes;
  return (
    <ManagedWorkflowView
      crumbs={[...platformAncestry(organizationId, 'workflows'), { label: 'Workflows', href: platformHref(organizationId, 'workflows') }]}
      workflow={systemWorkflowView(definition, permissions, (path) => platformHref(organizationId, path))}
      activity={null}
      timezone="UTC"
      workflowHref={platformHref(organizationId, 'workflows')}
      extra={routes ? [{ label: 'Address', value: <code className="break-words text-xs">{routes.join(', ')}</code> }] : undefined}
    />
  );
}
