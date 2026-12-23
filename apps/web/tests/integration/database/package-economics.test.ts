import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPlan, listPlanQuotas, setPlanQuota } from '@/lib/domain/catalogue/plans';
import { organizationPlanPrice } from '@/lib/domain/catalogue/organization-plans';
import { listDraftScenarios, saveDraftScenario, simulatePackageEconomics } from '@/lib/domain/commercial/package-economics';
import { asPlatformStaff, foundBusiness } from '@/tests/support/founding';
import { createFixturePlan, designateGildOps, priceFixturePlan, sellFixturePlan } from '@/tests/support/plans';

const SUPABASE_URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const ANON_KEY = process.env.SUPABASE_ANON_KEY ?? '';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
const CONNECTION = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

async function tenant(): Promise<{ db: SupabaseClient; organizationId: string }> {
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const email = `economics-${randomUUID().slice(0, 8)}@example.test`;
  const password = `pw-${randomUUID()}`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  const db = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const signedIn = await db.auth.signInWithPassword({ email, password });
  if (signedIn.error) throw signedIn.error;
  return { db, organizationId: await foundBusiness({ ownerEmail: email, name: `Economics ${randomUUID().slice(0, 6)}`, currency: 'CAD' }) };
}

describe('commercial packaging and package economics', () => {
  /** Product Registry: what a plan switches on. */
  let staff: SupabaseClient;
  /** GildOps' Finance: scenarios, simulations and agreed prices take its cost and subscription permissions (ADR-057). */
  let seller: SupabaseClient;
  let ordinary: { db: SupabaseClient; organizationId: string };
  let planId: string;
  let pg: Client;
  let restore: () => Promise<void>;

  beforeAll(async () => {
    pg = new Client({ connectionString: CONNECTION });
    await pg.connect();
    staff = await asPlatformStaff();
    const gildops = await designateGildOps(pg, 'economics-gildops');
    seller = gildops.db;
    restore = gildops.restore;
    ordinary = await tenant();
    planId = (await getPlan(staff, 'start'))!.id;
  });

  afterAll(async () => {
    try { await restore?.(); } finally { await pg?.end(); }
  });

  it('stores structured allowance and overage semantics on the canonical Plan quota', async () => {
    await setPlanQuota(staff, {
      planId,
      allowanceKey: 'economics_test_units',
      label: 'Economics test units',
      unit: 'unit',
      includedQuantity: 100,
      period: 'month',
      hardLimit: 150,
      allowanceType: 'usage',
      resetSemantics: 'billing_period',
      overageBehavior: 'metered',
    });
    expect((await listPlanQuotas(staff, planId)).find((quota) => quota.allowanceKey === 'economics_test_units')).toMatchObject({
      includedQuantity: 100,
      hardLimit: 150,
      allowanceType: 'usage',
      resetSemantics: 'billing_period',
      overageBehavior: 'metered',
    });
  });

  it('versions an organization-free reference scenario and compares candidate prices without choosing one', async () => {
    const name = `Reference ${randomUUID().slice(0, 8)}`;
    const scenarioId = await saveDraftScenario(seller, {
      name,
      notes: 'Planning only',
      planId,
      currency: 'CAD',
      candidatePricesMinor: [49900, 69900, 89900, 99900],
      expectedSeats: 12,
      expectedResourceCount: 3,
      inputs: [{ allowanceKey: 'voice_minutes', meterId: 'voice_minutes', expectedQuantity: 250 }],
    });
    await saveDraftScenario(seller, {
      scenarioId,
      name,
      notes: 'Second planning revision',
      planId,
      currency: 'CAD',
      candidatePricesMinor: [49900, 69900, 89900, 99900],
      inputs: [{ allowanceKey: 'voice_minutes', meterId: 'voice_minutes', expectedQuantity: 300 }],
    });
    const saved = (await listDraftScenarios(seller)).find((scenario) => scenario.id === scenarioId)!;
    expect(saved).toMatchObject({ revision: 2, candidatePricesMinor: [49900, 69900, 89900, 99900] });
    const simulation = await simulatePackageEconomics(seller, { source: { type: 'draft_scenario', id: scenarioId }, profile: 'expected' });
    expect(simulation.comparisons.map((result) => result.candidateAmountMinor)).toEqual([49900, 69900, 89900, 99900]);
    expect(simulation.result.sourceType).toBe('draft_scenario');
    expect(simulation.maxAllowance.profile).toBe('max_allowance');
  });

  it('keeps draft planning to GildOps’ Finance and side-effect free', async () => {
    const before = await tableCounts();
    await simulatePackageEconomics(seller, { source: { type: 'plan_default', id: planId }, profile: 'heavy' });
    expect(await tableCounts()).toEqual(before);
    expect((await ordinary.db.from('commercial_draft_scenarios').select('id')).data).toEqual([]);
    await expect(saveDraftScenario(ordinary.db, {
      name: 'Forbidden', planId, currency: 'CAD', candidatePricesMinor: [49900], inputs: [],
    })).rejects.toMatchObject({ code: 'package_economics.save_draft_failed' });
  });

  it('agrees a business’s price only on a subscription it holds, and ends it with the subscription', async () => {
    // A price is agreed for a subscription line; there is none to agree one on before the sale.
    expect((await seller.rpc('set_subscription_price', { p_line_id: randomUUID(), p_amount_minor: 69900 })).error?.code).toBe('42501');
    await sellFixturePlan(seller, { organizationId: ordinary.organizationId, planId, periodStart: '2026-01-01', periodEnd: '2027-01-01', agreedAmountMinor: 69900 });
    expect(await organizationPlanPrice(seller, { organizationId: ordinary.organizationId, planId, at: '2026-11-15T00:00:00Z' })).toMatchObject({ amountMinor: 69900, source: 'agreement' });
    const { data } = await seller.from('organization_plan_assignments').select('period_end').eq('organization_id', ordinary.organizationId).eq('plan_id', planId);
    expect(data).toEqual([{ period_end: '2027-01-01' }]);
  });

  it('counts an add-on’s allowance and price once for a Plan default, a draft scenario and an agreement', async () => {
    const run = randomUUID().slice(0, 8);
    const allowanceKey = `addon_once_${run}`;
    const basePlan = await createFixturePlan({ key: `addon_once_plan_${run}`, label: `Add-on once ${run}` });
    const addon = await createFixturePlan({ key: `addon_once_pack_${run}`, kind: 'addon', label: `Minutes pack ${run}` });
    await setPlanQuota(staff, { planId: basePlan, allowanceKey, label: 'Pack minutes', unit: 'minute', includedQuantity: 500, meterId: 'voice_minutes', overageBehavior: 'metered' });
    await setPlanQuota(staff, { planId: addon, allowanceKey, label: 'Pack minutes', unit: 'minute', includedQuantity: 1_000, meterId: 'voice_minutes', overageBehavior: 'metered' });
    await priceFixturePlan({ planId: basePlan, currency: 'CAD', amountMinor: 50_000, billingInterval: 'month' });
    await priceFixturePlan({ planId: addon, currency: 'CAD', amountMinor: 5_000, billingInterval: 'month' });
    const items = await pg.query<{ id: string; item: string }>('select id, price_book_item_id as item from public.platform_plans where id = any($1)', [[basePlan, addon]]);
    const item = (id: string) => items.rows.find((row) => row.id === id)!.item;
    const sellerId = (await pg.query<{ id: string }>('select app.platform_seller_id() as id')).rows[0].id;
    const included = await seller.rpc('set_item_addon', { p_organization_id: sellerId, p_item_id: item(basePlan), p_addon_item_id: item(addon), p_attached: true, p_included_by_default: true });
    expect(included.error).toBeNull();
    const allowanceOf = (simulation: Awaited<ReturnType<typeof simulatePackageEconomics>>) => simulation.maxAllowance.meters.filter((meter) => meter.allowanceKey === allowanceKey);

    // A Plan default with the add-on included by default: one row, 500 + 1,000, and the add-on's price once.
    const planDefault = await simulatePackageEconomics(seller, { source: { type: 'plan_default', id: basePlan }, profile: 'max_allowance' });
    expect(allowanceOf(planDefault).map((meter) => meter.allowance)).toEqual([1_500]);
    expect(planDefault.result.recurringRevenueMinor).toBe(55_000);

    // A draft that selects the add-on: the same.
    const scenarioId = await saveDraftScenario(seller, { name: `Add-on once ${run}`, planId: basePlan, currency: 'CAD', candidatePricesMinor: [50_000], addonPlanIds: [addon], inputs: [] });
    const draft = await simulatePackageEconomics(seller, { source: { type: 'draft_scenario', id: scenarioId }, profile: 'max_allowance' });
    expect(allowanceOf(draft).map((meter) => meter.allowance)).toEqual([1_500]);
    expect(draft.result.recurringRevenueMinor).toBe(55_000);

    // An agreement: the business's effective allowances already hold the add-on, so it is not added again (was 2,500).
    const business = await tenant();
    await sellFixturePlan(seller, { organizationId: business.organizationId, planId: basePlan, addonPlanIds: [addon], agreedAmountMinor: 40_000 });
    const agreement = await simulatePackageEconomics(seller, { source: { type: 'organization_agreement', id: business.organizationId }, profile: 'max_allowance' });
    expect(allowanceOf(agreement).map((meter) => meter.allowance)).toEqual([1_500]);
    expect(agreement.result.recurringRevenueMinor).toBe(80_000);
  });

  it('reads a recorded annual price as a monthly equivalent, on the basis asked for, and a one-time fee apart', async () => {
    const run = randomUUID().slice(0, 8);
    const annualOnly = await createFixturePlan({ key: `annual_only_${run}`, label: `Annual only ${run}` });
    await priceFixturePlan({ planId: annualOnly, currency: 'CAD', amountMinor: 100_001, billingInterval: 'year' });
    await priceFixturePlan({ planId: annualOnly, currency: 'CAD', amountMinor: 120_000, billingInterval: 'one_time' });
    // Only an annual price: the simulation states it is annual, never "no price".
    const annual = await simulatePackageEconomics(seller, { source: { type: 'plan_default', id: annualOnly }, profile: 'expected' });
    expect(annual.priceBases).toEqual(['year']);
    expect(annual.result).toMatchObject({ priceBasis: 'year', candidateAmountMinor: 100_001, recurringRevenueMinor: 8_333, oneTimeFeeMinor: 120_000 });
    expect(annual.result.billing).toMatchObject({ monthlyEquivalentMinor: 8_333, roundingResidualMinor: 5 });
    expect(annual.result.totalRevenueMinor).toBe(8_333);
    // Asked for monthly where none is recorded: unknown, not the annual price divided.
    const monthly = await simulatePackageEconomics(seller, { source: { type: 'plan_default', id: annualOnly }, profile: 'expected', priceBasis: 'month' });
    expect(monthly.result.candidateAmountMinor).toBeNull();
    expect(monthly.result.unknownRevenue).toContain('Monthly price: none recorded');

    // Both recorded: monthly unless annual is asked for, and each reads its own price.
    const both = await createFixturePlan({ key: `both_bases_${run}`, label: `Both bases ${run}` });
    await priceFixturePlan({ planId: both, currency: 'CAD', amountMinor: 10_000, billingInterval: 'month' });
    await priceFixturePlan({ planId: both, currency: 'CAD', amountMinor: 108_000, billingInterval: 'year' });
    const byDefault = await simulatePackageEconomics(seller, { source: { type: 'plan_default', id: both }, profile: 'expected' });
    expect(byDefault.priceBases).toEqual(['month', 'year']);
    expect(byDefault.result).toMatchObject({ priceBasis: 'month', candidateAmountMinor: 10_000, recurringRevenueMinor: 10_000, oneTimeFeeMinor: null });
    const yearly = await simulatePackageEconomics(seller, { source: { type: 'plan_default', id: both }, profile: 'expected', priceBasis: 'year' });
    expect(yearly.result).toMatchObject({ priceBasis: 'year', candidateAmountMinor: 108_000, recurringRevenueMinor: 9_000 });
    expect(yearly.result.billing!.firstYearCashMinor[0]).toBe(108_000);
  });
});

async function tableCounts() {
  const pg = new Client({ connectionString: CONNECTION });
  await pg.connect();
  try {
    const { rows } = await pg.query(`select
      (select count(*)::int from public.subscription_agreed_prices) agreements,
      (select count(*)::int from public.usage_events) usage_events,
      (select count(*)::int from public.organization_provider_resources) provider_resources,
      (select count(*)::int from public.invoices) invoices`);
    return rows[0];
  } finally {
    await pg.end();
  }
}
