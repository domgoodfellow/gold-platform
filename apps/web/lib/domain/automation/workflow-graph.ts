import type { AutomationRule } from './rules';
import {
  describeAction,
  describeCondition,
  describeTrigger,
  type WorkflowReferences,
} from './describe';
import type { ManagedWorkflow } from './registry/view';
import { ACTION_LABELS, nodeType, type ManagedNodeRole, type WorkflowNodeRole } from './workflow-nodes';

/**
 * A rule, drawn as a graph.
 *
 * **A projection, never a second copy.** Every node is derived from one stored row —
 * `automation_rules` for the trigger, `automation_conditions` and `automation_actions` for the
 * steps — and carries that row's id as its reference. Edits go back through the existing domain
 * commands to those rows; nothing here is persisted, so the drawing cannot disagree with what
 * `app.run_automation` executes. A later, versioned workflow engine would produce the same shape
 * from its own records and leave every renderer unchanged.
 *
 * Built-in workflows are drawn by the same renderers from their registry definition
 * (`projectManagedWorkflow`, below). They branch because the code they describe does; that says nothing
 * about what the rule runtime can do, and `semantics.branching` keeps the two apart (ADR-080).
 *
 * **A rule's shape is the rule runtime's, stated rather than implied.** One trigger; conditions that
 * must all hold (there is no `or` and no nesting); actions run in order. There is no branch and no
 * free connection, so the edges are computed, not drawn by a person, and no renderer may let
 * someone connect two nodes the runtime would not connect.
 *
 * **Layout is presentation.** Positions are computed from the order of steps and are not stored.
 */

export type WorkflowIssue = {
  severity: 'error' | 'warning';
  message: string;
  /** Absent for an issue about the whole workflow. */
  nodeId?: string;
};

export type WorkflowNode = {
  /** `trigger` for the trigger; otherwise the stored condition or action id, or a built-in step's key. */
  id: string;
  role: Exclude<WorkflowNodeRole, 'logic'> | ManagedNodeRole;
  /** A `WORKFLOW_NODE_TYPES` entry, always an executable one; `managed` for a built-in step. */
  type: string;
  /** The step's title, the same in every renderer and in the inspector. */
  label: string;
  /** The line under the title. Empty when the title already says it all, as for a condition. */
  summary: string;
  /** The stored row this node is drawn from. Null for a built-in step, which has none. */
  record: { table: 'automation_rules' | 'automation_conditions' | 'automation_actions'; id: string } | null;
  /** 1-based position in reading order: trigger, conditions, then actions. */
  step: number;
  /** 1-based position among nodes of the same role. */
  index: number;
  /** What a person who may manage rules can do to this node through the existing commands. */
  operations: { edit: boolean; remove: boolean };
  issues: WorkflowIssue[];
  layout: { x: number; y: number };
};

export type WorkflowEdge = {
  id: string;
  source: string;
  target: string;
  /** `if` leads into the conditions, `and` joins them, `then` leads into and between actions, `path` is a built-in workflow's own. */
  kind: 'if' | 'and' | 'then' | 'path';
  /** What is written on it. Empty when the next step simply follows. */
  label: string;
};

export type WorkflowGraph = {
  id: string;
  name: string;
  enabled: boolean;
  /** Who owns it, and where it is stored when it is. */
  source:
    | { ownership: 'organization'; kind: 'automation_rule'; ruleId: string }
    | { ownership: 'gildops'; kind: 'managed_workflow'; key: string; revision: number };
  /** The execution semantics the runtime applies, so a renderer never has to infer them. */
  semantics: {
    conditions: 'all' | 'not_applicable';
    actions: 'in_order';
    /** Never true for a stored rule: its runtime cannot branch. */
    branching: boolean;
    triggerEditable: false;
    reorderable: false;
  };
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  /** Every issue, including those also attached to a node. */
  issues: WorkflowIssue[];
};

const ROW_GAP = 132;

export function projectRule(
  rule: AutomationRule,
  input: {
    references: WorkflowReferences;
    /** Rule-level warnings from `reviewAutomationRules`, already filtered to this rule. */
    warnings?: string[];
  },
): WorkflowGraph {
  const { references } = input;
  const counted = rule.triggerKind === 'counter_threshold';
  const nodes: WorkflowNode[] = [];
  let step = 0;
  const place = () => ({ x: 0, y: step * ROW_GAP });

  nodes.push({
    id: 'trigger',
    role: 'trigger',
    type: `trigger.${rule.triggerKind}`,
    label: nodeType(`trigger.${rule.triggerKind}`)?.label ?? 'Trigger',
    summary: describeTrigger(rule),
    record: { table: 'automation_rules', id: rule.id },
    step: ++step,
    index: 1,
    // The column grant refuses changing what a rule fires on; a different trigger is a new rule.
    operations: { edit: false, remove: false },
    issues: [],
    layout: place(),
  });

  rule.conditions.forEach((condition, position) => {
    nodes.push({
      id: condition.id,
      role: 'condition',
      type: 'condition.job_field',
      // Every condition is a job condition, so the title is what this one checks.
      label: describeCondition(condition, references),
      summary: '',
      record: { table: 'automation_conditions', id: condition.id },
      step: ++step,
      index: position + 1,
      operations: { edit: true, remove: true },
      issues: [],
      layout: place(),
    });
  });

  rule.actions.forEach((action, position) => {
    const issues: WorkflowIssue[] = [];
    const missing = (message: string) => issues.push({ severity: 'error', message, nodeId: action.id });
    if ((action.kind === 'change_status' || action.kind === 'create_work_item') &&
        !references.statuses.some((entry) => entry.id === action.statusId)) {
      missing('The stage this moves to no longer exists.');
    }
    if (action.kind === 'create_work_item' && !references.types.some((entry) => entry.id === action.typeId)) {
      missing('The kind of work this raises no longer exists.');
    }
    if (action.kind === 'notify' && !references.templates.some((entry) => entry.id === action.templateId)) {
      missing('The message this sends no longer exists.');
    }
    nodes.push({
      id: action.id,
      role: 'action',
      type: `action.${action.kind}`,
      label: ACTION_LABELS[action.kind] ?? 'Action',
      summary: describeAction(action, references),
      record: { table: 'automation_actions', id: action.id },
      step: ++step,
      index: position + 1,
      // A connected tool's settings are bound to the grant it created; it is replaced, not edited.
      operations: { edit: action.kind !== 'run_tool', remove: true },
      issues,
      layout: place(),
    });
  });

  const edges: WorkflowEdge[] = [];
  for (let i = 1; i < nodes.length; i += 1) {
    const previous = nodes[i - 1];
    const current = nodes[i];
    const kind: WorkflowEdge['kind'] =
      current.role === 'condition' ? (previous.role === 'condition' ? 'and' : 'if') : 'then';
    edges.push({ id: `${previous.id}->${current.id}`, source: previous.id, target: current.id, kind, label: kind });
  }

  const issues: WorkflowIssue[] = nodes.flatMap((node) => node.issues);
  if (!rule.actions.length) {
    issues.push({ severity: 'warning', message: 'Does nothing until an action is added.' });
  }
  for (const message of input.warnings ?? []) issues.push({ severity: 'warning', message });

  return {
    id: rule.id,
    name: rule.name,
    enabled: rule.enabled,
    source: { ownership: 'organization', kind: 'automation_rule', ruleId: rule.id },
    semantics: {
      conditions: counted ? 'not_applicable' : 'all',
      actions: 'in_order',
      branching: false,
      triggerEditable: false,
      reorderable: false,
    },
    nodes,
    edges,
    issues,
  };
}

const COLUMN_GAP = 340;
const BRANCH_ROW_GAP = 156;

/**
 * A built-in workflow, drawn from its registry view. Read-only throughout: no node has a stored row or an
 * operation. The first path out of a step stays in its column and each other path takes the next one, so
 * the usual course reads straight down and the exceptions stand beside it.
 */
export function projectManagedWorkflow(workflow: Pick<ManagedWorkflow, 'key' | 'revision' | 'name' | 'trigger' | 'steps' | 'state' | 'setup'>): WorkflowGraph {
  const order = new Map(workflow.steps.map((step, position) => [step.key, position + 1]));
  const row = new Map<string, number>([['trigger', 0]]);
  const column = new Map<string, number>([['trigger', 0]]);
  const edges: WorkflowEdge[] = [];
  const first = workflow.steps[0];
  if (first) edges.push({ id: `trigger->${first.key}`, source: 'trigger', target: first.key, kind: 'path', label: '' });
  for (const step of workflow.steps) {
    // Two answers may lead to one step; that is one line with both written on it.
    for (const { to, label } of step.next) {
      const same = edges.find((edge) => edge.source === step.key && edge.target === to);
      if (same) same.label = [same.label, label].filter(Boolean).join(' / ');
      else edges.push({ id: `${step.key}->${to}`, source: step.key, target: to, kind: 'path', label });
    }
  }
  // Steps are written in reading order, so a path to an earlier step is a loop and never pushes it down.
  const taken = new Set(['0:0']);
  for (const step of workflow.steps) {
    const position = order.get(step.key)!;
    const incoming = edges.filter((edge) => edge.target === step.key && (order.get(edge.source) ?? 0) < position);
    const at = 1 + Math.max(0, ...incoming.map((edge) => row.get(edge.source) ?? 0));
    const parent = incoming[0];
    const siblings = parent ? edges.filter((edge) => edge.source === parent.source && (order.get(edge.target) ?? 0) > (order.get(parent.source) ?? 0)) : [];
    let into = parent ? (column.get(parent.source) ?? 0) + Math.max(0, siblings.indexOf(parent)) : 0;
    while (taken.has(`${at}:${into}`)) into += 1;
    taken.add(`${at}:${into}`);
    row.set(step.key, at);
    column.set(step.key, into);
  }
  const place = (id: string) => ({ x: (column.get(id) ?? 0) * COLUMN_GAP, y: (row.get(id) ?? 0) * BRANCH_ROW_GAP });
  const fixed = { operations: { edit: false, remove: false }, issues: [] as WorkflowIssue[], record: null, type: 'managed' };
  return {
    id: workflow.key,
    name: workflow.name,
    enabled: workflow.state !== 'off',
    source: { ownership: 'gildops', kind: 'managed_workflow', key: workflow.key, revision: workflow.revision },
    semantics: { conditions: 'not_applicable', actions: 'in_order', branching: true, triggerEditable: false, reorderable: false },
    nodes: [
      { id: 'trigger', role: 'trigger', label: workflow.trigger.label, summary: '', step: 1, index: 1, layout: place('trigger'), ...fixed },
      ...workflow.steps.map((step, position) => ({
        id: step.key, role: step.kind, label: step.label, summary: step.detail ?? '', step: position + 2, index: position + 1, layout: place(step.key), ...fixed,
      })),
    ],
    edges,
    issues: workflow.setup ? [{ severity: 'warning', message: workflow.setup.reason }] : [],
  };
}
