import type { Capability } from '@/lib/domain/tenancy/capabilities';
import type { PlatformCapability } from '@/lib/domain/platform/permissions';
import type { WorkspaceKey } from '@/lib/navigation/workspaces';
import type { TRIGGER_EVENTS } from '@/lib/domain/automation/rules';

/**
 * What GildOps does by itself, described (ADR-080).
 *
 * **A description of code that exists, never a store and never an engine.** Nothing here runs, has a
 * row or keeps a history: each definition names what a domain operation, callback or clock already
 * does, and points at the owner that holds the settings and the records. When the code changes the
 * definition changes with it and `revision` rises. Definitions stay on the server; a browser receives
 * only the view `index.ts` builds, which carries no code location, requirement or platform entry.
 *
 * - `feature`: comes with what a business holds, runs on its data, belongs to one workspace.
 * - `system`: GildOps' own machinery, shown to platform staff in Administration and nobody else.
 * - A workflow a business writes is neither: it is a stored rule, and joins these only on the screen.
 */
export type WorkflowOwnership = 'system' | 'feature';

/** Where a feature workflow belongs: a workspace, or one of the two places every business has. */
export type WorkflowHome = WorkspaceKey | 'library' | 'settings';

export type WorkflowTriggerKind = 'person' | 'callback' | 'clock' | 'event';

export type WorkflowStepDefinition = {
  key: string;
  /** `decision` chooses between paths, `wait` stops until someone or something answers, `outcome` ends one. */
  kind: 'action' | 'decision' | 'wait' | 'outcome';
  label: string;
  detail?: string;
  /** The `CONFIG_TARGETS` key whose page changes what this step does. Absent: fixed by GildOps. */
  setting?: string;
  /** What no setting can change about this step, when a person might reasonably expect one. */
  fixed?: string;
  /** The `AREAS` segment where what this step wrote is read. */
  record?: string;
  /** Paths onward. Absent: the next step in the list. Empty: the workflow ends here. */
  next?: readonly { to: string; label: string }[];
};

type Definition = {
  /** Stable for good, and never reused. */
  key: string;
  /** Raised when the steps or what starts them change. */
  revision: number;
  /** The part of the product whose code performs it. */
  domain: string;
  name: string;
  purpose: string;
  trigger: { kind: WorkflowTriggerKind; label: string };
  steps: readonly WorkflowStepDefinition[];
  /** Keys of definitions this one starts or relies on. */
  dependsOn?: readonly string[];
};

export type FeatureWorkflowDefinition = Definition & {
  ownership: 'feature';
  workspace: WorkflowHome;
  requires: {
    /** Catalogue features, every one needed. Empty: every business has it. */
    features: readonly string[];
    /** Any one of these lets a member see it. */
    capabilities: readonly Capability[];
  };
  /** It sends from the business's own address, so it is not ready without one. Other setup is the feature's own readiness. */
  needsSender?: true;
  /** `CONFIG_TARGETS` keys for settings that belong to the whole workflow. */
  settings?: readonly string[];
  /** `AREAS` segments where its results are read. */
  records: readonly string[];
  /** The `events.action` values it writes. Empty when its record is not an activity event. */
  evidence: readonly string[];
  /** Events of its own a business's workflow can start from today. */
  extensionPoints?: readonly (typeof TRIGGER_EVENTS)[number]['action'][];
};

export type SystemWorkflowDefinition = Definition & {
  ownership: 'system';
  requires: { platform: PlatformCapability };
  /** `PLATFORM_DESTINATIONS` keys. */
  settings?: readonly string[];
  records: readonly string[];
};

export type WorkflowDefinition = FeatureWorkflowDefinition | SystemWorkflowDefinition;
