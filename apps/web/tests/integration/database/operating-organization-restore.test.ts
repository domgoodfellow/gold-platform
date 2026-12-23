import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cleanupRun, DESIGNATION_FILE, readManifest, releasePlatformCatalog } from '@/tests/browser/isolated-cleanup';
import { foundBusiness, newAccountEmail } from '@/tests/support/founding';
import {
  designateOperatingOrganization,
  recordOperatingOrganization,
  restoreOperatingOrganization,
  setAsideOperatingOrganization,
  type OperatingOrganizationRecord,
} from '@/tests/support/operating-organization';
import { stackValue } from '@/tests/support/test-stack';

/**
 * Naming a business GildOps' operating organization moves every Platform plan's price book item
 * (with its prices and add-on links) into it (`app.sync_plan_catalog_items`), and clearing the
 * designation moves nothing back. A browser run that names one of its businesses must therefore put
 * those links back, or its cleanup cannot remove the business — the failure that used to stop the
 * next run's setup until someone unlinked the plans by hand.
 */
let pg: Client;
let putBack: () => Promise<void>;
let before: OperatingOrganizationRecord;
const directories: string[] = [];

async function business(label: string) {
  const email = await newAccountEmail(label);
  const organizationId = await foundBusiness({ ownerEmail: email, name: `${label} ${randomUUID().slice(0, 6)}`, currency: 'EUR' });
  const user = await pg.query<{ id: string }>('select id from auth.users where email = lower($1)', [email]);
  return { organizationId, userId: user.rows[0].id };
}

const pointingInto = async (organizationId: string) => (await pg.query<{ count: number }>(`
  select ((select count(*) from public.platform_plans p join public.price_book_items i on i.id = p.price_book_item_id where i.organization_id = $1)
       + (select count(*) from public.price_book_item_prices where plan_id is not null and organization_id = $1)
       + (select count(*) from public.price_book_item_addons where plan_id is not null and organization_id = $1))::int as count`, [organizationId])).rows[0].count;

/** Back to how this file found the stack, with the designation set aside again for the next test. */
async function startOver() {
  await restoreOperatingOrganization(pg, before);
  await pg.query('update public.platform_settings set operating_organization_id = null where singleton');
}

/** Names a business directly, as code that keeps no record would (cleared first: it never moves in one step). */
async function nameDirectly(organizationId: string) {
  await pg.query('update public.platform_settings set operating_organization_id = null where singleton');
  await pg.query('update public.platform_settings set operating_organization_id = $1 where singleton', [organizationId]);
}

function runFolder(manifest: object): string {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'gold-isolated-run-'));
  directories.push(directory);
  writeFileSync(path.join(directory, 'fixtures.json'), JSON.stringify(manifest));
  return directory;
}

beforeAll(async () => {
  pg = new Client({ connectionString: stackValue('SUPABASE_DB_URL') });
  await pg.connect();
  before = await recordOperatingOrganization(pg);
  putBack = await setAsideOperatingOrganization(pg);
});

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

afterAll(async () => {
  // Whatever a failed assertion left behind, the stack goes back to how this file found it.
  await restoreOperatingOrganization(pg, before);
  await putBack();
  await pg.end();
});

describe('naming a test business the operating organization is undone exactly', () => {
  it('restores the designation and every Platform plan link, after which the business can be removed', async () => {
    // The state a shared stack is usually in: Platform plan items owned by an earlier business that is no
    // longer the operating organization, one of them with a usage price that moves with its item.
    const earlier = await business('earlier');
    await nameDirectly(earlier.organizationId);
    const item = (await pg.query<{ id: string }>('select price_book_item_id as id from public.platform_plans where price_book_item_id is not null order by key limit 1')).rows[0].id;
    const meter = (await pg.query<{ id: string }>('select id from public.platform_meters order by id limit 1')).rows[0].id;
    const usagePrice = (await pg.query<{ id: string }>(`insert into public.price_book_item_usage_prices (meter_id, currency, unit_amount_micros, source, organization_id, item_id)
      values ($1, 'CAD', 1000, 'Restore test', $2, $3) returning id`, [meter, earlier.organizationId, item])).rows[0].id;
    await pg.query('update public.platform_settings set operating_organization_id = null where singleton');
    const usagePriceOwner = async () => (await pg.query<{ id: string }>('select organization_id as id from public.price_book_item_usage_prices where item_id = $1', [item])).rows[0].id;

    const recorded = await recordOperatingOrganization(pg);
    const { organizationId, userId } = await business('Designated');
    const restore = await designateOperatingOrganization(pg, organizationId);
    expect(await pointingInto(organizationId)).toBeGreaterThan(0);

    expect(await usagePriceOwner()).toBe(organizationId);

    await restore();
    expect(await recordOperatingOrganization(pg)).toEqual(recorded);
    expect(await pointingInto(organizationId)).toBe(0);
    expect(await usagePriceOwner()).toBe(earlier.organizationId);

    // Restoring twice changes nothing more.
    await restoreOperatingOrganization(pg, recorded);
    expect(await recordOperatingOrganization(pg)).toEqual(recorded);
    await cleanupRun({ organizationIds: [organizationId], userIds: [userId] });
    // Back to how this file found the stack, and the earlier seller is removable too.
    await pg.query('delete from public.price_book_item_usage_prices where id = $1', [usagePrice]);
    await startOver();
    await cleanupRun({ organizationIds: [earlier.organizationId], userIds: [earlier.userId] });
  });

  it('is restored by the run\'s cleanup from the record when the run was killed before it could', async () => {
    const recorded = await recordOperatingOrganization(pg);
    const { organizationId, userId } = await business('Interrupted');
    const directory = runFolder({ supabaseUrl: stackValue('SUPABASE_URL'), organizationIds: [organizationId], userIds: [userId] });
    await designateOperatingOrganization(pg, organizationId, path.join(directory, DESIGNATION_FILE));

    const manifest = readManifest(directory)!;
    expect(manifest.designation?.previous).toBe(recorded.previous);
    await cleanupRun(manifest);
    expect(await recordOperatingOrganization(pg)).toEqual(recorded);
    // A second cleanup of the same record finds nothing left to do and still succeeds.
    await cleanupRun(manifest);
  });

  it('with no record, unlinks plan items made inside the run\'s business, leaving other businesses alone', async () => {
    const fresh = await business('unrecorded');
    const bystander = await business('bystander');
    // Inside a transaction that is rolled back, so the stack's own plan links are never at risk: plans
    // with no item, then the business named directly, as code that keeps no record would.
    await pg.query('begin');
    try {
      await pg.query('update public.platform_plans set price_book_item_id = null where price_book_item_id is not null');
      await nameDirectly(fresh.organizationId);
      expect(await pointingInto(fresh.organizationId)).toBeGreaterThan(0);
      expect(await releasePlatformCatalog(pg, [fresh.organizationId])).toBeGreaterThan(0);
      expect(await pointingInto(fresh.organizationId)).toBe(0);
      expect((await pg.query('select operating_organization_id as id from public.platform_settings where singleton')).rows[0].id).toBeNull();
      expect((await pg.query('select 1 from public.organizations where id = $1', [bystander.organizationId])).rowCount).toBe(1);
    } finally {
      await pg.query('rollback');
    }
    await cleanupRun({ organizationIds: [fresh.organizationId, bystander.organizationId], userIds: [fresh.userId, bystander.userId] });
  });

  it('with no record, refuses to remove a business holding plan items that moved in with rows of their own', async () => {
    const earlier = await business('earlier');
    await nameDirectly(earlier.organizationId);
    const item = (await pg.query<{ id: string }>('select price_book_item_id as id from public.platform_plans where price_book_item_id is not null order by key limit 1')).rows[0].id;
    const meter = (await pg.query<{ id: string }>('select id from public.platform_meters order by id limit 1')).rows[0].id;
    const usagePrice = (await pg.query<{ id: string }>(`insert into public.price_book_item_usage_prices (meter_id, currency, unit_amount_micros, source, organization_id, item_id)
      values ($1, 'CAD', 1000, 'Restore test', $2, $3) returning id`, [meter, earlier.organizationId, item])).rows[0].id;
    await pg.query('update public.platform_settings set operating_organization_id = null where singleton');
    const beforeMove = await recordOperatingOrganization(pg);
    const moved = await business('moved');
    await nameDirectly(moved.organizationId);

    await expect(cleanupRun({ organizationIds: [moved.organizationId], userIds: [moved.userId] })).rejects.toThrow(/price_book_item_usage_prices rows that would be removed with it/);
    expect((await pg.query('select organization_id as id from public.price_book_item_usage_prices where id = $1', [usagePrice])).rows[0].id).toBe(moved.organizationId);
    expect((await pg.query('select 1 from public.organizations where id = $1', [moved.organizationId])).rowCount).toBe(1);

    // From a record, the same business is removed and the usage price goes back with its item.
    await restoreOperatingOrganization(pg, beforeMove);
    await cleanupRun({ organizationIds: [moved.organizationId], userIds: [moved.userId] });
    expect((await pg.query('select organization_id as id from public.price_book_item_usage_prices where id = $1', [usagePrice])).rows[0].id).toBe(earlier.organizationId);
    await pg.query('delete from public.price_book_item_usage_prices where id = $1', [usagePrice]);
    await startOver();
    await cleanupRun({ organizationIds: [earlier.organizationId], userIds: [earlier.userId] });
  });
});
