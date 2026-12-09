import { describe, expect, it } from 'vitest';
import { selectTwilioAccount } from '@/lib/application/administration/twilio-provider';
import type { ProviderAccount } from '@/lib/domain/providers/accounts';

function account(id: string, changes: Partial<ProviderAccount> = {}): ProviderAccount {
  return { id, providerKey: 'twilio', label: id, externalAccountId: `AC${id}`, credentialKind: 'auth_token',
    credentialIdentifier: null, credentialSetAt: '2026-12-01', status: 'active', verificationState: 'verified',
    lastVerifiedAt: null, verificationError: null, isDefault: false, metadata: {}, createdAt: '', updatedAt: '', ...changes };
}
describe('Twilio parent-account context', () => {
  it('never replaces an explicit unknown, disabled or unverified account with a working parent', () => {
    const working = account('working', { isDefault: true });
    const disabled = account('disabled', { status: 'disabled' });
    const unverified = account('unverified', { verificationState: 'unverified' });
    const accounts = [working, disabled, unverified];
    expect(selectTwilioAccount(accounts, 'unknown').selected).toBeUndefined();
    expect(selectTwilioAccount(accounts, 'unknown').blocker).toBeTruthy();
    expect(selectTwilioAccount(accounts, 'disabled')).toMatchObject({ selected: disabled, blocker: expect.any(String) });
    expect(selectTwilioAccount(accounts, 'unverified')).toMatchObject({ selected: unverified, blocker: expect.any(String) });
  });
  it('distinguishes the actual default from the explicit selection', () => {
    const primary = account('default', { isDefault: true });
    const selected = account('chosen');
    expect(selectTwilioAccount([primary, selected], 'chosen')).toEqual({ primary, selected, blocker: null });
  });
  it('requires a choice when multiple parents have no default and never calls the first one default', () => {
    const parents = [account('first'), account('second')];
    expect(selectTwilioAccount(parents)).toMatchObject({ primary: undefined, selected: undefined, blocker: expect.any(String) });
    expect(selectTwilioAccount([parents[0]])).toMatchObject({ primary: undefined, selected: parents[0], blocker: null });
  });
});
