import type { ProviderAccount } from '@/lib/domain/providers/accounts';
import type { TenantHealth } from '@/lib/domain/providers/reconciliation';
import type { ProviderOperation } from '@/lib/domain/providers/operation-history';

/**
 * The words Administration shows for provider states, in one place. Stored values are codes
 * (`unverified`, `remote_missing`, `auth_token`); a screen never prints one.
 */

type Tone = 'neutral' | 'success' | 'danger';

export const VERIFICATION_LABEL: Record<ProviderAccount['verificationState'], string> = {
  verified: 'Verified',
  failed: 'Failed',
  unverified: 'Not verified',
};

export function verificationTone(state: ProviderAccount['verificationState']): Tone {
  return state === 'verified' ? 'success' : state === 'failed' ? 'danger' : 'neutral';
}

export const ACCOUNT_STATUS_LABEL: Record<ProviderAccount['status'], string> = { active: 'Active', disabled: 'Disabled' };

const CREDENTIAL_KIND_LABEL: Record<string, string> = {
  auth_token: 'Account authentication token',
  api_key: 'API key',
};

export function credentialKindLabel(kind: string): string {
  return CREDENTIAL_KIND_LABEL[kind] ?? 'Credential';
}

const RESOURCE_STATUS_LABEL: Record<string, string> = {
  pending: 'Pending',
  active: 'Active',
  failed: 'Failed',
  disabled: 'Disabled',
};

export function resourceStatusLabel(status: string): string {
  return RESOURCE_STATUS_LABEL[status] ?? 'Unknown';
}

/** A calling account's own provisioning state, before any comparison with the carrier. */
const PROVISIONING_LABEL: Record<string, string> = {
  provisioning: 'Provisioning',
  active: 'Active',
  failed: 'Failed',
  suspended: 'Suspended',
};

export function provisioningLabel(status: string | null): string {
  return status ? PROVISIONING_LABEL[status] ?? 'Unknown' : 'Not provisioned';
}

export function provisioningTone(status: string | null): Tone {
  return status === 'active' ? 'success' : status === 'failed' ? 'danger' : 'neutral';
}

/** What the last comparison with the carrier found for an active calling account. */
const DRIFT_LABEL: Record<string, string> = {
  in_sync: 'In sync',
  remote_missing: 'Missing at Twilio',
  remote_changed: 'Changed at Twilio',
};

export function driftLabel(state: string | null): string {
  return state ? DRIFT_LABEL[state] ?? 'Unknown' : 'Not compared';
}

export function driftTone(state: string | null): Tone {
  return state === 'in_sync' ? 'success' : state === 'remote_missing' || state === 'remote_changed' ? 'danger' : 'neutral';
}

/** One organization's combined standing, as a reconciliation reports it. */
export const HEALTH_LABEL: Record<TenantHealth, string> = {
  not_provisioned: 'Not provisioned',
  provisioning: 'Provisioning',
  failed: 'Provisioning failed',
  suspended: 'Suspended',
  in_sync: 'In sync',
  remote_missing: 'Missing at Twilio',
  remote_changed: 'Changed at Twilio',
  // Active, and not yet compared with Twilio.
  unchecked: 'Provisioned',
};

export function healthLabel(health: string): string {
  return HEALTH_LABEL[health as TenantHealth] ?? 'Unknown';
}

/**
 * Differences from the carrier, then calling accounts that cannot be used yet. Organizations with no
 * calling account were never compared and need nothing, so they are not counted.
 */
const DRIFT_ORDER = ['remote_missing', 'remote_changed', 'in_sync', 'unchecked'] as const;
const PROVISIONING_ORDER = ['failed', 'provisioning', 'suspended'] as const;

const COUNTED: Record<string, string> = {
  remote_missing: 'missing at Twilio',
  remote_changed: 'changed at Twilio',
  in_sync: 'in sync',
  unchecked: 'not compared',
  failed: 'provisioning failed',
  provisioning: 'still provisioning',
  suspended: 'suspended',
};

/** A reconciliation's counts as two readable groups: carrier drift and provisioning state. */
export function reconciliationSummary(counts: Record<string, number>): { drift: string; provisioning: string } {
  const part = (keys: readonly string[]) => keys.filter((key) => counts[key]).map((key) => `${counts[key]} ${COUNTED[key]}`).join(' · ');
  return { drift: part(DRIFT_ORDER), provisioning: part(PROVISIONING_ORDER) };
}

const OPERATION_LABEL: Record<string, string> = {
  'provider.subaccount.renamed': 'Subaccount renamed',
  'provider.subaccount.suspended': 'Subaccount suspended',
  'provider.subaccount.reactivated': 'Subaccount reactivated',
  'provider.subaccount.closed': 'Subaccount closed',
  'provider.subaccount.record_released': 'Subaccount record released',
  'provider.number.purchased': 'Number bought',
  'provider.number.configured': 'Number callbacks set',
  'provider.number.released': 'Number released',
  'provider.number.registered': 'Number registered',
  'provider.subaccount.retained': 'Subaccount kept',
  'provider.delegation.granted': 'Scheduled check set up',
  'provider.delegation.changed': 'Scheduled check changed',
  'provider.delegation.paused': 'Scheduled check paused',
  'provider.delegation.resumed': 'Scheduled check resumed',
  'provider.delegation.revoked': 'Scheduled check revoked',
};

export function operationLabel(operation: Pick<ProviderOperation, 'action' | 'result'>): string {
  if (operation.result?.operation === 'verify') return 'Verify connection';
  if (operation.result?.operation === 'reconcile') return 'Reconcile account';
  return OPERATION_LABEL[operation.action] ?? 'Recorded operation';
}

const CONCLUSION: Record<string, { label: string; tone: Tone }> = {
  no_problems: { label: 'No problems', tone: 'success' },
  problems_found: { label: 'Needs attention', tone: 'danger' },
  not_completed: { label: 'Could not complete', tone: 'neutral' },
  refused: { label: 'Refused', tone: 'danger' },
};

/** A check's result. Older evidence predates conclusions and says only whether it succeeded. */
export function checkResultLabel(result: { outcome: string; conclusion?: string | null } | null | undefined): { label: string; tone: Tone } {
  if (!result) return { label: 'Recorded', tone: 'neutral' };
  if (result.conclusion && CONCLUSION[result.conclusion]) return CONCLUSION[result.conclusion];
  return result.outcome === 'failed' ? { label: 'Failed', tone: 'danger' } : { label: 'Succeeded', tone: 'success' };
}

const FAILURE_KIND_LABEL: Record<string, string> = {
  automation: 'Workflow',
  message: 'Message',
  provider_check: 'Scheduled account check',
};

export function failureKindLabel(kind: string): string {
  return FAILURE_KIND_LABEL[kind] ?? 'Other';
}

const REFUSAL: Record<string, string> = {
  revoked: 'The scheduled check was revoked.',
  operation_not_delegated: 'That check was not delegated.',
  outside_operating_organization: 'The scheduled check belongs to a different organization.',
  delegator_lacks_authority: 'The person who set up this check no longer has the permission it needs.',
  delegator_not_member: 'The person who set up this check is no longer a member.',
  account_unavailable: 'The account is unavailable.',
};

export function delegationRefusalLabel(reason: string): string {
  return REFUSAL[reason] ?? 'The scheduled check is not delegated.';
}

const CHECK_LABEL: Record<string, string> = { verify: 'Verify connection', reconcile: 'Reconcile organizations' };

export function checksLabel(operations: readonly string[]): string {
  return operations.map((operation, index) => {
    const label = CHECK_LABEL[operation] ?? 'Check';
    return index === 0 ? label : label.charAt(0).toLowerCase() + label.slice(1);
  }).join(', then ');
}

/** How often, in words: every 15 minutes, every hour, every 6 hours, every day. */
export function everyLabel(minutes: number): string {
  if (minutes % 1440 === 0) return minutes === 1440 ? 'Every day' : `Every ${minutes / 1440} days`;
  if (minutes % 60 === 0) return minutes === 60 ? 'Every hour' : `Every ${minutes / 60} hours`;
  return `Every ${minutes} minutes`;
}

const TRIGGER_LABEL: Record<string, string> = { human: 'Operator', agent: 'Agent', schedule: 'Scheduled' };

export function triggerLabel(trigger: string): string {
  return TRIGGER_LABEL[trigger] ?? 'Operator';
}
