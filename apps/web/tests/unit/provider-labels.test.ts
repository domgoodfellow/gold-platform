import { describe, expect, it } from 'vitest';
import {
  checkResultLabel,
  checksLabel,
  credentialKindLabel,
  delegationRefusalLabel,
  driftLabel,
  everyLabel,
  failureKindLabel,
  healthLabel,
  operationLabel,
  provisioningLabel,
  reconciliationSummary,
  resourceStatusLabel,
  triggerLabel,
  VERIFICATION_LABEL,
} from '@/features/administration/providers/labels';

const CODE = /^[a-z]+(_[a-z]+)+$|^[a-z]+\.[a-z_.]+$/;

describe('Administration provider labels', () => {
  it('never shows a stored code as a label', () => {
    const shown = [
      ...Object.values(VERIFICATION_LABEL), credentialKindLabel('auth_token'), credentialKindLabel('api_key'), credentialKindLabel('something_new'),
      ...['pending', 'active', 'failed', 'disabled', 'unknown_status'].map(resourceStatusLabel),
      ...[null, 'provisioning', 'active', 'failed', 'suspended', 'odd_state'].map(provisioningLabel),
      ...[null, 'in_sync', 'remote_missing', 'remote_changed', 'odd_state'].map(driftLabel),
      ...['not_provisioned', 'provisioning', 'failed', 'suspended', 'in_sync', 'remote_missing', 'remote_changed', 'unchecked', 'odd'].map(healthLabel),
      ...['human', 'agent', 'schedule', 'other'].map(triggerLabel),
      ...['automation', 'message', 'provider_check', 'other_kind'].map(failureKindLabel),
      ...['revoked', 'delegator_lacks_authority', 'delegator_not_member', 'odd_reason'].map(delegationRefusalLabel),
      operationLabel({ action: 'provider.subaccount.closed', result: null }), operationLabel({ action: 'provider.delegation.revoked', result: null }),
      operationLabel({ action: 'provider.something_new', result: null }),
    ];
    for (const label of shown) expect(label).not.toMatch(CODE);
    expect(shown.join(' ')).not.toMatch(/\b(provider|configure|metadata|diagnostic)\b/i);
  });

  it('keeps a finding, an unfinished check and a refusal apart, and reads older evidence by its outcome', () => {
    expect(checkResultLabel({ outcome: 'succeeded', conclusion: 'no_problems' })).toEqual({ label: 'No problems', tone: 'success' });
    expect(checkResultLabel({ outcome: 'failed', conclusion: 'problems_found' })).toEqual({ label: 'Needs attention', tone: 'danger' });
    expect(checkResultLabel({ outcome: 'failed', conclusion: 'not_completed' })).toEqual({ label: 'Could not complete', tone: 'neutral' });
    expect(checkResultLabel({ outcome: 'failed', conclusion: 'refused' })).toEqual({ label: 'Refused', tone: 'danger' });
    expect(checkResultLabel({ outcome: 'failed' }).label).toBe('Failed');
    expect(checkResultLabel({ outcome: 'succeeded' }).label).toBe('Succeeded');
    expect(checkResultLabel(null).label).toBe('Recorded');
  });

  it('summarizes carrier drift apart from provisioning state', () => {
    expect(reconciliationSummary({ in_sync: 3, remote_missing: 1, failed: 2, not_provisioned: 4 })).toEqual({
      drift: '1 missing at Twilio · 3 in sync',
      provisioning: '2 provisioning failed',
    });
    expect(reconciliationSummary({})).toEqual({ drift: '', provisioning: '' });
  });

  it('describes a schedule in words', () => {
    expect([15, 60, 360, 1440, 2880].map(everyLabel)).toEqual(['Every 15 minutes', 'Every hour', 'Every 6 hours', 'Every day', 'Every 2 days']);
    expect(checksLabel(['verify', 'reconcile'])).toBe('Verify connection, then reconcile organizations');
  });
});
