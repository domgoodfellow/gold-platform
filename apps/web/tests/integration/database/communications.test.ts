import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { holdCallingNumber } from '@/tests/support/dialer';
import { createCustomer } from '@/lib/domain/customers/customers';
import { communicationsAccount, creditBalance } from '@/lib/domain/communications/credits';
import { recordCall } from '@/lib/domain/reception/calls';
import { foundBusiness } from '@/tests/support/founding';
import { assignFixturePlan, createFixturePlan, recordFixtureUsagePrice } from '@/tests/support/plans';

/**
 * The communications engine: one purse, and a refusal that lives in the database.
 *
 * **The assertion that carries this slice is that a business cannot credit itself.** Everything
 * else here is arithmetic; that one is the reason no policy on `organization_credits` permits
 * an insert by anybody signed in. A capability withheld would be a capability somebody could
 * grant themselves through the roles screen.
 *
 * **A price is a retail rate for a meter** (`platform_retail_rates`), the same table every other
 * meter is priced in. It is written over a direct connection here so this file does not depend on
 * a staff session; `usage-economics.test.ts` proves the staff door and the resolution rules.
 */

const SUPABASE_URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const ANON_KEY = process.env.SUPABASE_ANON_KEY ?? '';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
const CONNECTION =
  process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

// Currencies nobody else's test trades in, so pricing one cannot change what another suite sees.
// A retail rate has no tenant to scope it by — that is the point of the table — so isolation here
// is by currency rather than by organization.
//
// **The unpriced one must be a code no migration prices.** It was CAD until the launch commercial
// snapshot deliberately seeded CAD voice and SMS rates; a real currency is only "unpriced" until
// somebody prices it, so a test that leans on that is one migration from being wrong. XUN is
// ISO-4217-shaped and, like XTS, is in the range reserved for testing.
const PRICED = 'XTS';
const UNPRICED = 'XUN';

type Tenant = { db: SupabaseClient; organizationId: string };

let priced: Tenant;
let unpriced: Tenant;
let pg: Client;

async function newTenant(label: string, currency: string): Promise<Tenant> {
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const email = `${label}-${randomUUID().slice(0, 8)}@example.test`;
  const password = `pw-${randomUUID()}`;

  const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;

  const db = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const signIn = await db.auth.signInWithPassword({ email, password });
  if (signIn.error) throw signIn.error;

  const organizationId = await foundBusiness({
    ownerEmail: email,
    name: `${label} ${randomUUID().slice(0, 8)}`,
    currency,
  });
  // Every business here holds the suite's plan, whose item carries the price.
  await assignFixturePlan({ organizationId, planId, periodStart: '2020-01-01', periodEnd: '9999-12-31' });
  // Calls are opened only from a number the caller may use for that kind of call (20261217100000).
  await holdCallingNumber(pg, organizationId, '+14165550100');

  return { db, organizationId };
}

/** The plan every business in this suite holds; its item prices voice usage. */
let planId: string;

beforeAll(async () => {
  pg = new Client({ connectionString: CONNECTION });
  await pg.connect();

  // Ten minor units a minute, in a currency invented for this file, on a plan both businesses hold
  // (ADR-057: usage is priced by the plans a business holds).
  planId = await createFixturePlan({ key: `comms_${randomUUID().replaceAll('-', '').slice(0, 10)}`, label: 'Communications plan', billable: true });
  await recordFixtureUsagePrice({ planId, meterId: 'voice_minutes', currency: PRICED, unitAmountMicros: 10_000_000, source: 'communications.test.ts', effectiveFrom: new Date(Date.now() - 86_400_000).toISOString() });

  [priced, unpriced] = await Promise.all([
    newTenant('priced', PRICED),
    newTenant('unpriced', UNPRICED),
  ]);
}, 60_000);

afterAll(async () => {
  await pg?.end();
});

describe('a purse', () => {
  it('starts empty, and an empty purse is a number rather than an absence', async () => {
    expect(await creditBalance(priced.db, { organizationId: priced.organizationId })).toEqual(0);
  });

  it('cannot be topped up by the business holding it', async () => {
    // **The assertion this file exists for.** No policy permits the insert, so a member who
    // holds every capability their business can grant still cannot give themselves money.
    const { error } = await priced.db.from('organization_credits').insert({
      organization_id: priced.organizationId,
      amount_minor: 100_000,
      currency: PRICED,
      reason: 'purchase',
      note: 'a gift to myself',
    });

    expect(error).not.toBeNull();
    expect(await creditBalance(priced.db, { organizationId: priced.organizationId })).toEqual(0);
  });

  it('is invisible to another business', async () => {
    await pg.query(
      `insert into public.organization_credits
         (organization_id, amount_minor, currency, reason, note)
       values ($1, 5000, $2, 'purchase', 'opening credit')`,
      [priced.organizationId, PRICED],
    );

    expect(await creditBalance(priced.db, { organizationId: priced.organizationId })).toEqual(5000);
    // Asked with the other tenant's id, by a caller who is not in it. RLS makes the rows absent
    // rather than denied, so the sum of nothing is nothing.
    expect(await creditBalance(unpriced.db, { organizationId: priced.organizationId })).toEqual(0);
  });

  it('reads back as a statement anybody in the business can see, and holds nothing but money in', async () => {
    const { data, error } = await priced.db
      .from('organization_credits')
      .select('reason, currency, amount_minor')
      .eq('organization_id', priced.organizationId);
    expect(error).toBeNull();
    expect(data?.length).toBeGreaterThan(0);
    expect(data?.[0]).toMatchObject({ reason: 'purchase', currency: PRICED });
  });

  it('cannot be spent from as a ledger: usage is not a row in it', async () => {
    // What was spent is the charge on each usage event. A `usage` row here would be a second
    // copy of that number, so the table refuses to hold one.
    const { error } = await pg
      .query(
        `insert into public.organization_credits (organization_id, amount_minor, currency, reason)
         values ($1, -5, $2, 'usage')`,
        [priced.organizationId, PRICED],
      )
      .then(
        () => ({ error: null }),
        (e: { code?: string }) => ({ error: e }),
      );
    expect(error).not.toBeNull();
  });
});

describe('what a deployment charges', () => {
  it('says a business is unpriced when nothing has been priced in its currency', async () => {
    // The ordinary case, and the one that must keep working: a deployment that has decided no
    // prices charges nothing, draws nothing down, and refuses nothing.
    const account = await communicationsAccount(unpriced.db, {
      organizationId: unpriced.organizationId,
      currency: UNPRICED,
    });
    expect(account.priced).toBe(false);
    expect(account.rates).toEqual([]);
  });

  it('shows a business what it is being charged, because it is entitled to know', async () => {
    const account = await communicationsAccount(priced.db, {
      organizationId: priced.organizationId,
      currency: PRICED,
    });
    expect(account.priced).toBe(true);
    expect(account.rates[0].unitAmountMicros).toEqual(10_000_000);
    expect(account.rates[0].meterId).toEqual('voice_minutes');
  });
});

describe('the refusal', () => {
  it('lets an unpriced business keep working exactly as before', async () => {
    // Credit is opt-in per deployment. A business whose channels cost nothing must never be
    // stopped by a purse it was never asked to fill.
    const customerId = await createCustomer(unpriced.db, {
      organizationId: unpriced.organizationId,
      name: 'Unpriced Ltd',
    });

    const callId = await recordCall(unpriced.db, {
      organizationId: unpriced.organizationId,
      customerId,
      direction: 'outbound',
      fromNumber: '+14165550100',
      toNumber: '+14165550142',
    });

    expect(callId).toBeTruthy();
  });

  it('refuses to open a call for a priced business with an empty purse', async () => {
    const empty = await newTenant('empty', PRICED);
    const customerId = await createCustomer(empty.db, {
      organizationId: empty.organizationId,
      name: 'Skint Ltd',
    });

    // Called through the database function rather than through `placeCall`, because what is
    // being tested is the guard rather than the carrier: `placeCall` would refuse earlier for
    // want of a provider, and would prove nothing about the money.
    const { error } = await empty.db.rpc('open_call', {
      p_organization_id: empty.organizationId,
      p_customer_id: customerId,
      p_conference_name: `gold-${randomUUID()}`,
      p_from_number: '+14165550100',
      p_to_number: '+14165550142',
    });

    expect(error).not.toBeNull();
    expect(error?.message ?? '').toContain('no calling credit');
  });

  it('opens a call once the purse has something in it', async () => {
    const customerId = await createCustomer(priced.db, {
      organizationId: priced.organizationId,
      name: 'Funded Ltd',
    });

    const { data, error } = await priced.db.rpc('open_call', {
      p_organization_id: priced.organizationId,
      p_customer_id: customerId,
      p_conference_name: `gold-${randomUUID()}`,
      p_from_number: '+14165550100',
      p_to_number: '+14165550142',
    });

    expect(error).toBeNull();
    expect(data).toBeTruthy();
  });
});

describe('what a finished call costs', () => {
  it('draws down once, rounded up to the minute, and only when somebody spoke', async () => {
    const customerId = await createCustomer(priced.db, {
      organizationId: priced.organizationId,
      name: 'Charged Ltd',
    });
    const callId = await recordCall(priced.db, {
      organizationId: priced.organizationId,
      customerId,
      direction: 'outbound',
      fromNumber: '+14165550100',
      toNumber: '+14165550142',
    });

    const before = await creditBalance(priced.db, { organizationId: priced.organizationId });

    // Ninety seconds is two minutes on any telephone bill anybody has ever read.
    await pg.query('select app.charge_for_call($1, $2)', [callId, 90]);

    const after = await creditBalance(priced.db, { organizationId: priced.organizationId });
    expect(before - after).toEqual(20);

    // The spend is the charge on one usage event for two voice minutes, which is what the balance
    // just fell by: there is no second ledger row to agree with it.
    const { data: events } = await priced.db
      .from('usage_events')
      .select('meter_id, quantity, customer_charge_micros')
      .eq('organization_id', priced.organizationId)
      .eq('note', `call ${callId}`);
    expect(events).toEqual([
      { meter_id: 'voice_minutes', quantity: 2, customer_charge_micros: 20_000_000 },
    ]);

    // A carrier that delivers `completed` again does not bill the call again.
    await pg.query('select app.charge_for_call($1, $2)', [callId, 90]);
    expect(await creditBalance(priced.db, { organizationId: priced.organizationId })).toEqual(after);
  });

  it('charges nothing for a call nobody answered', async () => {
    const customerId = await createCustomer(priced.db, {
      organizationId: priced.organizationId,
      name: 'Rang Out Ltd',
    });
    const callId = await recordCall(priced.db, {
      organizationId: priced.organizationId,
      customerId,
      direction: 'outbound',
      fromNumber: '+14165550100',
      toNumber: '+14165550142',
    });

    const before = await creditBalance(priced.db, { organizationId: priced.organizationId });
    await pg.query('select app.charge_for_call($1, $2)', [callId, 0]);
    const after = await creditBalance(priced.db, { organizationId: priced.organizationId });

    expect(after).toEqual(before);
  });

  it('charges nothing in a currency nobody priced', async () => {
    const customerId = await createCustomer(unpriced.db, {
      organizationId: unpriced.organizationId,
      name: 'Free Ltd',
    });
    const callId = await recordCall(unpriced.db, {
      organizationId: unpriced.organizationId,
      customerId,
      direction: 'outbound',
      fromNumber: '+14165550100',
      toNumber: '+14165550142',
    });

    await pg.query('select app.charge_for_call($1, $2)', [callId, 600]);

    expect(
      await creditBalance(unpriced.db, { organizationId: unpriced.organizationId }),
    ).toEqual(0);
  });
});
