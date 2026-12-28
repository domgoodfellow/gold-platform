import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CAPABILITIES } from '@/lib/domain/tenancy/capabilities';

/**
 * Do not call, held by the database itself: the call list, a Call task made any other way, and dialling by
 * contact or by number. One transaction on one connection, rolled back at the end, run as the owner.
 */
const pg = new Client({ connectionString: process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
const owner = randomUUID(), org = randomUUID();
let barred: string, bySource: string, allowed: string;

async function as<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  await pg.query('set local role authenticated');
  await pg.query("select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)", [JSON.stringify({ sub: owner, role: 'authenticated' }), owner]);
  const { rows } = await pg.query(sql, params);
  await pg.query('reset role');
  return rows as T[];
}
async function attempt(run: () => Promise<unknown>): Promise<string | null> {
  await pg.query('savepoint attempt');
  try { await run(); return null; } catch (error) { await pg.query('rollback to savepoint attempt'); return (error as Error).message; }
}
const task = (contact: string, kind: string) =>
  as<{ id: string }>('insert into public.crm_tasks (organization_id, customer_id, kind, title, due_at, created_by) values ($1,$2,$3,$4,now(),$5) returning id', [org, contact, kind, 'Spring offer', owner]);
const dial = (contact: string | null, number: string) =>
  attempt(() => as("select public.open_call($1,$2,$3,'',$4)", [org, contact, `gold-${randomUUID()}`, number]));
const REFUSED = 'This contact is marked Do not call.';

describe('Do not call', () => {
  beforeEach(async () => { await pg.query('savepoint test'); });
  afterEach(async () => { await pg.query('rollback to savepoint test'); });
  beforeAll(async () => {
    await pg.connect();
    await pg.query('begin');
    await pg.query('insert into auth.users (id, email) values ($1, $2)', [owner, `${owner}@example.test`]);
    await pg.query("insert into public.organizations (id, name, slug, currency, timezone, created_by) values ($1,'Caller',$2,'CAD','America/Toronto',$3)", [org, `o-${org.slice(0, 8)}`, owner]);
    const role = await pg.query("insert into public.roles (organization_id, name, capabilities, created_by) values ($1,'Admin',$2,$3) returning id", [org, CAPABILITIES, owner]);
    await pg.query("insert into public.memberships (organization_id, user_id, role_id, display_name, created_by) values ($1,$2,$3,'Admin',$2)", [org, owner, role.rows[0].id]);
    const plan = (await pg.query("select id from public.platform_plans where label = 'GildOps Internal'")).rows[0].id;
    await pg.query("insert into public.organization_plan_assignments (organization_id, plan_id, plan_kind, period_start, period_end, assigned_by) values ($1,$2,'plan',current_date,'9999-12-31',$3)", [org, plan, owner]);
    for (const [key, kind] of [['do_not_call', 'boolean'], ['lead_status', 'text']]) {
      await pg.query("insert into public.field_definitions (organization_id, entity_type, key, label, kind, created_by) values ($1,'customer',$2,$2,$3,$4)", [org, key, kind, owner]);
    }
    const contact = async (name: string, phone: string, custom: object) =>
      (await pg.query('insert into public.contacts (organization_id, name, phone, custom, created_by) values ($1,$2,$3,$4,$5) returning id', [org, name, phone, JSON.stringify(custom), owner])).rows[0].id as string;
    barred = await contact('Barred', '+14165550130', { do_not_call: true });
    bySource = await contact('By source status', '+14165550131', { do_not_call: false, lead_status: 'DO_NOT_CALL' });
    allowed = await contact('Allowed', '+14165550132', { do_not_call: false, lead_status: 'ACTIVE' });
  });
  afterAll(async () => { await pg.query('rollback'); await pg.end(); });

  it('adds everyone else to the call list', async () => {
    const added = await as<{ add_call_list_entries: string }>("select public.add_call_list_entries($1,$2,'Spring offer',now())", [org, [barred, bySource, allowed]]);
    expect(added.map(row => row.add_call_list_entries)).toEqual([allowed]);
  });

  it('refuses a Call task made any other way, and leaves other kinds of task alone', async () => {
    expect(await attempt(() => task(barred, 'call'))).toBe(REFUSED);
    const [email] = await task(barred, 'email');
    expect(await attempt(() => as("update public.crm_tasks set kind = 'call' where id = $1", [email.id]))).toBe(REFUSED);
    expect(await attempt(() => task(allowed, 'call'))).toBeNull();
  });

  it('refuses to dial by contact or by number', async () => {
    expect(await dial(barred, '+14165550130')).toBe(REFUSED);
    expect(await dial(null, '+14165550130')).toBe(REFUSED);
    expect(await dial(bySource, '+14165550131')).toBe(REFUSED);
    // Without a number to call from, an allowed contact gets as far as the next rule.
    expect(await dial(allowed, '+14165550132')).not.toBe(REFUSED);
  });

  it('lets a call they made be returned', async () => {
    await pg.query("insert into public.calls (organization_id, direction, status, from_number, to_number, conference_name, created_by) values ($1,'inbound','no_answer','+14165550130','+14165550100',$2,$3)", [org, `in-${randomUUID()}`, owner]);
    expect(await dial(barred, '+14165550130')).not.toBe(REFUSED);
  });

  it('reads the answer the way it was written', async () => {
    const answer = async (custom: object) => (await pg.query('select app.contact_do_not_call($1) as yes', [JSON.stringify(custom)])).rows[0].yes;
    for (const custom of [{ do_not_call: true }, { do_not_call: 'yes' }, { lead_status: 'Do not call' }, { lead_status: 'DNC' }]) expect(await answer(custom)).toBe(true);
    for (const custom of [{}, { do_not_call: false }, { do_not_call: 'false' }, { lead_status: 'ACTIVE' }]) expect(await answer(custom)).toBe(false);
  });
});
