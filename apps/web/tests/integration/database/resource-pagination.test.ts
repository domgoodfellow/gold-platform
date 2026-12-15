import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  getResource,
  getSource,
  listParentNames,
  listResourcePage,
  listResourceTypeCounts,
  listSourceSummaries,
  type ResourcePageInput,
} from '@/lib/domain/integrations/resources';
import { addMember } from '@/lib/domain/tenancy/members';
import { createRole } from '@/lib/domain/tenancy/roles';
import { foundBusiness } from '@/tests/support/founding';

/**
 * Library → Sources and a connection's Resources, read a page at a time against real Postgres.
 * One unpaged read was bounded by the API's row limit (1,000 locally), so past it rows vanished and
 * a source beyond it could not be opened. What is proven here: every resource is reachable on
 * exactly one page, the totals and per-type counts cover the whole inventory, the order is fixed
 * even where names and times repeat, a page past the end lands on the last page, and one business
 * reaches nothing of another's — by page, by count or by id.
 */

const SUPABASE_URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const ANON_KEY = process.env.SUPABASE_ANON_KEY ?? '';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
const CONNECTION = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const SUFFIX = randomUUID().slice(0, 6);

type Person = { db: SupabaseClient; email: string; userId: string };
type Tenant = Person & { organizationId: string };

let pg: Client;
let alice: Tenant; // 1,153 resources: 1,100 on one connection, 50 on another, 3 uploads
let reader: Person; // a member of Alice's business whose role holds no integration permission
let bob: Tenant; // another business, with no resources
let carol: Tenant; // connections holding exactly 1, 25 and 26 resources, and names with pattern characters
let stranger: Person; // signed in, a member of nothing
let anonymous: SupabaseClient;
let big: string; // Alice's 1,100-resource connection
let small: string; // Alice's 50-resource connection, labelled like the first
const sized: Record<1 | 25 | 26, string> = { 1: '', 25: '', 26: '' };
let special: string;

async function person(label: string): Promise<Person> {
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const email = `${label}-${randomUUID().slice(0, 8)}@example.test`;
  const password = `pw-${randomUUID()}`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  const db = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const signIn = await db.auth.signInWithPassword({ email, password });
  if (signIn.error) throw signIn.error;
  return { db, email, userId: created.data.user.id };
}

async function tenant(label: string): Promise<Tenant> {
  const owner = await person(label);
  const organizationId = await foundBusiness({ ownerEmail: owner.email, name: `${label} ${SUFFIX}`, currency: 'EUR' });
  return { ...owner, organizationId };
}

/** A Google connection written directly, as discovery's machine role would leave it. */
async function connection(owner: Tenant, label: string, status = 'active'): Promise<string> {
  const { rows } = await pg.query<{ id: string }>(
    `insert into public.integration_connections (organization_id, connector_key, account_label, status, scopes, connected_by)
     values ($1, 'google_workspace', $2, $3, '{}', $4) returning id`,
    [owner.organizationId, label, status, owner.userId],
  );
  return rows[0]!.id;
}

/**
 * `count` resources on a connection. Every ten share one discovery time and every seventh shares a
 * name, so the order has to fall back to the id to stay fixed.
 */
async function discover(organizationId: string, connectionId: string, count: number, prefix: string, startDaysAgo: number) {
  await pg.query(
    `insert into public.integration_resources (organization_id, connection_id, resource_type, display_name, external_id, status, created_at, metadata)
     select $1::uuid, $2::uuid,
            case when i % 10 = 0 then 'google_calendar' when i % 3 = 0 then 'google_sheet' else 'google_drive_folder' end,
            case when i % 7 = 0 then 'Shared name' else $3::text || ' ' || lpad(i::text, 4, '0') end,
            $3::text || '-' || i,
            case when i % 50 = 0 then 'disabled' else 'active' end,
            now() - make_interval(days => $4::int) - make_interval(mins => (i / 10)),
            case when i > 1 then jsonb_build_object('parent_id', $3::text || '-1') else '{}'::jsonb end
       from generate_series(1, $5::int) as i`,
    [organizationId, connectionId, prefix, startDaysAgo, count],
  );
}

/** Every page of a read, in order, until the last. */
async function everyPage(db: SupabaseClient, input: Omit<ResourcePageInput, 'page'>) {
  const first = await listResourcePage(db, { ...input, page: 1 });
  const pages = [first];
  for (let page = 2; page <= first.pageCount; page += 1) pages.push(await listResourcePage(db, { ...input, page }));
  return pages;
}

const ids = (rows: readonly { id: string }[]) => rows.map((row) => row.id);

beforeAll(async () => {
  if (!ANON_KEY || !SERVICE_ROLE_KEY) throw new Error('SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY must be set.');
  pg = new Client({ connectionString: CONNECTION });
  await pg.connect();

  [alice, bob, carol, stranger] = await Promise.all([tenant('pages-alice'), tenant('pages-bob'), tenant('pages-carol'), person('pages-stranger')]);
  anonymous = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

  // A member whose role grants nothing about integrations: may read, as row-level security allows every member.
  reader = await person('pages-reader');
  const roleId = await createRole(alice.db, { organizationId: alice.organizationId, name: `Reader ${SUFFIX}`, capabilities: ['customer.read'] });
  await addMember(alice.db, { organizationId: alice.organizationId, email: reader.email, displayName: 'Reader', roleId });

  big = await connection(alice, 'planning@example.test', 'disconnected');
  small = await connection(alice, 'planning@example.test');
  await discover(alice.organizationId, big, 1100, 'Older item', 60);
  await discover(alice.organizationId, small, 50, 'Newer item', 10);
  await pg.query(
    `insert into public.integration_resources (organization_id, connection_id, resource_type, display_name, status, storage_path, created_at)
     select $1::uuid, null, 'file_upload', 'customers-export.csv', 'active', $1::text || '/imports/' || gen_random_uuid() || '/file.csv', now() - interval '1 day'
       from generate_series(1, 3)`,
    [alice.organizationId],
  );

  for (const size of [1, 25, 26] as const) {
    sized[size] = await connection(carol, `size-${size}@example.test`);
    await discover(carol.organizationId, sized[size], size, `Size ${size}`, 5);
  }
  special = await connection(carol, 'special@example.test');
  await pg.query(
    `insert into public.integration_resources (organization_id, connection_id, resource_type, display_name, external_id)
     values ($1, $2, 'google_sheet', '100% done', 'p1'), ($1, $2, 'google_sheet', '100 percent', 'p2'),
            ($1, $2, 'google_sheet', 'plan_v2', 'u1'), ($1, $2, 'google_sheet', 'planav2', 'u2'), ($1, $2, 'google_sheet', 'back\\slash', 'b1')`,
    [carol.organizationId, special],
  );
}, 120_000);

afterAll(async () => {
  await pg?.end();
});

describe('Library → Sources at 1,153 resources', () => {
  it('reaches every resource exactly once across 47 pages of 25, the last holding 3', async () => {
    const pages = await everyPage(alice.db, { organizationId: alice.organizationId, order: 'newest' });
    expect(pages).toHaveLength(47);
    expect(pages.every((page) => page.total === 1153 && page.pageCount === 47 && page.pageSize === 25)).toBe(true);
    expect(pages.slice(0, 46).every((page) => page.rows.length === 25)).toBe(true);
    expect(pages[46]!.rows).toHaveLength(3);
    const seen = pages.flatMap((page) => ids(page.rows));
    expect(seen).toHaveLength(1153);
    expect(new Set(seen).size).toBe(1153);
    const { rows } = await pg.query<{ id: string }>('select id from public.integration_resources where organization_id = $1', [alice.organizationId]);
    expect(new Set(seen)).toEqual(new Set(rows.map((row) => row.id)));
  });

  it('orders newest first, then by name, then by id, so repeated times and names keep one place', async () => {
    const seen = (await everyPage(alice.db, { organizationId: alice.organizationId, order: 'newest' })).flatMap((page) => page.rows);
    for (let index = 1; index < seen.length; index += 1) {
      const [a, b] = [seen[index - 1]!, seen[index]!];
      const time = Date.parse(b.createdAt) - Date.parse(a.createdAt);
      expect(time <= 0).toBe(true);
      if (time === 0 && a.displayName === b.displayName) expect(a.id < b.id).toBe(true);
    }
    // A second walk returns the same sequence.
    const again = (await everyPage(alice.db, { organizationId: alice.organizationId, order: 'newest' })).flatMap((page) => page.rows);
    expect(ids(again)).toEqual(ids(seen));
  });

  it('opens a resource directly by id, including the ones a 1,000-row read never returned', async () => {
    const last = await listResourcePage(alice.db, { organizationId: alice.organizationId, page: 47, order: 'newest' });
    for (const row of last.rows) {
      const { id, connectionId, resourceType, displayName, externalId, status, createdAt } = row;
      expect(await getResource(alice.db, { organizationId: alice.organizationId, resourceId: row.id })).toMatchObject({ id, connectionId, resourceType, displayName, externalId, status, createdAt });
      expect(await getSource(alice.db, { organizationId: alice.organizationId, resourceId: row.id })).toEqual(row);
    }
    const beyond = await listResourcePage(alice.db, { organizationId: alice.organizationId, page: 41, pageSize: 25, order: 'newest' });
    expect((beyond.page - 1) * beyond.pageSize).toBeGreaterThanOrEqual(1000);
    for (const row of beyond.rows) expect((await getResource(alice.db, { organizationId: alice.organizationId, resourceId: row.id }))?.id).toBe(row.id);
  });

  it('reads an invalid page as the first and a page past the end as the last', async () => {
    for (const page of [0, -1, Number.NaN, 2.5, Number.POSITIVE_INFINITY]) {
      const result = await listResourcePage(alice.db, { organizationId: alice.organizationId, page });
      expect(result.page).toBe(1);
      expect(result.rows).toHaveLength(25);
    }
    const past = await listResourcePage(alice.db, { organizationId: alice.organizationId, page: 9999 });
    expect(past).toMatchObject({ page: 47, total: 1153, pageCount: 47 });
    expect(past.rows).toHaveLength(3);
  });

  it('keeps a page size within bounds', async () => {
    expect((await listResourcePage(alice.db, { organizationId: alice.organizationId, page: 1, pageSize: 0 })).pageSize).toBe(25);
    const large = await listResourcePage(alice.db, { organizationId: alice.organizationId, page: 1, pageSize: 5000 });
    expect(large.pageSize).toBe(100);
    expect(large.rows).toHaveLength(100);
  });

  it('gives a member without integration permissions the same reading, as row-level security allows', async () => {
    const page = await listResourcePage(reader.db, { organizationId: alice.organizationId, page: 47 });
    expect(page).toMatchObject({ total: 1153, page: 47 });
    expect(page.rows).toHaveLength(3);
  });

  it('names the resources import runs point at, wherever they sit in the inventory', async () => {
    const last = await listResourcePage(alice.db, { organizationId: alice.organizationId, page: 47 });
    const named = await listSourceSummaries(alice.db, { organizationId: alice.organizationId, resourceIds: [...ids(last.rows), 'not-an-id'] });
    expect(named.size).toBe(3);
    expect(await listSourceSummaries(bob.db, { organizationId: alice.organizationId, resourceIds: ids(last.rows) })).toEqual(new Map());
  });
});

describe('a connection with more than 1,000 resources', () => {
  it('pages all 1,100, available first, each by name', async () => {
    const pages = await everyPage(alice.db, { organizationId: alice.organizationId, connectionId: big, order: 'status' });
    expect(pages).toHaveLength(44);
    const seen = pages.flatMap((page) => page.rows);
    expect(new Set(ids(seen)).size).toBe(1100);
    expect(seen.every((row) => row.connectionId === big)).toBe(true);
    const firstDisabled = seen.findIndex((row) => row.status !== 'active');
    expect(seen.slice(firstDisabled).every((row) => row.status !== 'active')).toBe(true);
    expect(seen.length - firstDisabled).toBe(22); // every fiftieth of 1,100
  });

  it('counts each type over the whole connection, and how many match a search', async () => {
    const counts = await listResourceTypeCounts(alice.db, { organizationId: alice.organizationId, connectionId: big });
    expect(counts.reduce((sum, count) => sum + count.total, 0)).toBe(1100);
    expect(Object.fromEntries(counts.map((count) => [count.resourceType, count.total]))).toEqual({ google_calendar: 110, google_drive_folder: 660, google_sheet: 330 });
    expect(counts.every((count) => count.matching === count.total)).toBe(true);

    const searched = await listResourceTypeCounts(alice.db, { organizationId: alice.organizationId, connectionId: big, search: 'shared name' });
    const matching = searched.reduce((sum, count) => sum + count.matching, 0);
    expect(matching).toBe(Math.floor(1100 / 7));
    // The page read agrees with the counts it is shown beside.
    const page = await listResourcePage(alice.db, { organizationId: alice.organizationId, connectionId: big, search: 'shared name', page: 1 });
    expect(page.total).toBe(matching);
    const sheets = await listResourcePage(alice.db, { organizationId: alice.organizationId, connectionId: big, resourceTypes: ['google_sheet'], page: 1 });
    expect(sheets.total).toBe(330);
  });

  it('keeps two accounts with one label apart', async () => {
    expect((await listResourcePage(alice.db, { organizationId: alice.organizationId, connectionId: small, page: 1 })).total).toBe(50);
    const counts = await listResourceTypeCounts(alice.db, { organizationId: alice.organizationId, connectionId: small });
    expect(counts.reduce((sum, count) => sum + count.total, 0)).toBe(50);
  });

  it('names the folder a page\'s rows sit in, read for those rows alone', async () => {
    const page = await listResourcePage(alice.db, { organizationId: alice.organizationId, connectionId: big, page: 30, order: 'status' });
    expect(page.rows.length).toBe(25);
    expect(page.rows.every((row) => row.parentExternalId === 'Older item-1')).toBe(true);
    const names = await listParentNames(alice.db, { organizationId: alice.organizationId, rows: page.rows });
    expect([...names]).toEqual([[`${big}:Older item-1`, 'Older item 0001']]);
    // The other account's folder with the same provider id is never read as this one's.
    expect(await listParentNames(alice.db, { organizationId: alice.organizationId, rows: [{ connectionId: small, parentExternalId: 'Older item-1' }] })).toEqual(new Map());
  });
});

describe('small collections', () => {
  it('reads 1, 25 and 26 resources as one, one and two pages', async () => {
    const one = await listResourcePage(carol.db, { organizationId: carol.organizationId, connectionId: sized[1], page: 1 });
    expect(one).toMatchObject({ total: 1, pageCount: 1, page: 1 });
    expect(one.rows).toHaveLength(1);

    const full = await listResourcePage(carol.db, { organizationId: carol.organizationId, connectionId: sized[25], page: 1 });
    expect(full).toMatchObject({ total: 25, pageCount: 1 });
    expect(full.rows).toHaveLength(25);
    expect((await listResourcePage(carol.db, { organizationId: carol.organizationId, connectionId: sized[25], page: 2 })).page).toBe(1);

    const over = await everyPage(carol.db, { organizationId: carol.organizationId, connectionId: sized[26] });
    expect(over.map((page) => page.rows.length)).toEqual([25, 1]);
    expect(new Set(over.flatMap((page) => ids(page.rows))).size).toBe(26);
  });

  it('reads no resources as one empty page, on any page asked for', async () => {
    for (const page of [1, 2, 50]) {
      expect(await listResourcePage(bob.db, { organizationId: bob.organizationId, page })).toEqual({ rows: [], total: 0, page: 1, pageSize: 25, pageCount: 1 });
    }
    expect(await listResourcePage(carol.db, { organizationId: carol.organizationId, resourceTypes: [], page: 1 })).toMatchObject({ rows: [], total: 0 });
  });

  it('searches a name as written: %, _ and \\ are not patterns', async () => {
    const names = async (search: string) =>
      (await listResourcePage(carol.db, { organizationId: carol.organizationId, connectionId: special, search, page: 1 })).rows.map((row) => row.displayName).sort();
    expect(await names('100%')).toEqual(['100% done']);
    expect(await names('plan_')).toEqual(['plan_v2']);
    expect(await names('back\\')).toEqual(['back\\slash']);
    expect(await names('PLAN')).toEqual(['plan_v2', 'planav2']);
    const counts = await listResourceTypeCounts(carol.db, { organizationId: carol.organizationId, connectionId: special, search: 'plan_' });
    expect(counts).toEqual([{ resourceType: 'google_sheet', total: 5, matching: 1 }]);
  });
});

describe('another business, a stranger and no session', () => {
  it('reaches nothing of Alice\'s by page, by count or by id', async () => {
    const someone = (await listResourcePage(alice.db, { organizationId: alice.organizationId, page: 47 })).rows[0]!;
    for (const db of [bob.db, stranger.db]) {
      expect(await listResourcePage(db, { organizationId: alice.organizationId, page: 1 })).toMatchObject({ rows: [], total: 0 });
      expect(await listResourcePage(db, { organizationId: alice.organizationId, connectionId: big, page: 1 })).toMatchObject({ rows: [], total: 0 });
      expect(await getResource(db, { organizationId: alice.organizationId, resourceId: someone.id })).toBeNull();
      expect(await listResourceTypeCounts(db, { organizationId: alice.organizationId, connectionId: big })).toEqual([]);
    }
    // Asking about Alice's resource under Bob's own business finds nothing either.
    expect(await getResource(bob.db, { organizationId: bob.organizationId, resourceId: someone.id })).toBeNull();
  });

  it('refuses every read to a request with no session', async () => {
    await expect(listResourcePage(anonymous, { organizationId: alice.organizationId, page: 1 })).rejects.toThrow();
    await expect(getResource(anonymous, { organizationId: alice.organizationId, resourceId: randomUUID() })).rejects.toThrow();
    const { error } = await anonymous.rpc('integration_resource_type_counts', { p_organization_id: alice.organizationId, p_connection_id: big });
    expect(error).not.toBeNull();
  });

  it('reads an id that is malformed or does not exist as not found, never as an error', async () => {
    expect(await getResource(alice.db, { organizationId: alice.organizationId, resourceId: 'not-a-uuid' })).toBeNull();
    expect(await getResource(alice.db, { organizationId: alice.organizationId, resourceId: randomUUID() })).toBeNull();
  });
});
