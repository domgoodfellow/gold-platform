import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CAPABILITIES } from '@/lib/domain/tenancy/capabilities';

/**
 * A lead followed to the sale (ADR-076): a response becomes a lead, the lead a contact, then an
 * opportunity or a job, then an invoice and a payment, each naming the record it came from.
 *
 * One transaction on one connection, rolled back at the end, with each command run as the person
 * who would run it. No account service is needed: the people are rows this transaction adds.
 */

const pg = new Client({ connectionString: process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
const owner = randomUUID(), stranger = randomUUID(), visitor = randomUUID(), reader = randomUUID();
const DEFINITION = {
  title: 'Ask us', submitLabel: 'Send', confirmation: { title: 'Thanks', message: 'We will reply.' },
  fields: [
    { id: 'company', type: 'short_text', label: 'Company name' },
    { id: 'who', type: 'short_text', label: 'Your name', required: true },
    { id: 'mail', type: 'email', label: 'Email' },
    { id: 'tel', type: 'phone', label: 'Phone' },
  ],
};
const ANSWERS = { company: 'Snow Co', who: 'Marie Roy', mail: 'marie@example.test' };
let org: string, type: string, status: string, service: string, plan: string;

type Row = Record<string, unknown>;
async function as<T = Row>(who: string, sql: string, params: unknown[] = []): Promise<T> {
  await pg.query('set local role authenticated');
  await pg.query("select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)", [JSON.stringify({ sub: who, role: 'authenticated' }), who]);
  const { rows } = await pg.query(sql, params);
  await pg.query('reset role');
  return rows[0] as T;
}
/** Runs something that must be refused, without ending the transaction it runs in. */
async function refused(run: () => Promise<unknown>): Promise<string> {
  await pg.query('savepoint attempt');
  try {
    await run();
  } catch (error) {
    await pg.query('rollback to savepoint attempt');
    return (error as Error).message;
  }
  throw new Error('That was allowed.');
}
const value = async <T = string>(who: string, call: string, params: unknown[] = []) => (await as<{ v: T }>(who, `select ${call} as v`, params)).v;
const leads = (filters: Row = {}, who = owner) => value<{ total: number; leads: Array<Row & { id: string }> }>(who, 'public.read_leads($1, $2)', [org, filters]);

async function form(name: string, template: string | null = null) {
  const id = randomUUID(), revision = randomUUID();
  const key = (await pg.query('insert into public.forms (organization_id, id, name, slug, created_from_template_key, created_by) values ($1,$2,$3,$4,$5,$6) returning public_key', [org, id, name, `f-${id.slice(0, 8)}`, template, owner])).rows[0].public_key as string;
  await pg.query("insert into public.form_revisions (organization_id, form_id, id, revision_number, status, definition, created_by, published_at, published_by) values ($1,$2,$3,1,'published',$4,$5,now(),$5)", [org, id, revision, DEFINITION, owner]);
  await pg.query('update public.forms set current_published_revision_id = $1 where id = $2', [revision, id]);
  return { id, revision, key };
}
const respond = (f: { revision: string; key: string }, answers: Row = ANSWERS) =>
  value(visitor, 'public.submit_public_form_by_key($1,$2,$3,$4)', [f.key, f.revision, answers, 'website']);
const giveContact = (lead: string, name: string) =>
  value(owner, 'public.marketing_command($1,$2,$3)', [org, 'inquiry.handoff', { id: lead, create: 'true', name }]);
const contactOf = async (lead: string) => (await leads({ id: lead })).leads[0].contactId as string;
const opportunity = (contact: string, lead: string | null) =>
  as<{ id: string }>(owner, 'insert into public.opportunities (organization_id, customer_id, title, created_by, source_inquiry_id) values ($1,$2,$3,$4,$5) returning id', [org, contact, 'Snow contract', owner, lead]).then((row) => row.id);
const job = (origin: { opportunity?: string; lead?: string }, who = owner, item: string | null = null) =>
  value(who, 'public.create_work_from_origin($1,$2,$3,$4,$5,null,null,null,$6,$7,$8)', [org, origin.opportunity ?? null, origin.lead ?? null, 'Clear the yard', status, {}, item, 2]);
/** Priced, invoiced and paid, as Work and Finance do it. */
async function invoiceAndPay(work: string) {
  const invoice = await value(owner, 'public.issue_invoice($1, null, null)', [work]);
  const { rows } = await pg.query('select coalesce(sum(unit_amount_minor * quantity),0)::bigint as total from public.invoice_lines where invoice_id = $1', [invoice]);
  await value(owner, 'public.record_payment($1,$2,now(),$3,$4,$5)', [invoice, rows[0].total, 'cash', '', '']);
  return invoice;
}

describe('a lead is followed to the sale', () => {
  // Each test keeps what it did for the next; a failed one is undone so the next still runs.
  beforeEach(async () => { await pg.query('savepoint test'); });
  afterEach(async ({ task }) => { if (task.result?.state === 'fail') await pg.query('rollback to savepoint test'); });
  beforeAll(async () => {
    await pg.connect();
    await pg.query('begin');
    for (const [id, name] of [[owner, 'owner'], [stranger, 'stranger'], [visitor, 'visitor'], [reader, 'reader']]) {
      await pg.query('insert into auth.users (id, email) values ($1, $2)', [id, `${name}-${id}@example.test`]);
    }
    const found = async (who: string, name: string) => {
      const id = randomUUID();
      await pg.query("insert into public.organizations (id, name, slug, currency, timezone, created_by) values ($1,$2,$3,'CAD','America/Toronto',$4)", [id, name, `o-${id.slice(0, 8)}`, who]);
      const role = await pg.query('insert into public.roles (organization_id, name, capabilities, created_by) values ($1,$2,$3,$4) returning id', [id, 'Admin', CAPABILITIES, who]);
      await pg.query('insert into public.memberships (organization_id, user_id, role_id, display_name, created_by) values ($1,$2,$3,$4,$2)', [id, who, role.rows[0].id, name]);
      return id;
    };
    org = await found(owner, 'Snow business');
    await found(stranger, 'Another business');
    const role = await pg.query("insert into public.roles (organization_id, name, capabilities, created_by) values ($1,'Crew',$2,$3) returning id", [org, ['work_item.create'], owner]);
    await pg.query("insert into public.memberships (organization_id, user_id, role_id, display_name, created_by) values ($1,$2,$3,'Crew',$2)", [org, reader, role.rows[0].id]);
    plan = (await pg.query("select id from public.platform_plans where label = 'GildOps Internal'")).rows[0].id;
    await pg.query("insert into public.organization_plan_assignments (organization_id, plan_id, plan_kind, period_start, period_end, assigned_by) values ($1,$2,'plan',current_date,'9999-12-31',$3)", [org, plan, owner]);
    type = (await pg.query("insert into public.work_item_types (organization_id, name, schedulable, created_by) values ($1,'Snow removal',false,$2) returning id", [org, owner])).rows[0].id;
    status = (await pg.query("insert into public.work_item_statuses (organization_id, type_id, name, position, created_by) values ($1,$2,'Booked',0,$3) returning id", [org, type, owner])).rows[0].id;
    service = (await pg.query("insert into public.price_book_items (organization_id, name, unit, unit_amount_minor, currency, created_by, delivery_type_id) values ($1,'Snow removal','visit',12500,'CAD',$2,$3) returning id", [org, owner, type])).rows[0].id;
  });
  afterAll(async () => {
    await pg.query('rollback');
    await pg.end();
  });

  it('makes an ordinary website response a lead with no campaign, and reads who it is from its answers', async () => {
    await respond(await form('Quote request'));
    const { total, leads: found } = await leads();
    expect(total).toBe(1);
    expect(found[0]).toMatchObject({ status: 'new', campaignId: null, formName: 'Quote request', source: 'website', contactId: null });
    expect(found[0].person).toEqual({ name: 'Marie Roy', email: 'marie@example.test', phone: null });
    expect((await leads({ q: 'marie@' })).total).toBe(1);
    expect((await leads({ q: 'nobody' })).total).toBe(0);
  });

  it('leaves feedback out, and follows a form’s own setting', async () => {
    const before = (await leads()).total;
    const feedback = await form('How did we do?', 'customer_feedback');
    await respond(feedback);
    expect((await leads()).total).toBe(before);
    await value(owner, 'public.set_form_creates_leads($1,$2,true)', [org, feedback.id]);
    await respond(feedback);
    expect((await leads()).total).toBe(before + 1);
    expect(await refused(() => value(stranger, 'public.set_form_creates_leads($1,$2,true)', [org, feedback.id]))).toBeTruthy();
  });

  it('credits a campaign’s response to it, even from a form that makes no leads of its own', async () => {
    const f = await form('Survey', 'customer_feedback');
    const campaign = await value(owner, 'public.marketing_command($1,$2,$3)', [org, 'campaign.create', { name: 'Winter', objective: 'lead_generation' }]);
    await value(owner, 'public.marketing_command($1,$2,$3)', [org, 'campaign.form', { id: campaign, form: f.id }]);
    await value(owner, 'public.marketing_command($1,$2,$3)', [org, 'campaign.status', { id: campaign, status: 'active' }]);
    const token = (await pg.query('select token from public.marketing_campaign_forms where campaign_id = $1', [campaign])).rows[0].token;
    const request = randomUUID();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await value(visitor, 'public.submit_marketing_form($1,$2,$3,$4,$5,$6,$7)', [f.key, f.revision, ANSWERS, 'hosted', token, { utm_source: 'newsletter' }, request]);
    }
    const credited = await leads({ campaign });
    expect(credited.total).toBe(1);
    expect(credited.leads[0]).toMatchObject({ campaignName: 'Winter', context: { utm_source: 'newsletter' } });

    // Campaign lead -> contact -> opportunity -> job -> invoice -> payment, with every link readable back.
    const lead = credited.leads[0].id;
    await giveContact(lead, 'Marie Roy');
    const contact = await contactOf(lead);
    const deal = await opportunity(contact, lead);
    const work = await job({ opportunity: deal }, owner, service);
    const invoice = await invoiceAndPay(work);
    const { rows } = await pg.query(
      `select c.name as campaign, i.id as lead, o.id as deal, w.id as work, w.customer_id as contact, v.id as invoice, sum(p.amount_minor)::int as paid
         from public.payments p join public.invoices v on v.id = p.invoice_id join public.work_items w on w.id = v.work_item_id
         join public.opportunities o on o.id = w.source_opportunity_id join public.marketing_inquiries i on i.id = o.source_inquiry_id
         join public.marketing_campaigns c on c.id = i.campaign_id where v.id = $1 group by 1,2,3,4,5,6`, [invoice]);
    expect(rows).toEqual([{ campaign: 'Winter', lead, deal, work, contact, invoice, paid: 25_000 }]);
    expect((await leads({ id: lead })).leads[0].opportunities).toEqual([{ id: deal, title: 'Snow contract' }]);
  });

  it('goes straight from a plain website lead to a paid job', async () => {
    await respond(await form('Contact us'), { who: 'Luc Ouellet' });
    const lead = (await leads({ q: 'Luc' })).leads[0].id;
    expect(await refused(() => job({ lead }))).toContain('no contact yet');
    await giveContact(lead, 'Luc Ouellet');
    const work = await job({ lead }, owner, service);
    await invoiceAndPay(work);
    expect((await leads({ id: lead })).leads[0].jobs).toEqual([{ id: work, title: 'Clear the yard' }]);
  });

  it('starts a subscription from an opportunity, for its contact', async () => {
    const lead = (await leads({ q: 'Luc' })).leads[0].id;
    const contact = await contactOf(lead);
    const deal = await opportunity(contact, lead);
    const item = (await pg.query("insert into public.price_book_items (organization_id, name, unit, unit_amount_minor, currency, created_by, pricing_model) values ($1,'Season','month',null,null,$2,'recurring') returning id", [org, owner])).rows[0].id;
    const sub = await value(owner, "public.create_subscription_from_opportunity($1,$2,$3,'CAD','month',current_date,null,1,9900,'')", [org, deal, item]);
    const { rows } = await pg.query('select customer_id, source_opportunity_id from public.subscriptions where id = $1', [sub]);
    expect(rows).toEqual([{ customer_id: contact, source_opportunity_id: deal }]);
  });

  it('never links across contacts, never moves an origin, and allows only one', async () => {
    const lead = (await leads({ q: 'Luc' })).leads[0].id;
    const contact = await contactOf(lead);
    const other = (await pg.query("insert into public.contacts (organization_id, name, created_by) values ($1,'Someone else',$2) returning id", [org, owner])).rows[0].id;
    expect(await refused(() => opportunity(other, lead))).toContain('that contact');
    const deal = await opportunity(contact, lead);
    const work = await job({ opportunity: deal });
    expect(await refused(() => pg.query('update public.work_items set customer_id = $1 where id = $2', [other, work]))).toContain('contact comes from');
    expect(await refused(() => pg.query('update public.work_items set source_opportunity_id = null where id = $1', [work]))).toContain('cannot be changed');
    expect(await refused(() => pg.query('update public.opportunities set source_inquiry_id = null where id = $1', [deal]))).toContain('cannot be changed');
    expect(await refused(() => job({ opportunity: deal, lead }))).toContain('one lead or one opportunity');
  });

  it('shows leads only to those who may see contacts or marketing, and to nobody outside', async () => {
    const lead = (await leads({ q: 'Luc' })).leads[0].id;
    expect(await refused(() => leads({}, reader))).toContain('cannot see leads');
    expect(await refused(() => leads({}, stranger))).toContain('cannot see leads');
    expect(await refused(() => job({ lead }, reader))).toContain('cannot see leads');
    expect(await refused(() => job({ lead }, stranger))).toBeTruthy();
    expect((await as<{ n: string }>(reader, 'select count(*) as n from public.marketing_inquiries')).n).toBe('0');
    await pg.query("update public.roles set capabilities = array['customer.read'] where organization_id = $1 and name = 'Crew'", [org]);
    expect((await leads({}, reader)).total).toBeGreaterThan(0);
    expect(await refused(() => value(reader, 'public.marketing_command($1,$2,$3)', [org, 'inquiry.review', { id: lead, status: 'disqualified' }]))).toContain('cannot change leads');
    expect(await refused(() => value(reader, 'public.marketing_command($1,$2,$3)', [org, 'campaign.create', { name: 'No', objective: 'awareness' }]))).toBeTruthy();
  });

  it('leaves an ordinary job, with no origin, as it was', async () => {
    const id = await value(owner, 'public.create_work_item($1,$2,$3,null,null,null,null,$4)', [org, 'Walk-in', status, {}]);
    const { rows } = await pg.query('select source_opportunity_id, source_inquiry_id from public.work_items where id = $1', [id]);
    expect(rows).toEqual([{ source_opportunity_id: null, source_inquiry_id: null }]);
  });

  it('records a usage cost at a rate for the whole unit, never at one of its parts', async () => {
    const provider = `t${randomUUID().slice(0, 8)}`, whole = `m_${randomUUID().slice(0, 8)}`, parts = `p_${randomUUID().slice(0, 8)}`;
    await pg.query('insert into public.platform_providers (key, label) values ($1,$1)', [provider]);
    for (const key of [whole, `${whole}_part`, parts, `${parts}_a`, `${parts}_b`]) await pg.query("insert into public.platform_provider_cost_meters (key, service, unit, label) values ($1,'Test','minute',$1)", [key]);
    for (const id of [whole, parts]) await pg.query("insert into public.platform_meters (id, unit, description, label) values ($1,'minute','Test',$1)", [id]);
    let age = 60;
    const rate = (meter: string, service: string, micros: number, until: string | null = null) =>
      pg.query("insert into public.platform_provider_rates (provider_key, meter_id, cost_meter_key, currency, unit_amount_micros, effective_from, effective_to, approval_state, source) values ($1,$2,$3,'USD',$4, now() - make_interval(secs => $5), $6, 'approved', 'test')", [provider, meter, service, micros, age--, until]);
    const at = async (meter: string) => (await pg.query('select unit_amount_micros::int as v from app.provider_rate_at($1,$2)', [provider, meter])).rows[0]?.v ?? null;

    await rate(whole, whole, 100);
    await rate(whole, `${whole}_part`, 7);
    expect(await at(whole)).toBe(100);
    await rate(whole, whole, 120);
    expect(await at(whole)).toBe(120);

    await rate(parts, `${parts}_a`, 40);
    expect(await at(parts)).toBe(40);
    await rate(parts, `${parts}_b`, 5);
    expect(await at(parts)).toBeNull();
    await pg.query('update public.platform_provider_rates set effective_to = now() where cost_meter_key = $1', [`${parts}_b`]);
    expect(await at(parts)).toBe(40);
  });
});
