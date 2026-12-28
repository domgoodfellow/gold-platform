import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CAPABILITIES } from '@/lib/domain/tenancy/capabilities';

/** Many contacts classified at once (`classify_contacts`), and the source's lead status on an import. One transaction, rolled back. */
const pg = new Client({ connectionString: process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
const owner = randomUUID(), reader = randomUUID(), stranger = randomUUID();
let org: string, other: string, a: string, b: string, theirs: string;

async function as<T>(who: string, sql: string, params: unknown[] = []): Promise<T[]> {
  await pg.query('set local role authenticated');
  await pg.query("select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)", [JSON.stringify({ sub: who, role: 'authenticated' }), who]);
  const { rows } = await pg.query(sql, params);
  await pg.query('reset role');
  return rows as T[];
}
async function refused(run: () => Promise<unknown>): Promise<string> {
  await pg.query('savepoint attempt');
  try { await run(); } catch (error) { await pg.query('rollback to savepoint attempt'); return (error as { code: string }).code; }
  throw new Error('That was allowed.');
}
const classify = async (who: string, ids: string[], lifecycle: string | null, temperature: string | null = null) =>
  (await as<{ n: number }>(who, 'select public.classify_contacts($1,$2,$3,$4) as n', [org, ids, lifecycle, temperature]))[0].n;
const read = async (id: string) => (await pg.query('select lifecycle, lead_temperature from public.contacts where id=$1', [id])).rows[0];

describe('classifying contacts together', () => {
  beforeEach(async () => { await pg.query('savepoint test'); });
  afterEach(async () => { await pg.query('rollback to savepoint test'); });
  beforeAll(async () => {
    await pg.connect();
    await pg.query('begin');
    for (const id of [owner, reader, stranger]) await pg.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id}@example.test`]);
    const member = async (organization: string, who: string, name: string, capabilities: readonly string[]) => {
      const role = await pg.query('insert into public.roles (organization_id, name, capabilities, created_by) values ($1,$2,$3,$4) returning id', [organization, name, capabilities, who]);
      await pg.query('insert into public.memberships (organization_id, user_id, role_id, display_name, created_by) values ($1,$2,$3,$4,$2)', [organization, who, role.rows[0].id, name]);
    };
    const found = async (who: string) => {
      const id = randomUUID();
      await pg.query("insert into public.organizations (id, name, slug, currency, timezone, created_by) values ($1,'Business',$2,'CAD','America/Toronto',$3)", [id, `o-${id.slice(0, 8)}`, who]);
      await member(id, who, 'Admin', CAPABILITIES);
      return id;
    };
    org = await found(owner); other = await found(stranger);
    await member(org, reader, 'Reader', ['customer.read']);
    const contact = async (organization: string, name: string) => (await pg.query('insert into public.contacts (organization_id, name, lifecycle, created_by) values ($1,$2,null,$3) returning id', [organization, name, owner])).rows[0].id as string;
    a = await contact(org, 'A'); b = await contact(org, 'B'); theirs = await contact(other, 'Theirs');
  });
  afterAll(async () => { await pg.query('rollback'); await pg.end(); });

  it('changes the ones that differ, keeps what was not asked for, and records each', async () => {
    expect(await classify(owner, [a], null, 'warm')).toBe(1);
    expect(await classify(owner, [a, b], 'lead')).toBe(2);
    expect(await read(a)).toEqual({ lifecycle: 'lead', lead_temperature: 'warm' });
    expect(await classify(owner, [a, b], 'lead')).toBe(0);
    const events = await pg.query("select payload from public.events where entity_id=$1 and action='customer.classification_changed' and payload->>'to_lifecycle'='lead'", [b]);
    expect(events.rows).toEqual([{ payload: { from_lifecycle: null, to_lifecycle: 'lead', from_temperature: 'unrated', to_temperature: 'unrated' } }]);
  });

  it('leaves archived contacts and another business’s contacts alone', async () => {
    await pg.query('update public.contacts set archived_at=now(), archived_by=$2 where id=$1', [b, owner]);
    expect(await classify(owner, [a, b, theirs], 'lead')).toBe(1);
    expect((await read(theirs)).lifecycle).toBeNull();
  });

  it('needs permission to change contacts, a value GildOps knows, and something to set', async () => {
    expect(await refused(() => classify(reader, [a], 'lead'))).toBe('42501');
    expect(await refused(() => classify(stranger, [a], 'lead'))).toBe('42501');
    expect(await refused(() => classify(owner, [a], 'friend'))).toBe('23514');
    expect(await refused(() => classify(owner, [a], null))).toBe('22023');
  });

  it('uses the source’s suggestion for a contact the import creates, and never for one already here', async () => {
    const run = (await pg.query("insert into public.import_runs (organization_id, connector_key, status, mapping_snapshot, initiated_by) values ($1,'csv','pending','{\"mapping\":[]}',$2) returning id", [org, owner])).rows[0].id;
    await pg.query("insert into public.external_record_links (organization_id, connector_key, external_record_id, gold_entity_type, gold_entity_id, run_id) values ($1,'csv','known','customer',$2,$3)", [org, a, run]);
    await classify(owner, [a], 'customer');
    const row = (key: string, name: string) => ({ source_record_key: key, raw: {}, validation_errors: [], normalized: { name, email: null, phone: null, custom: {}, default_lifecycle: 'lead', default_lead_temperature: 'warm' } });
    await as(owner, 'select public.stage_import_rows($1,$2,$3)', [org, run, JSON.stringify([row('known', 'A'), row('new', 'Newly imported')])]);
    await as(owner, 'select public.apply_import_run($1,$2)', [org, run]);
    expect(await read(a)).toEqual({ lifecycle: 'customer', lead_temperature: 'unrated' });
    expect((await pg.query("select lifecycle, lead_temperature from public.contacts where organization_id=$1 and name='Newly imported'", [org])).rows).toEqual([{ lifecycle: 'lead', lead_temperature: 'warm' }]);
  });
});
