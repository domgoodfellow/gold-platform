import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AvailableNumber, AvailableNumberQuery, RemoteNumber, RemoteSubaccount, TelephonyAccountOperations } from '@/lib/adapters/telephony';
import { criteriaFromParams } from '@/lib/domain/providers/number-search';
import { setDefaultProviderAccount } from '@/lib/domain/providers/accounts';
import { configureTelephonyAccount } from '@/lib/domain/providers/telephony-accounts';
import { provisionTelephonySubaccount } from '@/lib/domain/providers/twilio-provisioning';
import {
  changeSubaccount,
  configureNumberCallbacks,
  loadNumberInventory,
  loadSubaccountInventory,
  purchaseNumber,
  registerNumber,
  releaseClosedSubaccountRecord,
  releaseNumber,
  searchAvailableNumbers,
} from '@/lib/domain/providers/telephony-management';
import { resolveDuplicateSubaccounts } from '@/lib/application/administration/telephony-duplicates';
import { asPlatformStaff, foundBusiness } from '@/tests/support/founding';
import { setAsideOperatingOrganization } from '@/tests/support/operating-organization';

/**
 * Managing GildOps' carrier infrastructure against a real database and an in-memory carrier: the
 * subaccount inventory, choosing one of several and closing the rest, lifecycle changes, and buying,
 * setting up and releasing numbers. Every refusal of a write is the database's or the domain's own;
 * the carrier is the only thing replaced, and it behaves as the adapter contract says.
 */

const TODAY = '2026-12-08';
const sid = (prefix: string) => `${prefix}${randomUUID().replace(/-/g, '')}`;
const PARENT = sid('AC');
const HOOKS = { voiceUrl: 'https://api.test/voice/inbound', statusCallback: 'https://api.test/voice/status' };

type Sub = RemoteSubaccount & { numbers: RemoteNumber[] };
const carrier = {
  subaccounts: new Map<string, Sub>(),
  failClose: new Set<string>(),
  purchase: 'ok' as 'ok' | 'lost' | 'refused',
  price: '1.15',
  updates: [] as { sid: string; status?: string; friendlyName?: string }[],
  purchases: 0,
  /** What the carrier holds for sale, by area code. */
  available: {} as Record<string, AvailableNumber[]>,
  /** Area codes whose search fails as an unreachable carrier would. */
  failCodes: new Set<string>(),
  pricesUnreadable: false,
  queries: [] as AvailableNumberQuery[],
};

function forSale(e164: string, locality: string, region: string, sms = true, addressRequirements: AvailableNumber['addressRequirements'] = 'none'): AvailableNumber {
  return { e164, friendlyName: null, locality, region, rateCenter: locality.toUpperCase(), postalCode: null, addressRequirements, capabilities: { voice: true, sms, mms: false } };
}

function addSubaccount(friendlyName: string, status = 'active', numbers: RemoteNumber[] = []): Sub {
  const row: Sub = { sid: sid('AC'), friendlyName, status, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), numbers };
  carrier.subaccounts.set(row.sid, row);
  return row;
}

function number(e164: string, hooks: Partial<typeof HOOKS> = HOOKS): RemoteNumber {
  return { sid: sid('PN'), e164, friendlyName: e164, voiceUrl: hooks.voiceUrl ?? null, statusCallback: hooks.statusCallback ?? null, capabilities: { voice: true, sms: true, mms: false }, createdAt: new Date().toISOString() };
}

function open(subaccountSid: string): Sub {
  if (subaccountSid === PARENT) throw new Error('The parent account is not managed as a subaccount.');
  const found = carrier.subaccounts.get(subaccountSid);
  if (!found) throw new Error('That subaccount does not belong to this account.');
  return found;
}

const plain = (row: Sub): RemoteSubaccount => ({ sid: row.sid, friendlyName: row.friendlyName, status: row.status, createdAt: row.createdAt, updatedAt: row.updatedAt });

vi.mock('@/lib/api/client', async (original) => ({
  ...(await original<typeof import('@/lib/api/client')>()),
  requireAccessToken: async () => 'test-token',
}));

vi.mock('@/lib/adapters/telephony', async (original) => {
  const real = await original<typeof import('@/lib/adapters/telephony')>();
  const operations: TelephonyAccountOperations = {
    verify: async () => ({ ok: true, error: null, metadata: { signing_secrets_readable: true } }),
    listSubaccounts: async () => [...carrier.subaccounts.values()].map(plain),
    provisioner: {
      findSubaccounts: async ({ friendlyName }) =>
        [...carrier.subaccounts.values()].filter((row) => row.friendlyName === friendlyName && row.status !== 'closed').map(plain),
      createSubaccount: async ({ friendlyName }) => ({ sid: addSubaccount(friendlyName).sid, signingSecret: 'signs' }),
      subaccountSigningSecret: async () => 'signs',
      createApiKey: async () => ({ sid: sid('SK'), secret: 'key-secret' }),
      createTwimlApp: async () => ({ sid: sid('AP') }),
    },
    inventory: {
      async inspectSubaccount({ subaccountSid }) {
        const row = open(subaccountSid);
        const closed = row.status === 'closed';
        return { subaccount: plain(row), numbers: closed ? [] : [...row.numbers], apiKeyCount: closed ? 0 : 1, applicationCount: closed ? 0 : 1, usage: null };
      },
      async updateSubaccount({ subaccountSid, status, friendlyName }) {
        const row = open(subaccountSid);
        if (status === 'closed' && carrier.failClose.has(subaccountSid)) throw new Error('Twilio refused the request (500): try later');
        if (row.status === 'closed' && status !== 'closed') throw new Error('That subaccount is closed; Twilio does not reopen it.');
        carrier.updates.push({ sid: subaccountSid, status, friendlyName });
        if (status) row.status = status;
        if (status === 'closed') row.numbers = [];
        if (friendlyName) row.friendlyName = friendlyName;
        row.updatedAt = new Date().toISOString();
        return plain(row);
      },
      numberTypes: async ({ country }) => ({ country, offered: country === 'CA', types: country === 'CA' ? ['local', 'toll_free'] : [], otherTypes: [] }),
      async searchNumbers(query) {
        carrier.queries.push(query);
        if (query.numberType !== 'local') return { offered: query.numberType === 'toll_free', numbers: [] };
        if (query.areaCode && carrier.failCodes.has(query.areaCode)) throw new Error('Twilio could not be reached: ConnectTimeout');
        const numbers = Object.entries(carrier.available)
          .filter(([code]) => !query.areaCode || code === query.areaCode)
          .flatMap(([, rows]) => rows)
          .filter((row) => (!query.region || row.region === query.region) && (!query.locality || row.locality === query.locality))
          .filter((row) => (!query.voice || row.capabilities.voice) && (!query.sms || row.capabilities.sms));
        return { offered: true, numbers };
      },
      numberPrices: async () => {
        if (carrier.pricesUnreadable) throw new Error('Twilio refused the request (500)');
        return { currency: 'USD', prices: [{ numberType: 'local', basePrice: carrier.price, currentPrice: carrier.price }] };
      },
      async purchaseNumber({ subaccountSid, e164, voiceUrl, statusCallback }) {
        carrier.purchases += 1;
        const row = open(subaccountSid);
        if (carrier.purchase === 'refused') throw new Error('Twilio refused the request (400): number unavailable');
        const bought = number(e164, { voiceUrl, statusCallback });
        row.numbers.push(bought);
        if (carrier.purchase === 'lost') throw new Error('Twilio could not be reached: ReadTimeout');
        return bought;
      },
      async configureNumber({ subaccountSid, numberSid, voiceUrl, statusCallback }) {
        const found = open(subaccountSid).numbers.find((row) => row.sid === numberSid)!;
        Object.assign(found, { voiceUrl, statusCallback });
        return found;
      },
      async releaseNumber({ subaccountSid, numberSid }) {
        const row = open(subaccountSid);
        row.numbers = row.numbers.filter((candidate) => candidate.sid !== numberSid);
        return { released: true };
      },
    },
  };
  return {
    ...real,
    telephonyAccountOperations: async () => operations,
    callbackBase: () => 'https://api.test',
    telephonyNumberCallbacks: () => HOOKS,
  };
});

const SUPABASE_URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const ANON_KEY = process.env.SUPABASE_ANON_KEY ?? '';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
const CONNECTION = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

let pg: Client;
let staff: SupabaseClient;
let accountId: string;
let operatingId: string;
let restoreOperating: () => Promise<void>;

async function newTenant(label: string) {
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const email = `${label}-${randomUUID().slice(0, 8)}@example.test`;
  const password = `pw-${randomUUID()}`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  const db = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const signIn = await db.auth.signInWithPassword({ email, password });
  if (signIn.error) throw signIn.error;
  const organizationId = await foundBusiness({ ownerEmail: email, name: `${label} ${randomUUID().slice(0, 8)}`, currency: 'USD' });
  return { db, organizationId };
}

const name = (organizationId: string) => `gold-org-${organizationId}`;

async function standing(organizationId: string) {
  const { rows } = await pg.query(
    `select status, external_account_id, last_error from public.organization_provider_bindings where organization_id = $1 and provider_key = 'twilio'`,
    [organizationId],
  );
  return rows[0] as { status: string; external_account_id: string | null; last_error: string | null } | undefined;
}

async function resources(organizationId: string) {
  const { rows } = await pg.query(
    `select resource_type, external_id, status from public.organization_provider_resources where organization_id = $1 order by created_at`,
    [organizationId],
  );
  return rows as { resource_type: string; external_id: string; status: string }[];
}

async function events(subject: string) {
  const { rows } = await pg.query(
    `select organization_id, action, payload from public.events where entity_type = 'provider_account' and payload->>'subject' = $1 order by occurred_at`,
    [subject],
  );
  return rows as { organization_id: string; action: string; payload: Record<string, unknown> }[];
}

beforeAll(async () => {
  if (!ANON_KEY || !SERVICE_ROLE_KEY) throw new Error('SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY must be set.');
  pg = new Client({ connectionString: CONNECTION });
  await pg.connect();
  staff = await asPlatformStaff();

  restoreOperating = await setAsideOperatingOrganization(pg);
  operatingId = (await newTenant('gildops-operating')).organizationId;
  await pg.query('update public.platform_settings set operating_organization_id = $1 where singleton', [operatingId]);

  accountId = await configureTelephonyAccount(staff, {
    label: `Management parent ${randomUUID().slice(0, 6)}`,
    externalAccountId: PARENT,
    credentialKind: 'auth_token',
    credentialIdentifier: null,
    secret: 'parent-secret',
  });
  await pg.query('begin');
  await pg.query('set local role provider_operator');
  await pg.query(`select public.record_provider_account_verification($1, true, null, '{"signing_secrets_readable": true}'::jsonb)`, [accountId]);
  await pg.query('commit');
  await setDefaultProviderAccount(staff, { accountId });
}, 60_000);

afterAll(async () => {
  await restoreOperating?.();
  await pg?.end();
});

beforeEach(() => {
  carrier.failClose.clear();
  carrier.purchase = 'ok';
  carrier.price = '1.15';
  carrier.available = { '416': [forSale('+14165550100', 'Toronto', 'ON')] };
  carrier.failCodes.clear();
  carrier.pricesUnreadable = false;
  carrier.queries = [];
});

describe('the subaccount inventory', () => {
  it('tells bound, orphaned, duplicate, unbound and closed apart, and never lists the parent', async () => {
    const bound = await newTenant('inv-bound');
    await provisionTelephonySubaccount(staff, { organizationId: bound.organizationId });
    const orphanOrg = await newTenant('inv-orphan');
    const orphan = addSubaccount(name(orphanOrg.organizationId));
    const twinsOrg = await newTenant('inv-twins');
    const [a, b] = [addSubaccount(name(twinsOrg.organizationId)), addSubaccount(name(twinsOrg.organizationId))];
    const closed = addSubaccount(name(twinsOrg.organizationId), 'closed');
    const stranger = addSubaccount('someone-elses');

    const inventory = await loadSubaccountInventory(staff, { accountId });
    const kind = (subject: string) => inventory.rows.find((row) => row.sid === subject)?.kind;
    const boundSid = (await standing(bound.organizationId))!.external_account_id!;

    expect(kind(boundSid)).toBe('bound');
    expect(kind(orphan.sid)).toBe('orphaned');
    expect(kind(a.sid)).toBe('duplicate');
    expect(kind(b.sid)).toBe('duplicate');
    expect(kind(closed.sid)).toBe('closed');
    expect(kind(stranger.sid)).toBe('unbound');
    expect(inventory.rows.some((row) => row.sid === PARENT)).toBe(false);
    expect(inventory.duplicates.find((group) => group.organization.id === twinsOrg.organizationId)?.candidates.sort()).toEqual([a.sid, b.sid].sort());

    // Provisioning refuses with a short finding, not a list of identifiers.
    await expect(provisionTelephonySubaccount(staff, { organizationId: twinsOrg.organizationId })).rejects.toThrow('Choose the one to keep');
    expect((await standing(twinsOrg.organizationId))?.last_error).toBe('Several subaccounts carry this organization’s name. Choose the one to keep.');
  });
});

describe('resolving duplicates', () => {
  it('refuses when what a duplicate holds changed since review, and changes nothing', async () => {
    const org = await newTenant('dup-changed');
    const keep = addSubaccount(name(org.organizationId));
    const extra = addSubaccount(name(org.organizationId), 'active', [number('+14165550111')]);

    await expect(
      resolveDuplicateSubaccounts(staff, { accountId, organizationId: org.organizationId, retainSid: keep.sid, close: [{ sid: extra.sid, reviewedNumbers: [] }] }),
    ).rejects.toMatchObject({ code: 'providers.inventory_changed' });
    expect(extra.status).toBe('active');
    expect(await resources(org.organizationId)).toEqual([]);
  });

  it('keeps the chosen one, finishes it, closes the approved duplicates, records each, and repeats nothing on a retry', async () => {
    const org = await newTenant('dup-resolve');
    const keep = addSubaccount(name(org.organizationId));
    const extra = addSubaccount(name(org.organizationId), 'active', [number('+14165550112')]);
    const request = { accountId, organizationId: org.organizationId, retainSid: keep.sid, close: [{ sid: extra.sid, reviewedNumbers: extra.numbers.map((row) => row.sid) }] };

    const first = await resolveDuplicateSubaccounts(staff, request);

    expect(first.provisioning).toEqual({ ok: true });
    expect(first.closures).toEqual([{ sid: extra.sid, outcome: 'closed', reason: null }]);
    expect(extra.status).toBe('closed');
    expect(await standing(org.organizationId)).toMatchObject({ status: 'active', external_account_id: keep.sid, last_error: null });

    const recorded = await events(extra.sid);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({ organization_id: operatingId, action: 'provider.subaccount.closed' });
    expect(recorded[0].payload).toMatchObject({ organization_id: org.organizationId, duplicate_of: keep.sid, numbers: ['+14165550112'] });
    expect(JSON.stringify(recorded)).not.toMatch(/secret|signs/);
    expect((await events(keep.sid)).map((row) => row.action)).toEqual(['provider.subaccount.retained']);

    const updatesBefore = carrier.updates.length;
    const again = await resolveDuplicateSubaccounts(staff, { ...request, close: [{ sid: extra.sid, reviewedNumbers: [] }] });
    expect(again.closures).toEqual([{ sid: extra.sid, outcome: 'already_closed', reason: null }]);
    expect(carrier.updates.length).toBe(updatesBefore);
  });

  it('reports a partial closure and finishes it on retry without repeating what was closed', async () => {
    const org = await newTenant('dup-partial');
    const keep = addSubaccount(name(org.organizationId));
    const [second, third] = [addSubaccount(name(org.organizationId)), addSubaccount(name(org.organizationId))];
    carrier.failClose.add(third.sid);
    const close = [second, third].map((row) => ({ sid: row.sid, reviewedNumbers: [] }));

    const first = await resolveDuplicateSubaccounts(staff, { accountId, organizationId: org.organizationId, retainSid: keep.sid, close });
    expect(first.closures.map((row) => [row.sid, row.outcome])).toEqual([[second.sid, 'closed'], [third.sid, 'failed']]);
    expect(third.status).toBe('active');

    carrier.failClose.clear();
    const retry = await resolveDuplicateSubaccounts(staff, { accountId, organizationId: org.organizationId, retainSid: keep.sid, close });
    expect(retry.closures.map((row) => [row.sid, row.outcome])).toEqual([[second.sid, 'already_closed'], [third.sid, 'closed']]);
    expect(carrier.updates.filter((row) => row.sid === second.sid)).toHaveLength(1);
  });

  it('never closes a subaccount another organization records', async () => {
    const owner = await newTenant('dup-owner');
    await provisionTelephonySubaccount(staff, { organizationId: owner.organizationId });
    const theirs = (await standing(owner.organizationId))!.external_account_id!;
    const org = await newTenant('dup-thief');
    const keep = addSubaccount(name(org.organizationId));

    await expect(
      resolveDuplicateSubaccounts(staff, { accountId, organizationId: org.organizationId, retainSid: keep.sid, close: [{ sid: theirs, reviewedNumbers: [] }] }),
    ).rejects.toMatchObject({ code: 'providers.resolution_invalid' });
    expect(carrier.subaccounts.get(theirs)?.status).toBe('active');
    expect(await standing(owner.organizationId)).toMatchObject({ status: 'active' });
  });

  it('lets only one of two operators keep a subaccount, and never closes the one kept', async () => {
    const org = await newTenant('dup-race');
    const [left, right] = [addSubaccount(name(org.organizationId)), addSubaccount(name(org.organizationId))];

    const outcomes = await Promise.allSettled([
      resolveDuplicateSubaccounts(staff, { accountId, organizationId: org.organizationId, retainSid: left.sid, close: [{ sid: right.sid, reviewedNumbers: [] }] }),
      resolveDuplicateSubaccounts(staff, { accountId, organizationId: org.organizationId, retainSid: right.sid, close: [{ sid: left.sid, reviewedNumbers: [] }] }),
    ]);

    const kept = (await standing(org.organizationId))!.external_account_id!;
    expect([left.sid, right.sid]).toContain(kept);
    expect(carrier.subaccounts.get(kept)?.status).toBe('active');
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled').length).toBeGreaterThanOrEqual(1);
    expect((await resources(org.organizationId)).filter((row) => row.resource_type === 'twilio_subaccount' && row.status !== 'disabled')).toHaveLength(1);
  });
});

describe('subaccount lifecycle', () => {
  it('never manages the parent account', async () => {
    await expect(
      changeSubaccount(staff, { accountId, subaccountSid: PARENT, change: { action: 'close', reviewedNumbers: [] } }),
    ).rejects.toMatchObject({ code: 'providers.parent_protected' });
  });

  it('follows the carrier: suspended and reactivated, then closed, and provisioning gives a new one', async () => {
    const org = await newTenant('life-bound');
    await provisionTelephonySubaccount(staff, { organizationId: org.organizationId });
    const subject = (await standing(org.organizationId))!.external_account_id!;

    await changeSubaccount(staff, { accountId, subaccountSid: subject, change: { action: 'suspend' } });
    expect(carrier.subaccounts.get(subject)?.status).toBe('suspended');
    expect((await standing(org.organizationId))?.status).toBe('suspended');

    await changeSubaccount(staff, { accountId, subaccountSid: subject, change: { action: 'reactivate' } });
    expect((await standing(org.organizationId))?.status).toBe('active');

    await expect(
      changeSubaccount(staff, { accountId, subaccountSid: subject, change: { action: 'close', reviewedNumbers: [sid('PN')] } }),
    ).rejects.toMatchObject({ code: 'providers.inventory_changed' });
    expect(carrier.subaccounts.get(subject)?.status).toBe('active');

    await changeSubaccount(staff, { accountId, subaccountSid: subject, change: { action: 'close', reviewedNumbers: [] } });
    expect(carrier.subaccounts.get(subject)?.status).toBe('closed');
    expect((await standing(org.organizationId))?.status).toBe('failed');
    expect((await resources(org.organizationId)).every((row) => row.status === 'disabled')).toBe(true);
    expect((await events(subject)).map((row) => row.action)).toEqual([
      'provider.subaccount.suspended',
      'provider.subaccount.reactivated',
      'provider.subaccount.closed',
    ]);

    await provisionTelephonySubaccount(staff, { organizationId: org.organizationId });
    const replacement = await standing(org.organizationId);
    expect(replacement).toMatchObject({ status: 'active', last_error: null });
    expect(replacement?.external_account_id).not.toBe(subject);
  });

  it('releases the record of a subaccount closed at the carrier outside GildOps', async () => {
    const org = await newTenant('life-closed-outside');
    await provisionTelephonySubaccount(staff, { organizationId: org.organizationId });
    const subject = (await standing(org.organizationId))!.external_account_id!;

    await expect(releaseClosedSubaccountRecord(staff, { accountId, subaccountSid: subject })).rejects.toMatchObject({ code: 'providers.carrier_disagrees' });

    carrier.subaccounts.get(subject)!.status = 'closed';
    await releaseClosedSubaccountRecord(staff, { accountId, subaccountSid: subject });
    expect((await standing(org.organizationId))?.status).toBe('failed');

    await provisionTelephonySubaccount(staff, { organizationId: org.organizationId });
    expect((await standing(org.organizationId))?.external_account_id).not.toBe(subject);
  });

  it('is recorded only by platform staff, and records no credential', async () => {
    const tenant = await newTenant('life-tenant');
    const subject = sid('AC');
    const refused = await tenant.db.rpc('record_provider_operation', { p_provider_account_id: accountId, p_action: 'subaccount.renamed', p_subject: subject });
    expect(refused.error?.code).toBe('42501');

    const leaky = await staff.rpc('record_provider_operation', {
      p_provider_account_id: accountId,
      p_action: 'subaccount.renamed',
      p_subject: subject,
      p_payload: { auth_token: 'x' },
    });
    expect(leaky.error?.code).toBe('22023');

    const unknown = await staff.rpc('record_provider_operation', { p_provider_account_id: accountId, p_action: 'subaccount.deleted', p_subject: subject });
    expect(unknown.error?.code).toBe('22023');
  });
});

describe('numbers in a calling account', () => {
  let org: { db: SupabaseClient; organizationId: string };
  let subaccount: string;

  beforeAll(async () => {
    org = await newTenant('numbers');
    await provisionTelephonySubaccount(staff, { organizationId: org.organizationId });
    subaccount = (await standing(org.organizationId))!.external_account_id!;
  });

  const phone = async (e164: string) =>
    (await pg.query(`select lifecycle from public.phone_numbers where organization_id = $1 and e164 = $2`, [org.organizationId, e164])).rows[0] as { lifecycle: string } | undefined;

  it('searches with the monthly price, and refuses a purchase whose price moved', async () => {
    const found = await searchAvailableNumbers(staff, { organizationId: org.organizationId, criteria: criteriaFromParams({ country: 'ca', type: 'local' }), today: TODAY });
    expect(found).toMatchObject({ status: 'searched', price: { status: 'stated', currency: 'USD', monthly: '1.15' } });

    carrier.price = '1.50';
    const before = carrier.purchases;
    await expect(
      purchaseNumber(staff, { organizationId: org.organizationId, e164: '+14165550120', country: 'CA', numberType: 'local', confirmedMonthly: '1.15', confirmedCurrency: 'USD' }),
    ).rejects.toMatchObject({ code: 'providers.price_changed' });
    expect(carrier.purchases).toBe(before);
  });

  it('buys a number with its callbacks and records it as a ready Communications number', async () => {
    const bought = await purchaseNumber(staff, { organizationId: org.organizationId, e164: '+14165550121', country: 'CA', numberType: 'local', confirmedMonthly: '1.15', confirmedCurrency: 'USD' });
    expect(bought).toEqual({ e164: '+14165550121', ready: true });
    expect(await phone('+14165550121')).toEqual({ lifecycle: 'active' });
    const { rows } = await pg.query(
      `select readiness from public.phone_number_readiness r join public.phone_numbers n on n.id = r.phone_number_id where n.organization_id = $1 and n.e164 = $2`,
      [org.organizationId, '+14165550121'],
    );
    expect(rows[0].readiness).toBe('ready');

    await expect(
      purchaseNumber(staff, { organizationId: org.organizationId, e164: '+14165550121', country: 'CA', numberType: 'local', confirmedMonthly: '1.15', confirmedCurrency: 'USD' }),
    ).rejects.toMatchObject({ code: 'providers.number_exists' });
  });

  it('records a purchase whose answer was lost, and records nothing for a refused one', async () => {
    carrier.purchase = 'lost';
    await purchaseNumber(staff, { organizationId: org.organizationId, e164: '+14165550122', country: 'CA', numberType: 'local', confirmedMonthly: '1.15', confirmedCurrency: 'USD' });
    expect(await phone('+14165550122')).toEqual({ lifecycle: 'active' });

    carrier.purchase = 'refused';
    await expect(
      purchaseNumber(staff, { organizationId: org.organizationId, e164: '+14165550123', country: 'CA', numberType: 'local', confirmedMonthly: '1.15', confirmedCurrency: 'USD' }),
    ).rejects.toMatchObject({ code: 'providers.number_purchase_failed' });
    expect(await phone('+14165550123')).toBeUndefined();
  });

  it('reconciles the carrier’s numbers: registers one, sets callbacks on another, and releases one', async () => {
    const stray = number('+14165550124', { voiceUrl: 'https://elsewhere.test' });
    carrier.subaccounts.get(subaccount)!.numbers.push(stray);

    let inventory = await loadNumberInventory(staff, { organizationId: org.organizationId });
    expect(inventory.rows.find((row) => row.sid === stray.sid)?.finding).toBe('unregistered');

    expect(await registerNumber(staff, { organizationId: org.organizationId, numberSid: stray.sid })).toEqual({ e164: '+14165550124', ready: false });
    inventory = await loadNumberInventory(staff, { organizationId: org.organizationId });
    expect(inventory.rows.find((row) => row.sid === stray.sid)?.finding).toBe('callbacks_wrong');

    expect(await configureNumberCallbacks(staff, { organizationId: org.organizationId, numberSid: stray.sid })).toEqual({ ready: true });
    inventory = await loadNumberInventory(staff, { organizationId: org.organizationId });
    expect(inventory.rows.find((row) => row.sid === stray.sid)?.finding).toBe('ready');

    await releaseNumber(staff, { organizationId: org.organizationId, numberSid: stray.sid });
    expect(carrier.subaccounts.get(subaccount)!.numbers.some((row) => row.sid === stray.sid)).toBe(false);
    expect(await phone('+14165550124')).toEqual({ lifecycle: 'inactive' });
    inventory = await loadNumberInventory(staff, { organizationId: org.organizationId });
    expect(inventory.rows.find((row) => row.sid === stray.sid)?.finding).toBe('released');
    expect((await events(stray.sid)).map((row) => row.action)).toEqual(['provider.number.registered', 'provider.number.configured', 'provider.number.released']);
  });

  it('reports a number GildOps records that the carrier no longer holds', async () => {
    const gone = carrier.subaccounts.get(subaccount)!.numbers.find((row) => row.e164 === '+14165550121')!;
    carrier.subaccounts.get(subaccount)!.numbers = carrier.subaccounts.get(subaccount)!.numbers.filter((row) => row !== gone);
    const inventory = await loadNumberInventory(staff, { organizationId: org.organizationId });
    expect(inventory.rows.find((row) => row.sid === gone.sid)?.finding).toBe('missing_at_carrier');
  });

  it('is refused to anyone without platform provider authority', async () => {
    await expect(searchAvailableNumbers(org.db, { organizationId: org.organizationId, criteria: criteriaFromParams({ type: 'local' }), today: TODAY })).rejects.toThrow();
  });
});

describe('finding a number by place', () => {
  let org: { db: SupabaseClient; organizationId: string };
  const search = (params: Record<string, string>) =>
    searchAvailableNumbers(staff, { organizationId: org.organizationId, criteria: criteriaFromParams({ country: 'CA', type: 'local', ...params }), today: TODAY });
  const codesAsked = () => carrier.queries.map((query) => query.areaCode ?? null);

  beforeAll(async () => {
    org = await newTenant('acquisition');
    await provisionTelephonySubaccount(staff, { organizationId: org.organizationId });
  });

  it('searches the same place under its other area codes when the preferred one is exhausted, and nowhere else', async () => {
    carrier.available = {
      '514': [],
      '438': [forSale('+14385550101', 'Montreal', 'QC')],
      '263': [forSale('+12635550102', 'Montreal', 'QC')],
      '450': [forSale('+14505550103', 'Laval', 'QC')],
    };
    const found = await search({ province: 'QC', region: 'qc-montreal', code: '514' });
    expect(found.status).toBe('searched');
    if (found.status !== 'searched') return;
    expect(found.equivalentsSearched).toBe(true);
    expect(found.numbers.map((row) => row.e164).sort()).toEqual(['+12635550102', '+14385550101']);
    expect(codesAsked()).toEqual(['514', '438', '263']);
    expect(carrier.queries.every((query) => query.voice === true && query.region === 'QC')).toBe(true);
    expect(found.numbers.every((row) => row.blocker === null)).toBe(true);
  });

  it('keeps the preferred code alone when it has numbers', async () => {
    carrier.available = { '514': [forSale('+15145550104', 'Montreal', 'QC')], '438': [forSale('+14385550105', 'Montreal', 'QC')] };
    const found = await search({ province: 'QC', region: 'qc-montreal', code: '514' });
    expect(found).toMatchObject({ status: 'searched', equivalentsSearched: false });
    expect(codesAsked()).toEqual(['514']);
  });

  it('never widens the place on its own: a broader place is offered, not mixed into the results', async () => {
    carrier.available = { '514': [], '438': [], '263': [], '450': [forSale('+14505550106', 'Laval', 'QC'), forSale('+14505550107', 'Laval', 'QC')] };
    const found = await search({ province: 'QC', region: 'qc-montreal', code: '514' });
    expect(found.status).toBe('searched');
    if (found.status !== 'searched') return;
    expect(found.numbers).toEqual([]);
    expect(found.alternatives).toMatchObject([{ areaCode: '450', found: 2, places: ['Laval'], criteria: { region: 'qc-suburban', areaCode: '450' } }]);
  });

  it('searches a code shared across regions only when a city pins it to one place', async () => {
    carrier.available = { '403': [], '587': [forSale('+15875550108', 'Calgary', 'AB'), forSale('+15875550109', 'Edmonton', 'AB')] };
    const unpinned = await search({ province: 'AB', region: 'ab-south' });
    // 403 alone is Southern Alberta; 587 serves all of Alberta, so it is offered, never searched as local.
    expect(codesAsked()).toEqual(['403', null]);
    expect(unpinned.status === 'searched' && unpinned.numbers).toEqual([]);
    expect(unpinned.status === 'searched' && unpinned.alternatives.map((row) => [row.areaCode, row.places])).toEqual([['587', ['Calgary', 'Edmonton']]]);
    carrier.queries = [];
    const pinned = await search({ province: 'AB', region: 'ab-south', city: 'Calgary' });
    expect(codesAsked()).toEqual(['403', '587', '825', '368']);
    expect(pinned.status === 'searched' && pinned.numbers.map((row) => row.locality)).toEqual(['Calgary']);
  });

  it('never passes on a number lacking a required capability', async () => {
    carrier.available = { '416': [forSale('+14165550110', 'Toronto', 'ON', false), forSale('+14165550111', 'Toronto', 'ON', true)] };
    const found = await search({ province: 'ON', region: 'on-toronto', code: '416', sms: '1' });
    expect(found.status === 'searched' && found.numbers.map((row) => row.e164)).toEqual(['+14165550111']);
    expect(carrier.queries.every((query) => query.sms === true)).toBe(true);
  });

  it('offers no purchase for a number that needs a registered address', async () => {
    carrier.available = { '416': [forSale('+14165550112', 'Toronto', 'ON', true, 'local')] };
    const found = await search({ province: 'ON', code: '416' });
    expect(found.status === 'searched' && found.numbers[0].blocker).toBe('Needs an address in its country');
  });

  it('tells a type the carrier does not offer apart from an empty search', async () => {
    expect(await search({ type: 'mobile' })).toEqual({ status: 'type_not_offered', offeredTypes: ['local', 'toll_free'] });
    carrier.available = {};
    expect(await search({ province: 'NU' })).toMatchObject({ status: 'searched', numbers: [] });
    expect(carrier.queries.at(-1)).toMatchObject({ region: 'NU', voice: true });
  });

  it('tells a carrier that did not answer apart from one with nothing, and keeps what part of a search found', async () => {
    carrier.failCodes = new Set(['416']);
    const refused = await search({ province: 'ON', region: 'on-toronto', code: '416' });
    expect(refused).toMatchObject({ status: 'unavailable', error: 'Twilio could not be reached: ConnectTimeout' });
    expect(codesAsked()).toEqual(['416']);

    carrier.failCodes = new Set(['647']);
    carrier.available = { '416': [], '437': [forSale('+14375550113', 'Toronto', 'ON')] };
    const partial = await search({ province: 'ON', region: 'on-toronto' });
    expect(partial.status).toBe('searched');
    if (partial.status !== 'searched') return;
    expect(partial.numbers.map((row) => row.e164)).toEqual(['+14375550113']);
    expect(partial.searched.find((row) => row.areaCode === '647')).toEqual({ areaCode: '647', found: null, error: 'Twilio could not be reached: ConnectTimeout' });
  });

  it('refuses criteria that name a code outside the chosen place, before asking the carrier anything', async () => {
    expect(await search({ province: 'QC', region: 'qc-montreal', code: '416' })).toEqual({
      status: 'invalid',
      problems: [{ field: 'areaCode', message: '416 does not serve Metro Montréal.' }],
    });
    expect(carrier.queries).toEqual([]);
  });

  it('shows numbers but sells none when the price cannot be read', async () => {
    carrier.pricesUnreadable = true;
    const found = await search({ province: 'ON', code: '416' });
    expect(found).toMatchObject({ status: 'searched', price: { status: 'unreadable' } });
    expect(found.status === 'searched' && found.numbers[0].blocker).toBe('No price stated');
  });
});
