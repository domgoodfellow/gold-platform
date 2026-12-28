import Link from 'next/link';
import { WORKFLOW_SOURCES } from '@/lib/application/automations/workflow-sources';
import { AppPage } from '@/components/layout/app-page';
import { Badge } from '@/components/display/data';
import { DataTable } from '@/components/display/table';
import { PageHeader } from '@/components/headers/page-header';
import { Card } from '@/components/surfaces/card';
import { SectionHeading } from '@/components/surfaces/section';
import { getDb } from '@/lib/db/server';
import { systemWorkflowsFor } from '@/lib/domain/automation/registry';
import { TRIGGER_KIND_LABEL } from '@/lib/domain/automation/registry/view';
import { listSchedulerHealth, SCHEDULED_TASKS, type SchedulerHealth } from '@/lib/domain/platform/scheduler';
import { platformAncestry, platformHref } from '@/lib/navigation/administration';
import { platformParams, requirePlatformArea } from '@/lib/route/platform';

const HEALTH: Record<SchedulerHealth['state'], { label: string; tone: 'success' | 'danger' | 'warning' | 'neutral' }> = {
  running: { label: 'Running', tone: 'success' }, failing: { label: 'Failing', tone: 'danger' },
  late: { label: 'Late', tone: 'danger' }, never: { label: 'No run recorded', tone: 'neutral' },
};
const at = (value: string | null) => (value ? new Date(value).toLocaleString() : '—');

export default async function PlatformWorkflowsPage({ params }: PageProps<'/organizations/[organizationId]/administration/workflows'>) {
  const { organizationId } = await platformParams(params);
  const permissions = await requirePlatformArea(organizationId, 'platform.health');
  const health = await listSchedulerHealth(await getDb());
  return (
    <AppPage>
      <PageHeader title="Workflows" crumbs={platformAncestry(organizationId, 'workflows')} />
      <Card as="section">
        <SectionHeading>Scheduled tasks</SectionHeading>
        <div className="mt-3">
          <DataTable
            rows={health}
            rowKey={(row) => row.task}
            empty="No scheduled tasks."
            columns={[
              { key: 'task', header: 'Task', emphasis: 'primary', cell: (row) => SCHEDULED_TASKS[row.task].label },
              { key: 'state', header: 'State', cell: (row) => <Badge tone={HEALTH[row.state].tone}>{HEALTH[row.state].label}</Badge> },
              { key: 'every', header: 'Runs every', cell: (row) => (SCHEDULED_TASKS[row.task].everyMinutes === 1 ? 'Minute' : `${SCHEDULED_TASKS[row.task].everyMinutes} minutes`) },
              { key: 'started', header: 'Last started', cell: (row) => at(row.lastStartedAt) },
              { key: 'succeeded', header: 'Last succeeded', cell: (row) => at(row.lastSucceededAt) },
              { key: 'failures', header: 'Failures in a row', numeric: true, cell: (row) => row.consecutiveFailures },
              { key: 'counts', header: 'Last counts', visibility: 'card-only', cell: (row) => Object.entries(row.counts).map(([key, value]) => `${key} ${value}`).join(', ') || '—' },
            ]}
          />
        </div>
      </Card>
      <Card as="section">
        <SectionHeading>System workflows</SectionHeading>
        <div className="mt-3">
          <DataTable
            rows={systemWorkflowsFor(permissions)}
            rowKey={(row) => row.key}
            empty="None that your permissions include."
            columns={[
              { key: 'name', header: 'Workflow', emphasis: 'primary', cell: (row) => <Link href={platformHref(organizationId, `workflows/${row.key}`)} className="font-medium text-accent-text hover:underline">{row.name}</Link> },
              { key: 'kind', header: 'Starts from', cell: (row) => TRIGGER_KIND_LABEL[row.trigger.kind] },
              { key: 'runs', header: 'Starts when', cell: (row) => row.trigger.label },
              { key: 'entry', header: 'Address', visibility: 'wide-table-and-card', cell: (row) => <code className="whitespace-normal break-words text-xs">{WORKFLOW_SOURCES[row.key]?.routes?.join(', ') ?? '—'}</code> },
            ]}
          />
        </div>
      </Card>
    </AppPage>
  );
}
