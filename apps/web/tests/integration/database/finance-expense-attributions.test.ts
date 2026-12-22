import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@/lib/db/types';
import { foundBusiness } from '@/tests/support/founding';
import { grantHomeVerificationPlan } from '@/tests/support/home-fixture';
import { setModuleEnabled } from '@/lib/domain/tenancy/modules';
import { createRole } from '@/lib/domain/tenancy/roles';
import { addMember } from '@/lib/domain/tenancy/members';
import { createContact } from '@/lib/domain/contacts/contacts';
import { createWorkItemType } from '@/lib/domain/work-items/types';
import { listWorkItemStatuses } from '@/lib/domain/work-items/statuses';
import { createWorkItem } from '@/lib/domain/work-items/work-items';
import { commandMarketing } from '@/lib/domain/marketing/marketing';
import { expenseCategories, expenseQuery, inspectExpense, listExpenses } from '@/lib/domain/finance/expenses';
import { attributeExpense, attributionChoices, listExpenseAttributions, removeExpenseAttribution, type AttributionKind } from '@/lib/domain/finance/expense-attributions';

/**
 * Finance Slice 1A attribution foundation against real PostgreSQL and RLS: typed same-business
 * targets, no amount on a link, one count per expense in organization totals, Work costs left with
 * Work, links that follow the expense through corrections, and each target's own read permission.
 */
const pg = new Client(process.env.SUPABASE_DB_URL!);
const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
async function actor() {
  const email = `attribution-${randomUUID()}@example.test`, password = randomUUID();
  const user = await admin.auth.admin.createUser({ email, password, email_confirm: true }); if (user.error) throw user.error;
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } }) as Db;
  const login = await db.auth.signInWithPassword({ email, password }); if (login.error) throw login.error;
  return { db, email, id: user.data.user.id };
}
type Actor = Awaited<ReturnType<typeof actor>>;
let owner: Actor, reader: Actor, bookkeeper: Actor, outsider: Actor;
let org: string, other: string, category: string;
const target: Record<AttributionKind, string> = { contact: '', work_item: '', work_type: '', campaign: '' };
let foreignWorkItem: string, foreignExpense: string;

async function work(db: Db, organizationId: string, title: string) {
  const type = await createWorkItemType(db, { organizationId, name: `${title} type`, schedulable: false, withStarterStages: true });
  const status = (await listWorkItemStatuses(db, { organizationId, typeId: type }))[0].id;
  return { type, item: await createWorkItem(db, { organizationId, title, statusId: status }) };
}
async function record(db: Db, organizationId: string, categoryId: string, patch: Record<string, unknown> = {}) {
  const result = await db.rpc('record_expense', { p_organization_id: organizationId, p_request_id: randomUUID(), p_confirmed: true,
    p_entry: { supplier: 'Example supplier', description: 'Attributed materials', amount_minor: 50000, currency: 'CAD', incurred_on: '2026-12-10', classification: 'cogs', category_id: categoryId, ...patch } });
  if (result.error) throw result.error;
  return result.data!;
}
const link = (db: Db, expenseId: string, kind: AttributionKind, targetId = target[kind], organizationId = org) => db.rpc('attribute_expense', { p_organization_id: organizationId, p_expense_id: expenseId, p_kind: kind, p_target_id: targetId });

describe('expense attribution against real PostgreSQL and RLS', () => {
  beforeAll(async () => {
    await pg.connect(); owner = await actor(); reader = await actor(); bookkeeper = await actor(); outsider = await actor();
    org = await foundBusiness({ ownerEmail: owner.email, name: 'Attribution verification', currency: 'CAD' });
    other = await foundBusiness({ ownerEmail: outsider.email, name: 'Other attribution business', currency: 'CAD' });
    for (const [organizationId, db] of [[org, owner.db], [other, outsider.db]] as const) {
      await grantHomeVerificationPlan(organizationId); await setModuleEnabled(db, { organizationId, key: 'billing', enabled: true });
      const seeded = await db.rpc('seed_expense_categories', { p_organization_id: organizationId }); if (seeded.error) throw seeded.error;
    }
    category = (await expenseCategories(owner.db, org))[0].id;
    target.contact = (await createContact(owner.db, { organizationId: org, name: 'Attributed Contact' }));
    const job = await work(owner.db, org, 'Attributed job'); target.work_item = job.item; target.work_type = job.type;
    target.campaign = await commandMarketing(owner.db, org, 'campaign.create', { name: 'Attributed campaign', objective: 'awareness', channels: ['manual'] }) as string;
    foreignWorkItem = (await work(outsider.db, other, 'Foreign job')).item;
    foreignExpense = await record(outsider.db, other, (await expenseCategories(outsider.db, other))[0].id);
    const readOnly = await createRole(owner.db, { organizationId: org, name: 'Expense reader', capabilities: ['financial_record.read'] });
    await addMember(owner.db, { organizationId: org, email: reader.email, displayName: 'Reader', roleId: readOnly });
    const books = await createRole(owner.db, { organizationId: org, name: 'Bookkeeper', capabilities: ['financial_record.read', 'financial_record.manage'] });
    await addMember(owner.db, { organizationId: org, email: bookkeeper.email, displayName: 'Bookkeeper', roleId: books });
  }, 180000);
  afterAll(async () => { await pg.end(); });

  it('links each supported kind with its name and destination', async () => {
    const expense = await record(owner.db, org, category, { description: 'All kinds' });
    for (const kind of ['contact', 'work_item', 'work_type', 'campaign'] as const) await attributeExpense(owner.db, { organizationId: org, expenseId: expense, kind, targetId: target[kind] });
    const links = await listExpenseAttributions(owner.db, org, expense);
    expect(links.map(link => [link.kind, link.name])).toEqual([['contact', 'Attributed Contact'], ['work_item', 'Attributed job'], ['work_type', 'Attributed job type'], ['campaign', 'Attributed campaign']]);
    expect(links.find(link => link.kind === 'work_item')?.href).toBe(`/organizations/${org}/work/${target.work_item}`);
    expect((await inspectExpense(owner.db, org, expense))?.attributions).toHaveLength(4);
    const events = await pg.query("select count(*)::int n from public.events where organization_id=$1 and entity_id=$2 and action='expense.attributed'", [org, expense]);
    expect(events.rows[0].n).toBe(4);
  });

  it('keeps one link per expense and record, also under concurrent requests', async () => {
    const expense = await record(owner.db, org, category, { description: 'Repeated link' });
    const [a, b] = await Promise.all([link(owner.db, expense, 'work_item'), link(owner.db, expense, 'work_item')]);
    expect(a.error).toBeNull(); expect(b.error).toBeNull(); expect(a.data).toBe(b.data);
    expect((await link(owner.db, expense, 'work_item')).data).toBe(a.data);
    expect(await listExpenseAttributions(owner.db, org, expense)).toHaveLength(1);
  });

  it('counts an expense once in organization totals however many records it is linked to', async () => {
    const description = `Counted once ${randomUUID()}`;
    const expense = await record(owner.db, org, category, { description, amount_minor: 12345 });
    const before = await listExpenses(owner.db, org, expenseQuery({ q: description }));
    for (const kind of ['contact', 'work_item', 'work_type', 'campaign'] as const) expect((await link(owner.db, expense, kind)).error).toBeNull();
    const after = await listExpenses(owner.db, org, expenseQuery({ q: description }));
    expect(after.total).toBe(1); expect(after.totals).toEqual(before.totals);
    expect(after.totals).toEqual([{ currency: 'CAD', classification: 'cogs', amount_minor: '12345' }]);
  });

  it('leaves Work costs as the Work source: no copy either way and unchanged recorded cost', async () => {
    const { item } = await work(owner.db, org, 'Costed job');
    const cost = await owner.db.rpc('record_work_item_cost', { p_work_item_id: item, p_description: 'Parts', p_amount_minor: 7000, p_incurred_at: '2026-12-10T12:00:00Z' });
    expect(cost.error).toBeNull();
    const incurred = async () => (await owner.db.rpc('invoiced_and_incurred', { p_organization_id: org, p_grouping: 'service' })).data?.reduce((sum, row) => sum + Number(row.incurred_minor), 0);
    const workCostsBefore = (await owner.db.from('work_item_costs').select('id,amount_minor').eq('work_item_id', item)).data;
    const incurredBefore = await incurred();
    const expensesBefore = (await owner.db.from('expenses').select('id').eq('organization_id', org)).data!.length;
    const expense = await record(owner.db, org, category, { description: 'Subcontractor for costed job' });
    expect((await link(owner.db, expense, 'work_item', item)).error).toBeNull();
    expect((await owner.db.from('work_item_costs').select('id,amount_minor').eq('work_item_id', item)).data).toEqual(workCostsBefore);
    expect(await incurred()).toBe(incurredBefore);
    expect((await owner.db.from('expenses').select('id').eq('organization_id', org)).data!.length).toBe(expensesBefore + 1);
  });

  it('follows the expense through corrections without duplicating its links', async () => {
    const expense = await record(owner.db, org, category, { description: 'Corrected later' });
    expect((await link(owner.db, expense, 'campaign')).error).toBeNull();
    const corrected = await owner.db.rpc('record_expense', { p_organization_id: org, p_request_id: randomUUID(), p_confirmed: true, p_mode: 'reclassify', p_original_id: expense, p_entry: { classification: 'opex', category_id: category, reason: 'Marketing spend' } });
    expect(corrected.error).toBeNull();
    const replacement = await inspectExpense(owner.db, org, corrected.data!);
    expect(replacement?.attributions.map(link => link.kind)).toEqual(['campaign']);
    // Linking through the replacement names the same expense, so it is the same link.
    const again = await link(owner.db, corrected.data!, 'campaign');
    expect(again.data).toBe(replacement?.attributions[0].id);
    const rows = await pg.query('select expense_id from public.expense_attributions where organization_id=$1 and marketing_campaign_id=$2 and expense_id=$3', [org, target.campaign, expense]);
    expect(rows.rows).toHaveLength(1);
  });

  it('removes a link with an event and refuses a second removal', async () => {
    const expense = await record(owner.db, org, category, { description: 'Link removed' });
    const id = (await link(owner.db, expense, 'contact')).data!;
    await removeExpenseAttribution(owner.db, { organizationId: org, attributionId: id });
    expect(await listExpenseAttributions(owner.db, org, expense)).toEqual([]);
    await expect(removeExpenseAttribution(owner.db, { organizationId: org, attributionId: id })).rejects.toThrow('already removed');
    const events = await pg.query("select payload from public.events where organization_id=$1 and entity_id=$2 and action='expense.attribution_removed'", [org, expense]);
    expect(events.rows[0].payload).toMatchObject({ kind: 'contact', target_id: target.contact });
  });

  it('keeps a linked contact from deletion until the link is removed', async () => {
    const contact = (await createContact(owner.db, { organizationId: org, name: 'Retained Contact' }));
    const expense = await record(owner.db, org, category, { description: 'Retains contact' });
    const id = (await link(owner.db, expense, 'contact', contact)).data!;
    expect((await owner.db.rpc('contact_removal_check', { p_organization_id: org, p_contact_id: contact })).data).toMatchObject({ retained: ['finance'] });
    await removeExpenseAttribution(owner.db, { organizationId: org, attributionId: id });
    expect((await owner.db.rpc('contact_removal_check', { p_organization_id: org, p_contact_id: contact })).data).toMatchObject({ retained: [] });
  });

  it('refuses another business’s records, expenses and members', async () => {
    const expense = await record(owner.db, org, category, { description: 'Tenant boundary' });
    expect((await link(owner.db, expense, 'work_item', foreignWorkItem)).error?.code).toBe('22023');
    expect((await link(owner.db, foreignExpense, 'work_item')).error?.code).toBe('22023');
    expect((await link(outsider.db, expense, 'work_item')).error?.code).toBe('42501');
    expect((await outsider.db.from('expense_attributions').select('id').eq('organization_id', org)).data).toEqual([]);
    expect((await link(owner.db, expense, 'contact', randomUUID())).error?.code).toBe('22023');
    expect((await owner.db.rpc('attribute_expense', { p_organization_id: org, p_expense_id: expense, p_kind: 'support_case', p_target_id: target.work_item })).error?.code).toBe('22023');
  });

  it('lets a reader see links and gives each target its own read permission', async () => {
    const expense = await record(owner.db, org, category, { description: 'Permission boundary' });
    for (const kind of ['contact', 'work_item', 'campaign'] as const) expect((await link(owner.db, expense, kind)).error).toBeNull();
    expect((await link(reader.db, expense, 'work_type')).error?.code).toBe('42501');
    const seen = await listExpenseAttributions(reader.db, org, expense);
    expect(seen.map(link => [link.kind, link.name, link.href === null])).toEqual([['contact', null, true], ['work_item', 'Attributed job', false], ['campaign', null, true]]);
    // Managing expenses does not add the right to read contacts or campaigns.
    expect((await link(bookkeeper.db, expense, 'contact')).error?.code).toBe('42501');
    expect((await link(bookkeeper.db, expense, 'campaign')).error?.code).toBe('42501');
    expect((await link(bookkeeper.db, expense, 'work_type')).error).toBeNull();
    expect((await attributionChoices(bookkeeper.db, org, 'contact', '')).rows).toEqual([]);
  });

  it('accepts writes only through the commands and exactly one typed target per link', async () => {
    const expense = await record(owner.db, org, category, { description: 'Direct writes' });
    expect((await owner.db.from('expense_attributions').insert({ organization_id: org, expense_id: expense, work_item_id: target.work_item, created_by: owner.id })).error?.code).toBe('42501');
    const id = (await link(owner.db, expense, 'work_item')).data!;
    expect((await owner.db.from('expense_attributions').delete().eq('id', id)).error?.code).toBe('42501');
    expect(await listExpenseAttributions(owner.db, org, expense)).toHaveLength(1);
    await expect(pg.query('insert into public.expense_attributions(organization_id,expense_id,work_item_id,contact_id,created_by) values($1,$2,$3,$4,$5)', [org, expense, target.work_item, target.contact, owner.id])).rejects.toThrow(/one_target/);
    await expect(pg.query('insert into public.expense_attributions(organization_id,expense_id,created_by) values($1,$2,$3)', [org, expense, owner.id])).rejects.toThrow(/one_target/);
    await expect(pg.query('insert into public.expense_attributions(organization_id,expense_id,work_item_id,created_by) values($1,$2,$3,$4)', [org, expense, foreignWorkItem, owner.id])).rejects.toThrow(/foreign key/);
    const columns = await pg.query("select column_name from information_schema.columns where table_schema='public' and table_name='expense_attributions' and column_name ~ '(type|amount|minor)$'");
    expect(columns.rows).toEqual([]);
  });
});
