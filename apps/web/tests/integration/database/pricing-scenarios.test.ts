import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { disableOrganizationFeature } from '@/lib/domain/catalogue/organization-plans';
import { FINANCE_FEATURES } from '@/lib/application/finance/features';
import { compareStrategies, emptyPricingDraft, STRATEGIES, type PricingDraft } from '@/lib/domain/pricing/planning';
import { createPriceBookItem, updatePriceBookItem } from '@/lib/domain/pricing/price-book';
import {
  compareRevisions, draftInputs, duplicatePricingScenario, getScenarioRevision, listPricingScenarios, listScenarioRevisions, previewCatalogRefresh,
  renamePricingScenario, restoreScenarioRevision, reviewedFigures, savePricingScenario, setPricingScenarioArchived, type ReviewedFigures,
} from '@/lib/domain/pricing/scenarios';
import { createRole, updateRoleCapabilities } from '@/lib/domain/tenancy/roles';
import { addMember, changeMembershipStatus } from '@/lib/domain/tenancy/members';
import type { Capability } from '@/lib/domain/tenancy/capabilities';
import { foundBusiness } from '@/tests/support/founding';
import { CALCULATION_CASES, caseDraft, DATABASE_REFUSALS } from '@/tests/support/pricing-calculation-fixtures';

/**
 * Saved Product pricing scenarios (20261222190000, ADR-073), against real PostgreSQL with signed-in
 * people. A revision's figures are computed by the database from the inputs, match the editor's own
 * calculation on every shared case, and are refused when they differ from what was reviewed; a
 * revision never changes and keeps what explains it; a stale save is a conflict and a repeated one
 * is saved once; restoring copies forward. Reading, history and comparison need an active
 * membership, a pricing Feature and `cost.read`; every change needs those and `price.manage`.
 * Lists and history are read a page at a time in a stable order. Every refusal writes nothing, and
 * saving changes no catalog price, quote, invoice, subscription or priced line.
 */

const SUPABASE_URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const ANON_KEY = process.env.SUPABASE_ANON_KEY ?? '';
const CONNECTION = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY ?? '', options);

type Person = { email: string; userId: string; db: SupabaseClient; membershipId?: string; roleId?: string };
const as = (person: Person) => person.db as never;

async function account(label: string): Promise<Person> {
  const email = `pricing-scenarios-${label}-${randomUUID().slice(0, 8)}@example.test`;
  const password = randomUUID();
  const user = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (user.error) throw user.error;
  const db = createClient(SUPABASE_URL, ANON_KEY, options);
  const login = await db.auth.signInWithPassword({ email, password });
  if (login.error) throw login.error;
  return { email, userId: user.data.user.id, db };
}

type Shop = { owner: Person; org: string; itemId: string };
async function shop(label: string): Promise<Shop> {
  const owner = await account(`${label}-owner`);
  const org = (await foundBusiness({ ownerEmail: owner.email, name: `Pricing scenarios ${label}`, currency: 'CAD', timezone: 'UTC' })) as string;
  const itemId = await createPriceBookItem(as(owner), { organizationId: org, name: 'Receptionist setup', unit: 'setup', unitAmountMinor: 250_000 });
  return { owner, org, itemId };
}
async function member(s: Shop, capabilities: Capability[], label: string): Promise<Person> {
  const person = await account(label);
  const roleName = `${label} ${randomUUID().slice(0, 6)}`;
  const roleId = await createRole(as(s.owner), { organizationId: s.org, name: roleName, capabilities });
  const membershipId = await addMember(as(s.owner), { organizationId: s.org, email: person.email, roleId });
  return { ...person, membershipId, roleId };
}

/** Acceptance example 2: labor at CA$100 an hour, CA$250 other, nothing for materials or suppliers. */
function receptionist(hours: string, catalogId = ''): PricingDraft {
  const base = emptyPricingDraft('CAD');
  return {
    scenario: {
      ...base.scenario,
      laborQuantity: hours,
      laborRate: { amount: '100', currency: 'CAD' },
      materials: { amount: '0', currency: 'CAD' },
      supplier: { amount: '0', currency: 'CAD' },
      other: { amount: '250', currency: 'CAD' },
      zeroCostNote: 'Remote setup: no materials or suppliers.',
    },
    margins: { conservative: '30', balanced: '50', premium: '65' },
    selected: 'balanced',
    catalogId,
  };
}

let pg: Client;
let a: Shop;
let other: Shop;
let unpriced: Shop;
let pricer: Person;
let priceOnly: Person;
let reader: Person;
let costReader: Person;
let bystander: Person;

const revisionCount = async (org: string) => Number((await pg.query<{ n: string }>('select count(*) as n from public.pricing_scenario_revisions where organization_id = $1', [org])).rows[0].n);
const scenarioCount = async (org: string) => Number((await pg.query<{ n: string }>('select count(*) as n from public.pricing_scenarios where organization_id = $1', [org])).rows[0].n);

/** What the editor would show for a draft, its catalog comparison read as the catalog reads now. */
async function shown(draft: PricingDraft): Promise<ReviewedFigures> {
  let catalog;
  if (draft.catalogId) {
    const row = (await pg.query<{ unit_amount_minor: string; currency: string }>('select unit_amount_minor, currency from public.price_book_items where id = $1', [draft.catalogId])).rows[0];
    if (row) catalog = { currency: row.currency, unitAmountMinor: Number(row.unit_amount_minor) };
  }
  const figures = reviewedFigures(draft, catalog);
  if (!figures) throw new Error('nothing to review');
  return figures;
}
const save = async (who: Person, org: string, input: Partial<Parameters<typeof savePricingScenario>[1]> & { draft: PricingDraft }) => savePricingScenario(as(who), {
  organizationId: org, scenarioId: null, expectedRevision: null, requestId: randomUUID(), name: 'Receptionist setup', pricedUnit: 'setup', rationale: null,
  reviewed: input.reviewed ?? await shown(input.draft), ...input,
});

beforeAll(async () => {
  pg = new Client({ connectionString: CONNECTION });
  await pg.connect();
  [a, other, unpriced] = await Promise.all([shop('a'), shop('other'), shop('unpriced')]);
  for (const key of [FINANCE_FEATURES.priceBook, FINANCE_FEATURES.quoting]) {
    const feature = (await pg.query<{ id: string }>('select id from public.platform_catalog_features where key = $1', [key])).rows[0].id;
    await disableOrganizationFeature(as(unpriced.owner), { organizationId: unpriced.org, featureId: feature });
  }
  [pricer, priceOnly, reader, costReader, bystander] = await Promise.all([
    member(a, ['price.manage', 'cost.read'], 'pricer'),
    member(a, ['price.manage'], 'price-only'),
    member(a, ['report.read'], 'reader'),
    member(a, ['cost.read'], 'cost-reader'),
    member(a, ['customer.read'], 'bystander'),
  ]);
}, 120_000);
afterAll(async () => { await pg.end(); });

describe('the database surface', () => {
  it('lets a signed-in role only read the tables, and nobody else touch them', async () => {
    const { rows } = await pg.query<{ role: string; table: string; privilege: string; allowed: boolean }>(`
      select r as role, t as table, p as privilege, has_table_privilege(r, t, p) as allowed
        from unnest(array['anon', 'authenticated', 'service_role']) r,
             unnest(array['public.pricing_scenarios', 'public.pricing_scenario_revisions']) t,
             unnest(array['select', 'insert', 'update', 'delete', 'truncate']) p`);
    const allowed = rows.filter((row) => row.allowed).map((row) => `${row.role} ${row.privilege} ${row.table}`);
    expect(allowed.sort()).toEqual(['authenticated select public.pricing_scenario_revisions', 'authenticated select public.pricing_scenarios']);
  });

  it('keeps the calculation and the internal writers away from every API role, and lets signed-in people run only the read check', async () => {
    const { rows } = await pg.query<{ role: string; fn: string; allowed: boolean }>(`
      select r as role, f as fn, has_function_privilege(r, f, 'execute') as allowed
        from unnest(array['anon', 'authenticated', 'service_role']) r,
             unnest(array[
               'app.pricing_scenario_results(bigint, bigint, bigint, bigint, bigint, integer[], bigint)',
               'app.require_pricing_scenario_manager(uuid)',
               'app.write_pricing_scenario_revision(uuid, uuid, integer, uuid, uuid, text, text, text, text, integer, bigint, bigint, bigint, bigint, bigint, integer[], text, text, uuid, text, integer, jsonb, jsonb)',
               'app.pricing_scenario_revision_immutable()',
               'app.pricing_scenarios_readable(uuid)']) f`);
    expect(rows.filter((row) => row.allowed).map((row) => `${row.role} ${row.fn}`)).toEqual(['authenticated app.pricing_scenarios_readable(uuid)']);
  });

  it('runs every command only for a signed-in caller', async () => {
    const { rows } = await pg.query<{ fn: string; anon: boolean; signed: boolean }>(`
      select p.proname as fn, has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as signed
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname in ('save_pricing_scenario', 'restore_pricing_scenario_revision', 'duplicate_pricing_scenario', 'rename_pricing_scenario', 'set_pricing_scenario_archived')`);
    expect(rows).toHaveLength(5);
    expect(rows.every((row) => !row.anon && row.signed)).toBe(true);
  });
});

describe('one calculation: the shared cases through the database', () => {
  const minor = (draft: PricingDraft) => {
    const parsed = draftInputs(draft);
    if (!parsed.ok) throw new Error(parsed.reason);
    return parsed.inputs;
  };
  for (const entry of CALCULATION_CASES) {
    it(entry.name, async () => {
      const draft = caseDraft(entry);
      if ('refused' in entry.expected) {
        if (!entry.database) return; // The editor alone refuses it: it can never reach the database.
        const before = await revisionCount(a.org);
        const d = entry.database;
        const { error } = await a.owner.db.rpc('save_pricing_scenario', {
          p_organization_id: a.org, p_scenario_id: null, p_expected_revision: null, p_request_id: randomUUID(), p_name: 'Refused', p_priced_unit: 'setup',
          p_currency: entry.currency, p_currency_digits: 2, p_labor_hours_milli: d.laborHoursMilli, p_labor_rate_minor: d.laborRateMinor,
          p_materials_minor: d.materialsMinor, p_supplier_minor: d.supplierMinor, p_other_minor: d.otherMinor, p_margins_bp: d.marginsBp,
          p_selected_strategy: 'balanced', p_zero_cost_note: entry.note ?? null, p_catalog_item_id: null, p_rationale: null,
          p_reviewed: { cost_minor: 0, strategies: {} }, p_catalog_from_revision: null,
        } as never);
        expect(error?.message).toMatch(DATABASE_REFUSALS[entry.expected.refused]);
        expect(await revisionCount(a.org)).toBe(before);
        return;
      }
      const inputs = minor(draft);
      const want = entry.expected;
      const { rows } = await pg.query<{ results: { labor_minor: number; cost_minor: number; strategies: Record<string, { price_minor: number; profit_minor: number; margin_percent: number | null; catalog_difference_minor: number | null }> } }>(
        'select app.pricing_scenario_results($1, $2, $3, $4, $5, $6::integer[], $7) as results',
        [inputs.laborHoursMilli, inputs.laborRateMinor, inputs.materialsMinor, inputs.supplierMinor, inputs.otherMinor,
          STRATEGIES.map((strategy) => inputs.marginsBp[strategy.key]), entry.catalog && entry.catalog.currency === entry.currency ? entry.catalog.amountMinor : null]);
      const results = rows[0].results;
      expect(Number(results.labor_minor)).toBe(want.laborMinor);
      expect(Number(results.cost_minor)).toBe(want.costMinor);
      const editor = compareStrategies(draft.scenario, entry.margins, entry.catalog ? { currency: entry.catalog.currency, unitAmountMinor: entry.catalog.amountMinor } : undefined);
      STRATEGIES.forEach((strategy, index) => {
        const figure = results.strategies[strategy.key];
        expect(Number(figure.price_minor)).toBe(want.pricesMinor[index]);
        expect(Number(figure.profit_minor)).toBe(want.pricesMinor[index] - want.costMinor);
        expect(figure.margin_percent === null ? null : Number(figure.margin_percent)).toBe(want.marginPercents[index]);
        expect(figure.catalog_difference_minor === null ? null : Number(figure.catalog_difference_minor)).toBe(want.catalogDifferences?.[index] ?? null);
        // The same figure as the editor's own calculation, to the minor unit.
        expect(Number(figure.price_minor)).toBe(editor[index].result.suggestedPriceMinor);
        expect(figure.margin_percent === null ? null : Number(figure.margin_percent)).toBe(editor[index].result.estimatedMarginPercent);
      });
    });
  }

  it('saves and reopens each currency with the figures the editor showed and the decimal places it was saved with', async () => {
    for (const entry of CALCULATION_CASES.filter((candidate) => !('refused' in candidate.expected) && !candidate.catalog)) {
      const draft = caseDraft(entry);
      const saved = await save(a.owner, a.org, { draft, name: `Case ${entry.name}`.slice(0, 120), pricedUnit: 'unit' });
      const stored = (await getScenarioRevision(as(a.owner), { organizationId: a.org, scenarioId: saved.scenarioId, revision: 1 }))!;
      const reviewed = reviewedFigures(draft)!;
      expect(stored.results.costMinor).toBe(reviewed.cost_minor);
      STRATEGIES.forEach((strategy) => expect(stored.results.strategies[strategy.key].priceMinor).toBe(reviewed.strategies[strategy.key].price_minor));
      expect(stored.currencyDigits).toBe({ JPY: 0, BHD: 3 }[entry.currency] ?? 2);
      expect(stored.currency).toBe(entry.currency);
    }
  });

  it('refuses a save whose figures differ from what was shown, or that shows none, writing nothing', async () => {
    const before = await revisionCount(a.org);
    const figures = await shown(receptionist('10'));
    const tampered = { ...figures, strategies: { ...figures.strategies, balanced: { price_minor: 249_999, catalog_difference_minor: null } } };
    await expect(save(a.owner, a.org, { draft: receptionist('10'), reviewed: tampered })).rejects.toMatchObject({ code: 'pricing_scenarios.figures_changed' });
    await expect(save(a.owner, a.org, { draft: receptionist('10'), reviewed: { ...figures, cost_minor: 125_001 } })).rejects.toMatchObject({ code: 'pricing_scenarios.figures_changed' });
    const { error } = await a.owner.db.rpc('save_pricing_scenario', {
      p_organization_id: a.org, p_scenario_id: null, p_expected_revision: null, p_request_id: randomUUID(), p_name: 'Unreviewed', p_priced_unit: 'setup',
      p_currency: 'CAD', p_currency_digits: 2, p_labor_hours_milli: 10_000, p_labor_rate_minor: 10_000, p_materials_minor: 1, p_supplier_minor: 1, p_other_minor: 1,
      p_margins_bp: [3000, 5000, 6500], p_selected_strategy: 'balanced', p_zero_cost_note: null, p_catalog_item_id: null, p_rationale: null, p_reviewed: null, p_catalog_from_revision: null,
    } as never);
    expect(error?.message).toMatch(/Review the figures before saving/);
    expect(await revisionCount(a.org)).toBe(before);
  });

  it('keeps every figure when only the chosen strategy changes', async () => {
    const saved = await save(a.owner, a.org, { draft: receptionist('10'), name: 'Strategy only' });
    const premium = { ...receptionist('10'), selected: 'premium' as const };
    await save(a.owner, a.org, { scenarioId: saved.scenarioId, expectedRevision: 1, name: null, draft: premium });
    const [first, second] = await Promise.all([1, 2].map(async (revision) => (await getScenarioRevision(as(a.owner), { organizationId: a.org, scenarioId: saved.scenarioId, revision }))!));
    expect(second.results).toEqual(first.results);
    expect([first.selected, second.selected]).toEqual(['balanced', 'premium']);
  });
});

describe('saving and revising (acceptance example 2)', () => {
  let scenarioId: string;

  it('saves Receptionist setup at Balanced, its figures computed by the database exactly as the editor computes them', async () => {
    const saved = await save(a.owner, a.org, { draft: receptionist('10') });
    scenarioId = saved.scenarioId;
    expect(saved.revision).toBe(1);
    const revision = (await getScenarioRevision(as(a.owner), { organizationId: a.org, scenarioId, revision: 1 }))!;
    expect(revision.results.costMinor).toBe(125_000);
    expect(revision.results.strategies.balanced).toEqual({ marginBp: 5000, priceMinor: 250_000, profitMinor: 125_000, marginPercent: 50, catalogDifferenceMinor: null });
    expect(revision.results.strategies.conservative.priceMinor).toBe(178_572);
    expect(revision.results.strategies.premium.priceMinor).toBe(357_143);
    expect(revision).toMatchObject({ calculationVersion: 1, createdBy: a.owner.userId, scenarioName: 'Receptionist setup', decisionNote: null, currency: 'CAD', currencyDigits: 2, pricedUnit: 'setup' });
    expect(revision.createdAt).toBeTruthy();
  });

  it('saves 12 hours as revision 2, and Compare states +CA$200, +CA$400, +CA$200 and 0 pp', async () => {
    const saved = await save(a.owner, a.org, { scenarioId, expectedRevision: 1, name: null, draft: receptionist('12') });
    expect(saved).toEqual({ scenarioId, revision: 2 });
    const second = (await getScenarioRevision(as(a.owner), { organizationId: a.org, scenarioId, revision: 2 }))!;
    expect(second.results.costMinor).toBe(145_000);
    expect(second.results.strategies.balanced).toMatchObject({ priceMinor: 290_000, profitMinor: 145_000 });
    const first = (await getScenarioRevision(as(a.owner), { organizationId: a.org, scenarioId, revision: 1 }))!;
    const comparison = compareRevisions([{ label: '1', revision: first }, { label: '2', revision: second }]);
    if (!comparison.comparable) throw new Error(comparison.reason);
    expect(Object.fromEntries(comparison.figures.map((row) => [row.key, row.changes[1]]))).toMatchObject({ cost: '+CA$200.00', price: '+CA$400.00', profit: '+CA$200.00', margin: '0 pp' });
  });

  it('refuses a save from a stale revision as a conflict naming the current one, writing nothing', async () => {
    const before = await revisionCount(a.org);
    await expect(save(a.owner, a.org, { scenarioId, expectedRevision: 1, name: null, draft: receptionist('11') }))
      .rejects.toMatchObject({ code: 'pricing_scenarios.conflict', currentRevision: 2 });
    expect(await revisionCount(a.org)).toBe(before);
  });

  it('saves a repeated request once and answers it with what the first saved', async () => {
    const requestId = randomUUID();
    const first = await save(a.owner, a.org, { scenarioId, expectedRevision: 2, name: null, draft: receptionist('13'), requestId });
    const again = await save(a.owner, a.org, { scenarioId, expectedRevision: 2, name: null, draft: receptionist('13'), requestId });
    expect(again).toEqual(first);
    expect(first.revision).toBe(3);
    expect((await listScenarioRevisions(as(a.owner), { organizationId: a.org, scenarioId })).rows.map((r) => r.revision)).toEqual([3, 2, 1]);
  });

  it('never changes a revision, whoever asks', async () => {
    await expect(pg.query('update public.pricing_scenario_revisions set rationale = $3 where organization_id = $1 and scenario_id = $2 and revision = 1', [a.org, scenarioId, 'rewritten']))
      .rejects.toThrow(/cannot be changed/);
    const direct = await a.owner.db.from('pricing_scenario_revisions').update({ rationale: 'rewritten' }).eq('scenario_id', scenarioId).select();
    expect(direct.data ?? []).toEqual([]);
    const inserted = await a.owner.db.from('pricing_scenarios').insert({ organization_id: a.org, name: 'Direct', priced_unit: 'setup', current_revision: 1, created_by: a.owner.userId });
    expect(inserted.error).not.toBeNull();
  });

  it('restores revision 1 by copying it forward; revision 1 is untouched', async () => {
    const before = (await pg.query('select * from public.pricing_scenario_revisions where organization_id = $1 and scenario_id = $2 and revision = 1', [a.org, scenarioId])).rows[0];
    const restored = await restoreScenarioRevision(as(a.owner), { organizationId: a.org, scenarioId, revision: 1, expectedRevision: 3, requestId: randomUUID() });
    expect(restored).toEqual({ scenarioId, revision: 4 });
    const copy = (await getScenarioRevision(as(a.owner), { organizationId: a.org, scenarioId, revision: 4 }))!;
    expect(copy.restoredFrom).toBe(1);
    expect(copy.laborHoursMilli).toBe(10_000);
    expect(copy.results.costMinor).toBe(125_000);
    const after = (await pg.query('select * from public.pricing_scenario_revisions where organization_id = $1 and scenario_id = $2 and revision = 1', [a.org, scenarioId])).rows[0];
    expect(after).toEqual(before);
  });

  it('duplicates a revision as revision 1 of a new scenario', async () => {
    const copy = await duplicatePricingScenario(as(a.owner), { organizationId: a.org, scenarioId, revision: 2, name: 'Receptionist setup, weekend', requestId: randomUUID() });
    expect(copy.revision).toBe(1);
    expect(copy.scenarioId).not.toBe(scenarioId);
    const revision = (await getScenarioRevision(as(a.owner), { organizationId: a.org, scenarioId: copy.scenarioId, revision: 1 }))!;
    expect(revision).toMatchObject({ laborHoursMilli: 12_000, scenarioName: 'Receptionist setup, weekend' });
  });

  it('renames with a decision note without touching any revision; the next revision keeps the new name and note', async () => {
    const before = (await pg.query('select * from public.pricing_scenario_revisions where scenario_id = $1 order by revision', [scenarioId])).rows;
    await renamePricingScenario(as(a.owner), { organizationId: a.org, scenarioId, name: 'Receptionist setup (2027)', decisionNote: 'Balanced chosen for launch.' });
    expect((await pg.query('select * from public.pricing_scenario_revisions where scenario_id = $1 order by revision', [scenarioId])).rows).toEqual(before);
    const event = (await pg.query<{ payload: Record<string, unknown> }>(`select payload from public.events where entity_id = $1 and action = 'pricing_scenario.renamed' order by occurred_at desc limit 1`, [scenarioId])).rows[0];
    expect(event.payload).toMatchObject({ name: 'Receptionist setup (2027)', previous_name: 'Receptionist setup', decision_note: 'Balanced chosen for launch.', previous_decision_note: null });
    const next = await save(a.owner, a.org, { scenarioId, expectedRevision: 4, name: null, draft: receptionist('9') });
    const saved = (await getScenarioRevision(as(a.owner), { organizationId: a.org, scenarioId, revision: next.revision }))!;
    expect(saved).toMatchObject({ scenarioName: 'Receptionist setup (2027)', decisionNote: 'Balanced chosen for launch.' });
    expect((await getScenarioRevision(as(a.owner), { organizationId: a.org, scenarioId, revision: 1 }))!).toMatchObject({ scenarioName: 'Receptionist setup', decisionNote: null });
  });

  it('archives out of the open list and refuses to revise until restored', async () => {
    await setPricingScenarioArchived(as(a.owner), { organizationId: a.org, scenarioId, archived: true });
    expect((await listPricingScenarios(as(a.owner), { organizationId: a.org })).rows.map((row) => row.id)).not.toContain(scenarioId);
    const archived = await listPricingScenarios(as(a.owner), { organizationId: a.org, archived: true, q: '2027' });
    expect(archived.rows).toEqual([expect.objectContaining({ id: scenarioId, name: 'Receptionist setup (2027)', decisionNote: 'Balanced chosen for launch.', lifecycle: 'archived' })]);
    const before = await revisionCount(a.org);
    await expect(save(a.owner, a.org, { scenarioId, expectedRevision: 5, name: null, draft: receptionist('8') })).rejects.toMatchObject({ code: 'pricing_scenarios.save_failed' });
    expect(await revisionCount(a.org)).toBe(before);
    await setPricingScenarioArchived(as(a.owner), { organizationId: a.org, scenarioId, archived: false });
    expect((await save(a.owner, a.org, { scenarioId, expectedRevision: 5, name: null, draft: receptionist('8') })).revision).toBe(6);
  });
});

describe('catalog evidence and historical figures', () => {
  let itemId: string;
  let scenarioId: string;
  beforeAll(async () => {
    itemId = await createPriceBookItem(as(a.owner), { organizationId: a.org, name: 'Receptionist install', unit: 'setup', unitAmountMinor: 250_000 });
    scenarioId = (await save(a.owner, a.org, { draft: receptionist('10', itemId), name: 'Against the catalog' })).scenarioId;
  });
  const revisionRow = (revision: number) => pg.query('select * from public.pricing_scenario_revisions where scenario_id = $1 and revision = $2', [scenarioId, revision]).then((result) => result.rows[0]);
  const read = async (revision: number) => (await getScenarioRevision(as(a.owner), { organizationId: a.org, scenarioId, revision }))!;

  it('reads the catalog price from the catalog when saved, and changes no catalog price', async () => {
    const first = await read(1);
    expect(first.catalog).toMatchObject({ itemId, name: 'Receptionist install', unit: 'setup', amountMinor: 250_000, currency: 'CAD' });
    expect(first.results.strategies.balanced.catalogDifferenceMinor).toBe(0);
    expect((await pg.query('select unit_amount_minor from public.price_book_items where id = $1', [itemId])).rows[0].unit_amount_minor).toBe('250000');
  });

  it('keeps a repriced and renamed item as saved; a refresh states each change and what it does to every strategy', async () => {
    const before = await revisionRow(1);
    await updatePriceBookItem(as(a.owner), { id: itemId, name: 'Receptionist installation', unit: 'setup', unitAmountMinor: 270_000 });
    expect(await revisionRow(1)).toEqual(before);
    const first = await read(1);
    expect(first.catalog!.amountMinor).toBe(250_000);
    const preview = await previewCatalogRefresh(as(a.owner), { organizationId: a.org, revision: first });
    expect(preview.changes).toEqual(['Name: Receptionist install → Receptionist installation', 'Price: CA$2,500.00 → CA$2,700.00']);
    expect(preview.blocked).toBeNull();
    expect(preview.strategies.map((row) => [row.key, row.before, row.after])).toEqual([['conservative', -71_428, -91_428], ['balanced', 0, -20_000], ['premium', 107_143, 87_143]]);
    // Nothing is saved by the preview.
    expect((await pg.query('select current_revision from public.pricing_scenarios where id = $1', [scenarioId])).rows[0].current_revision).toBe(1);
  });

  it('carries the saved comparison into a new revision unless refreshed, and refuses a catalog change nobody saw', async () => {
    const kept = await save(a.owner, a.org, { scenarioId, expectedRevision: 1, name: null, draft: receptionist('11', itemId), catalogFromRevision: 1,
      reviewed: reviewedFigures(receptionist('11', itemId), { currency: 'CAD', unitAmountMinor: 250_000 })! });
    const second = await read(kept.revision);
    expect(second.catalog).toMatchObject({ name: 'Receptionist install', amountMinor: 250_000 });
    // Figures computed against the old price, saved against the catalog now: refused, nothing written.
    const before = await revisionCount(a.org);
    await expect(save(a.owner, a.org, { scenarioId, expectedRevision: 2, name: null, draft: receptionist('11', itemId),
      reviewed: reviewedFigures(receptionist('11', itemId), { currency: 'CAD', unitAmountMinor: 250_000 })! })).rejects.toMatchObject({ code: 'pricing_scenarios.figures_changed' });
    expect(await revisionCount(a.org)).toBe(before);
    // A catalog comparison kept from a revision of another scenario, or of another item, is refused.
    await expect(save(a.owner, a.org, { scenarioId, expectedRevision: 2, name: null, draft: receptionist('11', a.itemId), catalogFromRevision: 1 })).rejects.toThrow(/no such catalog comparison/);
    // The refresh, confirmed: a new revision with the catalog now; revision 1 keeps what it saved.
    const preview = await previewCatalogRefresh(as(a.owner), { organizationId: a.org, revision: second });
    const refreshed = await save(a.owner, a.org, { scenarioId, expectedRevision: 2, name: null, draft: receptionist('11', itemId), reviewed: preview.reviewed!, rationale: 'Catalog price refreshed' });
    const third = await read(refreshed.revision);
    expect(third.catalog).toMatchObject({ name: 'Receptionist installation', amountMinor: 270_000 });
    expect((await read(1)).results.strategies.balanced.catalogDifferenceMinor).toBe(0);
  });

  it('keeps an archived item\'s comparison as saved, refuses it as new evidence, and blocks a refresh', async () => {
    await pg.query(`update public.price_book_items set sale_status = 'archived' where id = $1`, [itemId]);
    const third = await read(3);
    expect(third.catalog!.amountMinor).toBe(270_000);
    const preview = await previewCatalogRefresh(as(a.owner), { organizationId: a.org, revision: await read(1) });
    expect(preview.blocked).toMatch(/no longer sold/);
    expect(preview.reviewed).toBeNull();
    const before = await revisionCount(a.org);
    await expect(save(a.owner, a.org, { draft: receptionist('10', itemId), name: 'Archived evidence', reviewed: reviewedFigures(receptionist('10', itemId), { currency: 'CAD', unitAmountMinor: 270_000 })! }))
      .rejects.toThrow(/no longer sold/);
    expect(await revisionCount(a.org)).toBe(before);
    // Restoring a revision whose item is archived copies its evidence forward as it was.
    const restored = await restoreScenarioRevision(as(a.owner), { organizationId: a.org, scenarioId, revision: 1, expectedRevision: 3, requestId: randomUUID() });
    expect((await read(restored.revision)).catalog).toMatchObject({ name: 'Receptionist install', amountMinor: 250_000 });
    await pg.query(`update public.price_book_items set sale_status = 'active' where id = $1`, [itemId]);
  });

  it('shows an old revision only to a member who may read it now, its figures unchanged', async () => {
    const first = await revisionRow(1);
    expect(await getScenarioRevision(as(costReader), { organizationId: a.org, scenarioId, revision: 1 })).toMatchObject({ results: (await read(1)).results });
    expect(await getScenarioRevision(as(reader), { organizationId: a.org, scenarioId, revision: 1 })).toBeNull();
    expect(await revisionRow(1)).toEqual(first);
  });

  it('refuses another business\'s catalog item, writing nothing', async () => {
    const before = await revisionCount(a.org);
    await expect(save(a.owner, a.org, { draft: receptionist('10', other.itemId) })).rejects.toThrow(/no such catalog item/);
    expect(await revisionCount(a.org)).toBe(before);
  });

  it('saves nothing else: no quote, invoice, subscription or priced line appears', async () => {
    const counts = async () => (await pg.query<Record<string, string>>(`
      select (select count(*) from public.finance_quote_records where organization_id = $1) as quotes,
             (select count(*) from public.customer_commercial_proposals where organization_id = $1) as proposals,
             (select count(*) from public.invoices where organization_id = $1) as invoices,
             (select count(*) from public.subscriptions where organization_id = $1) as subscriptions,
             (select count(*) from public.subscription_lines where organization_id = $1) as subscription_lines,
             (select count(*) from public.work_item_priced_lines where organization_id = $1) as lines,
             (select count(*) from public.price_book_items where organization_id = $1) as catalog_items,
             (select string_agg(id::text || ':' || unit_amount_minor::text || ':' || name, ',' order by id) from public.price_book_items where organization_id = $1) as prices`, [a.org])).rows[0];
    const before = await counts();
    await save(a.owner, a.org, { draft: receptionist('10', a.itemId), name: 'No side effects' });
    expect(await counts()).toEqual(before);
  });
});

describe('who may read and change scenarios', () => {
  let scenarioId: string;
  beforeAll(async () => {
    scenarioId = (await save(a.owner, a.org, { draft: receptionist('10'), name: 'Rights check' })).scenarioId;
  });
  const refusesEveryChange = async (person: Person, code: string) => {
    const before = await revisionCount(a.org);
    const scenarios = await scenarioCount(a.org);
    await expect(save(person, a.org, { draft: receptionist('10') })).rejects.toMatchObject({ code });
    await expect(save(person, a.org, { scenarioId, expectedRevision: 1, name: null, draft: receptionist('12') })).rejects.toMatchObject({ code });
    await expect(restoreScenarioRevision(as(person), { organizationId: a.org, scenarioId, revision: 1, expectedRevision: 1, requestId: randomUUID() })).rejects.toMatchObject({ code });
    await expect(duplicatePricingScenario(as(person), { organizationId: a.org, scenarioId, revision: 1, name: 'Copy', requestId: randomUUID() })).rejects.toMatchObject({ code });
    await expect(renamePricingScenario(as(person), { organizationId: a.org, scenarioId, name: 'Renamed', decisionNote: null })).rejects.toMatchObject({ code });
    await expect(setPricingScenarioArchived(as(person), { organizationId: a.org, scenarioId, archived: true })).rejects.toMatchObject({ code });
    expect(await revisionCount(a.org)).toBe(before);
    expect(await scenarioCount(a.org)).toBe(scenarios);
    expect((await pg.query('select name, lifecycle from public.pricing_scenarios where id = $1', [scenarioId])).rows[0]).toEqual({ name: 'Rights check', lifecycle: 'active' });
  };
  const seesNothing = async (person: Person) => {
    const list = await listPricingScenarios(as(person), { organizationId: a.org });
    expect(list).toMatchObject({ rows: [], total: 0 });
    expect(await listScenarioRevisions(as(person), { organizationId: a.org, scenarioId })).toMatchObject({ rows: [], total: 0 });
    expect(await getScenarioRevision(as(person), { organizationId: a.org, scenarioId, revision: 1 })).toBeNull();
    expect((await person.db.from('pricing_scenario_revisions').select('results', { count: 'exact' }).eq('organization_id', a.org)).count).toBe(0);
  };

  it('lets a member with price.manage and cost.read create and revise', async () => {
    const saved = await save(pricer, a.org, { draft: receptionist('10'), name: 'Pricer scenario' });
    expect((await save(pricer, a.org, { scenarioId: saved.scenarioId, expectedRevision: 1, name: null, draft: receptionist('11') })).revision).toBe(2);
  });

  it('lets a cost.read member read, see history and compare, and change nothing', async () => {
    expect((await listPricingScenarios(as(costReader), { organizationId: a.org, q: 'Rights check' })).rows).toHaveLength(1);
    expect((await listScenarioRevisions(as(costReader), { organizationId: a.org, scenarioId })).rows).toHaveLength(1);
    expect(await getScenarioRevision(as(costReader), { organizationId: a.org, scenarioId, revision: 1 })).not.toBeNull();
    await refusesEveryChange(costReader, 'pricing_scenarios.forbidden');
  });

  it('shows a price.manage member without cost.read nothing, and refuses every change', async () => {
    await seesNothing(priceOnly);
    await refusesEveryChange(priceOnly, 'pricing_scenarios.forbidden');
  });

  it('shows a report.read member (who may use the scratch calculator) nothing: no name, figure, identifier or count', async () => {
    await seesNothing(reader);
    await refusesEveryChange(reader, 'pricing_scenarios.forbidden');
  });

  it('shows a member without any of these permissions nothing, and refuses their changes', async () => {
    await seesNothing(bystander);
    await refusesEveryChange(bystander, 'pricing_scenarios.forbidden');
  });

  it('stops reading and changing the moment cost.read is taken away, and resumes when it is given back', async () => {
    const person = await member(a, ['price.manage', 'cost.read'], 'revoked');
    expect((await listPricingScenarios(as(person), { organizationId: a.org, q: 'Rights check' })).rows).toHaveLength(1);
    await updateRoleCapabilities(as(a.owner), { roleId: person.roleId!, name: `revoked ${person.roleId!.slice(0, 6)}`, capabilities: ['price.manage'] });
    await seesNothing(person);
    await refusesEveryChange(person, 'pricing_scenarios.forbidden');
    await updateRoleCapabilities(as(a.owner), { roleId: person.roleId!, name: `revoked ${person.roleId!.slice(0, 6)}`, capabilities: ['price.manage', 'cost.read'] });
    expect((await listPricingScenarios(as(person), { organizationId: a.org, q: 'Rights check' })).rows).toHaveLength(1);
  });

  it('shows a suspended member nothing and refuses their changes, with every permission still on their role', async () => {
    const person = await member(a, ['price.manage', 'cost.read'], 'suspended');
    await changeMembershipStatus(as(a.owner), { membershipId: person.membershipId!, status: 'suspended' });
    await seesNothing(person);
    await refusesEveryChange(person, 'pricing_scenarios.forbidden');
  });

  it('keeps another business out entirely, whichever organization it names', async () => {
    expect((await other.owner.db.from('pricing_scenarios').select('id').eq('organization_id', a.org)).data).toEqual([]);
    expect((await other.owner.db.from('pricing_scenario_revisions').select('revision').eq('scenario_id', scenarioId)).data).toEqual([]);
    expect(await listPricingScenarios(as(other.owner), { organizationId: a.org })).toMatchObject({ rows: [], total: 0 });
    const before = await revisionCount(a.org);
    await expect(save(other.owner, a.org, { scenarioId, expectedRevision: 1, name: null, draft: receptionist('20') })).rejects.toMatchObject({ code: 'pricing_scenarios.forbidden' });
    await expect(save(other.owner, other.org, { scenarioId, expectedRevision: 1, name: null, draft: receptionist('20') })).rejects.toThrow(/no such pricing scenario/);
    await expect(save(other.owner, other.org, { scenarioId, expectedRevision: 1, name: null, draft: receptionist('20'), catalogFromRevision: 1 })).rejects.toThrow(/no such pricing scenario/);
    await expect(restoreScenarioRevision(as(other.owner), { organizationId: other.org, scenarioId, revision: 1, expectedRevision: 1, requestId: randomUUID() })).rejects.toThrow(/no such pricing scenario/);
    await expect(duplicatePricingScenario(as(other.owner), { organizationId: other.org, scenarioId, revision: 1, name: 'Stolen', requestId: randomUUID() })).rejects.toThrow(/no such revision/);
    await expect(renamePricingScenario(as(other.owner), { organizationId: other.org, scenarioId, name: 'Stolen', decisionNote: null })).rejects.toThrow(/no such pricing scenario/);
    await expect(setPricingScenarioArchived(as(other.owner), { organizationId: a.org, scenarioId, archived: true })).rejects.toMatchObject({ code: 'pricing_scenarios.forbidden' });
    expect(await revisionCount(a.org)).toBe(before);
  });

  it('tells a business without a pricing Feature so, apart from a missing permission, and shows it nothing', async () => {
    await expect(save(unpriced.owner, unpriced.org, { draft: receptionist('10') })).rejects.toMatchObject({ code: 'pricing_scenarios.unavailable' });
    expect(await revisionCount(unpriced.org)).toBe(0);
    expect((await listPricingScenarios(as(unpriced.owner), { organizationId: unpriced.org })).rows).toEqual([]);
  });

  it('refuses a signed-out caller', async () => {
    const anon = createClient(SUPABASE_URL, ANON_KEY, options);
    const { error } = await anon.rpc('set_pricing_scenario_archived', { p_organization_id: a.org, p_scenario_id: scenarioId, p_archived: true });
    expect(error).not.toBeNull();
    expect((await anon.from('pricing_scenarios').select('id')).data ?? []).toEqual([]);
  });
});

describe('pages of scenarios and revisions', () => {
  let shopB: Shop;
  let manyRevisions: string;
  beforeAll(async () => {
    shopB = await shop('pages');
    // 45 scenarios, eight of them updated at the very same moment, and one scenario with 520
    // revisions: written directly, as a fixture, with results from the database's own calculation.
    await pg.query(`
      with made as (
        insert into public.pricing_scenarios (organization_id, name, priced_unit, current_revision, created_by, updated_at)
        select $1, case when g = 1 then 'Needle in the haystack' else 'Bulk scenario ' || lpad(g::text, 2, '0') end, 'setup', 1, $2,
               case when g between 10 and 17 then timestamptz '2026-06-01 12:00:00+00' else timestamptz '2026-01-01 00:00:00+00' + g * interval '1 hour' end
          from generate_series(1, 45) g
        returning organization_id, id, name)
      insert into public.pricing_scenario_revisions (organization_id, scenario_id, revision, scenario_name, priced_unit, currency, currency_digits,
        labor_hours_milli, labor_rate_minor, materials_minor, supplier_minor, other_minor, conservative_bp, balanced_bp, premium_bp, selected_strategy,
        results, calculation_version, request_id, created_by)
      select organization_id, id, 1, name, 'setup', 'CAD', 2, 10000, 10000, 1, 1, 1, 3000, 5000, 6500, 'balanced',
             app.pricing_scenario_results(10000, 10000, 1, 1, 1, array[3000, 5000, 6500], null), 1, gen_random_uuid(), $2
        from made`, [shopB.org, shopB.owner.userId]);
    manyRevisions = (await pg.query<{ id: string }>(`
      insert into public.pricing_scenarios (organization_id, name, priced_unit, current_revision, created_by, updated_at)
      values ($1, 'Many revisions', 'setup', 520, $2, timestamptz '2025-01-01') returning id`, [shopB.org, shopB.owner.userId])).rows[0].id;
    await pg.query(`
      insert into public.pricing_scenario_revisions (organization_id, scenario_id, revision, scenario_name, priced_unit, currency, currency_digits,
        labor_hours_milli, labor_rate_minor, materials_minor, supplier_minor, other_minor, conservative_bp, balanced_bp, premium_bp, selected_strategy,
        results, calculation_version, request_id, created_by)
      select $1, $2, g, 'Many revisions', 'setup', 'CAD', 2, g * 1000, 10000, 1, 1, 1, 3000, 5000, 6500, 'balanced',
             app.pricing_scenario_results(g * 1000, 10000, 1, 1, 1, array[3000, 5000, 6500], null), 1, gen_random_uuid(), $3
        from generate_series(1, 520) g`, [shopB.org, manyRevisions, shopB.owner.userId]);
  }, 60_000);

  it('pages every scenario exactly once, most recently updated first, ties broken by identifier', async () => {
    const seen: string[] = [];
    let page = 1;
    let total = 0;
    for (;;) {
      const list = await listPricingScenarios(as(shopB.owner), { organizationId: shopB.org, page });
      total = list.total;
      expect(list.rows.length).toBeLessThanOrEqual(list.pageSize);
      seen.push(...list.rows.map((row) => row.id));
      if (page * list.pageSize >= list.total) break;
      page += 1;
    }
    expect(total).toBe(46);
    expect(page).toBe(3);
    expect(new Set(seen).size).toBe(46);
    const { rows } = await pg.query<{ id: string }>(`select id from public.pricing_scenarios where organization_id = $1 and lifecycle = 'active' order by updated_at desc, id`, [shopB.org]);
    expect(seen).toEqual(rows.map((row) => row.id));
    // The same page asked twice is the same page, whatever ties it holds.
    const again = await listPricingScenarios(as(shopB.owner), { organizationId: shopB.org, page: 2 });
    expect(again.rows.map((row) => row.id)).toEqual(seen.slice(20, 40));
  });

  it('searches every scenario, not only the first page', async () => {
    const first = await listPricingScenarios(as(shopB.owner), { organizationId: shopB.org });
    expect(first.rows.map((row) => row.name)).not.toContain('Needle in the haystack');
    const found = await listPricingScenarios(as(shopB.owner), { organizationId: shopB.org, q: 'needle' });
    expect(found).toMatchObject({ total: 1, rows: [expect.objectContaining({ name: 'Needle in the haystack' })] });
    expect((await listPricingScenarios(as(shopB.owner), { organizationId: shopB.org, q: '100%_\\' })).total).toBe(0);
  });

  it('pages 520 revisions newest first without a gap or an overlap, and reads the first one', async () => {
    const numbers: number[] = [];
    for (let page = 1; page <= 21; page += 1) {
      const history = await listScenarioRevisions(as(shopB.owner), { organizationId: shopB.org, scenarioId: manyRevisions, page });
      expect(history.total).toBe(520);
      numbers.push(...history.rows.map((row) => row.revision));
    }
    expect(numbers).toEqual(Array.from({ length: 520 }, (_, index) => 520 - index));
    const last = await listScenarioRevisions(as(shopB.owner), { organizationId: shopB.org, scenarioId: manyRevisions, page: 21 });
    expect(last.rows.map((row) => row.revision)).toEqual(Array.from({ length: 20 }, (_, index) => 20 - index));
    const oldest = (await getScenarioRevision(as(shopB.owner), { organizationId: shopB.org, scenarioId: manyRevisions, revision: 1 }))!;
    const newest = (await getScenarioRevision(as(shopB.owner), { organizationId: shopB.org, scenarioId: manyRevisions, revision: 520 }))!;
    const comparison = compareRevisions([{ label: '1', revision: oldest }, { label: '520', revision: newest }]);
    expect(comparison.comparable).toBe(true);
  });

  it('counts nothing for a member who may not read scenarios', async () => {
    const person = await member(shopB, ['report.read', 'price.manage'], 'pages-reader');
    expect(await listPricingScenarios(as(person), { organizationId: shopB.org })).toMatchObject({ rows: [], total: 0 });
    expect(await listScenarioRevisions(as(person), { organizationId: shopB.org, scenarioId: manyRevisions })).toMatchObject({ rows: [], total: 0 });
  });
});
