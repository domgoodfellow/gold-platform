import type { Db } from '@/lib/db/types';
import { TRIGGER_EVENTS } from '@/lib/domain/automation/rules';
import type { Capability } from '@/lib/domain/tenancy/capabilities';
import type { ResolvedFeatureState } from '@/lib/domain/catalogue/organization-plans';
import { fromDatabaseError } from '@/lib/domain/errors';
import type { PlatformCapability } from '@/lib/domain/platform/permissions';
import { PLATFORM_DESTINATIONS } from '@/lib/navigation/administration';
import { AREAS, areaAvailable, areaHref, configTarget, configTargetOffered, featureConfigurationTarget, workspaceLabel, type ConfigGate } from '@/lib/navigation/workspaces';
import { CUSTOMER_WORKFLOWS } from './feature-customers';
import { OPERATIONS_WORKFLOWS } from './feature-operations';
import { SYSTEM_WORKFLOWS } from './system';
import type { FeatureWorkflowDefinition, SystemWorkflowDefinition, WorkflowHome } from './types';
import type { ManagedWorkflow, WorkflowLink } from './view';

export const FEATURE_WORKFLOWS: readonly FeatureWorkflowDefinition[] = [...CUSTOMER_WORKFLOWS, ...OPERATIONS_WORKFLOWS];

export function workflowHomeLabel(home: WorkflowHome): string {
  return home === 'library' ? 'Library' : home === 'settings' ? 'Settings' : workspaceLabel(home);
}

type Holder = { features: readonly ResolvedFeatureState[]; capabilities: ReadonlySet<Capability> };

/** Holding every feature it needs makes a workflow the business's; one permission lets this member see it. */
function heldBy({ features, capabilities }: Holder): FeatureWorkflowDefinition[] {
  const states = new Map(features.map((state) => [state.featureKey, state]));
  return FEATURE_WORKFLOWS.filter((definition) =>
    definition.requires.capabilities.some((capability) => capabilities.has(capability))
    && definition.requires.features.every((key) => {
      const state = states.get(key);
      return state?.entitled && state.implementationState === 'available';
    }));
}

/** Whether a workspace has a built-in workflow to show this member, so its settings control can offer them. */
export function workspaceHasWorkflows(workspace: WorkflowHome, holder: Holder): boolean {
  return heldBy(holder).some((definition) => definition.workspace === workspace);
}

export type WorkflowViewer = {
  organizationId: string;
  /** The same resolved states and gate the sidebar and Settings use, so none of them can disagree. */
  features: readonly ResolvedFeatureState[];
  featureNames: ReadonlyMap<string, string>;
  gate: ConfigGate & { capabilities: ReadonlySet<Capability> };
  /** Null when the business has a usable sender address; otherwise what is wrong. */
  senderProblem: string | null;
  /** Whether it has a public address yet. Booking cannot open without one, and it is not set where booking is. */
  publicAddress: boolean;
};

/**
 * The built-in workflows one member of one business may see. Holding the features decides whether it is
 * theirs, a permission decides who sees it, and readiness is reported apart from both: something that is
 * included but has no sender address is not running well, and does not say it is.
 */
export function managedWorkflowsFor(viewer: WorkflowViewer): ManagedWorkflow[] {
  const states = new Map(viewer.features.map((state) => [state.featureKey, state]));
  const mine = heldBy({ features: viewer.features, capabilities: viewer.gate.capabilities });
  const visible = new Set(mine.map((definition) => definition.key));

  const setting = (key: string): WorkflowLink | undefined => {
    const target = configTarget(key);
    if (!configTargetOffered(target, viewer.gate)) return undefined;
    return { key, label: SETTING_LABEL[key] ?? key, href: `/organizations/${viewer.organizationId}/${target.path}` };
  };
  const record = (segment: string): WorkflowLink | undefined => {
    const area = AREAS.find((entry) => entry.segment === segment);
    if (!area || !areaAvailable(segment, { enabled: viewer.gate.enabledModules, ...viewer.gate })) return undefined;
    return { key: segment, label: area.label, href: areaHref(viewer.organizationId, segment) };
  };
  const present = <T,>(value: T | undefined): value is T => value !== undefined;

  return mine.map((definition) => {
    const needed = definition.requires.features.map((key) => states.get(key)!);
    const off = needed.some((state) => state.activation === 'disabled');
    const missing = needed.find((state) => state.readiness === 'setup_required');
    const wanted = [...new Set([...(definition.settings ?? []), ...definition.steps.flatMap((step) => step.setting ?? [])])];
    const settings = wanted.map(setting).filter(present);
    let setup: ManagedWorkflow['setup'] = null;
    if (!off && missing) {
      const target = missing.featureKey === 'booking' && !viewer.publicAddress ? 'domains' : featureConfigurationTarget(missing.featureKey)?.key;
      setup = { reason: missing.reason ?? 'This needs setting up.', fix: target ? setting(target) : settings[0] };
    } else if (!off && definition.needsSender && viewer.senderProblem) {
      setup = { reason: viewer.senderProblem, fix: setting('email') };
    }
    return {
      key: definition.key, revision: definition.revision, name: definition.name, purpose: definition.purpose,
      workspace: definition.workspace, workspaceLabel: workflowHomeLabel(definition.workspace), trigger: { ...definition.trigger },
      steps: definition.steps.map(({ setting: settingKey, record: segment, next, ...step }, position) => {
        const following = definition.steps[position + 1];
        return {
          ...step,
          ...(settingKey ? { setting: setting(settingKey) } : {}),
          ...(segment ? { record: record(segment) } : {}),
          next: next ? next.map((path) => ({ ...path })) : following ? [{ to: following.key, label: '' }] : [],
        };
      }),
      state: off ? 'off' : setup ? 'setup' : 'on',
      setup,
      includedWith: definition.requires.features.map((key) => viewer.featureNames.get(key) ?? key),
      settings,
      settingsWithheld: settings.length < wanted.length,
      records: definition.records.map(record).filter(present),
      related: (definition.dependsOn ?? []).filter((key) => visible.has(key)).map((key) => ({ key, name: FEATURE_WORKFLOWS.find((entry) => entry.key === key)!.name })),
      canStart: (definition.extensionPoints ?? []).map((action) => TRIGGER_EVENTS.find((entry) => entry.action === action)!.label),
      hasActivity: definition.evidence.length > 0,
    };
  });
}

/** What GildOps' own staff may see, by the platform permission each entry names. Administration only. */
export function systemWorkflowsFor(capabilities: ReadonlySet<PlatformCapability>): SystemWorkflowDefinition[] {
  return SYSTEM_WORKFLOWS.filter((definition) => capabilities.has(definition.requires.platform));
}

/** One system workflow in the shape the shared drawing takes, linked only to pages this operator may open. */
export function systemWorkflowView(definition: SystemWorkflowDefinition, capabilities: ReadonlySet<PlatformCapability>, href: (path: string) => string): ManagedWorkflow {
  const open = (keys: readonly string[] | undefined): WorkflowLink[] => PLATFORM_DESTINATIONS
    .filter((entry) => keys?.includes(entry.key) && (entry.requires === null || capabilities.has(entry.requires)))
    .map((entry) => ({ key: entry.key, label: entry.label, href: href(entry.path) }));
  const related = systemWorkflowsFor(capabilities).filter((entry) => definition.dependsOn?.includes(entry.key));
  return {
    key: definition.key, revision: definition.revision, name: definition.name, purpose: definition.purpose,
    workspace: 'settings', workspaceLabel: 'Administration', trigger: { ...definition.trigger },
    steps: definition.steps.map((step, position) => ({
      key: step.key, kind: step.kind, label: step.label, detail: step.detail, fixed: step.fixed,
      next: step.next ? step.next.map((path) => ({ ...path })) : definition.steps[position + 1] ? [{ to: definition.steps[position + 1].key, label: '' }] : [],
    })),
    state: 'on', setup: null, includedWith: [], settings: open(definition.settings), settingsWithheld: false,
    records: open(definition.records), related: related.map(({ key, name }) => ({ key, name })), canStart: [], hasActivity: false,
  };
}

export type WorkflowActivity = { id: string; action: string; at: string; entityType: string; entityId: string; actorId: string };

/**
 * The most recent events a built-in workflow wrote, under the reader's own permissions. They are the
 * activity records their owners keep: an event proves the step it names, never that the whole workflow
 * finished. Empty when its records are not events.
 */
export async function recentWorkflowActivity(db: Db, input: { organizationId: string; key: string; limit?: number }): Promise<WorkflowActivity[]> {
  const definition = FEATURE_WORKFLOWS.find((entry) => entry.key === input.key);
  if (!definition?.evidence.length) return [];
  const { data, error } = await db
    .from('events')
    .select('id, action, occurred_at, entity_type, entity_id, actor_id')
    .eq('organization_id', input.organizationId)
    .in('action', [...definition.evidence])
    .order('occurred_at', { ascending: false })
    .limit(input.limit ?? 8);
  if (error) throw fromDatabaseError(error, 'workflows.activity_failed');
  return (data ?? []).map((row) => ({ id: row.id, action: row.action, at: row.occurred_at, entityType: row.entity_type, entityId: row.entity_id, actorId: row.actor_id }));
}

/** Each settings page by the name its own door already uses. */
const SETTING_LABEL: Readonly<Record<string, string>> = {
  forms: 'Forms', email: 'Email sending', 'inbox-email': 'Incoming email', 'support-queues': 'Queues', 'support-service-levels': 'Service levels',
  'price-book': 'Catalog & Pricing', payments: 'Customer payments', 'work-configuration': 'Work types & workflow', 'schedule-configuration': 'Business hours',
  domains: 'Domains', 'call-setup': 'Calling & routing', 'phone-numbers': 'Numbers & assignments', 'ai-deployments': 'Where agents answer', 'ai-agents': 'Agents',
  'automation-rules': 'Your workflows', 'automation-messages': 'Message templates', integrations: 'Connections', team: 'Team', setup: 'Setup',
};
