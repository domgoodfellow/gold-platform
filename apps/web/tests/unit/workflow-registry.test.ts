import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { NOT_REGISTERED, WORKFLOW_SOURCES } from '@/lib/application/automations/workflow-sources';
import { FEATURE_WORKFLOWS, managedWorkflowsFor, systemWorkflowView, systemWorkflowsFor, workspaceHasWorkflows } from '@/lib/domain/automation/registry';
import { SYSTEM_WORKFLOWS } from '@/lib/domain/automation/registry/system';
import type { WorkflowDefinition } from '@/lib/domain/automation/registry/types';
import type { ResolvedFeatureState } from '@/lib/domain/catalogue/organization-plans';
import { PLATFORM_CAPABILITIES } from '@/lib/domain/platform/permissions';
import { ALL_CAPABILITIES } from '@/lib/domain/tenancy/capabilities';
import { PLATFORM_DESTINATIONS } from '@/lib/navigation/administration';
import { AREAS, CONFIG_TARGETS } from '@/lib/navigation/workspaces';

/**
 * The registry describes code, so what can be checked is checked: every address, permission, settings
 * page, record, event and file it names exists, and everything that runs by itself is described.
 */
const ROOT = path.join(__dirname, '..', '..', '..', '..');
const ALL: readonly WorkflowDefinition[] = [...FEATURE_WORKFLOWS, ...SYSTEM_WORKFLOWS];
const vercel = JSON.parse(readFileSync(path.join(ROOT, 'apps/api/vercel.json'), 'utf8')) as { crons: { path: string }[]; rewrites: { source: string; destination: string }[] };

function holding(keys: readonly string[], change: Partial<ResolvedFeatureState> = {}): ResolvedFeatureState[] {
  return keys.map((featureKey) => ({
    featureId: featureKey, featureKey, productKey: 'p', implementationState: 'available', entitled: true, entitlementSource: 'plan',
    activation: 'active', readiness: 'ready', moduleKey: null, ...change,
  }));
}
const everyFeature = [...new Set(FEATURE_WORKFLOWS.flatMap((entry) => entry.requires.features))];
const see = (features: ResolvedFeatureState[], capabilities: readonly string[] = ALL_CAPABILITIES, senderProblem: string | null = null, publicAddress = true) => managedWorkflowsFor({
  organizationId: 'org', features, featureNames: new Map(), senderProblem, publicAddress,
  gate: {
    enabledModules: new Set(), featureAvailability: new Set(features.filter((state) => state.entitled && state.activation === 'active').map((state) => state.featureKey)),
    capabilities: new Set(capabilities) as never,
  },
});

describe('the workflow registry', () => {
  it('gives every definition its own key, and every step a way in and a real way on', () => {
    expect(new Set(ALL.map((entry) => entry.key)).size).toBe(ALL.length);
    for (const entry of ALL) {
      const keys = entry.steps.map((step) => step.key);
      expect(new Set(keys).size, entry.key).toBe(keys.length);
      const reached = new Set([keys[0], ...entry.steps.flatMap((step, position) => step.next?.map((next) => next.to) ?? keys.slice(position + 1, position + 2))]);
      expect([...reached].filter((key) => !keys.includes(key)), `${entry.key} leads somewhere that does not exist`).toEqual([]);
      expect(keys.filter((key) => !reached.has(key)), `${entry.key} has a step nothing leads to`).toEqual([]);
      for (const step of entry.steps) if (step.kind === 'decision') expect((step.next ?? []).length, `${entry.key}.${step.key} decides nothing`).toBeGreaterThan(1);
      expect((entry.dependsOn ?? []).filter((key) => !ALL.some((other) => other.key === key)), entry.key).toEqual([]);
    }
  });

  it('names only settings pages, records, events and files that exist', () => {
    const migrations = readdirSync(path.join(ROOT, 'supabase/migrations')).filter((name) => name.endsWith('.sql')).map((name) => readFileSync(path.join(ROOT, 'supabase/migrations', name), 'utf8')).join('\n');
    for (const entry of FEATURE_WORKFLOWS) {
      for (const key of [...(entry.settings ?? []), ...entry.steps.flatMap((step) => step.setting ?? [])]) expect(CONFIG_TARGETS.some((target) => target.key === key), `${entry.key}: ${key}`).toBe(true);
      for (const segment of [...entry.records, ...entry.steps.flatMap((step) => step.record ?? [])]) expect(AREAS.some((area) => area.segment === segment), `${entry.key}: ${segment}`).toBe(true);
      // Three owners build the action from an outcome's own name (`'notification.' || outcome`).
      const written = (action: string) => migrations.includes(`'${action}'`) || (/^(inquiry|notification|service_review)\./.test(action) && migrations.includes(`'${action.split('.')[0]}.`) && migrations.includes(`'${action.split('.')[1]}'`));
      expect(entry.evidence.filter((action) => !written(action)), entry.key).toEqual([]);
    }
    for (const entry of SYSTEM_WORKFLOWS) for (const key of [...(entry.settings ?? []), ...entry.records]) expect(PLATFORM_DESTINATIONS.some((destination) => destination.key === key), `${entry.key}: ${key}`).toBe(true);
    expect(Object.keys(WORKFLOW_SOURCES).sort()).toEqual(ALL.map((entry) => entry.key).sort());
    for (const [key, { code }] of Object.entries(WORKFLOW_SOURCES)) for (const file of code) expect(existsSync(path.join(ROOT, file)), `${key}: ${file}`).toBe(true);
  });

  it('describes every schedule and every callback the API serves', () => {
    const served = [
      ...vercel.crons.map((cron) => cron.path),
      ...vercel.rewrites.filter((rewrite) => rewrite.destination.startsWith('/api/webhooks/')).map((rewrite) => rewrite.source),
    ];
    const described = SYSTEM_WORKFLOWS.flatMap((entry) => WORKFLOW_SOURCES[entry.key].routes ?? []);
    expect(served.filter((route) => !described.includes(route))).toEqual([]);
    expect(described.filter((route) => !served.includes(route))).toEqual([]);
    for (const entry of NOT_REGISTERED) expect(entry.why).not.toBe('');
  });
});

describe('who sees a built-in workflow', () => {
  it('needs the feature and a permission, and neither stands in for the other', () => {
    const keys = (features: string[], capabilities?: readonly string[]) => see(holding(features), capabilities).map((entry) => entry.key);
    expect(keys(['booking'])).toContain('work.booking');
    expect(keys([])).not.toContain('work.booking');
    expect(keys(['booking'], ['customer.read'])).not.toContain('work.booking');
    expect(keys(everyFeature)).toHaveLength(FEATURE_WORKFLOWS.length);
    expect(keys(everyFeature, [])).toEqual([]);
    expect(see(holding(['booking'], { implementationState: 'planned' })).map((entry) => entry.key)).not.toContain('work.booking');
  });

  it('shows them to a business that has no Automations', () => {
    const capabilities = new Set(ALL_CAPABILITIES);
    expect(see(holding(['booking', 'work_items'])).filter((entry) => entry.workspace === 'field').length).toBeGreaterThan(0);
    expect(workspaceHasWorkflows('field', { features: holding(['booking']), capabilities })).toBe(true);
    expect(workspaceHasWorkflows('automations', { features: holding(['booking']), capabilities })).toBe(false);
  });

  it('never sends a system workflow, a code location or a requirement to a business', () => {
    const sent = JSON.stringify(see(holding(everyFeature)));
    for (const entry of SYSTEM_WORKFLOWS) expect(sent).not.toContain(entry.key);
    expect(sent).not.toMatch(/"source"|"requires"|"evidence"|supabase|apps\/api|\/webhooks\/|\/tasks\//);
  });

  it('keeps being on apart from being ready', () => {
    const of = (state: Partial<ResolvedFeatureState>, sender: string | null = null) => see(holding(['rule_authoring', 'email_action'], state), ALL_CAPABILITIES, sender).find((entry) => entry.key === 'automations.messages')!;
    expect(of({})).toMatchObject({ state: 'on', setup: null });
    expect(of({}, 'No address.')).toMatchObject({ state: 'setup', setup: { reason: 'No address.', fix: { key: 'email' } } });
    expect(of({ readiness: 'setup_required', reason: 'Not finished.' })).toMatchObject({ state: 'setup', setup: { reason: 'Not finished.' } });
    expect(of({ activation: 'disabled' }, 'No address.')).toMatchObject({ state: 'off', setup: null });
  });

  it('sends a business with no public address to where one is chosen, and any other booking gap to work types', () => {
    const fix = (publicAddress: boolean) => see(holding(everyFeature, { readiness: 'setup_required', reason: 'Not finished.' }), ALL_CAPABILITIES, null, publicAddress)
      .find((entry) => entry.key === 'work.booking')!.setup!.fix?.key;
    expect(fix(false)).toBe('domains');
    expect(fix(true)).toBe('work-configuration');
  });

  it('links to a settings page only for somebody who may open it, and says when it withheld one', () => {
    const features = holding(['sending']);
    const of = (capabilities: string[]) => see(features, capabilities).find((entry) => entry.key === 'communications.email_out')!;
    expect(of(['message.send'])).toMatchObject({ settings: [], settingsWithheld: true });
    expect(of(['message.send', 'organization.manage']).settings.map((link) => link.href)).toEqual(['/organizations/org/settings/email']);
  });
});

describe('system workflows', () => {
  it('follow the platform permission each names', () => {
    expect(systemWorkflowsFor(new Set())).toEqual([]);
    expect(systemWorkflowsFor(new Set(PLATFORM_CAPABILITIES))).toHaveLength(SYSTEM_WORKFLOWS.length);
    expect(systemWorkflowsFor(new Set(['platform.providers'])).map((entry) => entry.key)).toEqual(['platform.provider_check', 'platform.telephony']);
  });

  it('link only to pages the operator may open', () => {
    const entry = SYSTEM_WORKFLOWS.find((candidate) => candidate.key === 'platform.provider_check')!;
    expect(systemWorkflowView(entry, new Set(['platform.providers']), (to) => `/a/${to}`).records.map((link) => link.key)).toEqual(['providers']);
  });
});
