import Link from 'next/link';
import { DataTable } from '@/components/display/table';
import type { AutomationSummary } from '@/lib/domain/automation/monitoring';
import { AutomationState, automationTime } from '../workspace/operating-ui';
import { RuleEnabledToggle } from './rule-enabled-toggle';
import type { WorkflowRow } from './workflow-rows';

/** Every workflow of a business in one table: the ones it wrote and the ones that come with what it holds. */
export function WorkflowsTable({ organizationId, rows, mayManage, summary, timezone }: {
  organizationId: string; rows: WorkflowRow[]; mayManage: boolean; summary: AutomationSummary | null; timezone: string;
}) {
  const runs = `/organizations/${organizationId}/automations/runs`;
  const link = 'text-accent-text hover:underline';
  return (
    <DataTable
      rows={rows}
      rowKey={(row) => row.id}
      tableFrom="medium"
      empty="No matching workflows."
      columns={[
        { key: 'name', header: 'Workflow', emphasis: 'primary', cell: (row) => <Link href={row.href} className={`block max-w-56 whitespace-normal font-medium ${link}`}>{row.name}</Link> },
        { key: 'workspace', header: 'Workspace', cell: (row) => row.workspace },
        { key: 'ownership', header: 'Ownership', cell: (row) => (row.rule ? 'Yours' : 'Built in') },
        { key: 'trigger', header: 'Starts when', cell: (row) => <span className="block max-w-48 whitespace-normal text-subtle">{row.trigger}</span> },
        {
          // Being on and being ready are separate facts, so a workflow that needs something says both.
          key: 'state', header: 'State',
          cell: (row) => (
            <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
              <AutomationState value={row.state} />
              {row.setup && <Link href={row.setup.href} className="text-warning hover:underline">{row.setup.label}</Link>}
            </span>
          ),
        },
        {
          key: 'last', header: 'Last run',
          // Only the engine counts runs. A built-in workflow's results are its owner's records, so it links to
          // nothing here rather than showing a time nobody recorded.
          cell: (row) => {
            const last = row.rule ? summary?.rules.find((entry) => entry.rule_id === row.rule!.id) : undefined;
            if (last) return <Link href={`${runs}?when=all&run=${last.last_id}`} className={link}>{automationTime(last.last_at, timezone)} <AutomationState value={last.last_outcome} /></Link>;
            return <span className="text-subtle">{row.rule ? 'Not run yet' : '—'}</span>;
          },
          cardValue: (row) => {
            const last = row.rule ? summary?.rules.find((entry) => entry.rule_id === row.rule!.id) : undefined;
            return last ? <Link href={`${runs}?when=all&run=${last.last_id}`} className={link}>{automationTime(last.last_at, timezone)}</Link> : null;
          },
        },
      ]}
      actions={(row) => (row.rule && mayManage ? <RuleEnabledToggle organizationId={organizationId} rule={row.rule} size="tiny" /> : null)}
    />
  );
}
