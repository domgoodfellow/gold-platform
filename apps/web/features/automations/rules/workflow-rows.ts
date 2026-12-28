import type { AutomationRule } from '@/lib/domain/automation/rules';
import type { ManagedWorkflow } from '@/lib/domain/automation/registry/view';
import type { RuleWarning } from '@/lib/domain/automation/review';
import { describeTrigger } from '@/lib/domain/automation/describe';

export type WorkflowRow = {
  id: string;
  name: string;
  href: string;
  workspace: string;
  workspaceKey: string;
  trigger: string;
  triggerKind: string;
  /** Whether it is switched on. Never says that it works: `setup` does. */
  state: 'Enabled' | 'Disabled' | 'Off for review';
  /** What it still needs, when it needs something. */
  setup: { label: string; href: string } | null;
  /** The stored rule, for a workflow the business wrote. */
  rule?: AutomationRule;
};

export type WorkflowFilters = { q: string; workspace: string; ownership: string; status: string; trigger: string; health: string; sort: string };

/** A timed rule and a built-in schedule are one thing to somebody looking for what runs on a clock. */
const TRIGGER_FILTER: Record<string, readonly string[]> = { schedule: ['schedule', 'clock'] };

export function workflowRows(input: { organizationId: string; rules: AutomationRule[]; warnings: RuleWarning[]; managed: ManagedWorkflow[] }): WorkflowRow[] {
  const base = `/organizations/${input.organizationId}/automations/workflows`;
  return [
    ...[...input.rules].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((rule): WorkflowRow => {
      const href = `${base}/${rule.id}`;
      const warned = input.warnings.some((warning) => warning.ruleId === rule.id);
      return {
        id: rule.id, name: rule.name, href, workspace: 'Automations', workspaceKey: 'automations',
        trigger: describeTrigger(rule), triggerKind: rule.triggerKind,
        state: rule.enabled ? 'Enabled' : rule.heldForReviewAt ? 'Off for review' : 'Disabled',
        setup: !rule.actions.length || warned ? { label: rule.actions.length ? 'Needs review' : 'Incomplete', href: `${href}?node=diagnostics` } : null,
        rule,
      };
    }),
    ...[...input.managed].sort((a, b) => a.workspaceLabel.localeCompare(b.workspaceLabel) || a.name.localeCompare(b.name)).map((workflow): WorkflowRow => {
      const href = `${base}/managed/${workflow.key}`;
      return {
        id: workflow.key, name: workflow.name, href, workspace: workflow.workspaceLabel, workspaceKey: workflow.workspace,
        trigger: workflow.trigger.label, triggerKind: workflow.trigger.kind,
        state: workflow.state === 'off' ? 'Disabled' : 'Enabled',
        setup: workflow.state === 'setup' ? { label: 'Needs setup', href } : null,
      };
    }),
  ];
}

export function filterWorkflowRows(rows: WorkflowRow[], filters: WorkflowFilters): WorkflowRow[] {
  const q = filters.q.trim().toLowerCase();
  const kinds = filters.trigger ? (TRIGGER_FILTER[filters.trigger] ?? [filters.trigger]) : null;
  const kept = rows.filter((row) =>
    (!q || row.name.toLowerCase().includes(q))
    && (!filters.workspace || row.workspaceKey === filters.workspace)
    && (!filters.ownership || (filters.ownership === 'yours') === !!row.rule)
    && (!filters.status || (filters.status === 'enabled') === (row.state === 'Enabled'))
    && (!kinds || kinds.includes(row.triggerKind))
    && (filters.health !== 'attention' || !!row.setup));
  return filters.sort === 'name' ? [...kept].sort((a, b) => a.name.localeCompare(b.name)) : kept;
}
