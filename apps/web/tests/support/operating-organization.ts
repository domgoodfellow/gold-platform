import { existsSync, rmSync, writeFileSync } from 'node:fs';
import type { Client } from 'pg';

/**
 * GildOps' operating organization is one value per database, so a suite that designates its own
 * first sets aside whatever was there and puts it back afterwards. Database suites run one file at
 * a time (`fileParallelism: false`), which is what makes this safe. The value is cleared before it
 * is restored because the identity refuses to move from one organization to another in one step.
 */
export async function setAsideOperatingOrganization(pg: Client): Promise<() => Promise<void>> {
  const { rows } = await pg.query<{ id: string | null }>(
    'select operating_organization_id as id from public.platform_settings where singleton',
  );
  const previous = rows[0]?.id ?? null;
  await pg.query('update public.platform_settings set operating_organization_id = null where singleton');

  return async () => {
    await pg.query('update public.platform_settings set operating_organization_id = null where singleton');
    await pg.query('update public.platform_settings set operating_organization_id = $1 where singleton', [previous]);
  };
}

export async function operatingOrganizationId(pg: Client): Promise<string | null> {
  const { rows } = await pg.query<{ id: string | null }>(
    'select operating_organization_id as id from public.platform_settings where singleton',
  );
  return rows[0]?.id ?? null;
}

/**
 * What naming an operating organization changes besides the designation: `app.sync_plan_catalog_items`
 * moves every Platform plan's price book item (with its prices, usage prices, add-on links and provider prices) into
 * the newly named organization, and creates items for plans that had none. Naming the previous
 * organization again moves them back, but when there was none nothing moves back, and the business
 * that was named cannot be removed while Platform plans still point at its items.
 */
export type OperatingOrganizationRecord = {
  previous: string | null;
  plans: { id: string; price_book_item_id: string | null }[];
  items: { id: string; organization_id: string; name: string }[];
  prices: { id: string; organization_id: string | null; item_id: string | null }[];
  addons: { id: string; organization_id: string | null; item_id: string | null; addon_item_id: string | null }[];
  providerPrices: { id: string; organization_id: string | null }[];
};

/** Reads the designation and every Platform plan's catalog links, before they change. */
export async function recordOperatingOrganization(pg: Client): Promise<OperatingOrganizationRecord> {
  const previous = await operatingOrganizationId(pg);
  const plans = (await pg.query('select id, price_book_item_id from public.platform_plans order by id')).rows;
  const items = (await pg.query(`select i.id, i.organization_id, i.name from public.price_book_items i
    where i.id in (select price_book_item_id from public.platform_plans where price_book_item_id is not null) order by i.id`)).rows;
  const prices = (await pg.query('select id, organization_id, item_id from public.price_book_item_prices where plan_id is not null order by id')).rows;
  const addons = (await pg.query('select id, organization_id, item_id, addon_item_id from public.price_book_item_addons where plan_id is not null order by id')).rows;
  const providerPrices = (await pg.query(`select pp.id, pp.organization_id from public.price_book_item_provider_prices pp
    join public.price_book_item_prices p on p.id = pp.plan_price_id where p.plan_id is not null order by pp.id`)).rows;
  return { previous, plans, items, prices, addons, providerPrices };
}

/**
 * Puts back exactly what `recordOperatingOrganization` read. Idempotent: every statement sets
 * recorded values, so repeating it (a teardown after an interrupted run) changes nothing more. Rows
 * created since are left alone; items the sync created belong to the named business and leave with it.
 */
export async function restoreOperatingOrganization(pg: Client, record: OperatingOrganizationRecord): Promise<void> {
  await pg.query('begin');
  try {
    await pg.query('set constraints all deferred');
    await pg.query('update public.platform_settings set operating_organization_id = null where singleton');
    // Naming the previous organization again moves its items back (and runs nothing when there was none).
    if (record.previous) await pg.query('update public.platform_settings set operating_organization_id = $1 where singleton', [record.previous]);
    for (const item of record.items) {
      await pg.query('update public.price_book_items set organization_id = $2, name = $3 where id = $1 and (organization_id, name) is distinct from ($2, $3)', [item.id, item.organization_id, item.name]);
    }
    // Rows that reference an item together with its organization (usage prices, for one) moved with
    // it; they follow it back. Found from the catalogue, so a table added later is not missed.
    const followers = (await pg.query<{ relation: string; item_column: string }>(`
      select c.conrelid::regclass::text as relation, quote_ident(child.attname) as item_column
        from pg_constraint c
        join lateral unnest(c.conkey, c.confkey) as k(child_number, parent_number) on true
        join pg_attribute child on child.attrelid = c.conrelid and child.attnum = k.child_number
        join pg_attribute parent on parent.attrelid = c.confrelid and parent.attnum = k.parent_number
       where c.contype = 'f' and c.confrelid = 'public.price_book_items'::regclass and parent.attname = 'id'
         and exists (select 1 from unnest(c.conkey) as o(number) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = o.number where a.attname = 'organization_id')`)).rows;
    const itemIds = record.items.map((item) => item.id);
    for (const { relation, item_column } of followers) {
      await pg.query(`update ${relation} f set organization_id = i.organization_id from public.price_book_items i
        where i.id = f.${item_column} and i.id = any($1::uuid[]) and f.organization_id is distinct from i.organization_id`, [itemIds]);
    }
    for (const plan of record.plans) {
      await pg.query('update public.platform_plans set price_book_item_id = $2 where id = $1 and price_book_item_id is distinct from $2', [plan.id, plan.price_book_item_id]);
    }
    for (const price of record.prices) {
      await pg.query('update public.price_book_item_prices set organization_id = $2, item_id = $3 where id = $1 and (organization_id, item_id) is distinct from ($2, $3)', [price.id, price.organization_id, price.item_id]);
    }
    for (const addon of record.addons) {
      await pg.query(`update public.price_book_item_addons set organization_id = $2, item_id = $3, addon_item_id = $4
        where id = $1 and (organization_id, item_id, addon_item_id) is distinct from ($2, $3, $4)`, [addon.id, addon.organization_id, addon.item_id, addon.addon_item_id]);
    }
    for (const price of record.providerPrices) {
      await pg.query('update public.price_book_item_provider_prices set organization_id = $2 where id = $1 and organization_id is distinct from $2', [price.id, price.organization_id]);
    }
    await pg.query('commit');
  } catch (error) {
    await pg.query('rollback');
    throw error;
  }
}

/**
 * Names `organizationId` GildOps' operating organization until the returned function is called, which
 * restores the designation and every Platform plan's catalog links as they were. With `recordFile`
 * (an isolated browser run's fixture folder), the record is written there first, so the run's
 * cleanup restores it even when the run is killed before it could.
 */
export async function designateOperatingOrganization(pg: Client, organizationId: string, recordFile?: string): Promise<() => Promise<void>> {
  const record = await recordOperatingOrganization(pg);
  if (recordFile) {
    if (existsSync(recordFile)) throw new Error(`${recordFile} already holds an operating organization to restore; one designation at a time.`);
    writeFileSync(recordFile, JSON.stringify(record));
  }
  // The designation is cleared before it changes: it never moves from one organization straight to another.
  await pg.query('update public.platform_settings set operating_organization_id = null where singleton');
  await pg.query('update public.platform_settings set operating_organization_id = $1 where singleton', [organizationId]);
  return async () => {
    await restoreOperatingOrganization(pg, record);
    if (recordFile) rmSync(recordFile, { force: true });
  };
}
