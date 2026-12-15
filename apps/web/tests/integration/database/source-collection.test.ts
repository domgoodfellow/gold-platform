import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pageInput, readSourcesQuery } from '@/features/integrations/sources/sources-query';
import { listImportRunPage } from '@/lib/domain/integrations/import-runs';
import {
  getSource,
  listResourcePage,
  listSourceFacets,
  syncStatus,
  type ResourcePageInput,
  type SourceRecord,
} from '@/lib/domain/integrations/resources';
import { addMember } from '@/lib/domain/tenancy/members';
import { createRole } from '@/lib/domain/tenancy/roles';
import { foundBusiness } from '@/tests/support/founding';
import { stackValue } from '@/tests/support/test-stack';
import { kindGroupsByLabel, kindLabel } from '@/features/integrations/resources/resource-presentation';
import { kindKey } from '@/lib/domain/integrations/resource-kinds';

/**
 * Library → Sources as a working collection, against real Postgres: every resource read with its
 * account, that account's health and its synchronization through `integration_source_records`, then
 * searched, filtered and sorted in the database before it is paged. What is proven here: each
 * filter and sort over more than 1,000 resources on one connection, accounts with one label kept
 * apart, a disconnected account never reading as available, synchronization states including none,
 * dates as the business's own days, a stable order across pages, an independent import history,
 * and nothing of one business reachable from another, nor anything at all without signing in.
 */

// The run's declared disposable stack (tests/support/test-stack.ts); never a default address.
const SUPABASE_URL = stackValue('SUPABASE_URL');
const ANON_KEY = stackValue('SUPABASE_ANON_KEY');
const SERVICE_ROLE_KEY = stackValue('SUPABASE_SERVICE_ROLE_KEY');
const CONNECTION = stackValue('SUPABASE_DB_URL');
const SUFFIX = randomUUID().slice(0, 6);
const ZONE = 'America/Toronto';

type Person = { db: SupabaseClient; email: string; userId: string };
type Tenant = Person & { organizationId: string };

let pg: Client;
let owner: Tenant;
let reader: Person; // a member whose role holds no integration permission
let other: Tenant; // another business
let stranger: Person;
let anonymous: SupabaseClient;
let googleA: string; // 1,100 resources, connected
let googleB: string; // same label as A, disconnected
let microsoft: string; // needs attention
let watched: Record<'off' | 'pending' | 'running' | 'error' | 'idle', string>;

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

async function connection(organizationId: string, userId: string, connectorKey: string, label: string, status: string): Promise<string> {
  const { rows } = await pg.query<{ id: string }>(
    `insert into public.integration_connections (organization_id, connector_key, account_label, status, scopes, connected_by)
     values ($1, $2, $3, $4, '{}', $5) returning id`,
    [organizationId, connectorKey, label, status, userId],
  );
  return rows[0]!.id;
}

async function resource(organizationId: string, connectionId: string | null, type: string, name: string, createdAt: string, status = 'active'): Promise<string> {
  const { rows } = await pg.query<{ id: string }>(
    `insert into public.integration_resources (organization_id, connection_id, resource_type, display_name, external_id, status, created_at, storage_path)
     values ($1::uuid, $2::uuid, $3, $4, case when $2::uuid is null then null else gen_random_uuid()::text end, $5, $6::timestamptz,
             case when $2::uuid is null then $1::text || '/imports/' || gen_random_uuid() || '/file.csv' end)
     returning id`,
    [organizationId, connectionId, type, name, status, createdAt],
  );
  return rows[0]!.id;
}

async function sync(organizationId: string, resourceId: string, enabled: boolean, state: string, lastSuccessAt: string | null) {
  await pg.query(
    `insert into public.integration_resource_syncs (organization_id, resource_id, enabled, state, last_success_at) values ($1, $2, $3, $4, $5)`,
    [organizationId, resourceId, enabled, state, lastSuccessAt],
  );
}

const page = (db: SupabaseClient, input: Omit<ResourcePageInput, 'organizationId' | 'page'> & { page?: number }) =>
  listResourcePage(db, { organizationId: owner.organizationId, page: 1, ...input });

async function every(db: SupabaseClient, input: Omit<ResourcePageInput, 'organizationId' | 'page'>): Promise<SourceRecord[]> {
  const first = await page(db, input);
  const rows = [...first.rows];
  for (let next = 2; next <= first.pageCount; next += 1) rows.push(...(await page(db, { ...input, page: next })).rows);
  return rows;
}

beforeAll(async () => {
  if (!ANON_KEY || !SERVICE_ROLE_KEY) throw new Error('SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY must be set.');
  pg = new Client({ connectionString: CONNECTION });
  await pg.connect();

  const [ownerPerson, otherPerson] = await Promise.all([person('sources-owner'), person('sources-other')]);
  [stranger, reader] = await Promise.all([person('sources-stranger'), person('sources-reader')]);
  owner = { ...ownerPerson, organizationId: await foundBusiness({ ownerEmail: ownerPerson.email, name: `Sources ${SUFFIX}`, currency: 'CAD', timezone: ZONE }) };
  other = { ...otherPerson, organizationId: await foundBusiness({ ownerEmail: otherPerson.email, name: `Other ${SUFFIX}`, currency: 'CAD' }) };
  anonymous = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const roleId = await createRole(owner.db, { organizationId: owner.organizationId, name: `Reader ${SUFFIX}`, capabilities: ['customer.read'] });
  await addMember(owner.db, { organizationId: owner.organizationId, email: reader.email, displayName: 'Reader', roleId });

  const org = owner.organizationId;
  googleA = await connection(org, owner.userId, 'google_workspace', 'owner@example.test', 'active');
  googleB = await connection(org, owner.userId, 'google_workspace', 'owner@example.test', 'disconnected');
  microsoft = await connection(org, owner.userId, 'microsoft_365', 'owner@example.test', 'needs_attention');

  // 1,100 on Google A, oldest first in time: every tenth shares a time, every seventh a name.
  await pg.query(
    `insert into public.integration_resources (organization_id, connection_id, resource_type, display_name, external_id, status, created_at)
     select $1::uuid, $2::uuid,
            case when i % 10 = 0 then 'google_calendar' when i % 3 = 0 then 'google_sheet' else 'google_drive_folder' end,
            case when i % 7 = 0 then 'Shared name' else 'Item ' || lpad(i::text, 4, '0') end,
            'a-' || i,
            case when i % 50 = 0 then 'disabled' when i % 97 = 0 then 'needs_attention' else 'active' end,
            timestamptz '2026-09-01T12:00:00Z' + make_interval(mins => (i / 10))
       from generate_series(1, 1100) as i`,
    [org, googleA],
  );
  await resource(org, googleB, 'google_sheet', 'December prospects', '2026-12-01T12:00:00Z');
  await resource(org, googleB, 'google_calendar', 'Team calendar', '2026-12-01T12:00:00Z');
  await resource(org, microsoft, 'microsoft_workbook', 'Stock', '2026-12-02T12:00:00Z');
  // Either side of Toronto's midnight between Nov 30 and Dec 1 (05:00 UTC).
  await resource(org, null, 'file_upload', 'late-november.csv', '2026-12-01T04:59:00Z');
  await resource(org, null, 'file_upload', 'early-december.csv', '2026-12-01T05:00:00Z');

  watched = {
    off: await resource(org, googleA, 'google_sheet', 'Watched off', '2026-11-20T12:00:00Z'),
    pending: await resource(org, googleA, 'google_sheet', 'Watched pending', '2026-11-20T12:00:00Z'),
    running: await resource(org, googleA, 'google_sheet', 'Watched running', '2026-11-20T12:00:00Z'),
    error: await resource(org, googleA, 'google_sheet', 'Watched failing', '2026-11-20T12:00:00Z'),
    idle: await resource(org, googleA, 'google_sheet', 'Watched fine', '2026-11-20T12:00:00Z'),
  };
  await sync(org, watched.off, false, 'idle', '2026-11-25T12:00:00Z');
  await sync(org, watched.pending, true, 'pending', null);
  await sync(org, watched.running, true, 'running', '2026-12-10T12:00:00Z');
  await sync(org, watched.error, true, 'error', '2026-12-05T12:00:00Z');
  await sync(org, watched.idle, true, 'idle', '2026-12-14T12:00:00Z');

  await pg.query(
    `insert into public.import_runs (organization_id, connector_key, mapping_snapshot, status, initiated_by, started_at, rows_skipped, rows_failed)
     select $1::uuid, 'google_workspace', '{"target_entity":"customer"}'::jsonb,
            case when i % 5 = 0 then 'completed_with_errors' else 'completed' end, $2::uuid,
            timestamptz '2026-12-01T12:00:00Z' + make_interval(hours => i / 2), i % 3, i % 2
       from generate_series(1, 23) as i`,
    [org, owner.userId],
  );
}, 120_000);

afterAll(async () => {
  await pg?.end();
});

describe('the collection over more than 1,000 resources on one connection', () => {
  it('counts every resource and finds names past where a 1,000-row read stopped', async () => {
    const all = await page(owner.db, {});
    expect(all.total).toBe(1100 + 3 + 2 + 5);
    // Item 0001 is the oldest of all: an unpaged newest-first read never reached it.
    const found = await page(owner.db, { search: 'Item 0001' });
    expect(found.rows.map((row) => row.displayName)).toEqual(['Item 0001']);
    const facets = await listSourceFacets(owner.db, owner.organizationId);
    expect(facets.filter((facet) => facet.connectionId === googleA).reduce((sum, facet) => sum + facet.total, 0)).toBe(1105);
    expect(facets.find((facet) => facet.connectionId === null)).toEqual({ connectionId: null, resourceType: 'file_upload', kindKey: 'file_upload.csv', total: 2 });
  });

  it('narrows by provider, then one of two accounts with the same label, then an application', async () => {
    const context = { accounts: [{ id: googleA, connectorKey: 'google_workspace' }, { id: googleB, connectorKey: 'google_workspace' }, { id: microsoft, connectorKey: 'microsoft_365' }], facets: await listSourceFacets(owner.db, owner.organizationId) };
    const read = (params: Record<string, string>) => listResourcePage(owner.db, pageInput(owner.organizationId, readSourcesQuery(params, context), context, ZONE));
    expect((await read({ provider: 'google_workspace' })).total).toBe(1107);
    expect((await read({ provider: 'microsoft_365' })).total).toBe(1);
    expect((await read({ provider: 'google_workspace', account: googleB })).total).toBe(2);
    const sheets = await read({ provider: 'google_workspace', account: googleB, app: 'google_workspace.sheets' });
    expect(sheets.rows.map((row) => row.displayName)).toEqual(['December prospects']);
    expect((await read({ provider: 'google_workspace', account: googleA, app: 'google_workspace.sheets' })).total).toBe(Math.floor(1100 / 3) - Math.floor(1100 / 30) + 5);
    expect((await read({ origin: 'uploaded' })).total).toBe(2);
    expect((await read({ origin: 'connected' })).total).toBe(1108);
  });

  it('never reads a resource of a disconnected or failing account as available, and keeps the resource’s own state apart', async () => {
    const disconnected = await page(owner.db, { connectionId: googleB });
    expect(disconnected.rows.every((row) => row.availability === 'account_disconnected' && row.status === 'active' && row.connectionStatus === 'disconnected')).toBe(true);
    const failing = await page(owner.db, { connectionId: microsoft });
    expect(failing.rows[0]).toMatchObject({ availability: 'connection_unavailable', connectionStatus: 'needs_attention', accountLabel: 'owner@example.test' });
    expect((await page(owner.db, { availability: 'not_found' })).total).toBe(22);
    expect((await page(owner.db, { availability: 'needs_attention' })).total).toBe(11);
    expect((await page(owner.db, { availability: 'available', origin: 'uploaded' })).total).toBe(2);
    expect((await page(owner.db, { connectionStatus: 'disconnected' })).total).toBe(2);
  });

  it('tells synchronization states apart, with no record read as off', async () => {
    const status = async (sync: ResourcePageInput['sync']) => (await every(owner.db, { sync })).map((row) => row.displayName).sort();
    expect(await status('failed')).toEqual(['Watched failing']);
    expect(await status('waiting')).toEqual(['Watched pending']);
    expect(await status('synchronizing')).toEqual(['Watched running']);
    expect(await status('enabled')).toEqual(['Watched fine']);
    const off = await page(owner.db, { sync: 'off', search: 'Watched' });
    expect(off.rows.map((row) => row.displayName)).toEqual(['Watched off']);
    expect((await page(owner.db, { sync: 'off' })).total).toBe(1100 + 2 + 1 + 1);
    expect((await page(owner.db, { sync: 'not_applicable' })).total).toBe(2);
    // Never synchronized: every syncable resource with no success on record, waiting ones included, switched-off ones with a past success not.
    const neverWatched = await page(owner.db, { sync: 'never', search: 'Watched' });
    expect(neverWatched.rows.map((row) => row.displayName)).toEqual(['Watched pending']);
    expect((await page(owner.db, { sync: 'never' })).total).toBe(1100 + 2 + 1 + 1);
    const never = (await page(owner.db, { search: 'December prospects' })).rows[0]!;
    expect(never.sync).toBeNull();
    expect(syncStatus(never)).toBe('off');
  });

  it('reads date ranges as the business’s own days', async () => {
    const context = { accounts: [], facets: [] };
    const read = (params: Record<string, string>) => listResourcePage(owner.db, pageInput(owner.organizationId, readSourcesQuery(params, context), context, ZONE));
    expect((await read({ seenFrom: '2026-11-30', seenTo: '2026-11-30' })).rows.map((row) => row.displayName)).toEqual(['late-november.csv']);
    expect((await read({ seenFrom: '2026-12-01', seenTo: '2026-12-01' })).rows.map((row) => row.displayName).sort()).toEqual(['December prospects', 'Team calendar', 'early-december.csv']);
    // 12:00 UTC on Dec 14 is 07:00 in Toronto: the 14th.
    expect((await read({ syncedFrom: '2026-12-14', syncedTo: '2026-12-14' })).rows.map((row) => row.displayName)).toEqual(['Watched fine']);
    expect((await read({ syncedFrom: '2026-12-01' })).total).toBe(3);
  });

  it('keeps one order across page boundaries for every sort, never-synchronized last both ways', async () => {
    for (const order of ['newest', 'oldest', 'name', 'name_desc', 'availability', 'type'] as const) {
      const walk = await every(owner.db, { order });
      expect(walk).toHaveLength(1110);
      expect(new Set(walk.map((row) => row.id)).size).toBe(1110);
      expect((await every(owner.db, { order })).map((row) => row.id)).toEqual(walk.map((row) => row.id));
    }
    for (const order of ['synced', 'synced_oldest'] as const) {
      const walk = await every(owner.db, { order });
      const synced = walk.filter((row) => row.sync?.lastSuccessAt).map((row) => row.displayName);
      expect(walk.slice(0, 4).map((row) => row.displayName)).toEqual(synced);
      expect(synced).toEqual(order === 'synced' ? ['Watched fine', 'Watched running', 'Watched failing', 'Watched off'] : ['Watched off', 'Watched failing', 'Watched running', 'Watched fine']);
      expect(new Set(walk.map((row) => row.id)).size).toBe(1110);
    }
    const ranked = await every(owner.db, { order: 'availability' });
    const ranks = ranked.map((row) => ['needs_attention', 'connection_unavailable', 'account_disconnected', 'available', 'not_found'].indexOf(row.availability));
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });

  it('reports a page past the end without reading it, for the page to send the reader there', async () => {
    expect(await page(owner.db, { page: 400, pastEnd: 'report' })).toEqual({ rows: [], total: 1110, page: 45, pageSize: 25, pageCount: 45 });
    expect((await page(owner.db, { page: 400 })).rows).toHaveLength(10);
    expect(await page(owner.db, { search: 'nothing like this', page: 3, pastEnd: 'report' })).toMatchObject({ rows: [], total: 0, page: 1 });
  });
});

describe('import history', () => {
  it('pages on its own, newest first, with a page past the end reported', async () => {
    const first = await listImportRunPage(owner.db, { organizationId: owner.organizationId, page: 1 });
    expect(first).toMatchObject({ total: 23, pageCount: 3, pageSize: 10 });
    const last = await listImportRunPage(owner.db, { organizationId: owner.organizationId, page: 3 });
    expect(last.rows).toHaveLength(3);
    const all = [...first.rows, ...(await listImportRunPage(owner.db, { organizationId: owner.organizationId, page: 2 })).rows, ...last.rows];
    expect(new Set(all.map((run) => run.id)).size).toBe(23);
    expect(all.map((run) => run.startedAt)).toEqual([...all.map((run) => run.startedAt)].sort().reverse());
    expect(all.some((run) => run.rowsSkipped > 0 && run.rowsFailed > 0)).toBe(true);
    expect(await listImportRunPage(owner.db, { organizationId: owner.organizationId, page: 9 })).toMatchObject({ rows: [], page: 3, total: 23 });
  });
});

describe('who may read the collection', () => {
  it('lets a member with no integration permission read it, as row-level security already did', async () => {
    expect((await listResourcePage(reader.db, { organizationId: owner.organizationId, page: 1 })).total).toBe(1110);
    expect(await getSource(reader.db, { organizationId: owner.organizationId, resourceId: watched.error })).toMatchObject({ displayName: 'Watched failing', sync: { enabled: true, state: 'error' } });
  });

  it('gives another business, and a signed-in stranger, nothing of it — by page, count, facet or id', async () => {
    for (const db of [other.db, stranger.db]) {
      expect(await listResourcePage(db, { organizationId: owner.organizationId, page: 1 })).toEqual({ rows: [], total: 0, page: 1, pageSize: 25, pageCount: 1 });
      expect(await listSourceFacets(db, owner.organizationId)).toEqual([]);
      expect(await getSource(db, { organizationId: owner.organizationId, resourceId: watched.idle })).toBeNull();
      expect((await listImportRunPage(db, { organizationId: owner.organizationId, page: 1 })).total).toBe(0);
    }
    // Asking under its own organization for this business's id finds nothing either.
    expect(await getSource(other.db, { organizationId: other.organizationId, resourceId: watched.idle })).toBeNull();
  });

  it('refuses the view and the facets to anyone not signed in', async () => {
    const view = await anonymous.from('integration_source_records').select('id').limit(1);
    expect(view.error).not.toBeNull();
    const facets = await anonymous.rpc('integration_source_facets', { p_organization_id: owner.organizationId });
    expect(facets.error).not.toBeNull();
  });
});

describe('combined conditions and the type order, in a second business of the same owner', () => {
  let org: string;
  let ids: Record<string, string>;
  const names: Record<string, SourceRecord> = {};

  beforeAll(async () => {
    org = await foundBusiness({ ownerEmail: owner.email, name: `Combinations ${SUFFIX}`, currency: 'CAD', timezone: ZONE });
    const ok = await connection(org, owner.userId, 'google_workspace', 'ok@example.test', 'active');
    const gone = await connection(org, owner.userId, 'google_workspace', 'gone@example.test', 'disconnected');
    const fresh = await connection(org, owner.userId, 'microsoft_365', 'new@example.test', 'connecting');
    const at = '2026-12-03T12:00:00Z';
    ids = {
      // Active resource, disconnected account, with a successful synchronization on record.
      activeGone: await resource(org, gone, 'google_sheet', 'Active on a disconnected account', at),
      disabledGone: await resource(org, gone, 'google_sheet', 'Disabled on a disconnected account', at, 'disabled'),
      failedSync: await resource(org, ok, 'google_sheet', 'Failed synchronization', at),
      syncOff: await resource(org, ok, 'google_sheet', 'Synchronization switched off', at),
      neverSynced: await resource(org, ok, 'google_sheet', 'Never synchronized', at),
      resourceAttention: await resource(org, ok, 'google_drive_folder', 'Resource needing attention', at, 'needs_attention'),
      connecting: await resource(org, fresh, 'microsoft_workbook', 'On a connection still connecting', at),
      unknown: await resource(org, ok, 'zz_new_kind', 'A kind GildOps has no label for', at),
      calendar: await resource(org, ok, 'google_calendar', 'Rota', at),
      dns: await resource(org, ok, 'cloudflare_dns_record', 'www', at),
      csv: await resource(org, null, 'file_upload', 'list.csv', at),
      xlsx: await resource(org, null, 'file_upload', 'Stock.XLSX ', at),
      xls: await resource(org, null, 'file_upload', 'old.xls', at),
      txt: await resource(org, null, 'file_upload', 'notes.txt', at),
      pdf: await resource(org, null, 'file_upload', 'scan.pdf', at),
      bare: await resource(org, null, 'file_upload', 'README', at),
    };
    await sync(org, ids.activeGone, true, 'idle', '2026-12-10T12:00:00Z');
    await sync(org, ids.failedSync, true, 'error', '2026-12-05T12:00:00Z');
    await sync(org, ids.syncOff, false, 'idle', null);
    await sync(org, ids.connecting, true, 'idle', '2026-12-09T12:00:00Z');
    const all = await listResourcePage(owner.db, { organizationId: org, page: 1, pageSize: 100 });
    for (const row of all.rows) names[row.id] = row;
  }, 60_000);

  const row = (key: string) => names[ids[key]!]!;

  it('puts a connection problem first, keeps the resource’s own state and its synchronization apart, and never calls a problem available', () => {
    expect(row('activeGone')).toMatchObject({ availability: 'account_disconnected', status: 'active', connectionStatus: 'disconnected' });
    // A past success is history, not health.
    expect(row('activeGone').sync).toMatchObject({ enabled: true, state: 'idle', lastSuccessAt: expect.any(String) });
    expect(row('disabledGone')).toMatchObject({ availability: 'account_disconnected', status: 'disabled' });
    expect(row('failedSync')).toMatchObject({ availability: 'available', status: 'active' });
    expect(syncStatus(row('failedSync'))).toBe('failed');
    expect(row('syncOff').availability).toBe('available');
    expect(syncStatus(row('syncOff'))).toBe('off');
    expect(row('neverSynced')).toMatchObject({ availability: 'available', sync: null });
    expect(syncStatus(row('neverSynced'))).toBe('off');
    expect(row('resourceAttention')).toMatchObject({ availability: 'needs_attention', status: 'needs_attention', connectionStatus: 'active' });
    expect(row('connecting')).toMatchObject({ availability: 'connection_unavailable', connectionStatus: 'connecting' });
    expect(row('csv')).toMatchObject({ availability: 'available', connectionId: null, connectionStatus: null });
    expect(syncStatus(row('csv'))).toBe('not_applicable');
    const available = Object.values(names).filter((source) => source.availability === 'available');
    expect(available.every((source) => source.status === 'active' && (source.connectionId === null || source.connectionStatus === 'active'))).toBe(true);
  });

  it('derives the same kind in the database as in the application', () => {
    for (const source of Object.values(names)) expect(source.kindKey, source.displayName).toBe(kindKey(source.resourceType, source.displayName));
    expect(row('xlsx').kindKey).toBe('file_upload.xlsx');
    expect(row('bare').kindKey).toBe('file_upload.');
    expect(kindLabel(row('unknown').kindKey)).toBe('Zz new kind');
  });

  it('sorts by the labels a person reads, before paging, by name then id within a label, an unlisted kind last', async () => {
    const facets = await listSourceFacets(owner.db, org);
    const groups = kindGroupsByLabel(facets.map((facet) => facet.kindKey));
    const firstPage = await listResourcePage(owner.db, { organizationId: org, page: 1, pageSize: 3, order: 'type', kindGroups: groups });
    expect(firstPage.total).toBe(Object.keys(ids).length);
    const ordered = await (async () => {
      const rows: SourceRecord[] = [];
      for (let next = 1; next <= firstPage.pageCount; next += 1) rows.push(...(await listResourcePage(owner.db, { organizationId: org, page: next, pageSize: 3, order: 'type', kindGroups: groups })).rows);
      return rows;
    })();
    expect(new Set(ordered.map((source) => source.id)).size).toBe(Object.keys(ids).length);
    const labels = ordered.map((source) => kindLabel(source.kindKey));
    const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
    for (let index = 1; index < labels.length; index += 1) expect(collator.compare(labels[index - 1]!, labels[index]!), `${labels[index - 1]} before ${labels[index]}`).toBeLessThanOrEqual(0);
    // Two kinds with one label interleave by name: old.xls, then Stock.XLSX.
    const spreadsheets = ordered.filter((source) => kindLabel(source.kindKey) === 'Uploaded spreadsheet').map((source) => source.displayName);
    expect(spreadsheets).toEqual(['old.xls', 'Stock.XLSX ']);
    expect(ordered.filter((source) => kindLabel(source.kindKey) === 'Uploaded file').map((source) => source.displayName)).toEqual(['notes.txt', 'README', 'scan.pdf']);

    // A kind the groups do not list (one added since they were read) still appears, after every listed one.
    const withoutUnknown = groups.filter((group) => !group.includes('zz_new_kind'));
    const rest: SourceRecord[] = [];
    for (let next = 1; next <= firstPage.pageCount; next += 1) rest.push(...(await listResourcePage(owner.db, { organizationId: org, page: next, pageSize: 3, order: 'type', kindGroups: withoutUnknown })).rows);
    expect(rest).toHaveLength(Object.keys(ids).length);
    expect(rest.at(-1)!.id).toBe(ids.unknown);

    // Filters still apply first: uploads only, then a page past the end reported.
    const uploads = await listResourcePage(owner.db, { organizationId: org, page: 1, pageSize: 25, order: 'type', kindGroups: groups, origin: 'uploaded' });
    expect(uploads.rows.map((source) => kindLabel(source.kindKey))).toEqual(['Uploaded CSV', 'Uploaded file', 'Uploaded file', 'Uploaded file', 'Uploaded spreadsheet', 'Uploaded spreadsheet']);
    expect(await listResourcePage(owner.db, { organizationId: org, page: 9, pageSize: 3, order: 'type', kindGroups: groups, pastEnd: 'report' })).toEqual({ rows: [], total: Object.keys(ids).length, page: 6, pageSize: 3, pageCount: 6 });
  });

  it('pages the first business’s 1,110 resources by type with nothing repeated or lost', async () => {
    const groups = kindGroupsByLabel((await listSourceFacets(owner.db, owner.organizationId)).map((facet) => facet.kindKey));
    const sorted = await every(owner.db, { order: 'type', kindGroups: groups });
    expect(sorted).toHaveLength(1110);
    expect(new Set(sorted.map((source) => source.id)).size).toBe(1110);
    const labels = sorted.map((source) => kindLabel(source.kindKey));
    expect([...new Set(labels)]).toEqual(['Google Calendar', 'Google Drive folder', 'Google Sheets', 'Microsoft Excel', 'Uploaded CSV']);
  });

  it('keeps one row per resource, and grouped counts equal what the reader can page through', async () => {
    const { rows } = await pg.query<{ count: string }>('select count(*) from public.integration_resources where organization_id = $1', [org]);
    expect((await listResourcePage(owner.db, { organizationId: org, page: 1 })).total).toBe(Number(rows[0]!.count));
    const facets = await listSourceFacets(owner.db, org);
    for (const facet of facets) {
      const counted = await listResourcePage(owner.db, {
        organizationId: org, page: 1,
        ...(facet.connectionId ? { connectionId: facet.connectionId } : { origin: 'uploaded' as const }),
        resourceTypes: [facet.resourceType],
      });
      const sameType = facets.filter((other) => other.connectionId === facet.connectionId && other.resourceType === facet.resourceType).reduce((sum, other) => sum + other.total, 0);
      expect(counted.total, `${facet.connectionId ?? 'uploads'} ${facet.resourceType}`).toBe(sameType);
    }
    expect(facets.reduce((sum, facet) => sum + facet.total, 0)).toBe(Object.keys(ids).length);
    // Another business counts and pages nothing of it.
    expect(await listSourceFacets(other.db, org)).toEqual([]);
  });
});
