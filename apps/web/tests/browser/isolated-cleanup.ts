import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { restoreOperatingOrganization, type OperatingOrganizationRecord } from '../support/operating-organization';

/**
 * Removes exactly what one isolated browser run recorded in its `fixtures.json` — its businesses,
 * accounts and plans — and nothing else. Never disables triggers or foreign-key enforcement: rows
 * whose foreign key to a business does not cascade (a campaign, a portal offer) are found from the
 * catalogue and deleted children-first, scoped to the run's own businesses, inside one transaction.
 * Anything that cannot be removed lawfully (a published website revision is immutable by design)
 * fails the run with the reason instead of being forced, and a final check proves nothing the run
 * owned remains.
 */

/**
 * `supabaseUrl` names the stack the run used, so a later run on another stack leaves it alone.
 * `designation` is the operating-organization record a spec wrote before naming one of the run's
 * businesses (`designateOperatingOrganization`); it is put back before anything is removed.
 */
export type RunManifest = { organizationIds: string[]; userIds: string[]; planKeys?: string[]; supabaseUrl?: string; designation?: OperatingOrganizationRecord };
export const DESIGNATION_FILE = 'operating-organization.json';

function local(value: string) {
  if (!['localhost', '127.0.0.1'].includes(new URL(value).hostname)) throw new Error(`Isolated fixtures are local only, not ${value}.`);
}

/**
 * Tables holding this run's rows that keep its businesses from being deleted: reachable from
 * `organizations` through foreign keys that do not cascade, business-scoped, and non-empty for the
 * run. Ordered so each is emptied before any table it depends on; a cycle among them is refused.
 */
/**
 * Platform plan rows that still point at a price book item of the run's businesses keep those
 * businesses from being removed. That happens only when a run named one of them the operating
 * organization and no record survived to restore it. The designation is cleared if it is still one
 * of them. Plan items the sync created inside the business carry nothing but the plan's own prices
 * and add-on links, so only those Platform-plan rows (`plan_id` set) are unlinked — the state a stack
 * with no operating organization has. Items that moved in from another business may carry rows that
 * would leave with it (usage prices, for one); then this refuses, and nothing is removed.
 */
export async function releasePlatformCatalog(pg: Client, organizationIds: string[]): Promise<number> {
  const held = (await pg.query<{ id: string }>(`select i.id from public.price_book_items i
    where i.organization_id = any($1::uuid[]) and exists (select 1 from public.platform_plans p where p.price_book_item_id = i.id)`, [organizationIds])).rows.map(row => row.id);
  let released = (await pg.query('update public.platform_settings set operating_organization_id = null where operating_organization_id = any($1::uuid[])', [organizationIds])).rowCount ?? 0;
  if (!held.length) return released;
  const followers = (await pg.query<{ relation: string; item_column: string }>(`
    select c.conrelid::regclass::text as relation, quote_ident(child.attname) as item_column
      from pg_constraint c
      join lateral unnest(c.conkey, c.confkey) as k(child_number, parent_number) on true
      join pg_attribute child on child.attrelid = c.conrelid and child.attnum = k.child_number
      join pg_attribute parent on parent.attrelid = c.confrelid and parent.attnum = k.parent_number
     where c.contype = 'f' and c.confrelid = 'public.price_book_items'::regclass and parent.attname = 'id'
       and c.conrelid not in ('public.platform_plans'::regclass, 'public.price_book_item_prices'::regclass, 'public.price_book_item_addons'::regclass)`)).rows;
  for (const { relation, item_column } of followers) {
    const { rowCount } = await pg.query(`select 1 from ${relation} where ${item_column} = any($1::uuid[]) limit 1`, [held]);
    if (rowCount) {
      throw new Error(`Platform plan items moved into this run's business with ${relation} rows that would be removed with it, and no operating-organization record survived to move them back. Put them back by hand or rebuild the test environment (pnpm env:rebuild).`);
    }
  }
  await pg.query('set constraints all deferred');
  released += (await pg.query('update public.platform_plans set price_book_item_id = null where price_book_item_id = any($1::uuid[])', [held])).rowCount ?? 0;
  released += (await pg.query(`update public.price_book_item_addons set organization_id = null, item_id = null, addon_item_id = null
    where plan_id is not null and organization_id = any($1::uuid[])`, [organizationIds])).rowCount ?? 0;
  released += (await pg.query(`update public.price_book_item_prices set organization_id = null, item_id = null
    where plan_id is not null and organization_id = any($1::uuid[])`, [organizationIds])).rowCount ?? 0;
  released += (await pg.query(`update public.price_book_item_provider_prices pp set organization_id = null
    from public.price_book_item_prices p where p.id = pp.plan_price_id and p.plan_id is not null and pp.organization_id = any($1::uuid[])`, [organizationIds])).rowCount ?? 0;
  await pg.query('set constraints all immediate');
  return released;
}

async function blockingTables(pg: Client, organizationIds: string[]): Promise<string[]> {
  const { rows: allEdges } = await pg.query<{ child: string; parent: string; restricted: boolean; columns: string[] }>(`
    select c.conrelid::regclass::text as child, c.confrelid::regclass::text as parent,
           c.confdeltype in ('a', 'r') as restricted,
           array(select a.attname::text from unnest(c.conkey) k join pg_attribute a on a.attrelid=c.conrelid and a.attnum=k) as columns
    from pg_constraint c
    where c.contype = 'f' and c.conrelid <> c.confrelid`);
  const descendants = new Set<string>();
  const add = (parent: string) => {
    for (const edge of allEdges) if (edge.parent === parent && !descendants.has(edge.child)) { descendants.add(edge.child); add(edge.child); }
  };
  add('organizations');
  // A cascading business child may itself have a restrictive child (Contacts →
  // affiliations). Follow cascades to find those blockers; never disable their FKs.
  const edges = allEdges.filter(edge => edge.restricted);
  const reachable = new Set(edges.filter(edge => edge.parent === 'organizations' || descendants.has(edge.parent)).map(edge => edge.child));
  const { rows: scoped } = await pg.query<{ name: string }>(`
    select c.oid::regclass::text as name from pg_class c join pg_attribute a on a.attrelid = c.oid
    where a.attname = 'organization_id' and not a.attisdropped and c.relkind = 'r'`);
  const holding = new Set<string>();
  for (const { name } of scoped) {
    if (!reachable.has(name)) continue;
    const { rows } = await pg.query(`select 1 from ${name} where organization_id = any($1::uuid[]) limit 1`, [organizationIds]);
    if (rows.length) holding.add(name);
  }
  const ordered: string[] = [];
  // A nullable reference with no value in this run cannot block deletion. In particular,
  // catalog delivery and online-booking prices point in opposite directions by design.
  const activeEdges: typeof edges = [];
  for (const edge of edges) {
    if (!holding.has(edge.child)) continue;
    const columns = edge.columns.map(column => `"${column.replaceAll('"', '""')}" is not null`).join(' and ');
    const { rowCount } = await pg.query(`select 1 from ${edge.child} where organization_id=any($1::uuid[]) and ${columns} limit 1`, [organizationIds]);
    if (rowCount) activeEdges.push(edge);
  }
  const visiting = new Set<string>();
  const visit = (table: string) => {
    if (ordered.includes(table)) return;
    if (visiting.has(table)) throw new Error(`Cleanup order is cyclic at ${table}; refusing to guess.`);
    visiting.add(table);
    for (const edge of activeEdges) if (edge.parent === table && holding.has(edge.child)) visit(edge.child);
    visiting.delete(table);
    ordered.push(table);
  };
  for (const table of [...holding].sort()) visit(table);
  return ordered;
}

export async function cleanupRun(manifest: RunManifest, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const connection = env.SUPABASE_DB_URL!;
  const url = env.SUPABASE_URL!;
  local(connection); local(url);
  const organizationIds = manifest.organizationIds ?? [];
  const userIds = manifest.userIds ?? [];
  const planKeys = manifest.planKeys ?? [];
  const pg = new Client(connection);
  await pg.connect();
  try {
    // A spec that named one of the run's businesses the operating organization recorded what it changed.
    if (manifest.designation) await restoreOperatingOrganization(pg, manifest.designation);
    await pg.query('begin');
    try {
      const released = await releasePlatformCatalog(pg, organizationIds);
      if (released) console.log(`Isolated cleanup unlinked ${released} Platform plan row(s) from this run's businesses (no operating-organization record survived).`);
      // Plans now create a selling-organization price item. Remember only this run's plan items
      // before removing the plans; their creator otherwise prevents removal of the fixture user.
      const priceItems = await pg.query<{ id: string }>('select price_book_item_id as id from platform_plans where key=any($1::text[]) and price_book_item_id is not null', [planKeys]);
      await pg.query('delete from platform_staff where user_id = any($1::uuid[])', [userIds]);
      // These are disposable fixture associations only. Clear the optional catalog-to-type link
      // before resolving lawful deletion order; retain every FK and immutable monetary snapshot.
      await pg.query('update price_book_items set delivery_type_id=null where organization_id=any($1::uuid[])', [organizationIds]);
      // A blocking table that is not business-scoped cannot be cleaned by business; the delete below then fails and names it.
      for (const table of await blockingTables(pg, organizationIds)) {
        await pg.query(`delete from ${table} where organization_id = any($1::uuid[])`, [organizationIds]);
      }
      await pg.query('delete from organizations where id = any($1::uuid[])', [organizationIds]);
      await pg.query('delete from platform_plans where key = any($1::text[])', [planKeys]);
      await pg.query('delete from price_book_items where id=any($1::uuid[]) and created_by=any($2::uuid[])', [priceItems.rows.map(row => row.id), userIds]);
      await pg.query('commit');
    } catch (error) {
      await pg.query('rollback');
      throw new Error(`Isolated cleanup could not remove this run's businesses ${organizationIds.join(', ')}: ${(error as Error).message}`);
    }
  } finally {
    await pg.end();
  }

  const admin = createClient(url, env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
  for (const id of userIds) {
    const removed = await admin.auth.admin.deleteUser(id);
    if (removed.error && !/not found/i.test(removed.error.message)) throw new Error(`Isolated cleanup could not remove account ${id}: ${removed.error.message}`);
  }
  await assertRemoved(manifest, connection);
}

/** Proof, not hope: none of the run's businesses, accounts or plans may remain. */
export async function assertRemoved(manifest: RunManifest, connection: string): Promise<void> {
  const pg = new Client(connection);
  await pg.connect();
  try {
    const { rows } = await pg.query<{ organizations: number; users: number; plans: number }>(`
      select (select count(*)::int from organizations where id = any($1::uuid[])) as organizations,
             (select count(*)::int from auth.users where id = any($2::uuid[])) as users,
             (select count(*)::int from platform_plans where key = any($3::text[])) as plans`,
      [manifest.organizationIds ?? [], manifest.userIds ?? [], manifest.planKeys ?? []]);
    const left = rows[0];
    if (left.organizations || left.users || left.plans) throw new Error(`Isolated cleanup left test-owned records: ${JSON.stringify(left)}.`);
  } finally {
    await pg.end();
  }
}

export function readManifest(directory: string): RunManifest | null {
  const file = path.join(directory, 'fixtures.json');
  if (!existsSync(file)) return null;
  const manifest = JSON.parse(readFileSync(file, 'utf8')) as RunManifest;
  const designation = path.join(directory, DESIGNATION_FILE);
  return existsSync(designation) ? { ...manifest, designation: JSON.parse(readFileSync(designation, 'utf8')) as OperatingOrganizationRecord } : manifest;
}

function running(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

/**
 * Runs that were killed before their teardown leave their manifest behind. Their folder is named
 * by the process id that wrote it; only a folder whose process is gone is cleaned, so a run still
 * in progress elsewhere is never touched, and only one recorded against this run's stack, so a
 * run on another stack keeps its record for that stack. Returns the folders cleaned.
 */
export async function cleanupAbandonedRuns(root: string, current: string, env: NodeJS.ProcessEnv = process.env): Promise<string[]> {
  if (!existsSync(root)) return [];
  const cleaned: string[] = [];
  for (const name of readdirSync(root)) {
    const directory = path.join(root, name);
    if (path.resolve(directory) === path.resolve(current) || !/^\d+$/.test(name) || running(Number(name))) continue;
    const manifest = readManifest(directory);
    if (manifest?.supabaseUrl && manifest.supabaseUrl !== env.SUPABASE_URL) continue;
    if (manifest) await cleanupRun(manifest, env);
    rmSync(directory, { recursive: true, force: true });
    cleaned.push(name);
  }
  return cleaned;
}
