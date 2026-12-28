import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectPaymentAccount } from '@/lib/domain/billing/payment-accounts';
import { issueInvoice } from '@/lib/domain/billing/invoices';
import { disableOrganizationFeature, enableOrganizationFeature } from '@/lib/domain/catalogue/organization-plans';
import { createCustomer } from '@/lib/domain/customers/customers';
import { declaredBillingEnvironment } from '@/lib/domain/platform-billing/service-access';
import { portalModuleAvailability } from '@/lib/domain/portal/definitions';
import { claimPortalInvite, createPortalInvite } from '@/lib/domain/portal/portal';
import { createPriceBookItem } from '@/lib/domain/pricing/price-book';
import { addPricedLine } from '@/lib/domain/pricing/prices';
import { createWorkItemStatus } from '@/lib/domain/work-items/statuses';
import { createWorkItemType } from '@/lib/domain/work-items/types';
import { createWorkItem } from '@/lib/domain/work-items/work-items';
import { foundBusiness } from '@/tests/support/founding';
import { assignFixturePlan, createFixturePlanGranting, removeFixturePlans } from '@/tests/support/plans';
import { stackValue } from '@/tests/support/test-stack';

/**
 * Whether a customer reaches a business's portal and can start a card payment, by what the business holds
 * and whether its subscription is in good standing in the billing environment this deployment declares
 * (ADR-079). No business here has an `organization_modules` row unless the case is about one. No payment
 * provider is contacted.
 */
const URL_ = stackValue('SUPABASE_URL');
const client = () => createClient(URL_, process.env.SUPABASE_ANON_KEY ?? '', { auth: { autoRefreshToken: false, persistSession: false } });
const PORTAL = ['portal_auth', 'portal_history', 'card_payments', 'price_book', 'work_items', 'invoices'];
const PROVIDER = 'test-processor';
let pg: Client;
let plans: { portal: string; paid: string; bare: string };
type Business = { db: SupabaseClient; organizationId: string; customerId: string; invoiceId: string; userId: string; customer: SupabaseClient };

const today = () => new Date().toISOString().slice(0, 10);
const one = async <T>(sql: string, values: unknown[] = []) => (await pg.query(sql, values)).rows[0] as T;
const featureId = async (key: string) => (await one<{ id: string }>('select id from public.platform_catalog_features where key = $1', [key])).id;

async function business(label: string, planId: string): Promise<Business> {
  const admin = createClient(URL_, process.env.SUPABASE_SERVICE_ROLE_KEY ?? '', { auth: { autoRefreshToken: false, persistSession: false } });
  const [email, password] = [`${label}-${randomUUID().slice(0, 8)}@example.test`, `pw-${randomUUID()}`];
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const db = client();
  const signedIn = await db.auth.signInWithPassword({ email, password });
  if (signedIn.error) throw signedIn.error;
  const organizationId = await foundBusiness({ ownerEmail: email, name: `${label} Ltée`, timezone: 'UTC', currency: 'CAD' });
  // Set up under what founding gives, then held to the Plan alone, which is what these cases vary.
  const typeId = await createWorkItemType(db, { organizationId, name: 'Appel', schedulable: true });
  const statusId = await createWorkItemStatus(db, { organizationId, typeId, name: 'Ouvert' });
  const priceBookItemId = await createPriceBookItem(db, { organizationId, name: 'Visite', unit: 'visit', unitAmountMinor: 12_000 });
  const customerId = await createCustomer(db, { organizationId, name: 'Élodie Tremblay' });
  const workItemId = await createWorkItem(db, { organizationId, title: 'Réparation', statusId, customerId });
  await addPricedLine(db, { workItemId, priceBookItemId, quantity: 1 });
  const invoiceId = await issueInvoice(db, { workItemId, dueAt: null });
  await connectPaymentAccount(db, { organizationId, provider: PROVIDER, account: { accountId: `acct_${randomUUID().slice(0, 8)}` } });
  const token = await createPortalInvite(db, { customerId });
  await pg.query('delete from public.organization_modules where organization_id = $1', [organizationId]);
  await assignFixturePlan({ organizationId, planId, periodStart: today(), periodEnd: '9999-12-31' });
  const customer = client();
  // A business that does not hold a portal has no invitation to accept: its customer stays a stranger.
  await claimPortalInvite(customer, { token }).catch(() => undefined);
  return { db, organizationId, customerId, invoiceId, userId: data.user.id, customer };
}
async function subscription(of: Business, status: string, environment = 'sandbox') {
  await pg.query('delete from public.organization_platform_subscriptions where organization_id = $1', [of.organizationId]);
  await pg.query(`insert into public.organization_platform_subscriptions (organization_id, environment, subscription_reference, price_reference, status, currency) values ($1, $2, $3, 'price_test', $4, 'CAD')`,
    [of.organizationId, environment, `sub_${randomUUID()}`, status]);
}
async function goLive(of: Business) {
  await pg.query('begin');
  await pg.query('set local session_replication_role = replica');
  await pg.query(`update public.organizations set operational_state = 'live' where id = $1`, [of.organizationId]);
  await pg.query('commit');
}
/** What the customer themselves can reach. */
const reach = async (of: Business) => ({
  invoices: await portalModuleAvailability(of.customer as never).then((open) => open.invoices, () => false),
  payable: ((await of.customer.rpc('external_card_payment_availability', { p_invoice_id: of.invoiceId, p_provider: PROVIDER })).data ?? []).length === 1,
});
const begin = (of: Business) => of.customer.rpc('begin_external_card_payment', { p_invoice_id: of.invoiceId, p_provider: PROVIDER });
const OPEN = { invoices: true, payable: true };
const CLOSED = { invoices: false, payable: false };

beforeAll(async () => {
  pg = new Client({ connectionString: stackValue('SUPABASE_DB_URL') });
  await pg.connect();
  const tag = randomUUID().slice(0, 8);
  plans = {
    portal: await createFixturePlanGranting({ key: `w3_portal_${tag}`, label: 'Portal', featureKeys: PORTAL }),
    paid: await createFixturePlanGranting({ key: `w3_paid_${tag}`, label: 'Paid portal', billable: true, featureKeys: PORTAL }),
    bare: await createFixturePlanGranting({ key: `w3_bare_${tag}`, label: 'No portal', featureKeys: ['price_book'] }),
  };
}, 60_000);
afterAll(async () => {
  if (plans) await removeFixturePlans(Object.values(plans));
  await pg?.end();
});

describe('a portal follows what the business holds', () => {
  it('opens on a Plan alone, with the invoices and the Pay action it shows', async () => {
    const of = await business('plan', plans.portal);
    expect(await reach(of)).toEqual(OPEN);
    expect((await begin(of)).error).toBeNull();
  });

  it('stays closed without the entitlement, even with an old module row left behind', async () => {
    const of = await business('sans', plans.bare);
    for (const key of ['portal', 'card_payments']) await pg.query('insert into public.organization_modules (organization_id, module_key, enabled_by) values ($1, $2, $3)', [of.organizationId, key, of.userId]);
    expect(await reach(of)).toEqual(CLOSED);
    expect((await begin(of)).error?.code).toBe('42501');
  });

  it('hides records, or the Pay action alone, when that Feature is switched off', async () => {
    const of = await business('eteint', plans.portal);
    const off = async (key: string, expected: object) => {
      const id = await featureId(key);
      await disableOrganizationFeature(of.db, { organizationId: of.organizationId, featureId: id });
      expect(await reach(of), key).toEqual(expected);
      await enableOrganizationFeature(of.db, { organizationId: of.organizationId, featureId: id });
      expect(await reach(of), key).toEqual(OPEN);
    };
    await off('card_payments', { invoices: true, payable: false });
    await off('portal_history', CLOSED);
    await off('portal_auth', CLOSED);
  });
});

describe('a portal follows the business’s own subscription', () => {
  it('closes on a lapse without touching what was asked for, and opens again when it is paid', async () => {
    const of = await business('echu', plans.paid);
    await goLive(of);
    await subscription(of, 'active');
    expect(await reach(of)).toEqual(OPEN);
    const asked = (await begin(of)).data as unknown as { request_id: string }[];

    await subscription(of, 'unpaid');
    expect(await reach(of)).toEqual(CLOSED);
    expect((await begin(of)).error?.code).toBe('42501');
    // A member cannot start one either; the money already on its way still settles and is recorded.
    const direct = await of.db.from('payment_requests' as never).insert({ organization_id: of.organizationId, invoice_id: of.invoiceId, provider: PROVIDER, provider_reference: randomUUID(), amount_minor: 100, currency: 'CAD', created_by: of.userId } as never);
    expect(direct.error?.code).toBe('42501');
    await pg.query('begin');
    try {
      await pg.query('set local role payment_webhook');
      await pg.query('select public.record_provider_payment($1, $2, $3, 12000)', [asked[0].request_id, PROVIDER, `cs_${randomUUID()}`]);
      await pg.query('commit');
    } catch (error) { await pg.query('rollback'); throw error; }
    expect(Number((await one<{ n: string }>('select count(*) n from public.payments where invoice_id = $1', [of.invoiceId])).n)).toBe(1);

    await subscription(of, 'active');
    expect(await reach(of)).toEqual({ invoices: true, payable: false });
  });

  it('is opened by a subscription only in the environment this deployment declares', async () => {
    const of = await business('bac-a-sable', plans.paid);
    await goLive(of);
    await subscription(of, 'active', 'sandbox');
    expect(await declaredBillingEnvironment(of.db as never)).toBe('sandbox');
    expect(await reach(of)).toEqual(OPEN);
    // As a production deployment is: rolled back, so no other suite sees it.
    await pg.query('begin');
    try {
      await pg.query(`update public.platform_settings set billing_environment = 'live'`);
      expect(await one('select app.service_access_permitted($1) permitted, app.feature_operational($1, $2) portal', [of.organizationId, 'portal_auth'])).toEqual({ permitted: false, portal: false });
    } finally { await pg.query('rollback'); }
    await subscription(of, 'active', 'live');
    await pg.query('begin');
    try {
      await pg.query(`update public.platform_settings set billing_environment = 'live'`);
      expect(await one('select app.feature_operational($1, $2) portal', [of.organizationId, 'portal_auth'])).toEqual({ portal: true });
    } finally { await pg.query('rollback'); }
  });
});
