import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/** `find_contacts`, the Agent's contact search. One transaction, rolled back. */
const pg = new Client({ connectionString: process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
const owner = randomUUID(), stranger = randomUUID(), org = randomUUID();
type Found = { name: string; matching: number };

async function find(filters: Record<string, unknown> = {}, who = owner): Promise<Found[]> {
  await pg.query('set local role authenticated');
  await pg.query("select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)", [JSON.stringify({ sub: who, role: 'authenticated' }), who]);
  const keys = Object.keys(filters);
  const { rows } = await pg.query(`select name, matching::int from public.find_contacts(p_organization_id => $1${keys.map((key, i) => `, p_${key} => $${i + 2}`).join('')})`, [org, ...keys.map((key) => filters[key])]);
  await pg.query('reset role');
  return rows;
}
const names = async (filters: Record<string, unknown>) => (await find(filters)).map((row) => row.name);

describe('find_contacts', () => {
  beforeAll(async () => {
    await pg.connect();
    await pg.query('begin');
    for (const id of [owner, stranger]) await pg.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id}@example.test`]);
    await pg.query("insert into public.organizations (id, name, slug, currency, timezone, created_by) values ($1,'Business',$2,'CAD','America/Toronto',$3)", [org, `o-${org.slice(0, 8)}`, owner]);
    const role = (await pg.query("insert into public.roles (organization_id, name, capabilities, created_by) values ($1,'Reader','{customer.read}',$2) returning id", [org, owner])).rows[0].id;
    await pg.query("insert into public.memberships (organization_id, user_id, role_id, display_name, created_by) values ($1,$2,$3,'Reader',$2)", [org, owner, role]);
    for (const key of ['industry', 'province', 'website']) await pg.query("insert into public.field_definitions (organization_id, entity_type, key, label, kind, created_by) values ($1,'customer',$2,$2,'text',$3)", [org, key, owner]);
    const add = (name: string, type: string, lifecycle: string | null, custom: object, phone: string | null = null, archived = false) =>
      pg.query('insert into public.contacts (organization_id, name, contact_type, lifecycle, custom, phone, created_by, archived_at, archived_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [org, name, type, lifecycle, JSON.stringify(custom), phone, owner, archived ? new Date() : null, archived ? owner : null]);
    await add('Ace Roofing', 'company', null, { industry: 'Roofing Contractors', province: 'ON', website: 'ace.example' }, '+14165550100');
    await add('Best Roofs', 'company', 'lead', { industry: 'Roofing Contractors', province: 'AB' });
    await add('Corner Cafe', 'company', 'customer', { industry: 'Restaurants', province: 'ON', website: '' });
    await add('Old Roofing', 'company', null, { industry: 'Roofing Contractors', province: 'ON' }, null, true);
    for (let n = 0; n < 40; n += 1) await add(`Person ${String(n).padStart(2, '0')}`, 'person', 'prospect', {});
  });
  afterAll(async () => { await pg.query('rollback'); await pg.end(); });

  it('means by each filter what the contact list means, and leaves archived contacts out', async () => {
    expect(await names({ industry: 'roof' })).toEqual(['Ace Roofing', 'Best Roofs']);
    expect(await names({ industry: 'roof', province: 'on' })).toEqual(['Ace Roofing']);
    expect(await names({ industry: 'roof', lifecycle: 'unclassified' })).toEqual(['Ace Roofing']);
    expect(await names({ contact_type: 'company', website: 'without' })).toEqual(['Best Roofs', 'Corner Cafe']);
    expect(await names({ search: '416555' })).toEqual(['Ace Roofing']);
    expect(await names({ needs_review: true })).toEqual(['Ace Roofing']);
  });
  it('shows a sample and says exactly how many match', async () => {
    const rows = await find({ lifecycle: 'prospect' });
    expect(rows).toHaveLength(25);
    expect(rows[0].matching).toBe(40);
  });
  it('refuses a value no filter has, and shows another business nothing', async () => {
    expect(await find({}, stranger)).toEqual([]);
    await pg.query('savepoint refused');
    await expect(find({ lifecycle: 'new' })).rejects.toMatchObject({ code: '22023' });
    await pg.query('rollback to savepoint refused');
  });
});
