import { randomUUID } from 'node:crypto';
import { createClient, type PostgrestError, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { foundBusiness } from '@/tests/support/founding';
import { assignFixturePlan, createFixturePlanGranting, endFixtureTerm, removeFixturePlans } from '@/tests/support/plans';
import { availableFeatureKeys, disableOrganizationFeature, enableOrganizationFeature, organizationResolvedFeatureStates } from '@/lib/domain/catalogue/organization-plans';
import { INVOICING_FEATURE, invoicingAvailable } from '@/lib/application/finance/invoices';
import { issueDirectInvoice, issueInvoice, issueInvoiceFromProposal, recordPayment } from '@/lib/domain/billing/invoices';
import { issueSubscriptionInvoice } from '@/lib/domain/subscriptions/subscriptions';
import { acceptCommercialProposal, buildCatalogProposal, markCommercialProposalSent } from '@/lib/domain/customers/commercial-proposals';
import { claimProposalInvite, createProposalInvite } from '@/lib/domain/customers/proposal-invites';
import { createCustomer } from '@/lib/domain/customers/customers';
import { createPriceBookItem } from '@/lib/domain/pricing/price-book';
import { addPricedLine } from '@/lib/domain/pricing/prices';
import { createWorkItemType } from '@/lib/domain/work-items/types';
import { createWorkItemStatus } from '@/lib/domain/work-items/statuses';
import { createWorkItem } from '@/lib/domain/work-items/work-items';
import { createRole } from '@/lib/domain/tenancy/roles';
import { addMember, changeMembershipStatus } from '@/lib/domain/tenancy/members';
import { currentMembershipId } from '@/lib/domain/reception/inbox';
import { DomainError } from '@/lib/domain/errors';
import type { Capability } from '@/lib/domain/tenancy/capabilities';

/**
 * Invoicing follows the Feature a business holds (20261222120000), against real PostgreSQL with
 * signed-in members who hold only the invoicing permissions, never the owner.
 *
 * Every business is founded holding legacy Billing (`app.grant_founding_terms`). Each business here
 * makes its records while it still does, through the ordinary commands, and is then moved to the
 * state under test the way a business reaches it: its term lapses, GildOps assigns a Plan, or it
 * switches a Feature off. The five commands that issue an invoice or record a payment are then asked
 * in each state; a refusal must write nothing at all. The application's own answer
 * (`invoicingAvailable`, which `financeMutation` and the Finance screens ask) and the whole Feature
 * set the TypeScript resolver reports are held to the database's in every state.
 */

const SUPABASE_URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const CONNECTION = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY ?? '', options);
const tag = randomUUID().slice(0, 8);

type Person = { email: string; userId: string; db: SupabaseClient };
const as = (person: Person) => person.db as never;

async function account(label: string): Promise<Person> {
  const email = `invoice-entitlement-${label}-${randomUUID().slice(0, 8)}@example.test`;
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
let planWith: string;
let planWithout: string;

/** Billing's other Features without invoicing, so the legacy module-level answer and the Feature-level one differ. */
const WITHOUT_INVOICES = ['customer_profile', 'price_book', 'quote_creation', 'recurring_items', 'subscriptions'];
const OPERATOR: Capability[] = ['invoice.issue', 'payment.record', 'customer.read'];

async function member(org: string, by: Person, capabilities: Capability[], label: string): Promise<Person & { membershipId: string }> {
  const person = await account(label);
  const roleId = await createRole(as(by), { organizationId: org, name: `${label} ${randomUUID().slice(0, 6)}`, capabilities });
  await addMember(as(by), { organizationId: org, email: person.email, roleId });
  return { ...person, membershipId: (await currentMembershipId(as(person), { organizationId: org }))! };
}

function firstOfMonth(monthsAgo: number): string {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo, 1)).toISOString().slice(0, 10);
}

type Business = {
  label: string; owner: Person; operator: Person & { membershipId: string }; org: string;
  itemId: string; customerId: string; workToInvoice: string; invoiceToPay: string; proposalId: string; subscriptionId: string;
};

/** A business with everything each command needs, made while it holds its founding Billing term. */
async function business(label: string): Promise<Business> {
  const owner = await account(`${label}-owner`);
  const org = await foundBusiness({ ownerEmail: owner.email, name: `Invoice entitlement ${label} ${tag}`, currency: 'CAD', timezone: 'America/Toronto' });
  const db = as(owner);
  const operator = await member(org, owner, OPERATOR, `${label}-operator`);
  const itemId = await createPriceBookItem(db, { organizationId: org, name: 'Service visit', unit: 'visit', unitAmountMinor: 14_500 });
  const customerId = await createCustomer(db, { organizationId: org, name: `${label} Customer` });
  const typeId = await createWorkItemType(db, { organizationId: org, name: 'Service', schedulable: false });
  const statusId = await createWorkItemStatus(db, { organizationId: org, typeId, name: 'Open', position: 0 });
  const work = async (title: string) => {
    const id = await createWorkItem(db, { organizationId: org, statusId, title, customerId });
    await addPricedLine(db, { workItemId: id, priceBookItemId: itemId, quantity: 1 });
    return id;
  };
  const workToInvoice = await work('To invoice');
  const invoiceToPay = await issueInvoice(db, { workItemId: await work('Already invoiced') });

  const proposal = await buildCatalogProposal(db, { organizationId: org, customerId, lines: [{ priceBookItemId: itemId, quantity: 2 }] });
  await markCommercialProposalSent(db, { organizationId: org, proposalId: proposal.id });
  const visitor = createClient(SUPABASE_URL, process.env.SUPABASE_ANON_KEY ?? '', options);
  await claimProposalInvite(visitor as never, { token: await createProposalInvite(db, { customerId }) });
  await acceptCommercialProposal(visitor as never, { proposalId: proposal.id });

  const recurring = await owner.db.rpc('create_recurring_price_book_item', { p_organization_id: org, p_name: 'Monthly care', p_unit: 'month', p_description: '' });
  if (recurring.error) throw recurring.error;
  const priced = await owner.db.rpc('record_item_price', {
    p_organization_id: org, p_item_id: recurring.data, p_currency: 'CAD', p_amount_minor: 4_900, p_billing_interval: 'month',
    p_effective_from: new Date(Date.now() - 400 * 86_400_000).toISOString(), p_note: '',
  });
  if (priced.error) throw priced.error;
  const subscription = await owner.db.rpc('create_subscription', {
    p_organization_id: org, p_customer_id: customerId, p_item_id: recurring.data, p_currency: 'CAD', p_billing_interval: 'month', p_starts_on: firstOfMonth(1),
  });
  if (subscription.error) throw subscription.error;
  return { label, owner, operator, org, itemId, customerId, workToInvoice, invoiceToPay, proposalId: proposal.id, subscriptionId: subscription.data as string };
}

const featureId = async (key: string) => (await pg.query<{ id: string }>('select id from public.platform_catalog_features where key = $1', [key])).rows[0].id;
const holdPlan = (org: string, planId: string) => assignFixturePlan({ organizationId: org, planId, periodStart: '2020-01-01', periodEnd: '9999-12-31' });
const lapseBilling = (org: string) => endFixtureTerm({ organizationId: org, productKey: 'module:billing' });

type Command = 'issue_invoice' | 'issue_direct_invoice' | 'issue_invoice_from_proposal' | 'issue_subscription_invoice' | 'record_payment';
const COMMANDS: Command[] = ['issue_invoice', 'issue_direct_invoice', 'issue_invoice_from_proposal', 'issue_subscription_invoice', 'record_payment'];

/** One command as `who`, through the database contract a member's session reaches. */
function ask(command: Command, who: Person, b: Business, key: string = randomUUID()): PromiseLike<{ data: unknown; error: PostgrestError | null }> {
  const rpc = who.db.rpc.bind(who.db) as (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: PostgrestError | null }>;
  switch (command) {
    case 'issue_invoice': return rpc('issue_invoice', { p_work_item_id: b.workToInvoice, p_issued_at: null, p_due_at: null });
    case 'issue_direct_invoice': return rpc('issue_direct_invoice', { p_organization_id: b.org, p_customer_id: b.customerId, p_lines: [{ price_book_item_id: b.itemId, quantity: 1 }], p_issued_at: null, p_due_at: null, p_issuance_key: key });
    case 'issue_invoice_from_proposal': return rpc('issue_invoice_from_proposal', { p_proposal_id: b.proposalId, p_issued_at: null, p_due_at: null, p_issuance_key: key });
    case 'issue_subscription_invoice': return rpc('issue_subscription_invoice', { p_subscription_id: b.subscriptionId, p_due_at: null, p_issuance_key: key });
    case 'record_payment': return rpc('record_payment', { p_invoice_id: b.invoiceToPay, p_amount_minor: 1_000, p_received_at: null, p_note: null, p_provider: null, p_provider_reference: null });
  }
}

/** Everything a refused command might have touched: invoices, their lines, payments and their sum, and the event history. */
async function ledger(org: string) {
  const { rows } = await pg.query(
    `select (select count(*)::int from public.invoices where organization_id = $1) as invoices,
            (select count(*)::int from public.invoice_lines where organization_id = $1) as lines,
            (select count(*)::int from public.payments where organization_id = $1) as payments,
            (select coalesce(sum(amount_minor), 0)::bigint::text from public.payments where organization_id = $1) as paid,
            (select count(*)::int from public.events where organization_id = $1) as events,
            (select count(*)::int from public.work_items where organization_id = $1 and id in (select work_item_id from public.invoices where organization_id = $1)) as invoiced_work`,
    [org],
  );
  return rows[0];
}

/** What a successful command must have produced, read back as the database owner. */
async function produced(command: Command, b: Business, id: string) {
  if (command === 'record_payment') {
    const { rows } = await pg.query('select organization_id, invoice_id, amount_minor::int as amount, created_by from public.payments where id = $1', [id]);
    expect(rows[0]).toEqual({ organization_id: b.org, invoice_id: b.invoiceToPay, amount: 1_000, created_by: b.operator.userId });
    const event = await pg.query("select 1 from public.events where organization_id = $1 and action = 'payment.recorded' and payload->>'payment_id' = $2", [b.org, id]);
    expect(event.rowCount).toBe(1);
    return;
  }
  const source = { issue_invoice: 'work_item', issue_direct_invoice: 'direct', issue_invoice_from_proposal: 'proposal', issue_subscription_invoice: 'subscription' }[command];
  const { rows } = await pg.query(
    `select i.organization_id, i.source, i.customer_id, (select count(*)::int from public.invoice_lines l where l.invoice_id = i.id) as lines
       from public.invoices i where i.id = $1`,
    [id],
  );
  expect(rows[0]).toEqual({ organization_id: b.org, source, customer_id: b.customerId, lines: expect.any(Number) });
  expect(rows[0].lines).toBeGreaterThan(0);
}

/** The Features the database reports available, for the whole catalogue. */
async function databaseFeatures(org: string): Promise<string[]> {
  const { rows } = await pg.query<{ key: string }>('select key from public.platform_catalog_features where app.feature_available($1, key) order by key', [org]);
  return rows.map((row) => row.key);
}

type State = { name: string; invoicing: boolean; business?: Business; enter: (b: Business) => Promise<void> };
const STATES: Record<string, State> = {
  A: { name: 'A. a Plan that grants invoicing, and no legacy Billing', invoicing: true, enter: async (b) => { await lapseBilling(b.org); await holdPlan(b.org, planWith); } },
  B: { name: 'B. a Plan without invoicing', invoicing: false, enter: async (b) => { await lapseBilling(b.org); await holdPlan(b.org, planWithout); } },
  C: { name: 'C. no Plan, and legacy Billing still paid', invoicing: true, enter: async () => {} },
  D: { name: 'D. no Plan, and Billing wanted but no longer paid', invoicing: false, enter: async (b) => { await lapseBilling(b.org); } },
  E: { name: 'E. a Plan that grants invoicing, switched off by the business', invoicing: false, enter: async (b) => {
    await lapseBilling(b.org); await holdPlan(b.org, planWith);
    await disableOrganizationFeature(as(b.owner), { organizationId: b.org, featureId: await featureId(INVOICING_FEATURE) });
  } },
  F: { name: 'F. a Plan without invoicing, and an old legacy Billing purchase still paid', invoicing: false, enter: async (b) => { await holdPlan(b.org, planWithout); } },
};

let open: Business;
let other: Business;

beforeAll(async () => {
  pg = new Client({ connectionString: CONNECTION });
  await pg.connect();
  planWith = await createFixturePlanGranting({ key: `invoice_entitlement_with_${tag}`, label: `Invoicing ${tag}`, featureKeys: [...WITHOUT_INVOICES, INVOICING_FEATURE, 'invoice_history'] });
  planWithout = await createFixturePlanGranting({ key: `invoice_entitlement_without_${tag}`, label: `No invoicing ${tag}`, featureKeys: WITHOUT_INVOICES });
  plans.push(planWith, planWithout);
  for (const [letter, state] of Object.entries(STATES)) {
    state.business = await business(letter);
    await state.enter(state.business);
  }
  open = await business('open');
  await STATES.A.enter(open);
  other = await business('other');
  await STATES.A.enter(other);
}, 240_000);

afterAll(async () => {
  try {
    await removeFixturePlans(plans);
  } finally {
    await pg.end();
  }
});

describe('the shared requirement', () => {
  it('is not executable by a signed-in member, and refuses an unknown Feature or no business as a defect', async () => {
    const asked = await open.operator.db.schema('app' as never).rpc('require_feature' as never, { p_organization_id: open.org, p_feature_key: INVOICING_FEATURE } as never);
    expect(asked.error).not.toBeNull();
    await expect(pg.query("select app.require_feature($1, 'no_such_feature')", [open.org])).rejects.toMatchObject({ code: '22023' });
    await expect(pg.query("select app.require_feature(null, 'invoices')")).rejects.toMatchObject({ code: '42501' });
    await expect(pg.query("select app.require_feature($1, 'invoices')", [open.org])).resolves.toBeTruthy();
  });

  it('is what all five commands ask, with nothing of their own about Billing', async () => {
    for (const command of COMMANDS) {
      const { rows } = await pg.query<{ body: string }>(`select prosrc as body from pg_proc where oid = to_regproc('public.${command}')`);
      expect(rows[0].body).toContain("app.require_feature(");
      expect(rows[0].body).toContain("'invoices')");
      expect(rows[0].body).not.toContain('usable_modules');
    }
  });
});

describe.each(Object.entries(STATES))('state %s', (letter) => {
  const state = STATES[letter];
  const b = () => state.business!;

  it(`${STATES[letter].name}: the application and the database agree on invoicing (${STATES[letter].invoicing ? 'available' : 'unavailable'})`, async () => {
    expect(await invoicingAvailable(as(b().operator), b().org)).toBe(state.invoicing);
    expect((await databaseFeatures(b().org)).includes(INVOICING_FEATURE)).toBe(state.invoicing);
  });

  it(`${STATES[letter].name}: the TypeScript resolver and app.feature_available report the same Features`, async () => {
    const resolved = [...availableFeatureKeys(await organizationResolvedFeatureStates(as(b().operator), { organizationId: b().org }))].sort();
    expect(resolved).toEqual(await databaseFeatures(b().org));
  });

  it.each(COMMANDS)(`${STATES[letter].name}: %s ${STATES[letter].invoicing ? 'succeeds' : 'is refused and writes nothing'}`, async (command) => {
    const before = await ledger(b().org);
    const { data, error } = await ask(command, b().operator, b());
    if (state.invoicing) {
      expect(error).toBeNull();
      await produced(command, b(), data as string);
    } else {
      expect(error?.code).toBe('42501');
      expect(error?.details).toBe('feature_unavailable');
      expect(await ledger(b().org)).toEqual(before);
    }
  });
});

describe('the application path', () => {
  it('turns the refusal into its own sentence in every domain command, apart from a missing permission', async () => {
    const refused = STATES.B.business!;
    const before = await ledger(refused.org);
    const unavailable = { code: expect.stringMatching(/\.(unavailable|invoicing_unavailable)$/), message: 'Invoicing is not available for this business.' };
    await expect(issueInvoice(as(refused.operator), { workItemId: refused.workToInvoice })).rejects.toMatchObject(unavailable);
    await expect(issueDirectInvoice(as(refused.operator), { organizationId: refused.org, customerId: refused.customerId, lines: [{ priceBookItemId: refused.itemId, quantity: 1 }], issuanceKey: randomUUID() })).rejects.toMatchObject(unavailable);
    await expect(issueInvoiceFromProposal(as(refused.operator), { proposalId: refused.proposalId, issuanceKey: randomUUID() })).rejects.toMatchObject(unavailable);
    await expect(issueSubscriptionInvoice(as(refused.operator), { subscriptionId: refused.subscriptionId, issuanceKey: randomUUID() })).rejects.toMatchObject(unavailable);
    await expect(recordPayment(as(refused.operator), { invoiceId: refused.invoiceToPay, amountMinor: 1_000 })).rejects.toMatchObject(unavailable);
    expect(await ledger(refused.org)).toEqual(before);
    const error = await issueInvoice(as(refused.operator), { workItemId: refused.workToInvoice }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DomainError);
  });
});

describe('a member’s own permission is still required, and is the first thing asked', () => {
  it('refuses a member without invoice.issue every issuance, as a permission and not as a missing Feature, and lets them record a payment', async () => {
    const clerk = await member(open.org, open.owner, ['payment.record', 'customer.read'], 'clerk');
    const before = await ledger(open.org);
    for (const command of COMMANDS.filter((c) => c !== 'record_payment')) {
      const { error } = await ask(command, clerk, open);
      expect(error?.code).toBe('42501');
      expect(error?.details).not.toBe('feature_unavailable');
    }
    expect(await ledger(open.org)).toEqual(before);
    expect((await ask('record_payment', clerk, open)).error).toBeNull();
  });

  it('refuses a member who may issue but not record a payment, and lets them issue', async () => {
    const issuer = await member(open.org, open.owner, ['invoice.issue', 'customer.read'], 'issuer');
    const before = await ledger(open.org);
    const { error } = await ask('record_payment', issuer, open);
    expect(error?.code).toBe('42501');
    expect(error?.details).not.toBe('feature_unavailable');
    expect(await ledger(open.org)).toEqual(before);
    expect((await ask('issue_direct_invoice', issuer, open)).error).toBeNull();
  });

  it('refuses a member whose membership is suspended, every command, writing nothing', async () => {
    const former = await member(open.org, open.owner, OPERATOR, 'former');
    await changeMembershipStatus(as(open.owner), { membershipId: former.membershipId, status: 'suspended' });
    const before = await ledger(open.org);
    for (const command of COMMANDS) {
      const { error } = await ask(command, former, open);
      expect(error?.code).toBe('42501');
      expect(error?.details).not.toBe('feature_unavailable');
    }
    expect(await ledger(open.org)).toEqual(before);
  });

  it('refuses another business’s records without saying whether that business has invoicing', async () => {
    const before = await ledger(open.org);
    for (const command of COMMANDS) {
      const { error } = await ask(command, other.operator, open);
      expect(error?.code).toBe('42501');
      expect(error?.details).not.toBe('feature_unavailable');
    }
    expect(await ledger(open.org)).toEqual(before);
  });
});

describe('a business cannot give itself invoicing', () => {
  it('leaves an owner who switches Billing on without paying, or writes a purchase, without invoicing', async () => {
    const lapsed = STATES.D.business!;
    const wanted = await lapsed.owner.db.from('organization_modules').select('module_key').eq('organization_id', lapsed.org).eq('module_key', 'billing');
    expect(wanted.data).toHaveLength(1);
    const term = await lapsed.owner.db.from('organization_commercial_terms').insert({
      organization_id: lapsed.org, product_key: 'module:billing', period_start: '2020-01-01', period_end: '9999-12-31', price_minor: 0, recorded_by: lapsed.owner.userId,
    } as never);
    expect(term.error?.code).toBe('42501');
    const plan = await lapsed.owner.db.from('organization_plan_assignments').insert({
      organization_id: lapsed.org, plan_id: planWith, plan_kind: 'plan', period_start: '2020-01-01', period_end: '9999-12-31', assigned_by: lapsed.owner.userId,
    } as never);
    expect(plan.error?.code).toBe('42501');
    expect(await invoicingAvailable(as(lapsed.owner), lapsed.org)).toBe(false);
    expect((await ask('issue_direct_invoice', lapsed.owner, lapsed)).error?.details).toBe('feature_unavailable');
  });
});

describe('a retried issuance after invoicing is switched off', () => {
  it('returns the same invoice while invoicing is available, is refused while it is off, keeps the invoice readable, and returns it again when it is back', async () => {
    const key = randomUUID();
    const first = await ask('issue_direct_invoice', open.operator, open, key);
    expect(first.error).toBeNull();
    expect((await ask('issue_direct_invoice', open.operator, open, key)).data).toBe(first.data);
    const invoicing = await featureId(INVOICING_FEATURE);

    await disableOrganizationFeature(as(open.owner), { organizationId: open.org, featureId: invoicing });
    const before = await ledger(open.org);
    const retried = await ask('issue_direct_invoice', open.operator, open, key);
    expect(retried.error).toMatchObject({ code: '42501', details: 'feature_unavailable' });
    expect(await ledger(open.org)).toEqual(before);
    const read = await open.operator.db.from('invoices').select('id, number').eq('id', first.data as string);
    expect(read.data).toHaveLength(1);

    await enableOrganizationFeature(as(open.owner), { organizationId: open.org, featureId: invoicing });
    expect((await ask('issue_direct_invoice', open.operator, open, key)).data).toBe(first.data);
  });
});
