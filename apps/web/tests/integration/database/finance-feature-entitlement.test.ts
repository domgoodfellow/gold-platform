import { randomUUID } from 'node:crypto';
import { createClient, type PostgrestError, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { foundBusiness } from '@/tests/support/founding';
import { assignFixturePlan, createFixturePlanGranting, endFixtureTerm, removeFixturePlans } from '@/tests/support/plans';
import { availableFeatureKeys, disableOrganizationFeature, enableOrganizationFeature, organizationResolvedFeatureStates } from '@/lib/domain/catalogue/organization-plans';
import { FINANCE_FEATURES, financeFeatures } from '@/lib/application/finance/features';
import { issueDirectInvoice } from '@/lib/domain/billing/invoices';
import { buildCatalogProposal } from '@/lib/domain/customers/commercial-proposals';
import { createCustomer } from '@/lib/domain/customers/customers';
import { createPriceBookItem, updatePriceBookItem } from '@/lib/domain/pricing/price-book';
import { createWorkItemType } from '@/lib/domain/work-items/types';
import { createWorkItem } from '@/lib/domain/work-items/work-items';
import { createWorkItemStatus } from '@/lib/domain/work-items/statuses';
import { issueSubscriptionInvoice } from '@/lib/domain/subscriptions/subscriptions';
import { createRole } from '@/lib/domain/tenancy/roles';
import { addMember, changeMembershipStatus } from '@/lib/domain/tenancy/members';
import { currentMembershipId } from '@/lib/domain/reception/inbox';
import type { Capability } from '@/lib/domain/tenancy/capabilities';

/**
 * Finance commands follow the Feature each one needs (20261222160000), against real PostgreSQL with
 * signed-in members who hold only the Finance permissions, never the owner.
 *
 * Every business is founded holding legacy Billing (`app.grant_founding_terms`) and makes its
 * records then, through the ordinary commands. It is moved to the state under test the way a
 * business reaches it: its term lapses, GildOps assigns a Plan, or it switches a Feature off. Each
 * command is then asked in each state; a refusal must write nothing at all. One fully entitled
 * business switches each Feature off in turn, which proves every command asks its own Feature and
 * no other. The application's answer (`financeFeatures`, which Finance's actions and screens ask) is
 * held to the database's in every state.
 */

const SUPABASE_URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const CONNECTION = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY ?? '', options);
const tag = randomUUID().slice(0, 8);

type Person = { email: string; userId: string; db: SupabaseClient };
const as = (person: Person) => person.db as never;
type Result = { data: unknown; error: PostgrestError | null };

async function account(label: string): Promise<Person> {
  const email = `finance-features-${label}-${randomUUID().slice(0, 8)}@example.test`;
  const password = randomUUID();
  const user = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (user.error) throw user.error;
  const db = createClient(SUPABASE_URL, process.env.SUPABASE_ANON_KEY ?? '', options);
  const login = await db.auth.signInWithPassword({ email, password });
  if (login.error) throw login.error;
  return { email, userId: user.data.user.id, db };
}

let pg: Client;
const plans: string[] = [];
let planAll: string;
let planNone: string;

const FEATURES = Object.values(FINANCE_FEATURES);
/** Every Finance Feature, and what the records here need to be read. */
const ALL = [...FEATURES, 'customer_profile', 'invoice_history'];
const OPERATOR: Capability[] = ['work_item.price', 'cost.manage', 'price.manage', 'subscription.read', 'subscription.manage', 'customer.read', 'financial_record.read', 'financial_record.manage', 'invoice.issue', 'message.send'];

async function member(org: string, by: Person, capabilities: Capability[], label: string): Promise<Person & { membershipId: string }> {
  const person = await account(label);
  const roleId = await createRole(as(by), { organizationId: org, name: `${label} ${randomUUID().slice(0, 6)}`, capabilities });
  await addMember(as(by), { organizationId: org, email: person.email, roleId });
  return { ...person, membershipId: (await currentMembershipId(as(person), { organizationId: org }))! };
}

type Business = {
  label: string; owner: Person; operator: Person & { membershipId: string }; org: string;
  itemId: string; typeId: string; customerId: string; recurringId: string; categoryId: string; invoiceId: string;
};

/** A business with everything each command needs, made while it holds its founding Billing term. */
async function business(label: string): Promise<Business> {
  const owner = await account(`${label}-owner`);
  const org = await foundBusiness({ ownerEmail: owner.email, name: `Finance features ${label} ${tag}`, currency: 'CAD', timezone: 'America/Toronto' });
  const db = as(owner);
  const operator = await member(org, owner, OPERATOR, `${label}-operator`);
  const itemId = await createPriceBookItem(db, { organizationId: org, name: 'Service visit', unit: 'visit', unitAmountMinor: 14_500 });
  const typeId = await createWorkItemType(db, { organizationId: org, name: 'Service', schedulable: false });
  const customerId = await createCustomer(db, { organizationId: org, name: `${label} Customer` });
  const recurring = await owner.db.rpc('create_recurring_price_book_item', { p_organization_id: org, p_name: 'Monthly care', p_unit: 'month', p_description: '' });
  if (recurring.error) throw recurring.error;
  const priced = await owner.db.rpc('record_item_price', {
    p_organization_id: org, p_item_id: recurring.data, p_currency: 'CAD', p_amount_minor: 4_900, p_billing_interval: 'month',
    p_effective_from: new Date(Date.now() - 400 * 86_400_000).toISOString(), p_note: '',
  });
  if (priced.error) throw priced.error;
  const seeded = await owner.db.rpc('seed_expense_categories', { p_organization_id: org });
  if (seeded.error) throw seeded.error;
  const categoryId = (await pg.query<{ id: string }>('select id from public.expense_categories where organization_id = $1 order by name limit 1', [org])).rows[0].id;
  const expense = await owner.db.rpc('record_expense', { p_organization_id: org, p_request_id: randomUUID(), p_confirmed: true, p_entry: expenseEntry(categoryId) });
  if (expense.error) throw expense.error;
  const invoiceId = await issueDirectInvoice(db, { organizationId: org, customerId, lines: [{ priceBookItemId: itemId, quantity: 1 }], issuanceKey: randomUUID() });
  return { label, owner, operator, org, itemId, typeId, customerId, recurringId: recurring.data as string, categoryId, invoiceId };
}

const expenseEntry = (categoryId: string) => ({ supplier: 'Example supplier', description: 'Materials', amount_minor: 12_000, currency: 'CAD', incurred_on: '2026-12-01', classification: 'cogs', category_id: categoryId });
const featureId = async (key: string) => (await pg.query<{ id: string }>('select id from public.platform_catalog_features where key = $1', [key])).rows[0].id;
const holdPlan = (org: string, planId: string) => assignFixturePlan({ organizationId: org, planId, periodStart: '2020-01-01', periodEnd: '9999-12-31' });
const lapseBilling = (org: string) => endFixtureTerm({ organizationId: org, productKey: 'module:billing' });
const later = () => new Date(Date.now() + 86_400_000 + Math.floor(Math.random() * 1e9)).toISOString();

type Operation = {
  name: string;
  feature: string;
  /** Whether a refusal carries `feature_unavailable`. A table policy, and the two helpers that answer yes or no, refuse as a permission. */
  detail: boolean;
  /** Anything the command needs made first, by the owner and before the ledger is read. */
  prepare?: (b: Business) => Promise<string>;
  run: (who: Person, b: Business, prepared?: string) => Promise<Result>;
};

const rpc = (who: Person, name: string, args: Record<string, unknown>) =>
  (who.db.rpc.bind(who.db) as (n: string, a: Record<string, unknown>) => PromiseLike<Result>)(name, args) as Promise<Result>;

/** A customer the owner adds for one subscription, through the ordinary command, so no two subscriptions overlap. */
const freshCustomer = (b: Business) => createCustomer(as(b.owner), { organizationId: b.org, name: `Subscriber ${randomUUID().slice(0, 6)}` });

const OPERATIONS: Operation[] = [
  { name: 'build a catalog quote', feature: FINANCE_FEATURES.quoting, detail: true,
    run: (who, b) => rpc(who, 'build_catalog_proposal', { p_organization_id: b.org, p_customer_id: b.customerId, p_lines: [{ price_book_item_id: b.itemId, quantity: 1 }], p_notes: '' }) },
  { name: 'add a one-off catalog item', feature: FINANCE_FEATURES.priceBook, detail: true,
    run: (who, b) => rpc(who, 'create_price_book_item', { p_organization_id: b.org, p_name: `Item ${randomUUID().slice(0, 8)}`, p_unit: 'visit', p_unit_amount_minor: 1_000 }) },
  { name: 'insert a one-off catalog item directly', feature: FINANCE_FEATURES.priceBook, detail: false,
    run: async (who, b) => who.db.from('price_book_items').insert({ organization_id: b.org, name: `Direct ${randomUUID().slice(0, 8)}`, unit: 'visit', unit_amount_minor: 1_000, currency: 'CAD', created_by: who.userId } as never).select('id') as never },
  { name: 'change a one-off catalog item', feature: FINANCE_FEATURES.priceBook, detail: true,
    run: (who, b) => rpc(who, 'update_price_book_item', { p_id: b.itemId, p_name: `Service visit ${randomUUID().slice(0, 4)}`, p_unit: 'visit', p_unit_amount_minor: 14_500 }) },
  { name: 'choose how an item is delivered', feature: FINANCE_FEATURES.priceBook, detail: true,
    run: (who, b) => rpc(who, 'set_catalog_delivery_type', { p_item_id: b.itemId, p_type_id: b.typeId }) },
  { name: 'create a recurring item', feature: FINANCE_FEATURES.recurringItems, detail: true,
    run: (who, b) => rpc(who, 'create_recurring_price_book_item', { p_organization_id: b.org, p_name: `Plan ${randomUUID().slice(0, 8)}`, p_unit: 'month', p_description: '' }) },
  { name: 'record a recurring price', feature: FINANCE_FEATURES.recurringItems, detail: true,
    run: (who, b) => rpc(who, 'record_item_price', { p_organization_id: b.org, p_item_id: b.recurringId, p_currency: 'CAD', p_amount_minor: 5_900, p_billing_interval: 'month', p_effective_from: later(), p_note: '' }) },
  { name: 'change a recurring item directly', feature: FINANCE_FEATURES.recurringItems, detail: false,
    run: async (who, b) => who.db.from('price_book_items').update({ description: `Changed ${randomUUID().slice(0, 6)}` } as never).eq('id', b.recurringId).select('id') as never },
  { name: 'start a subscription', feature: FINANCE_FEATURES.subscriptions, detail: true,
    prepare: freshCustomer,
    run: (who, b, customerId) => rpc(who, 'create_subscription', { p_organization_id: b.org, p_customer_id: customerId, p_item_id: b.recurringId, p_currency: 'CAD', p_billing_interval: 'month', p_starts_on: new Date().toISOString().slice(0, 10) }) },
  { name: 'record an expense', feature: FINANCE_FEATURES.expenses, detail: false,
    run: (who, b) => rpc(who, 'record_expense', { p_organization_id: b.org, p_request_id: randomUUID(), p_confirmed: true, p_entry: expenseEntry(b.categoryId) }) },
  { name: 'add an expense category', feature: FINANCE_FEATURES.expenses, detail: false,
    run: (who, b) => rpc(who, 'manage_expense_category', { p_organization_id: b.org, p_name: `Category ${randomUUID().slice(0, 6)}` }) },
  { name: 'prepare an invoice email', feature: FINANCE_FEATURES.invoicing, detail: false,
    run: (who, b) => rpc(who, 'invoice_email_preview', { p_organization_id: b.org, p_invoice_id: b.invoiceId }) },
];

/** A direct write the table policy filters out changes no row and reports none, rather than raising. */
function refused(result: Result): boolean {
  if (result.error) return true;
  return Array.isArray(result.data) && result.data.length === 0;
}

/** Everything a refused command might have touched, read as the database owner. */
async function ledger(b: Business) {
  const { rows } = await pg.query(
    `select (select count(*)::int from public.price_book_items where organization_id = $1) as items,
            (select string_agg(name || ':' || coalesce(description, '') || ':' || coalesce(delivery_type_id::text, '-'), ',' order by id) from public.price_book_items where organization_id = $1) as item_state,
            (select count(*)::int from public.price_book_item_prices where organization_id = $1) as prices,
            (select count(*)::int from public.customer_commercial_proposals where organization_id = $1) as proposals,
            (select count(*)::int from public.subscriptions where organization_id = $1) as subscriptions,
            (select count(*)::int from public.expenses where organization_id = $1) as expenses,
            (select count(*)::int from public.expense_categories where organization_id = $1) as categories,
            (select count(*)::int from public.events where organization_id = $1) as events`,
    [b.org],
  );
  return rows[0];
}

async function databaseFeatures(org: string): Promise<string[]> {
  const { rows } = await pg.query<{ key: string }>('select key from public.platform_catalog_features where app.feature_available($1, key) order by key', [org]);
  return rows.map((row) => row.key);
}

/** The expenses a member can read through the table's own policy. */
async function readableExpenses(who: Person, b: Business) {
  const { data, error } = await who.db.from('expenses').select('id').eq('organization_id', b.org);
  expect(error).toBeNull();
  return (data ?? []).length;
}

type State = { name: string; allowed: boolean; business?: Business; enter: (b: Business) => Promise<void> };
const STATES: Record<string, State> = {
  A: { name: 'A. a Plan that grants every Finance Feature, and no legacy Billing', allowed: true, enter: async (b) => { await lapseBilling(b.org); await holdPlan(b.org, planAll); } },
  B: { name: 'B. a Plan without them', allowed: false, enter: async (b) => { await lapseBilling(b.org); await holdPlan(b.org, planNone); } },
  C: { name: 'C. no Plan, and legacy Billing still paid', allowed: true, enter: async () => {} },
  D: { name: 'D. no Plan, and Billing no longer paid', allowed: false, enter: async (b) => { await lapseBilling(b.org); } },
  F: { name: 'F. a Plan without them, and an old legacy Billing purchase still paid', allowed: false, enter: async (b) => { await holdPlan(b.org, planNone); } },
};

let open: Business;
let other: Business;

beforeAll(async () => {
  pg = new Client({ connectionString: CONNECTION });
  await pg.connect();
  planAll = await createFixturePlanGranting({ key: `finance_features_all_${tag}`, label: `Finance ${tag}`, featureKeys: ALL });
  planNone = await createFixturePlanGranting({ key: `finance_features_none_${tag}`, label: `No Finance ${tag}`, featureKeys: ['customer_profile'] });
  plans.push(planAll, planNone);
  for (const [letter, state] of Object.entries(STATES)) {
    state.business = await business(letter);
    await state.enter(state.business);
  }
  open = await business('open');
  await STATES.A.enter(open);
  other = await business('other');
  await STATES.A.enter(other);
}, 300_000);

afterAll(async () => {
  try {
    await removeFixturePlans(plans);
  } finally {
    await pg.end();
  }
});

describe('the commands', () => {
  const REQUIRED: Record<string, string> = {
    'public.build_catalog_proposal': "app.require_feature(p_organization_id, 'quote_creation')",
    'public.set_catalog_delivery_type': "app.require_feature(v_org, 'price_book')",
    'public.create_recurring_price_book_item': "app.require_feature(p_organization_id, 'recurring_items')",
    'public.record_item_price': "app.require_feature(p_organization_id, 'recurring_items')",
    'public.set_item_addon': "app.require_feature(p_organization_id, 'recurring_items')",
    'public.record_item_usage_price': "app.require_feature(p_organization_id, 'recurring_items')",
    'public.create_plan_item': "app.require_feature(p_organization_id, 'recurring_items')",
    'public.create_price_book_item': "app.price_book_change_allowed(p_organization_id, 'unit')",
    'public.update_price_book_item': "app.price_book_change_allowed(v_org, 'unit')",
    'app.require_subscription_manager': "app.require_feature(p_organization_id, 'subscriptions')",
    'app.expenses_allowed': "app.feature_available(p_org, 'expenses')",
    'app.may_email_invoices': "app.feature_available(p_organization_id, 'invoices')",
    // 20261222170000: subscription invoicing asks Subscriptions as well as Invoices; mapping a price to the provider asks its own feature.
    'public.issue_subscription_invoice': "app.require_feature(v_sub.organization_id, 'subscriptions')",
    'public.record_item_provider_price': 'app.price_book_change_allowed(p_organization_id,',
    'public.record_agreement_provider_price': "app.require_feature(app.platform_seller_id(), 'subscriptions')",
  };

  it('each asks its own Feature by the one rule, and none asks legacy Billing', async () => {
    for (const [name, call] of Object.entries(REQUIRED)) {
      const { rows } = await pg.query<{ body: string }>('select prosrc as body from pg_proc where oid = to_regproc($1)', [name]);
      expect(rows[0].body, name).toContain(call);
      expect(rows[0].body, name).not.toContain('usable_modules');
    }
    const { rows } = await pg.query<{ name: string }>(
      `select n.nspname || '.' || p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname in ('app', 'public') and p.prosrc ~ 'usable_modules' and p.prosrc ~ '''billing''' order by 1`);
    expect(rows.map((row) => row.name)).toEqual([]);
  });

  it('keeps the catalog policies on their Features, through a helper only a member’s own business answers', async () => {
    const { rows } = await pg.query<{ policyname: string; expr: string }>(
      `select policyname, coalesce(with_check, '') || ' ' || coalesce(qual, '') as expr from pg_policies
        where tablename = 'price_book_items' and policyname in ('price_book_items_insert', 'price_book_items_update') order by 1`);
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.expr).toContain('price_book_change_allowed(organization_id, pricing_model)');
    const asked = await pg.query<{ answer: boolean }>('select app.price_book_change_allowed($1, $2) as answer', [open.org, 'unit']);
    expect(asked.rows[0].answer).toBe(false);
    const own = await open.operator.db.schema('app' as never).rpc('price_book_change_allowed' as never, { p_organization_id: open.org, p_pricing_model: 'unit' } as never);
    const foreign = await other.operator.db.schema('app' as never).rpc('price_book_change_allowed' as never, { p_organization_id: open.org, p_pricing_model: 'unit' } as never);
    if (!own.error) {
      expect(own.data).toBe(true);
      expect(foreign.data).toBe(false);
    }
  });

  it('leaves processor settlement and the billing provider’s events as they were', async () => {
    for (const name of ['public.record_provider_payment', 'public.apply_platform_invoice_event']) {
      const { rows } = await pg.query<{ body: string | null }>('select prosrc as body from pg_proc where oid = to_regproc($1)', [name]);
      if (!rows[0]?.body) continue;
      expect(rows[0].body, name).not.toContain('require_feature');
      expect(rows[0].body, name).not.toContain('require_subscription_manager');
    }
  });
});

describe.each(Object.entries(STATES))('state %s', (letter) => {
  const state = STATES[letter];
  const b = () => state.business!;

  it(`${STATES[letter].name}: the application and the database report the same Features`, async () => {
    const resolved = [...availableFeatureKeys(await organizationResolvedFeatureStates(as(b().operator), { organizationId: b().org }))].sort();
    const database = await databaseFeatures(b().org);
    expect(resolved).toEqual(database);
    const application = await financeFeatures(as(b().operator), b().org);
    for (const key of FEATURES) expect(application.has(key), key).toBe(state.allowed);
  });

  it.each(OPERATIONS.map((operation) => [operation.name, operation] as const))(
    `${STATES[letter].name}: %s ${STATES[letter].allowed ? 'succeeds' : 'is refused and writes nothing'}`,
    async (_name, operation) => {
      const prepared = await operation.prepare?.(b());
      const before = await ledger(b());
      const result = await operation.run(b().operator, b(), prepared);
      if (state.allowed) {
        expect(result.error).toBeNull();
        expect(refused(result)).toBe(false);
      } else {
        expect(refused(result)).toBe(true);
        if (result.error) expect(result.error.code).toBe('42501');
        if (operation.detail) expect(result.error?.details).toBe('feature_unavailable');
        expect(await ledger(b())).toEqual(before);
      }
    },
  );

  it(`${STATES[letter].name}: expenses are ${STATES[letter].allowed ? 'readable' : 'not readable'}, as the Expenses page shows them`, async () => {
    expect((await readableExpenses(b().operator, b())) > 0).toBe(state.allowed);
  });
});

describe('each command asks its own Feature and no other', () => {
  it.each(FEATURES)('switching %s off refuses its commands only', async (feature) => {
    const id = await featureId(feature);
    await disableOrganizationFeature(as(open.owner), { organizationId: open.org, featureId: id });
    try {
      expect((await financeFeatures(as(open.operator), open.org)).has(feature)).toBe(false);
      for (const operation of OPERATIONS) {
        const prepared = await operation.prepare?.(open);
        const before = await ledger(open);
        const result = await operation.run(open.operator, open, prepared);
        if (operation.feature === feature) {
          expect(refused(result), operation.name).toBe(true);
          if (operation.detail) expect(result.error?.details, operation.name).toBe('feature_unavailable');
          expect(await ledger(open), operation.name).toEqual(before);
        } else {
          expect(result.error, operation.name).toBeNull();
        }
      }
    } finally {
      await enableOrganizationFeature(as(open.owner), { organizationId: open.org, featureId: id });
    }
  });
});

describe('the operations that complete Finance (20261222170000)', () => {
  const withFeatureOff = async <T>(feature: string, work: () => Promise<T>): Promise<T> => {
    const id = await featureId(feature);
    await disableOrganizationFeature(as(open.owner), { organizationId: open.org, featureId: id });
    try { return await work(); } finally { await enableOrganizationFeature(as(open.owner), { organizationId: open.org, featureId: id }); }
  };

  it('keeps the row rules for pricing Work, sending a proposal and catalog expected costs on their Features', async () => {
    const { rows } = await pg.query<{ policyname: string; expr: string }>(
      `select policyname, coalesce(with_check, '') as expr from pg_policies
        where policyname in ('work_item_priced_lines_insert', 'customer_commercial_proposals_update', 'price_book_item_expected_costs_insert', 'price_book_item_expected_costs_update') order by 1`);
    expect(rows.map((row) => row.policyname)).toEqual(['customer_commercial_proposals_update', 'price_book_item_expected_costs_insert', 'price_book_item_expected_costs_update', 'work_item_priced_lines_insert']);
    for (const row of rows) expect(row.expr, row.policyname).toMatch(row.policyname.startsWith('price_book') ? /price_book_change_allowed\(organization_id/ : /quoting_allowed\(organization_id\)/);
    // Pricing Work asks Quoting in the function itself (20261222180000); a booking copies its published
    // price through the internal copy instead, so it asks no Quoting (priced-line-sources.test.ts).
    const { rows: bodies } = await pg.query<{ name: string; body: string }>("select proname as name, prosrc as body from pg_proc where proname in ('add_work_item_priced_line', 'create_booking')");
    expect(bodies.find((row) => row.name === 'add_work_item_priced_line')!.body).toContain("app.require_feature(v_org, 'quote_creation')");
    expect(bodies.find((row) => row.name === 'create_booking')!.body).toContain('app.copy_catalog_price_to_work');
    expect(bodies.find((row) => row.name === 'create_booking')!.body).not.toContain('add_work_item_priced_line');
  });

  it('issues a subscription invoice by hand only with both Subscriptions and Invoices', async () => {
    const customerId = await freshCustomer(open);
    const created = await rpc(open.operator, 'create_subscription', { p_organization_id: open.org, p_customer_id: customerId, p_item_id: open.recurringId, p_currency: 'CAD', p_billing_interval: 'month', p_starts_on: new Date().toISOString().slice(0, 10) });
    expect(created.error).toBeNull();
    const subscriptionId = created.data as string;
    const invoices = async () => Number((await pg.query('select count(*) from public.invoices where subscription_id = $1', [subscriptionId])).rows[0].count);
    for (const feature of [FINANCE_FEATURES.subscriptions, FINANCE_FEATURES.invoicing]) {
      const refusal = await withFeatureOff(feature, () => rpc(open.operator, 'issue_subscription_invoice', { p_subscription_id: subscriptionId, p_due_at: null, p_issuance_key: randomUUID() }));
      expect(refusal.error?.code, feature).toBe('42501');
      expect(refusal.error?.details, feature).toBe('feature_unavailable');
      expect(await invoices(), feature).toBe(0);
    }
    await issueSubscriptionInvoice(as(open.operator), { subscriptionId, dueAt: null, issuanceKey: randomUUID() });
    expect(await invoices()).toBe(1);
  });

  it('prices Work only with Quoting, and needs no Price book to do it', async () => {
    const workItemId = await createWorkItem(as(open.owner), { organizationId: open.org, title: `Priced ${randomUUID().slice(0, 6)}`, statusId: await createWorkItemStatus(as(open.owner), { organizationId: open.org, typeId: open.typeId, name: `Open ${randomUUID().slice(0, 4)}`, position: 0 }) });
    const lines = async () => Number((await pg.query('select count(*) from public.work_item_priced_lines where work_item_id = $1', [workItemId])).rows[0].count);
    const add = () => rpc(open.operator, 'add_work_item_priced_line', { p_work_item_id: workItemId, p_price_book_item_id: open.itemId, p_quantity: 1 });
    const refused = await withFeatureOff(FINANCE_FEATURES.quoting, add);
    expect(refused.error?.code).toBe('42501');
    expect(await lines()).toBe(0);
    expect((await withFeatureOff(FINANCE_FEATURES.priceBook, add)).error).toBeNull();
    expect((await add()).error).toBeNull();
    expect(await lines()).toBe(2);
  });

  it('sends a proposal only with Quoting; the draft stays a draft when refused', async () => {
    const proposal = await buildCatalogProposal(as(open.operator), { organizationId: open.org, customerId: open.customerId, lines: [{ priceBookItemId: open.itemId, quantity: 1 }], notes: '' });
    const status = async () => (await pg.query<{ status: string }>('select status from public.customer_commercial_proposals where id = $1', [proposal.id])).rows[0].status;
    const send = async () => open.operator.db.from('customer_commercial_proposals').update({ status: 'sent' } as never).eq('id', proposal.id).select('id');
    const refusal = await withFeatureOff(FINANCE_FEATURES.quoting, send);
    expect(refused(refusal as never)).toBe(true);
    expect(await status()).toBe('draft');
    expect((await send()).error).toBeNull();
    expect(await status()).toBe('sent');
  });

  it('records a catalog item’s expected cost only with the Price book', async () => {
    const insert = async () => await open.operator.db.from('price_book_item_expected_costs').insert({ organization_id: open.org, item_id: open.itemId, description: `Fuel ${randomUUID().slice(0, 4)}`, amount_minor: 1_500, currency: 'CAD', created_by: open.operator.userId } as never);
    const count = async () => Number((await pg.query('select count(*) from public.price_book_item_expected_costs where item_id = $1', [open.itemId])).rows[0].count);
    const before = await count();
    // The operator manages costs without reading them, so the insert asks nothing back.
    expect((await withFeatureOff(FINANCE_FEATURES.priceBook, insert)).error?.code).toBe('42501');
    expect(await count()).toBe(before);
    expect((await insert()).error).toBeNull();
    expect(await count()).toBe(before + 1);
  });
});

describe('a member’s own permission is still required, and is asked first', () => {
  it('refuses a member without the Finance permissions every command, as a permission and not as a missing Feature', async () => {
    const reader = await member(open.org, open.owner, ['customer.read'], 'reader');
    const prepared = await Promise.all(OPERATIONS.map((operation) => operation.prepare?.(open)));
    const before = await ledger(open);
    for (const [index, operation] of OPERATIONS.entries()) {
      const result = await operation.run(reader, open, prepared[index]);
      expect(refused(result), operation.name).toBe(true);
      expect(result.error?.details, operation.name).not.toBe('feature_unavailable');
    }
    expect(await ledger(open)).toEqual(before);
  });

  it('refuses a member whose membership is suspended, writing nothing', async () => {
    const former = await member(open.org, open.owner, OPERATOR, 'former');
    await changeMembershipStatus(as(open.owner), { membershipId: former.membershipId, status: 'suspended' });
    const prepared = await Promise.all(OPERATIONS.map((operation) => operation.prepare?.(open)));
    const before = await ledger(open);
    for (const [index, operation] of OPERATIONS.entries()) {
      const result = await operation.run(former, open, prepared[index]);
      expect(refused(result), operation.name).toBe(true);
      expect(result.error?.details, operation.name).not.toBe('feature_unavailable');
    }
    expect(await ledger(open)).toEqual(before);
  });

  it('refuses another business’s records without saying what that business holds', async () => {
    const prepared = await Promise.all(OPERATIONS.map((operation) => operation.prepare?.(open)));
    const before = await ledger(open);
    for (const [index, operation] of OPERATIONS.entries()) {
      const result = await operation.run(other.operator, open, prepared[index]);
      expect(refused(result), operation.name).toBe(true);
      expect(result.error?.details, operation.name).not.toBe('feature_unavailable');
    }
    expect(await ledger(open)).toEqual(before);
  });
});

describe('the application path', () => {
  it('names the missing Feature in the domain commands, apart from a missing permission', async () => {
    const refusedBusiness = STATES.B.business!;
    await expect(buildCatalogProposal(as(refusedBusiness.operator), { organizationId: refusedBusiness.org, customerId: refusedBusiness.customerId, lines: [{ priceBookItemId: refusedBusiness.itemId, quantity: 1 }] }))
      .rejects.toMatchObject({ code: 'commercial_proposals.unavailable', message: 'Quoting is not available for this business.' });
    await expect(createPriceBookItem(as(refusedBusiness.operator), { organizationId: refusedBusiness.org, name: `Item ${randomUUID().slice(0, 6)}`, unit: 'visit', unitAmountMinor: 1_000 }))
      .rejects.toMatchObject({ code: 'prices.unavailable' });
    await expect(updatePriceBookItem(as(refusedBusiness.operator), { id: refusedBusiness.itemId, name: 'Renamed', unit: 'visit', unitAmountMinor: 1_000 }))
      .rejects.toMatchObject({ code: 'prices.unavailable' });
  });
});
