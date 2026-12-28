import { notFound } from 'next/navigation';
import { ManagedWorkflowView } from '@/features/automations/managed/managed-workflow';
import { automationPaths } from '@/features/automations/paths';
import { loadManagedWorkflows } from '@/lib/application/automations/workflows';
import { recentWorkflowActivity } from '@/lib/domain/automation/registry';
import { workspaceAncestry } from '@/lib/navigation/workspaces';
import { requireOrganization } from '@/lib/route/organization';

export const dynamic = 'force-dynamic';

/** Records with an address of their own. Anything else is named without a link. */
const RECORD_PATH: Readonly<Record<string, string>> = { work_item: 'work', customer: 'crm/contacts', opportunity: 'crm/opportunities', invoice: 'finance/invoices' };

export default async function ManagedWorkflowPage({ params }: PageProps<'/organizations/[organizationId]/automations/workflows/managed/[key]'>) {
  const { organizationId, key } = await params;
  const { db, organization } = await requireOrganization(organizationId);
  const { workflows, ownWorkflows } = await loadManagedWorkflows(db, organization);
  // Not included, not permitted, platform-only and never existed all answer alike.
  const workflow = workflows.find((entry) => entry.key === decodeURIComponent(key));
  if (!workflow) notFound();
  const activity = workflow.hasActivity ? await recentWorkflowActivity(db, { organizationId, key: workflow.key }) : null;
  const paths = automationPaths(organizationId);

  return (
    <ManagedWorkflowView
      crumbs={[...(ownWorkflows ? workspaceAncestry(organizationId, 'automation-rules') : []), { label: 'Workflows', href: paths.workflows }]}
      workflow={workflow}
      timezone={organization.timezone}
      workflowHref={`${paths.workflows}/managed`}
      activity={activity?.map((entry) => ({
        id: entry.id, action: entry.action, at: entry.at,
        ...(RECORD_PATH[entry.entityType] ? { href: `/organizations/${organizationId}/${RECORD_PATH[entry.entityType]}/${entry.entityId}` } : {}),
      })) ?? null}
    />
  );
}
