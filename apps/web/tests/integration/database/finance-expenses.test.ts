import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import type { Db } from '@/lib/db/types';
import { foundBusiness, asPlatformStaff } from '@/tests/support/founding';
import { grantHomeVerificationPlan } from '@/tests/support/home-fixture';
import { setModuleEnabled } from '@/lib/domain/tenancy/modules';
import { createRole } from '@/lib/domain/tenancy/roles';
import { addMember } from '@/lib/domain/tenancy/members';
import { listExpenses, expenseCategories, expenseQuery, inspectExpense, type ExpenseRecord } from '@/lib/domain/finance/expenses';
import { recordedProfitability } from '@/lib/domain/reporting/recorded-profitability';

const pg = new Client(process.env.SUPABASE_DB_URL!);
const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
async function actor() {
  const email = `expenses-${randomUUID()}@example.test`, password = randomUUID();
  const user = await admin.auth.admin.createUser({ email, password, email_confirm: true }); if (user.error) throw user.error;
  const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } }) as Db;
  const login = await db.auth.signInWithPassword({ email, password }); if (login.error) throw login.error;
  return { db, email, id: user.data.user.id };
}
let owner: Awaited<ReturnType<typeof actor>>, reader: typeof owner, outsider: typeof owner;
let org: string, other: string, category: string, foreignCategory: string, expense: string;
const entry = (patch: Record<string, unknown> = {}) => ({ supplier: 'Example supplier', description: 'Delivery materials', amount_minor: 300000, currency: 'CAD', incurred_on: '2026-12-01', classification: 'cogs', category_id: category, ...patch });
const record = async (patch = {}, db = owner.db, organizationId = org, extra = {}) => db.rpc('record_expense', { p_organization_id: organizationId, p_request_id: randomUUID(), p_entry: entry(patch), p_confirmed: true, ...extra });
const collection = (filter = {}, db = owner.db) => listExpenses(db, org, expenseQuery(filter));

describe('organization expense lifecycle against real PostgreSQL and RLS', () => {
  beforeAll(async () => {
    await pg.connect(); owner = await actor(); reader = await actor(); outsider = await actor();
    org = await foundBusiness({ ownerEmail: owner.email, name: 'Expense lifecycle verification', currency: 'CAD' });
    other = await foundBusiness({ ownerEmail: outsider.email, name: 'Other expense business', currency: 'USD' });
    for (const [organizationId, db] of [[org, owner.db], [other, outsider.db]] as const) {
      await grantHomeVerificationPlan(organizationId); await setModuleEnabled(db, { organizationId, key: 'billing', enabled: true });
      const seeded = await db.rpc('seed_expense_categories', { p_organization_id: organizationId }); if (seeded.error) throw seeded.error;
    }
    category = (await expenseCategories(owner.db, org))[0].id; foreignCategory = (await expenseCategories(outsider.db, other))[0].id;
    const roleId = await createRole(owner.db, { organizationId: org, name: 'Expense reader', capabilities: ['financial_record.read'] });
    await addMember(owner.db, { organizationId: org, email: reader.email, displayName: 'Reader', roleId });
  }, 120000);
  afterAll(async () => { await pg.end(); });

  it('seeds categories idempotently without classification rules attached to names', async () => {
    await owner.db.rpc('seed_expense_categories', { p_organization_id: org });
    expect(await expenseCategories(owner.db, org)).toHaveLength(17);
  });
  it('persists the recorded facts and authorship, without creating a payment or Work cost', async () => {
    const result = await record({ notes: 'Supplier receipt 42', source_reference: 'External receipt 42' }); expect(result.error).toBeNull(); expense = result.data!;
    const inspected = await inspectExpense(owner.db, org, expense);
    expect(inspected?.row).toMatchObject({ amount_minor: 300000, currency: 'CAD', classification: 'cogs', created_by: owner.id, source_reference: 'External receipt 42', notes: 'Supplier receipt 42' });
    for (const table of ['payments', 'work_item_costs'] as const) expect((await owner.db.from(table).select('id').eq('organization_id', org)).data).toEqual([]);
  });
  it('returns the same posting for concurrent duplicate requests', async () => {
    const request = { p_organization_id: org, p_request_id: randomUUID(), p_entry: entry({ description: 'Idempotent expense' }), p_confirmed: true };
    const [a, b] = await Promise.all([owner.db.rpc('record_expense', request), owner.db.rpc('record_expense', request)]);
    expect(a.error).toBeNull(); expect(b.error).toBeNull(); expect(a.data).toBe(b.data);
  });
  it('refuses a changed draft after the original request committed instead of claiming it saved', async () => {
    const request = { p_organization_id: org, p_request_id: randomUUID(), p_entry: entry({ description: 'Retry payload verification' }), p_confirmed: true };
    const first = await owner.db.rpc('record_expense', request); expect(first.error).toBeNull();
    const changed = await owner.db.rpc('record_expense', { ...request, p_entry: { ...request.p_entry, amount_minor: 123 } });
    expect(changed.error?.code).toBe('22023'); expect(changed.error?.message).toContain('already recorded');
    const unchanged = await owner.db.rpc('record_expense', request); expect(unchanged.error).toBeNull(); expect(unchanged.data).toBe(first.data);
    expect((await inspectExpense(owner.db, org, first.data!))?.row.amount_minor).toBe(300000);
    expect((await collection({ q: 'Retry payload verification' })).total).toBe(1);
  });
  it('retries a committed reversal only when its source and reason match', async () => {
    const original = await record({ description: 'Reversal retry verification' }); expect(original.error).toBeNull();
    const request = { p_organization_id: org, p_request_id: randomUUID(), p_entry: { reason: 'Duplicate receipt' }, p_confirmed: true, p_mode: 'reverse', p_original_id: original.data! };
    const first = await owner.db.rpc('record_expense', request); expect(first.error).toBeNull();
    const retry = await owner.db.rpc('record_expense', request); expect(retry.error).toBeNull(); expect(retry.data).toBe(first.data);
    const changed = await owner.db.rpc('record_expense', { ...request, p_entry: { reason: 'Different reason' } }); expect(changed.error?.code).toBe('22023');
    expect((await inspectExpense(owner.db, org, original.data!))?.history).toHaveLength(2);
  });
  it('requires confirmation and positive safe integer amounts at the database boundary', async () => {
    for (const amount of [-1, 0, 1.2, '9007199254740992']) expect((await record({ amount_minor: amount })).error).not.toBeNull();
    expect((await record({}, owner.db, org, { p_confirmed: false })).error).not.toBeNull();
  });
  it('allows read-only inspection and rejects commands and direct writes', async () => {
    expect((await inspectExpense(reader.db, org, expense))?.row.id).toBe(expense);
    expect((await record({}, reader.db)).error?.code).toBe('42501');
    expect((await reader.db.rpc('manage_expense_category', { p_organization_id: org, p_name: 'Forbidden' })).error?.code).toBe('42501');
    expect((await owner.db.from('expenses').update({ amount_minor: 1 }).eq('id', expense)).error?.code).toBe('42501');
    expect((await owner.db.from('expenses').delete().eq('id', expense)).error?.code).toBe('42501');
  });
  it('refuses cross-organization reads, writes, category, correction and document references', async () => {
    expect((await outsider.db.from('expenses').select('*').eq('organization_id', org)).data).toEqual([]);
    await expect(collection({}, outsider.db)).rejects.toThrow();
    expect((await record({}, outsider.db)).error?.code).toBe('42501');
    expect((await record({ category_id: foreignCategory })).error).not.toBeNull();
    expect((await record({ document_id: randomUUID() })).error).not.toBeNull();
    expect((await record({ reason: 'Cross tenant' }, outsider.db, other, { p_original_id: expense, p_mode: 'reverse' })).error).not.toBeNull();
  });
  it('grants no tenant expense authority to platform staff', async () => {
    const staff = await asPlatformStaff(); expect((await record({}, staff as Db)).error?.code).toBe('42501');
    expect((await staff.from('expenses').select('*').eq('organization_id', org)).data).toEqual([]);
  });
  it('retains an existing authorized document reference and refuses a real foreign document', async () => {
    const documents: string[] = [];
    for (const [organizationId, actor] of [[org, owner], [other, outsider]] as const) {
      const result = await pg.query('insert into public.documents(organization_id,storage_path,file_name,mime_type,size_bytes,created_by) values($1,$2,$3,$4,1,$5) returning id', [organizationId, `${organizationId}/${randomUUID()}`, 'receipt.txt', 'text/plain', actor.id]);
      documents.push(result.rows[0].id);
    }
    const result = await record({ document_id: documents[0], description: 'Document-linked expense' }); expect(result.error).toBeNull();
    expect((await inspectExpense(owner.db, org, result.data!))?.row.document_id).toBe(documents[0]);
    expect((await record({ document_id: documents[1] })).error).not.toBeNull();
    const privateDocument = await pg.query('insert into public.documents(organization_id,storage_path,file_name,mime_type,size_bytes,created_by,agent_user_id) values($1,$2,$3,$4,1,$5,$5) returning id', [org, `${org}/agent/${owner.id}/${randomUUID()}`, 'private.txt', 'text/plain', owner.id]);
    expect((await record({ document_id: privateDocument.rows[0].id })).error).not.toBeNull();
  });
  it('rolls back both sides when a correction replacement is invalid', async () => {
    const before = await inspectExpense(owner.db, org, expense);
    expect((await record({ amount_minor: 0, reason: 'Invalid amount' }, owner.db, org, { p_mode: 'correct', p_original_id: expense })).error).not.toBeNull();
    const after = await inspectExpense(owner.db, org, expense);
    expect(after?.history).toEqual(before?.history); expect(after?.reversed).toBe(false);
  });
  it('changes categories without changing historical names or classification', async () => {
    const rename = await owner.db.rpc('manage_expense_category', { p_organization_id: org, p_id: category, p_name: 'Renamed category', p_archived: true }); expect(rename.error).toBeNull();
    const original = await inspectExpense(owner.db, org, expense);
    expect(original?.row.classification).toBe('cogs'); expect(original?.row.category_name).not.toBe('Renamed category');
    expect((await record()).error).not.toBeNull();
    await owner.db.rpc('manage_expense_category', { p_organization_id: org, p_id: category, p_name: 'Renamed category', p_archived: false });
  });
  it('reclassifies through reversal and replacement without accepting changed money from the caller', async () => {
    const result = await record({ classification: 'opex', amount_minor: 1, reason: 'Administrative use' }, owner.db, org, { p_mode: 'reclassify', p_original_id: expense }); expect(result.error).toBeNull();
    const history = await inspectExpense(owner.db, org, result.data!);
    expect(history?.row).toMatchObject({ classification: 'opex', amount_minor: 300000, replacement_of: expense });
    expect(history?.history).toHaveLength(3); expect((await inspectExpense(owner.db, org, expense))?.reversed).toBe(true);
    expect((await record({ reason: 'Repeat' }, owner.db, org, { p_mode: 'reverse', p_original_id: expense })).error).not.toBeNull();
    const correction = await record({ classification: 'capex', amount_minor: 200000, reason: 'Corrected receipt' }, owner.db, org, { p_mode: 'correct', p_original_id: result.data! }); expect(correction.error).toBeNull();
    const final = await inspectExpense(owner.db, org, correction.data!); expect(final?.history).toHaveLength(5);
  });
  it('reconciles database classification totals to the preserved calculation foundation', async () => {
    const { data } = await owner.db.from('expenses').select('*').eq('organization_id', org);
    const [result] = recordedProfitability((data as ExpenseRecord[]).map(row => ({ source: `expense:${row.id}`, currency: row.currency, kind: row.classification, amountMinor: BigInt(row.amount_minor), direction: row.correction_of ? 'reverse' : 'record' })), []);
    const totals = (await collection()).totals; const amount = (key: string) => BigInt(totals.find(row => row.classification === key)?.amount_minor ?? '0');
    expect(result.cogsMinor).toBe(amount('cogs')); expect(result.opexMinor).toBe(amount('opex')); expect(result.capexMinor).toBe(amount('capex'));
    expect(result.capexMinor).toBe(BigInt(200000)); expect(result.operatingProfitMinor).toBe(-result.cogsMinor - result.opexMinor);
  });
  it('computes complete filtered totals, exact counts and deterministic pages beyond 25 records', async () => {
    for (let i = 0; i < 28; i++) { const result = await record({ description: `Paged ${String(i).padStart(2, '0')}`, amount_minor: 100, classification: 'opex' }); if (result.error) throw result.error; }
    await record({ description: 'Paged USD', amount_minor: 1000, currency: 'USD', classification: 'capex' });
    const a = await collection({ q: 'Paged', currency: 'CAD', classification: 'opex', from: '2026-12-01', to: '2026-12-01', category, sort: 'description' });
    const b = await collection({ q: 'Paged', currency: 'CAD', classification: 'opex', page: '2', sort: 'description' });
    expect(a.total).toBe(28); expect(a.rows).toHaveLength(25); expect(b.rows).toHaveLength(3); expect(a.rows[0].description).toBe('Paged 00');
    expect(a.totals).toEqual([{ currency: 'CAD', classification: 'opex', amount_minor: '2800' }]);
    expect(a.rows.some(row => b.rows.some(other => other.id === row.id))).toBe(false);
    expect((await collection({ q: 'Paged', page: '999' })).rows.length).toBe(4);
  });
  it('reverses without creating replacement or changing original records', async () => {
    const created = await record({ description: 'Reverse only' });
    const reversed = await record({ reason: 'Duplicate supplier receipt' }, owner.db, org, { p_mode: 'reverse', p_original_id: created.data! }); expect(reversed.error).toBeNull();
    expect((await inspectExpense(owner.db, org, created.data!))?.history).toHaveLength(2);
    expect((await collection({ q: 'Reverse only' })).totals[0].amount_minor).toBe('0');
  });
  it('enforces feature activation at read and write boundaries', async () => {
    const feature = await pg.query("select id from public.platform_catalog_features where key='expenses'");
    await pg.query('insert into public.organization_feature_activation_overrides(organization_id,feature_id,disabled_by) values($1,$2,$3)', [org, feature.rows[0].id, owner.id]);
    try { expect((await record()).error?.code).toBe('42501'); await expect(collection()).rejects.toThrow(); expect((await owner.db.from('expenses').select('id').eq('organization_id', org)).data).toEqual([]); }
    finally { await pg.query('delete from public.organization_feature_activation_overrides where organization_id=$1 and feature_id=$2', [org, feature.rows[0].id]); }
  });
  it('refuses a plan that excludes Expenses even though sibling billing features remain available', async () => {
    const plan = await pg.query("select a.plan_id,f.id feature_id from public.organization_plan_assignments a cross join public.platform_catalog_features f where a.organization_id=$1 and a.plan_kind='plan' and f.key='expenses'", [org]);
    const { plan_id, feature_id } = plan.rows[0];
    await pg.query('insert into public.platform_plan_feature_grants(plan_id,feature_id,included) values($1,$2,false)', [plan_id, feature_id]);
    try { expect((await record()).error?.code).toBe('42501'); await expect(collection()).rejects.toThrow(); }
    finally { await pg.query('delete from public.platform_plan_feature_grants where plan_id=$1 and feature_id=$2', [plan_id, feature_id]); }
  });
});
