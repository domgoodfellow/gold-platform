import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CAPABILITIES } from '@/lib/domain/tenancy/capabilities';

/** A queued import applied by its worker, and matching that stays quick over many contacts. One transaction, rolled back. */
const pg = new Client({ connectionString: process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
const owner = randomUUID(), stranger = randomUUID(), org = randomUUID();
let run: string, role: string;

async function as<T>(who: string | 'worker', sql: string, params: unknown[] = []): Promise<T[]> {
  await pg.query(`set local role ${who === 'worker' ? 'integration_operator' : 'authenticated'}`);
  const claims = who === 'worker' ? { role: 'integration_operator' } : { sub: who, role: 'authenticated' };
  await pg.query("select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)", [JSON.stringify(claims), who === 'worker' ? '' : who]);
  const { rows } = await pg.query(sql, params);
  await pg.query('reset role');
  return rows as T[];
}
async function refused(run: () => Promise<unknown>): Promise<string> {
  await pg.query('savepoint attempt');
  try { await run(); } catch (error) { await pg.query('rollback to savepoint attempt'); return (error as Error).message; }
  throw new Error('That was allowed.');
}
const row = (n: number, over: object = {}) => ({ source_record_key: `k${n}`, raw: {}, validation_errors: [], normalized: { name: `Business ${n}`, email: null, phone: `+1604555${String(n).padStart(4, '0')}`, custom: {}, ...over } });
async function stage(from: number, to: number) {
  for (let n = from; n <= to; n += 100) {
    await as(owner, 'select public.stage_import_rows($1,$2,$3)', [org, run, JSON.stringify(Array.from({ length: Math.min(100, to - n + 1) }, (_, i) => row(n + i)))]);
  }
}
const expect_ = (rows: number) => as(owner, 'select public.expect_import_rows($1,$2,$3)', [org, run, rows]);
const queue = (who = owner) => as(who, 'select public.queue_import_run($1,$2)', [org, run]);
const advance = async () => (await as<{ step: { run_id: string; done: boolean } | null }>('worker', 'select public.advance_import_queue() as step'))[0].step;
const state = async () => (await pg.query('select status, rows_created, queued_at is not null as queued, queue_error from public.import_runs where id=$1', [run])).rows[0];

describe('the import queue', () => {
  beforeEach(async () => {
    await pg.query('savepoint test');
    run = (await pg.query("insert into public.import_runs (organization_id, connector_key, status, mapping_snapshot, initiated_by) values ($1,'file_upload','pending','{\"mapping\":[],\"dedupe_key\":\"email\"}',$2) returning id", [org, owner])).rows[0].id;
  });
  afterEach(async () => { await pg.query('rollback to savepoint test'); });
  beforeAll(async () => {
    await pg.connect();
    await pg.query('begin');
    for (const id of [owner, stranger]) await pg.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id}@example.test`]);
    await pg.query("insert into public.organizations (id, name, slug, currency, timezone, created_by) values ($1,'Business',$2,'CAD','America/Toronto',$3)", [org, `o-${org.slice(0, 8)}`, owner]);
    role = (await pg.query("insert into public.roles (organization_id, name, capabilities, created_by) values ($1,'Admin',$2,$3) returning id", [org, CAPABILITIES, owner])).rows[0].id;
    await pg.query("insert into public.memberships (organization_id, user_id, role_id, display_name, created_by) values ($1,$2,$3,'Admin',$2)", [org, owner, role]);
  });
  afterAll(async () => { await pg.query('rollback'); await pg.end(); });

  it('applies everything, a batch at a time, as the person who queued it, then leaves the queue', async () => {
    await expect_(250); await stage(1, 250); await queue();
    expect(await advance()).toEqual({ run_id: run, done: false });
    expect(await state()).toMatchObject({ status: 'running', rows_created: 100, queued: true });
    expect(await advance()).toMatchObject({ done: false });
    expect(await advance()).toMatchObject({ done: true });
    expect(await advance()).toBeNull();
    expect(await state()).toEqual({ status: 'completed', rows_created: 250, queued: false, queue_error: null });
    expect((await pg.query('select distinct created_by from public.contacts where organization_id=$1', [org])).rows).toEqual([{ created_by: owner }]);
  });

  it('waits for every row to be prepared and every held row to be decided', async () => {
    await expect_(150); await stage(1, 100);
    expect(await refused(() => queue())).toBe('This import is still being prepared.');
    expect(await refused(() => as(owner, 'select public.apply_import_run($1,$2)', [org, run]))).toContain('staging is incomplete');
    await as(owner, 'select public.stage_import_rows($1,$2,$3)', [org, run, JSON.stringify([...Array.from({ length: 49 }, (_, i) => row(101 + i)), { ...row(150), hold: true }])]);
    expect(await refused(() => queue())).toBe('Decide every row marked Needs review before importing.');
    await as(owner, 'select public.skip_undecided_import_rows($1,$2)', [org, run]);
    await queue();
    expect((await as<{ s: object }>(owner, 'select public.import_run_summary($1,$2) as s', [org, run]))[0].s).toEqual({ staged: 150, ready: 149, created: 149, updated: 0, review: 0, duplicates: 0, skipped: 1, unclassified: 149 });
  });

  it('can be stopped and started again without importing anything twice', async () => {
    await expect_(150); await stage(1, 150); await queue(); await advance();
    await as(owner, 'select public.stop_import_run($1,$2)', [org, run]);
    expect(await advance()).toBeNull();
    await queue(); await advance();
    expect(await state()).toMatchObject({ status: 'completed', rows_created: 150 });
    expect((await pg.query('select count(*)::int as n from public.contacts where organization_id=$1', [org])).rows[0].n).toBe(150);
  });

  it('stops, and says why, when the person who queued it may no longer import', async () => {
    await expect_(150); await stage(1, 150); await queue();
    await pg.query("update public.roles set capabilities = array_remove(capabilities, 'integration.manage') where id=$1", [role]);
    expect(await advance()).toEqual({ run_id: run, done: true });
    expect(await state()).toEqual({ status: 'pending', rows_created: 0, queued: false, queue_error: 'The person who started this import can no longer import here.' });
  });

  it('is closed to another business, and its worker to everybody signed in', async () => {
    await expect_(1); await stage(1, 1);
    expect(await refused(() => queue(stranger))).toBe('insufficient privilege');
    expect(await refused(() => as(owner, 'select public.advance_import_queue()'))).toContain('permission denied');
    expect((await as<{ s: { staged: number } }>(stranger, 'select public.import_run_summary($1,$2) as s', [org, run]))[0].s.staged).toBe(0);
  });

  it('still finds a contact by phone or email however each was written, using an index', async () => {
    await pg.query("insert into public.contacts (organization_id, name, phone, email, created_by) values ($1,'Known','(416) 555-0100','Known@Example.test',$2)", [org, owner]);
    await expect_(2);
    await as(owner, 'select public.stage_import_rows($1,$2,$3)', [org, run, JSON.stringify([row(1, { phone: '+14165550100' }), row(2, { phone: null, email: 'known@example.test' })])]);
    expect((await pg.query('select status, match_reason from public.import_staging_rows where run_id=$1 order by source_record_key', [run])).rows).toEqual([{ status: 'review', match_reason: 'phone' }, { status: 'ready', match_reason: 'email' }]);
    await pg.query('set local enable_seqscan = off');
    const plan = (await pg.query("explain select id from public.contacts where organization_id=$1 and phone is not null and app.normalize_phone(phone)='+14165550100'", [org])).rows.map((r) => r['QUERY PLAN']).join('\n');
    expect(plan).toContain('contacts_org_phone_match');
  });
});
