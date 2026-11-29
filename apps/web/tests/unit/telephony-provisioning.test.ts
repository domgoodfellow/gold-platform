import { describe, expect, it } from 'vitest';
import type { RemoteSubaccount, TelephonyProvisioner } from '@/lib/adapters/telephony';
import { TELEPHONY_RESOURCE_TYPES, TELEPHONY_SIGNING_SECRET_WITHHELD } from '@/lib/adapters/telephony';
import type { ProviderResource } from '@/lib/domain/providers/bindings';
import { runTelephonyProvisioning, type ProvisioningStore } from '@/lib/domain/providers/twilio-provisioning';
import { compareWithRemote } from '@/lib/domain/providers/reconciliation';
import { providerReadiness } from '@/lib/domain/providers/status';
import type { ProviderAccount, ProviderOrganizationStanding } from '@/lib/domain/providers/accounts';

/**
 * Provisioning one calling account against a fake carrier and a fake store that behaves like the
 * database's narrow doors: resources keyed by type and id, secrets kept apart, and a binding that
 * refuses `active` unless every part is recorded with its secret (the rule the migration enforces).
 */

const NAME = 'gold-org-11111111-1111-4111-8111-111111111111';
const SUB = `AC${'1'.repeat(32)}`;

type Row = ProviderResource & { secret?: string };

function fakeStore(initial: Partial<Row>[] = []) {
  let next = 0;
  const rows: Row[] = initial.map((row) => ({
    id: `r${next++}`,
    organizationId: 'org',
    bindingId: 'b',
    resourceType: row.resourceType ?? '',
    externalId: row.externalId ?? '',
    status: row.status ?? 'active',
    config: row.config ?? {},
    lastVerifiedAt: null,
    createdAt: '',
    updatedAt: '',
    secret: row.secret,
  }));
  const binding: { status: string; externalAccountId: string | null } = { status: 'provisioning', externalAccountId: null };
  const fail: { record?: boolean; storeSecret?: boolean } = {};

  const store: ProvisioningStore = {
    async resources() {
      return rows.map((row) => ({ ...row }));
    },
    async record(resourceType, externalId, status, config) {
      if (fail.record) throw new Error('database unavailable');
      const found = rows.find((row) => row.resourceType === resourceType && row.externalId === externalId);
      if (found) {
        found.status = status;
        return found.id;
      }
      const row: Row = {
        id: `r${next++}`, organizationId: 'org', bindingId: 'b', resourceType, externalId, status,
        config: config ?? {}, lastVerifiedAt: null, createdAt: '', updatedAt: '',
      };
      rows.push(row);
      return row.id;
    },
    async setResourceStatus(id, status) {
      const row = rows.find((candidate) => candidate.id === id);
      if (!row) throw new Error('no such resource');
      row.status = status;
    },
    async storeSecret(id, secret) {
      if (fail.storeSecret) throw new Error('vault unavailable');
      const row = rows.find((candidate) => candidate.id === id);
      if (!row) throw new Error('no such resource');
      row.secret = secret;
    },
    async setBinding(status, externalAccountId) {
      if (status === 'active') {
        const complete = (type: string, needsSecret: boolean, sid?: string) =>
          rows.some((row) => row.resourceType === type && row.status === 'active' && (!needsSecret || row.secret) && (!sid || row.externalId === sid));
        if (
          !complete(TELEPHONY_RESOURCE_TYPES.subaccount, true, externalAccountId) ||
          !complete(TELEPHONY_RESOURCE_TYPES.apiKey, true) ||
          !complete(TELEPHONY_RESOURCE_TYPES.twimlApp, false)
        ) {
          throw new Error('a calling account is active only once it is complete');
        }
      }
      binding.status = status;
      binding.externalAccountId = externalAccountId;
    },
  };
  return { store, rows, binding, fail };
}

function fakeCarrier(options: { remote?: RemoteSubaccount[]; secretOnCreate?: string | null; secretOnRead?: string | null } = {}) {
  const calls: string[] = [];
  const remote = [...(options.remote ?? [])];
  let keys = 0;
  const provisioner: TelephonyProvisioner = {
    async findSubaccounts(input) {
      calls.push('find');
      return remote.filter((row) => row.friendlyName === input.friendlyName);
    },
    async createSubaccount(input) {
      calls.push('createSubaccount');
      const sid = `AC${String(remote.length + 2).repeat(32)}`;
      remote.push({ sid, friendlyName: input.friendlyName, status: 'active' });
      return { sid, signingSecret: options.secretOnCreate === undefined ? 'sub-token' : options.secretOnCreate };
    },
    async subaccountSigningSecret() {
      calls.push('readSecret');
      const secret = options.secretOnRead === undefined ? 'sub-token' : options.secretOnRead;
      if (!secret) throw new Error(TELEPHONY_SIGNING_SECRET_WITHHELD);
      return secret;
    },
    async createApiKey() {
      calls.push('createApiKey');
      keys += 1;
      return { sid: `SK${String(keys).repeat(32)}`, secret: `key-secret-${keys}` };
    },
    async createTwimlApp() {
      calls.push('createTwimlApp');
      return { sid: `AP${'9'.repeat(32)}` };
    },
  };
  return { provisioner, calls, remote };
}

const run = (provisioner: TelephonyProvisioner, store: ProvisioningStore, signingSecretsReadable: boolean | null = true) =>
  runTelephonyProvisioning({ provisioner, store, friendlyName: NAME, voiceUrl: 'https://api.test/voice/outbound', signingSecretsReadable });

describe('provisioning a calling account', () => {
  it('records each part with its secret and ends active', async () => {
    const { store, rows, binding } = fakeStore();
    const { provisioner, calls } = fakeCarrier();

    const result = await run(provisioner, store);

    expect(calls).toEqual(['find', 'createSubaccount', 'createApiKey', 'createTwimlApp']);
    expect(binding).toEqual({ status: 'active', externalAccountId: result.subaccountSid });
    expect(rows.map((row) => [row.resourceType, row.status, Boolean(row.secret)])).toEqual([
      [TELEPHONY_RESOURCE_TYPES.subaccount, 'active', true],
      [TELEPHONY_RESOURCE_TYPES.apiKey, 'active', true],
      [TELEPHONY_RESOURCE_TYPES.twimlApp, 'active', false],
    ]);
  });

  it('keeps a subaccount whose secret was withheld, and asks for the secret separately', async () => {
    const { store, rows } = fakeStore();
    const { provisioner, calls } = fakeCarrier({ secretOnCreate: null });

    await run(provisioner, store);

    expect(calls).toEqual(['find', 'createSubaccount', 'readSecret', 'createApiKey', 'createTwimlApp']);
    expect(rows[0].secret).toBe('sub-token');
  });

  it('records the subaccount and names it on the binding before a missing secret fails the attempt', async () => {
    const { store, rows, binding } = fakeStore();
    const { provisioner } = fakeCarrier({ secretOnCreate: null, secretOnRead: null });

    await expect(run(provisioner, store)).rejects.toThrow(TELEPHONY_SIGNING_SECRET_WITHHELD);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ resourceType: TELEPHONY_RESOURCE_TYPES.subaccount, status: 'pending' });
    expect(binding).toEqual({ status: 'provisioning', externalAccountId: rows[0].externalId });
  });

  it('resumes after a missing secret without creating a second subaccount', async () => {
    const { store, rows, binding } = fakeStore();
    const first = fakeCarrier({ secretOnCreate: null, secretOnRead: null });
    await expect(run(first.provisioner, store)).rejects.toThrow();

    // The parent credential is corrected (it can now read the secret); the same scope is finished.
    const second = fakeCarrier({ remote: first.remote, secretOnRead: 'sub-token' });
    await run(second.provisioner, store);

    expect(second.calls).toEqual(['readSecret', 'createApiKey', 'createTwimlApp']);
    expect(rows.filter((row) => row.resourceType === TELEPHONY_RESOURCE_TYPES.subaccount)).toHaveLength(1);
    expect(binding.status).toBe('active');
  });

  it('refuses before creating anything when verification found secrets are never shown', async () => {
    const { store, rows } = fakeStore();
    const { provisioner, calls } = fakeCarrier();

    await expect(run(provisioner, store, false)).rejects.toThrow(TELEPHONY_SIGNING_SECRET_WITHHELD);

    expect(calls).toEqual(['find']);
    expect(rows).toEqual([]);
  });

  it('names the created subaccount when recording it fails, and a retry recovers it', async () => {
    const { store, rows, fail, binding } = fakeStore();
    const first = fakeCarrier();
    fail.record = true;

    const failure = await run(first.provisioner, store).catch((error: Error) => error);
    expect(String(failure)).toContain(first.remote[0].sid);
    expect(String(failure)).toContain('Retrying recovers it');

    fail.record = false;
    const second = fakeCarrier({ remote: first.remote });
    await run(second.provisioner, store);

    expect(second.calls).toEqual(['find', 'readSecret', 'createApiKey', 'createTwimlApp']);
    expect(rows[0]).toMatchObject({ externalId: first.remote[0].sid, status: 'active', config: { recovered: true } });
    expect(binding.status).toBe('active');
  });

  it('recovers the one orphaned subaccount named for this organization instead of creating one', async () => {
    const { store, rows } = fakeStore();
    const { provisioner, calls } = fakeCarrier({ remote: [{ sid: SUB, friendlyName: NAME, status: 'active' }] });

    await run(provisioner, store);

    expect(calls).not.toContain('createSubaccount');
    expect(rows[0]).toMatchObject({ externalId: SUB, status: 'active' });
  });

  it('refuses to choose between two subaccounts carrying this organization’s name', async () => {
    const other = `AC${'2'.repeat(32)}`;
    const { store, rows } = fakeStore();
    const { provisioner, calls } = fakeCarrier({
      remote: [
        { sid: SUB, friendlyName: NAME, status: 'active' },
        { sid: other, friendlyName: NAME, status: 'active' },
      ],
    });

    const failure = await run(provisioner, store).catch((error: Error) => error);

    expect(String(failure)).toContain(SUB);
    expect(String(failure)).toContain(other);
    expect(calls).toEqual(['find']);
    expect(rows).toEqual([]);
  });

  it('does not adopt a suspended candidate, or one this organization disabled', async () => {
    const suspended = fakeCarrier({ remote: [{ sid: SUB, friendlyName: NAME, status: 'suspended' }] });
    const empty = fakeStore();
    await expect(run(suspended.provisioner, empty.store)).rejects.toThrow('suspended');
    expect(empty.rows).toEqual([]);

    const disabled = fakeStore([{ resourceType: TELEPHONY_RESOURCE_TYPES.subaccount, externalId: SUB, status: 'disabled' }]);
    const again = fakeCarrier({ remote: [{ sid: SUB, friendlyName: NAME, status: 'active' }] });
    await expect(run(again.provisioner, disabled.store)).rejects.toThrow('disabled');
    expect(disabled.rows[0].status).toBe('disabled');
  });

  it('replaces a key whose secret was never kept', async () => {
    const { store, rows } = fakeStore([
      { resourceType: TELEPHONY_RESOURCE_TYPES.subaccount, externalId: SUB, status: 'active', secret: 'sub-token' },
      { resourceType: TELEPHONY_RESOURCE_TYPES.apiKey, externalId: `SK${'7'.repeat(32)}`, status: 'pending' },
    ]);
    const { provisioner, calls } = fakeCarrier();

    await run(provisioner, store);

    expect(calls).toEqual(['createApiKey', 'createTwimlApp']);
    const keys = rows.filter((row) => row.resourceType === TELEPHONY_RESOURCE_TYPES.apiKey);
    expect(keys.map((row) => row.status)).toEqual(['disabled', 'active']);
  });

  it('never marks the account active when storing a key secret fails, and a retry finishes it', async () => {
    const { store, binding, fail, rows } = fakeStore();
    const { provisioner } = fakeCarrier();
    // The subaccount's secret is stored, then the key's fails.
    let stored = 0;
    const flaky: ProvisioningStore = {
      ...store,
      storeSecret: async (id, secret) => {
        stored += 1;
        if (stored === 2) throw new Error('vault unavailable');
        return store.storeSecret(id, secret);
      },
    };

    await expect(run(provisioner, flaky)).rejects.toThrow('vault unavailable');
    expect(binding.status).toBe('provisioning');

    fail.storeSecret = false;
    await run(provisioner, store);
    expect(binding.status).toBe('active');
    expect(rows.filter((row) => row.resourceType === TELEPHONY_RESOURCE_TYPES.subaccount)).toHaveLength(1);
  });

  it('is idempotent once complete: a repeated run creates nothing', async () => {
    const { store, rows } = fakeStore();
    const first = fakeCarrier();
    await run(first.provisioner, store);
    const before = rows.length;

    const again = fakeCarrier({ remote: first.remote });
    await run(again.provisioner, store);

    expect(again.calls).toEqual([]);
    expect(rows).toHaveLength(before);
  });

  it('propagates a refused parent credential without recording anything', async () => {
    const { store, rows } = fakeStore();
    const { provisioner } = fakeCarrier();
    const refusing: TelephonyProvisioner = {
      ...provisioner,
      findSubaccounts: async () => {
        throw new Error('Twilio refused the request (401): Authenticate');
      },
    };

    await expect(run(refusing, store)).rejects.toThrow('401');
    expect(rows).toEqual([]);
  });
});

describe('reconciliation names the organization a stray subaccount belongs to', () => {
  const standing = (organizationId: string, over: Partial<ProviderOrganizationStanding> = {}): ProviderOrganizationStanding => ({
    organizationId,
    organizationName: `Org ${organizationId}`,
    bindingId: 'b',
    bindingStatus: 'failed',
    externalAccountId: null,
    providerAccountId: 'acct',
    lastVerifiedAt: null,
    lastError: null,
    reconciliationState: null,
    reconciliationDetail: null,
    lastReconciledAt: null,
    resourceCount: 0,
    boundAt: null,
    ...over,
  });
  const name = (id: string) => `gold-org-${id}`;

  it('attributes a lone match and never an ambiguous or closed one', () => {
    const { unmanaged } = compareWithRemote({
      accountId: 'acct',
      expectedName: name,
      standings: [standing('one'), standing('two'), standing('three')],
      remote: [
        { sid: 'AClone', friendlyName: name('one'), status: 'active' },
        { sid: 'ACtwinA', friendlyName: name('two'), status: 'active' },
        { sid: 'ACtwinB', friendlyName: name('two'), status: 'active' },
        { sid: 'ACclosed', friendlyName: name('three'), status: 'closed' },
        { sid: 'ACstranger', friendlyName: 'unknown', status: 'active' },
      ],
    });
    const owner = (sid: string) => unmanaged.find((row) => row.sid === sid)?.belongsTo?.organizationId ?? null;
    expect(owner('AClone')).toBe('one');
    expect(owner('ACtwinA')).toBeNull();
    expect(owner('ACtwinB')).toBeNull();
    expect(owner('ACclosed')).toBeNull();
    expect(owner('ACstranger')).toBeNull();
  });
});

describe('provider connectivity is not calling readiness', () => {
  it('flags a verified account whose credential cannot finish a calling account', () => {
    const account = {
      id: 'a', providerKey: 'twilio', label: 'GildOps', externalAccountId: SUB, credentialKind: 'api_key',
      credentialIdentifier: null, credentialSetAt: 'now', status: 'active', verificationState: 'verified',
      lastVerifiedAt: 'now', verificationError: null, isDefault: true,
      metadata: { signing_secrets_readable: false }, createdAt: 'now', updatedAt: 'now',
    } as ProviderAccount;

    const readiness = providerReadiness({ accounts: [account], bootstrapConfigured: false, apiConfigured: true });
    expect(readiness.state).toBe('attention');
    expect(readiness.reasons.join(' ')).toContain('signing secret');

    const able = providerReadiness({ accounts: [{ ...account, metadata: { signing_secrets_readable: true } }], bootstrapConfigured: false, apiConfigured: true });
    expect(able.state).toBe('operational');
  });
});
