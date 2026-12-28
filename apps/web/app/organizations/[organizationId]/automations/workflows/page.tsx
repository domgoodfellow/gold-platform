import { Plus } from 'lucide-react';
import { AppPage } from '@/components/layout/app-page';
import { ButtonLink } from '@/components/controls/button';
import { SelectField } from '@/components/controls/select-field';
import { CollectionHeader } from '@/components/patterns/collection-header';
import { CollectionToolbar } from '@/components/patterns/collection-toolbar';
import { Pager } from '@/components/patterns/pager';
import { automationPaths } from '@/features/automations/paths';
import { filterWorkflowRows, workflowRows, type WorkflowFilters } from '@/features/automations/rules/workflow-rows';
import { WorkflowsTable } from '@/features/automations/rules/workflows-table';
import { automationPeriod, automationReviewContext } from '@/lib/application/automations/dashboard';
import { loadManagedWorkflows } from '@/lib/application/automations/workflows';
import { getAutomationSummary } from '@/lib/domain/automation/monitoring';
import { workspaceAncestry } from '@/lib/navigation/workspaces';
import { requireOrganization } from '@/lib/route/organization';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 25;
const KEYS = ['q', 'workspace', 'ownership', 'status', 'trigger', 'health', 'sort'] as const;

/**
 * Every workflow of this business. Reached from Automations, and from any workspace's own settings
 * control: a business without Automations still has the ones that come with its other features.
 */
export default async function AutomationWorkflowsPage({ params, searchParams }: PageProps<'/organizations/[organizationId]/automations/workflows'>) {
  const { organizationId } = await params;
  const query = await searchParams;
  const first = (key: string) => [query[key]].flat()[0] ?? '';
  const { db, organization } = await requireOrganization(organizationId);
  const paths = automationPaths(organizationId);
  const { workflows, ownWorkflows } = await loadManagedWorkflows(db, organization);
  const mayManage = ownWorkflows && organization.capabilities.includes('automation.manage');
  const [{ rules, warnings }, summary] = ownWorkflows
    ? await Promise.all([automationReviewContext(db, organizationId), getAutomationSummary(db, { organizationId, ...automationPeriod(organization.timezone) })])
    : [{ rules: [], warnings: [] }, null];

  const filters = Object.fromEntries(KEYS.map((key) => [key, first(key)])) as WorkflowFilters;
  const all = workflowRows({ organizationId, rules, warnings, managed: workflows });
  const rows = filterWorkflowRows(all, filters);
  const page = Math.min(Math.max(1, Math.floor(Number(first('page')) || 1)), Math.max(1, Math.ceil(rows.length / PAGE_SIZE)));
  const href = (change: Partial<Record<string, string>>) => {
    const next = new URLSearchParams(Object.entries({ ...filters, ...change }).filter((entry): entry is [string, string] => !!entry[1]));
    return `${paths.workflows}${next.size ? `?${next}` : ''}`;
  };

  const workspaces = [...new Map(all.map((row) => [row.workspaceKey, row.workspace]))].sort((a, b) => a[1].localeCompare(b[1]));
  const choices: { key: keyof WorkflowFilters; label: string; options: { value: string; label: string }[] }[] = [
    { key: 'workspace', label: 'Workspace', options: [{ value: '', label: 'All workspaces' }, ...workspaces.map(([value, label]) => ({ value, label }))] },
    { key: 'ownership', label: 'Ownership', options: [{ value: '', label: 'Yours and built in' }, { value: 'yours', label: 'Yours' }, { value: 'managed', label: 'Built in' }] },
    { key: 'status', label: 'State', options: [{ value: '', label: 'On and off' }, { value: 'enabled', label: 'Enabled' }, { value: 'disabled', label: 'Disabled' }] },
    { key: 'health', label: 'Set up', options: [{ value: '', label: 'Any set up' }, { value: 'attention', label: 'Needs attention' }] },
    { key: 'trigger', label: 'Starts from', options: [
      { value: '', label: 'Any start' }, { value: 'person', label: 'A person' }, { value: 'event', label: 'An event' }, { value: 'schedule', label: 'A schedule' },
      { value: 'external_reading', label: 'Weather' }, { value: 'counter_threshold', label: 'A machine counter' }, { value: 'callback', label: 'An outside service' },
    ] },
  ];
  const active = choices.flatMap(({ key, label, options }) => {
    const chosen = filters[key] ? options.find((option) => option.value === filters[key]) : undefined;
    return chosen ? [{ key, label: `${label}: ${chosen.label}`, removeHref: href({ [key]: '' }) }] : [];
  });

  return (
    <AppPage>
      <CollectionHeader
        title="Workflows"
        crumbs={ownWorkflows ? workspaceAncestry(organizationId, 'automation-rules') : []}
        actions={mayManage ? <ButtonLink tone="primary" size="small" href={paths.newWorkflow}><Plus aria-hidden className="size-4" /> New workflow</ButtonLink> : null}
      />
      <CollectionToolbar
        action={paths.workflows}
        search={{ name: 'q', value: filters.q, label: 'Search workflows' }}
        filters={choices.map(({ key, label, options }) => <SelectField key={key} name={key} aria-label={label} defaultValue={filters[key]} options={options} />)}
        filterCount={active.length}
        sort={<SelectField name="sort" aria-label="Sort workflows" defaultValue={filters.sort || 'recent'} options={[{ value: 'recent', label: 'Yours first' }, { value: 'name', label: 'Name' }]} />}
        active={active}
        resetHref={paths.workflows}
      />
      <WorkflowsTable organizationId={organizationId} rows={rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)} mayManage={mayManage} summary={summary} timezone={organization.timezone} />
      <Pager label="Workflows pages" page={page} pageSize={PAGE_SIZE} total={rows.length} hrefFor={(next) => href({ page: String(next) })} />
    </AppPage>
  );
}
