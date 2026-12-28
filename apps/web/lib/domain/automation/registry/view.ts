import type { WorkflowHome, WorkflowStepDefinition, WorkflowTriggerKind } from './types';

/**
 * What a browser receives about a built-in workflow. No code location, required permission or
 * platform entry has a field here, so none can be sent by mistake.
 */
export type WorkflowLink = { key: string; label: string; href: string };

export type ManagedWorkflowStep = Omit<WorkflowStepDefinition, 'setting' | 'record' | 'next'> & {
  /** Present only when this member may change it. */
  setting?: WorkflowLink;
  record?: WorkflowLink;
  next: { to: string; label: string }[];
};

/** `on`: may run. `setup`: may run, but something it needs is missing. `off`: the business switched the feature off. */
export type ManagedWorkflowState = 'on' | 'setup' | 'off';

export type ManagedWorkflow = {
  key: string;
  revision: number;
  name: string;
  purpose: string;
  workspace: WorkflowHome;
  workspaceLabel: string;
  trigger: { kind: WorkflowTriggerKind; label: string };
  steps: ManagedWorkflowStep[];
  state: ManagedWorkflowState;
  /** What is missing, when `state` is `setup`; where to fix it, when this member may. */
  setup: { reason: string; fix?: WorkflowLink } | null;
  /** The features it comes with, by catalogue name. */
  includedWith: string[];
  settings: WorkflowLink[];
  /** True when it has settings that this member may not change. */
  settingsWithheld: boolean;
  records: WorkflowLink[];
  related: { key: string; name: string }[];
  /** Events of its own that a workflow written by the business can start from. */
  canStart: string[];
  /** Whether its activity is recorded as events a member can read here. */
  hasActivity: boolean;
};

export const TRIGGER_KIND_LABEL: Record<WorkflowTriggerKind, string> = {
  person: 'A person', event: 'An event', clock: 'A schedule', callback: 'An outside service',
};

/** An activity event in words: `work_item.status_changed` reads "Work item status changed". */
export function activityLabel(action: string): string {
  const words = action.replace('public_site', 'website').replace(/[._]/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
