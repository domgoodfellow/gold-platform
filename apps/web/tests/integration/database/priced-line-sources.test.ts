import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginBooking } from '@/lib/domain/booking/booking';
import { disableOrganizationFeature } from '@/lib/domain/catalogue/organization-plans';
import { FINANCE_FEATURES } from '@/lib/application/finance/features';
import { createPriceBookItem } from '@/lib/domain/pricing/price-book';
import { addPricedLine } from '@/lib/domain/pricing/prices';
import { createResource } from '@/lib/domain/resources/resources';
import { setModuleEnabled } from '@/lib/domain/tenancy/modules';
import { getOrganization, updateOrganization } from '@/lib/domain/tenancy/organizations';
import { createRole } from '@/lib/domain/tenancy/roles';
import { addMember } from '@/lib/domain/tenancy/members';
import { createWorkItemStatus } from '@/lib/domain/work-items/statuses';
import { createWorkItemType, setTypeBookable } from '@/lib/domain/work-items/types';
import { createWorkItem } from '@/lib/domain/work-items/work-items';
import type { Capability } from '@/lib/domain/tenancy/capabilities';
import { foundBusiness } from '@/tests/support/founding';

/**
 * A priced line on Work comes only from its trusted source (20261222180000), against real
 * PostgreSQL with signed-in people. Pricing Work by hand needs membership, `work_item.price` and
 * Quoting, asked by the function itself; a booking copies the price its published type names, so a
 * business without Quoting still takes priced bookings; nobody can write a line with a typed amount.
 * Every refusal writes nothing. Delivering an accepted proposal (no line, no second charge) is
 * proved in catalog-proposals.test.ts.
 */

const SUPABASE_URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const ANON_KEY = process.env.SUPABASE_ANON_KEY ?? '';
const CONNECTION = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY ?? '', options);

type Person = { email: string; userId: string; db: SupabaseClient };
const as = (person: Person) => person.db as never;

async function account(label: string): Promise<Person> {
  const email = `priced-lines-${label}-${randomUUID().slice(0, 8)}@example.test`;
  const password = randomUUID();
  const user = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (user.error) throw user.error;
  const db = createClient(SUPABASE_URL, ANON_KEY, options);
  const login = await db.auth.signInWithPassword({ email, password });
  if (login.error) throw login.error;
  return { email, userId: user.data.user.id, db };
}

let pg: Client;

type Shop = { owner: Person; org: string; itemId: string; typeId: string; statusId: string; resourceId: string };

async function member(shop: Shop, capabilities: Capability[], label: string): Promise<Person> {
  const person = await account(label);
  const roleId = await createRole(as(shop.owner), { organizationId: shop.org, name: `${label} ${randomUUID().slice(0, 6)}`, capabilities });
  await addMember(as(shop.owner), { organizationId: shop.org, email: person.email, roleId });
  return person;
}

/** A business with one priced service, a bookable type publishing that price and one person to book. */
async function shop(label: string): Promise<Shop> {
  const owner = await account(`${label}-owner`);
  const org = (await foundBusiness({ ownerEmail: owner.email, name: `Priced lines ${label}`, currency: 'CAD', timezone: 'UTC' })) as string;
  const itemId = await createPriceBookItem(as(owner), { organizationId: org, name: 'Fitting', unit: 'visit', unitAmountMinor: 14_500 });
  const typeId = await createWorkItemType(as(owner), { organizationId: org, name: 'Fitting', schedulable: true });
  const statusId = await createWorkItemStatus(as(owner), { organizationId: org, typeId, name: 'Booked' });
  const resourceId = await createResource(as(owner), { organizationId: org, name: 'Alex', resourceClass: 'person', capabilityIds: [] });
  const current = await getOrganization(as(owner), org);
  await updateOrganization(as(owner), { id: org, name: current!.name, timezone: 'UTC', currency: 'CAD', bufferMinutes: 0, slug: `pl-${randomUUID().slice(0, 8)}` });
  await setModuleEnabled(as(owner), { organizationId: org, key: 'booking', enabled: true });
  await setTypeBookable(as(owner), { id: typeId, statusId, durationMinutes: 60, priceItemId: itemId });
  return { owner, org, itemId, typeId, statusId, resourceId };
}

const quotingOff = async (s: Shop) => {
  const feature = (await pg.query<{ id: string }>('select id from public.platform_catalog_features where key = $1', [FINANCE_FEATURES.quoting])).rows[0].id;
  await disableOrganizationFeature(as(s.owner), { organizationId: s.org, featureId: feature });
};
const lines = async (workItemId: string) =>
  (await pg.query<{ unit_amount_minor: string; description: string; created_by: string }>('select unit_amount_minor, description, created_by from public.work_item_priced_lines where work_item_id = $1', [workItemId])).rows;
const job = (s: Shop) => createWorkItem(as(s.owner), { organizationId: s.org, title: `Job ${randomUUID().slice(0, 6)}`, statusId: s.statusId });
const add = (who: Person, workItemId: string, itemId: string, quantity = 1) =>
  who.db.rpc('add_work_item_priced_line', { p_work_item_id: workItemId, p_price_book_item_id: itemId, p_quantity: quantity });

let quoting: Shop;
let noQuoting: Shop;
let pricer: Person;

beforeAll(async () => {
  pg = new Client({ connectionString: CONNECTION });
  await pg.connect();
  [quoting, noQuoting] = await Promise.all([shop('quoting'), shop('no-quoting')]);
  await quotingOff(noQuoting);
  pricer = await member(quoting, ['work_item.price'], 'pricer');
});
afterAll(async () => { await pg.end(); });

describe('the database surface', () => {
  it('copies a catalog price in one internal function that no signed-in, anonymous or service caller may run', async () => {
    const { rows } = await pg.query<{ role: string; allowed: boolean }>(
      `select r as role, has_function_privilege(r, 'app.copy_catalog_price_to_work(uuid, uuid, uuid, integer, uuid)', 'execute') as allowed
         from unnest(array['anon', 'authenticated', 'service_role']) as r`);
    expect(rows.every((row) => !row.allowed)).toBe(true);
  });

  it('lets no signed-in person insert a line directly', async () => {
    const { rows } = await pg.query<{ allowed: boolean }>("select has_table_privilege('authenticated', 'public.work_item_priced_lines', 'insert') as allowed");
    expect(rows[0].allowed).toBe(false);
  });
});

describe('pricing Work by hand', () => {
  it('copies the catalog price for a member with work_item.price, in a business with Quoting', async () => {
    const workItemId = await job(quoting);
    expect((await add(pricer, workItemId, quoting.itemId, 2)).error).toBeNull();
    expect(await lines(workItemId)).toEqual([{ unit_amount_minor: '14500', description: 'Fitting', created_by: pricer.userId }]);
  });

  it('refuses a business without Quoting as a missing feature, writing nothing', async () => {
    const workItemId = await job(noQuoting);
    const result = await add(noQuoting.owner, workItemId, noQuoting.itemId);
    expect(result.error).toMatchObject({ code: '42501', details: 'feature_unavailable' });
    expect(await lines(workItemId)).toEqual([]);
    await expect(addPricedLine(as(noQuoting.owner), { workItemId, priceBookItemId: noQuoting.itemId, quantity: 1 })).rejects.toMatchObject({ code: 'prices.unavailable' });
  });

  it('refuses a member without work_item.price as a permission, not a feature, writing nothing', async () => {
    const reader = await member(quoting, ['customer.read'], 'reader');
    const workItemId = await job(quoting);
    const result = await add(reader, workItemId, quoting.itemId);
    expect(result.error?.code).toBe('42501');
    expect(result.error?.details).not.toBe('feature_unavailable');
    expect(await lines(workItemId)).toEqual([]);
  });

  it('refuses another business’s Work and another business’s catalog item, writing nothing', async () => {
    const theirs = await job(noQuoting);
    const ours = await job(quoting);
    const otherWork = await add(pricer, theirs, quoting.itemId);
    expect(otherWork.error?.code).toBe('42501');
    expect(otherWork.error?.details).not.toBe('feature_unavailable');
    expect((await add(pricer, ours, noQuoting.itemId)).error?.code).toBe('23503');
    expect(await lines(theirs)).toEqual([]);
    expect(await lines(ours)).toEqual([]);
  });

  it('refuses a typed amount, even from a member allowed to price, writing nothing', async () => {
    const workItemId = await job(quoting);
    const { error } = await pricer.db.from('work_item_priced_lines').insert({
      organization_id: quoting.org, work_item_id: workItemId, description: 'Typed', unit: 'visit', unit_amount_minor: 1, currency: 'CAD', quantity: 1, created_by: pricer.userId,
    } as never);
    expect(error?.code).toBe('42501');
    expect(await lines(workItemId)).toEqual([]);
  });

  it('keeps refusing a quantity below one at the table, through the function', async () => {
    const workItemId = await job(quoting);
    expect((await add(pricer, workItemId, quoting.itemId, 0)).error?.code).toBe('23514');
    expect(await lines(workItemId)).toEqual([]);
  });

  it('creates Work from a catalog item with Quoting, priced once at the catalog amount', async () => {
    await pg.query('update public.price_book_items set delivery_type_id = $1 where id = $2', [quoting.typeId, quoting.itemId]);
    const { data: workItemId, error } = await quoting.owner.db.rpc('create_work_from_service', {
      p_organization_id: quoting.org, p_title: 'From the catalog', p_status_id: quoting.statusId, p_customer_id: null, p_location_id: null,
      p_resource_ids: [], p_asset_id: null, p_custom: {}, p_item_id: quoting.itemId, p_quantity: 2,
    } as never);
    expect(error).toBeNull();
    expect(await lines(workItemId as unknown as string)).toEqual([{ unit_amount_minor: '14500', description: 'Fitting', created_by: quoting.owner.userId }]);
    expect(Number((await pg.query('select quantity from public.work_item_priced_lines where work_item_id = $1', [workItemId])).rows[0].quantity)).toBe(2);
  });

  it('creates no Work from a catalog item without Quoting, and leaves no unpriced Work behind', async () => {
    await pg.query('update public.price_book_items set delivery_type_id = $1 where id = $2', [noQuoting.typeId, noQuoting.itemId]);
    const before = Number((await pg.query('select count(*) from public.work_items where organization_id = $1', [noQuoting.org])).rows[0].count);
    const { error } = await noQuoting.owner.db.rpc('create_work_from_service', {
      p_organization_id: noQuoting.org, p_title: 'From the catalog', p_status_id: noQuoting.statusId, p_customer_id: null, p_location_id: null,
      p_resource_ids: [], p_asset_id: null, p_custom: {}, p_item_id: noQuoting.itemId, p_quantity: 1,
    } as never);
    expect(error).toMatchObject({ code: '42501', details: 'feature_unavailable' });
    expect(Number((await pg.query('select count(*) from public.work_items where organization_id = $1', [noQuoting.org])).rows[0].count)).toBe(before);
  });
});

describe('a booking', () => {
  const book = async (s: Shop) => {
    const guest = createClient(SUPABASE_URL, ANON_KEY, options);
    await beginBooking(guest, { organizationId: s.org });
    const hour = 3_600_000;
    const startsAt = new Date(Math.ceil((Date.now() + 2 * 86_400_000) / hour) * hour + Math.floor(Math.random() * 200) * hour).toISOString();
    const result = await guest.rpc('create_booking', {
      p_organization_id: s.org, p_type_id: s.typeId, p_allocations: [{ requirement_id: null as unknown as string, resource_id: s.resourceId }],
      p_starts_at: startsAt, p_name: 'Guest', p_email: `guest-${randomUUID().slice(0, 6)}@example.test`, p_phone: '',
    });
    return { guest, ...result };
  };

  it('copies its published price in a business without Quoting, once, and gives the customer no way to add another', async () => {
    const booking = await book(noQuoting);
    expect(booking.error).toBeNull();
    const workItemId = booking.data as string;
    const [line] = await lines(workItemId);
    expect(line).toMatchObject({ unit_amount_minor: '14500', description: 'Fitting' });
    // The customer booked; they are no member, so they cannot price the Work they booked.
    expect((await booking.guest.rpc('add_work_item_priced_line', { p_work_item_id: workItemId, p_price_book_item_id: noQuoting.itemId, p_quantity: 1 })).error?.code).toBe('42501');
    expect(await lines(workItemId)).toHaveLength(1);
  });

  it('copies the price as published when it is booked, not as the catalog reads later', async () => {
    const booking = await book(quoting);
    expect(booking.error).toBeNull();
    await pg.query('update public.price_book_items set unit_amount_minor = 99000 where id = $1', [quoting.itemId]);
    try {
      expect((await lines(booking.data as string))[0].unit_amount_minor).toBe('14500');
    } finally {
      await pg.query('update public.price_book_items set unit_amount_minor = 14500 where id = $1', [quoting.itemId]);
    }
  });
});
