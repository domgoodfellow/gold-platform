import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { disableOrganizationFeature } from '@/lib/domain/catalogue/organization-plans';
import { FINANCE_FEATURES } from '@/lib/application/finance/features';
import { emptyPricingDraft, type PricingDraft } from '@/lib/domain/pricing/planning';
import { createPriceBookItem } from '@/lib/domain/pricing/price-book';
import {
  calculateOffering, componentDraft, getOffering, getOfferingRevision, listOfferingRevisions, listOfferings, parseOffering, resultsFromStored,
  reviewedOfferingFigures, saveOffering, storedComponents, type OfferingComponent, type OfferingDraft, type ReviewedOfferingFigures,
} from '@/lib/domain/pricing/offerings';
import { reviewedFigures, savePricingScenario } from '@/lib/domain/pricing/scenarios';
import { createRole } from '@/lib/domain/tenancy/roles';
import { addMember, changeMembershipStatus } from '@/lib/domain/tenancy/members';
import type { Capability } from '@/lib/domain/tenancy/capabilities';
import { foundBusiness } from '@/tests/support/founding';
import { OFFERING_CASES, part, RECEPTIONIST, VOICE } from '@/tests/support/offering-calculation-fixtures';

/**
 * Saved offerings (20261223100000, ADR-074), against real PostgreSQL with signed-in people. A
 * revision's figures are computed by the database from its components, match the editor's own
 * calculation on every shared case, and are refused when they differ from what was reviewed; a
 * revision never changes; a stale save is a conflict and a repeated one is saved once. A catalog
 * component keeps evidence of the item it came from, and a referenced pricing scenario revision
 * supplies its one-time cost, both only from this business and the scenario only in the offering's
 * currency. Reading needs an active membership, a pricing Feature and `cost.read`; saving needs
 * those and `price.manage`, the same rights as saved pricing scenarios. Saving changes no catalog
 * price and provisions nothing.
 */

const SUPABASE_URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const ANON_KEY = process.env.SUPABASE_ANON_KEY ?? '';
const CONNECTION = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY ?? '', options);

type Person = { email: string; userId: string; db: SupabaseClient; membershipId?: string };
const as = (person: Person) => person.db as never;

async function account(label: string): Promise<Person> {
  const email = `pricing-offerings-${label}-${randomUUID().slice(0, 8)}@example.test`;
  const password = randomUUID();
  const user = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (user.error) throw user.error;
  const db = createClient(SUPABASE_URL, ANON_KEY, options);
  const login = await db.auth.signInWithPassword({ email, password });
  if (login.error) throw login.error;
  return { email, userId: user.data.user.id, db };
}

type Shop = { owner: Person; org: string; itemId: string };
async function shop(label: string, currency = 'CAD'): Promise<Shop> {
  const owner = await account(`${label}-owner`);
  const org = (await foundBusiness({ ownerEmail: owner.email, name: `Offerings ${label}`, currency, timezone: 'UTC' })) as string;
  const itemId = await createPriceBookItem(as(owner), { organizationId: org, name: 'Receptionist setup', unit: 'setup', unitAmountMinor: 150_000 });
  return { owner, org, itemId };
}
async function member(s: Shop, capabilities: Capability[], label: string): Promise<Person> {
  const person = await account(label);
  const roleId = await createRole(as(s.owner), { organizationId: s.org, name: `${label} ${randomUUID().slice(0, 6)}`, capabilities });
  const membershipId = await addMember(as(s.owner), { organizationId: s.org, email: person.email, roleId });
  return { ...person, membershipId };
}

const draftOf = (components: OfferingComponent[], currency = 'CAD'): OfferingDraft => ({ currency, components: components.map((c) => componentDraft(c, 2)) });
const shown = (draft: OfferingDraft): ReviewedOfferingFigures => reviewedOfferingFigures(calculateOffering(parseOffering(draft).components));
const save = (who: Person, org: string, input: Partial<Parameters<typeof saveOffering>[1]> & { draft: OfferingDraft }) => saveOffering(as(who), {
  organizationId: org, offeringId: null, expectedRevision: null, requestId: randomUUID(), name: 'Digital Receptionist', rationale: null,
  reviewed: input.reviewed ?? shown(input.draft), ...input,
});

let pg: Client;
let a: Shop;
let other: Shop;
let unpriced: Shop;
let pricer: Person;
let priceOnly: Person;
let reader: Person;
let costReader: Person;

const revisionCount = async (org: string) => Number((await pg.query<{ n: string }>('select count(*) as n from public.pricing_offering_revisions where organization_id = $1', [org])).rows[0].n);

beforeAll(async () => {
  pg = new Client({ connectionString: CONNECTION });
  await pg.connect();
  [a, other, unpriced] = await Promise.all([shop('a'), shop('other'), shop('unpriced')]);
  for (const key of [FINANCE_FEATURES.priceBook, FINANCE_FEATURES.quoting]) {
    const feature = (await pg.query<{ id: string }>('select id from public.platform_catalog_features where key = $1', [key])).rows[0].id;
    await disableOrganizationFeature(as(unpriced.owner), { organizationId: unpriced.org, featureId: feature });
  }
  [pricer, priceOnly, reader, costReader] = await Promise.all([
    member(a, ['price.manage', 'cost.read'], 'pricer'),
    member(a, ['price.manage'], 'price-only'),
    member(a, ['report.read'], 'reader'),
    member(a, ['cost.read'], 'cost-reader'),
  ]);
}, 120_000);
afterAll(async () => { await pg?.end(); });

describe('the database surface', () => {
  it('lets a signed-in role only read the tables, keeps the calculation private, and runs the save only for a signed-in caller', async () => {
    const tables = await pg.query<{ role: string; table: string; privilege: string; allowed: boolean }>(`
      select r as role, t as table, p as privilege, has_table_privilege(r, t, p) as allowed
        from unnest(array['anon', 'authenticated', 'service_role']) r,
             unnest(array['public.pricing_offerings', 'public.pricing_offering_revisions']) t,
             unnest(array['select', 'insert', 'update', 'delete', 'truncate']) p`);
    expect(tables.rows.filter((row) => row.allowed).map((row) => `${row.role} ${row.privilege} ${row.table}`).sort())
      .toEqual(['authenticated select public.pricing_offering_revisions', 'authenticated select public.pricing_offerings']);
    const functions = await pg.query<{ role: string; fn: string; allowed: boolean }>(`
      select r as role, f as fn, has_function_privilege(r, f, 'execute') as allowed
        from unnest(array['anon', 'authenticated', 'service_role']) r,
             unnest(array['app.pricing_offering_component(jsonb)', 'app.pricing_offering_results(jsonb)', 'app.pricing_offering_revision_immutable()',
                          'public.save_pricing_offering(uuid, uuid, integer, uuid, text, text, integer, jsonb, text, jsonb)']) f`);
    expect(functions.rows.filter((row) => row.allowed).map((row) => `${row.role} ${row.fn}`))
      .toEqual(['authenticated public.save_pricing_offering(uuid, uuid, integer, uuid, text, text, integer, jsonb, text, jsonb)']);
  });
});

describe('one calculation: the shared cases through the database', () => {
  for (const entry of OFFERING_CASES) {
    it(entry.name, async () => {
      const { rows } = await pg.query<{ results: Parameters<typeof resultsFromStored>[0] }>(
        `select app.pricing_offering_results(coalesce(jsonb_agg(app.pricing_offering_component(c) order by n), '[]'::jsonb)) as results
           from jsonb_array_elements($1::jsonb) with ordinality as e(c, n)`, [JSON.stringify(storedComponents(entry.components))]);
      const results = resultsFromStored(rows[0].results);
      expect(results).toEqual(calculateOffering(entry.components));
      expect({ ...results, lines: undefined }).toEqual({ ...entry.expected, lines: undefined });
    });
  }

  it('refuses a component it cannot read, naming it', async () => {
    const refuse = (component: Record<string, unknown>) => pg.query('select app.pricing_offering_component($1::jsonb)', [JSON.stringify({ ...storedComponents([part('x', 'Chat')])[0], ...component })]);
    await expect(refuse({ recurring_minor: 100, recurring_interval: null })).rejects.toThrow(/needs its interval/);
    await expect(refuse({ recurring_minor: -1, recurring_interval: 'month' })).rejects.toThrow(/out of range|not a number/);
    await expect(refuse({ quantity: 0, one_time_minor: 1 })).rejects.toThrow(/quantity of Chat/);
    await expect(refuse({ usage_cost_micros: 1 })).rejects.toThrow(/needs usage/);
    await expect(refuse({})).rejects.toThrow(/a price or a direct cost/);
    await expect(refuse({ usage: { unit: 'chat', included_units: 0, rate_micros: null, expected_units: 1 } })).rejects.toThrow(/Usage of Chat/);
  });
});

describe('saving and reopening an offering', () => {
  it('saves the Digital Receptionist with the figures the database computes, and reads it back exactly', async () => {
    const draft = draftOf(RECEPTIONIST);
    const saved = await save(pricer, a.org, { draft, rationale: 'First cut' });
    expect(saved.revision).toBe(1);
    const revision = (await getOfferingRevision(as(costReader), { organizationId: a.org, offeringId: saved.offeringId, revision: 1 }))!;
    expect(revision).toMatchObject({ name: 'Digital Receptionist', currency: 'CAD', currencyDigits: 2, rationale: 'First cut', calculationVersion: 1 });
    expect(revision.components).toEqual(RECEPTIONIST);
    expect(revision.results.monthlyRevenueMinor).toBe(30_200);
    expect(revision.results.oneTimeRevenueMinor).toBe(150_000);
    const event = (await pg.query('select action, actor_id from public.events where organization_id = $1 and entity_id = $2', [a.org, saved.offeringId])).rows;
    expect(event).toEqual([{ action: 'pricing_offering.created', actor_id: pricer.userId }]);
  });

  it('refuses figures that differ from those reviewed, writing nothing', async () => {
    const draft = draftOf(RECEPTIONIST);
    const before = await revisionCount(a.org);
    await expect(save(pricer, a.org, { draft, reviewed: { ...shown(draft), monthly_revenue_minor: 30_100 } })).rejects.toMatchObject({ code: 'pricing_offerings.figures_changed' });
    await expect(save(pricer, a.org, { draft, reviewed: { ...shown(draft), monthly_cost_minor: null } })).rejects.toMatchObject({ code: 'pricing_offerings.figures_changed' });
    expect(await revisionCount(a.org)).toBe(before);
  });

  it('saves revisions in order, refuses a stale one naming the current, and saves a repeated request once', async () => {
    const first = await save(pricer, a.org, { draft: draftOf(RECEPTIONIST), name: 'Revisions' });
    const requestId = randomUUID();
    const withVoice = draftOf([...RECEPTIONIST, ...VOICE]);
    const second = await save(pricer, a.org, { draft: withVoice, offeringId: first.offeringId, expectedRevision: 1, requestId, name: 'Revisions with voice', rationale: 'Voice added' });
    expect(second.revision).toBe(2);
    expect(await save(pricer, a.org, { draft: withVoice, offeringId: first.offeringId, expectedRevision: 1, requestId, name: 'Revisions with voice' })).toEqual(second);
    await expect(save(pricer, a.org, { draft: draftOf(RECEPTIONIST), offeringId: first.offeringId, expectedRevision: 1 }))
      .rejects.toMatchObject({ code: 'pricing_offerings.conflict', currentRevision: 2 });
    const third = await save(pricer, a.org, { draft: draftOf(RECEPTIONIST), offeringId: first.offeringId, expectedRevision: 2, name: 'Revisions', rationale: 'Voice removed' });
    expect(third.revision).toBe(3);

    const offering = (await getOffering(as(costReader), { organizationId: a.org, offeringId: first.offeringId }))!;
    expect(offering).toMatchObject({ name: 'Revisions', currentRevision: 3 });
    const history = await listOfferingRevisions(as(costReader), { organizationId: a.org, offeringId: first.offeringId, pageSize: 2 });
    expect(history.total).toBe(3);
    expect(history.rows.map((row) => [row.revision, row.results.monthlyRevenueMinor])).toEqual([[3, 30_200], [2, 35_000]]);
    const page2 = await listOfferingRevisions(as(costReader), { organizationId: a.org, offeringId: first.offeringId, pageSize: 2, page: 2 });
    expect(page2.rows.map((row) => [row.revision, row.name])).toEqual([[1, 'Revisions']]);
    const found = await listOfferings(as(costReader), { organizationId: a.org, q: 'revis' });
    expect(found.rows.map((row) => row.id)).toEqual([first.offeringId]);
  });

  // As with saved scenarios, no API role may delete a revision (the surface test above); only removing the business takes its history.
  it('never changes a saved revision, whoever asks', async () => {
    const saved = await save(pricer, a.org, { draft: draftOf(RECEPTIONIST), name: 'Immutable' });
    await expect(pg.query(`update public.pricing_offering_revisions set offering_name = 'Changed' where organization_id = $1 and offering_id = $2`, [a.org, saved.offeringId])).rejects.toThrow(/cannot be changed/);
    await expect(pg.query(`update public.pricing_offering_revisions set results = '{}'::jsonb where organization_id = $1 and offering_id = $2`, [a.org, saved.offeringId])).rejects.toThrow(/cannot be changed/);
  });

  it('keeps evidence of a catalog item from this business only, and changes no catalog price', async () => {
    const prices = async () => (await pg.query('select id, unit_amount_minor, name from public.price_book_items where organization_id = $1 order by id', [a.org])).rows;
    const before = await prices();
    const fromCatalog = { ...RECEPTIONIST[0], source: 'catalog' as const, catalogItemId: a.itemId, oneTimeMinor: 140_000 };
    const saved = await save(pricer, a.org, { draft: draftOf([fromCatalog, ...RECEPTIONIST.slice(1)]), name: 'From the catalog' });
    const revision = (await getOfferingRevision(as(pricer), { organizationId: a.org, offeringId: saved.offeringId, revision: 1 }))!;
    expect(revision.catalog.setup).toMatchObject({ itemId: a.itemId, name: 'Receptionist setup' });
    expect(revision.components[0]).toMatchObject({ source: 'catalog', catalogItemId: a.itemId, oneTimeMinor: 140_000 });
    expect(await prices()).toEqual(before);
    await expect(save(pricer, a.org, { draft: draftOf([{ ...fromCatalog, catalogItemId: other.itemId }]) })).rejects.toThrow(/not in this business/);
  });

  it('takes a one-time cost from a pricing scenario revision in this business and currency', async () => {
    const pricing: PricingDraft = (() => {
      const base = emptyPricingDraft('CAD');
      return {
        scenario: { ...base.scenario, laborQuantity: '10', laborRate: { amount: '100', currency: 'CAD' }, materials: { amount: '0', currency: 'CAD' },
          supplier: { amount: '0', currency: 'CAD' }, other: { amount: '250', currency: 'CAD' }, zeroCostNote: 'Remote setup.' },
        margins: { conservative: '30', balanced: '50', premium: '65' }, selected: 'balanced', catalogId: '',
      };
    })();
    const scenarioSave = (s: Shop) => savePricingScenario(as(s.owner), { organizationId: s.org, scenarioId: null, expectedRevision: null, requestId: randomUUID(),
      name: 'Setup cost', pricedUnit: 'setup', draft: pricing, rationale: null, reviewed: reviewedFigures(pricing)! });
    const ours = await scenarioSave(a);
    const reference = { scenarioId: ours.scenarioId, revision: 1, name: 'Setup cost', costMinor: 125_000, use: 'cost' as const, strategy: 'balanced' as const, priceMinor: null };
    const setup = { ...RECEPTIONIST[0], oneTimeCostMinor: 125_000, scenario: reference };
    const saved = await save(pricer, a.org, { draft: draftOf([setup, ...RECEPTIONIST.slice(1)]), name: 'With a scenario' });
    const revision = (await getOfferingRevision(as(pricer), { organizationId: a.org, offeringId: saved.offeringId, revision: 1 }))!;
    expect(revision.components[0]).toMatchObject({ oneTimeCostMinor: 125_000, scenario: reference });
    expect(revision.results.oneTimeCostMinor).toBe(125_000);

    // Shown a different cost than the scenario's: the figures differ, so nothing is saved.
    const wrong = { ...setup, oneTimeCostMinor: 40_000, scenario: { ...reference, costMinor: 40_000 } };
    await expect(save(pricer, a.org, { draft: draftOf([wrong]) })).rejects.toMatchObject({ code: 'pricing_offerings.figures_changed' });
    // Another business's scenario, or a revision that does not exist, is not found here.
    const theirs = await scenarioSave(other);
    await expect(save(pricer, a.org, { draft: draftOf([{ ...setup, scenario: { ...reference, scenarioId: theirs.scenarioId } }]) })).rejects.toThrow(/not in this business/);
    await expect(save(pricer, a.org, { draft: draftOf([{ ...setup, scenario: { ...reference, revision: 9 } }]) })).rejects.toThrow(/not in this business/);
    // An offering in another currency cannot take a CAD cost.
    await expect(save(pricer, a.org, { draft: draftOf([setup], 'USD') })).rejects.toThrow(/is in CAD, not USD/);

    // Cost and suggested price: the revision's Balanced price (CA$2,500) is kept as evidence; the
    // selling price saved is the one sent, imported or changed afterwards.
    const priced = { ...setup, oneTimeMinor: 250_000, scenario: { ...reference, use: 'cost_and_price' as const, priceMinor: 250_000 } };
    const imported = await save(pricer, a.org, { draft: draftOf([priced]), name: 'Scenario price' });
    const read = async (offeringId: string, number: number) => (await getOfferingRevision(as(pricer), { organizationId: a.org, offeringId, revision: number }))!.components[0];
    expect(await read(imported.offeringId, 1)).toMatchObject({ oneTimeMinor: 250_000, oneTimeCostMinor: 125_000, scenario: { revision: 1, use: 'cost_and_price', strategy: 'balanced', priceMinor: 250_000 } });
    const overridden = await save(pricer, a.org, { draft: draftOf([{ ...priced, oneTimeMinor: 240_000 }]), offeringId: imported.offeringId, expectedRevision: 1, name: 'Scenario price' });
    expect(await read(imported.offeringId, overridden.revision)).toMatchObject({ oneTimeMinor: 240_000, scenario: { revision: 1, priceMinor: 250_000 } });
    // A newer scenario revision does not move the one referenced.
    await savePricingScenario(as(a.owner), { organizationId: a.org, scenarioId: ours.scenarioId, expectedRevision: 1, requestId: randomUUID(), name: null,
      pricedUnit: 'setup', draft: { ...pricing, scenario: { ...pricing.scenario, laborQuantity: '12' } }, rationale: null,
      reviewed: reviewedFigures({ ...pricing, scenario: { ...pricing.scenario, laborQuantity: '12' } })! });
    expect(await read(imported.offeringId, overridden.revision)).toMatchObject({ oneTimeCostMinor: 125_000, scenario: { revision: 1 } });
    // Cost only keeps no suggested price, whatever the selling price.
    const costOnly = await save(pricer, a.org, { draft: draftOf([{ ...setup, oneTimeMinor: 180_000 }]), name: 'Cost only' });
    expect(await read(costOnly.offeringId, 1)).toMatchObject({ oneTimeMinor: 180_000, scenario: { use: 'cost', priceMinor: null } });
    await expect(pg.query(`select app.pricing_offering_component($1::jsonb)`, [JSON.stringify({ ...storedComponents([setup])[0], usage: { unit: 'x', included_units: 0, allowance_basis: 'pooled', rate_micros: 0, expected_units: 0 } })]))
      .rejects.toThrow(/shared across the component or per unit/);
  });

  it('reads a revision saved before allowances had a basis as shared, and its scenario as cost only', async () => {
    const saved = await save(pricer, a.org, { draft: draftOf(RECEPTIONIST), name: 'Before the basis' });
    const old = storedComponents(RECEPTIONIST).map((c) => ({ ...c, usage: c.usage ? { unit: c.usage.unit, included_units: c.usage.included_units, rate_micros: c.usage.rate_micros, expected_units: c.usage.expected_units } : null, catalog: null, scenario: null }));
    const { rows } = await pg.query<{ results: Parameters<typeof resultsFromStored>[0] }>(`select app.pricing_offering_results($1::jsonb) as results`, [JSON.stringify(old)]);
    expect(resultsFromStored(rows[0].results)).toEqual(calculateOffering(RECEPTIONIST));
    await pg.query(`insert into public.pricing_offering_revisions (organization_id, offering_id, revision, offering_name, currency, currency_digits, components, results, calculation_version, request_id, created_by)
      select organization_id, offering_id, 2, offering_name, currency, currency_digits, $3::jsonb, results, 1, gen_random_uuid(), created_by
        from public.pricing_offering_revisions where organization_id = $1 and offering_id = $2 and revision = 1`, [a.org, saved.offeringId, JSON.stringify(old)]);
    const read = (await getOfferingRevision(as(pricer), { organizationId: a.org, offeringId: saved.offeringId, revision: 2 }))!;
    expect(read.components).toEqual(RECEPTIONIST);
  });
});

describe('who may read and save offerings', () => {
  let offeringId: string;
  beforeAll(async () => {
    offeringId = (await save(a.owner, a.org, { draft: draftOf(RECEPTIONIST), name: 'Rights check' })).offeringId;
  });
  const reads = async (person: Person, org = a.org) => (await listOfferings(as(person), { organizationId: org })).total;

  it('lets cost.read read and price.manage with cost.read save', async () => {
    expect(await reads(costReader)).toBeGreaterThan(0);
    expect(await getOffering(as(costReader), { organizationId: a.org, offeringId })).not.toBeNull();
    await expect(save(costReader, a.org, { draft: draftOf(RECEPTIONIST) })).rejects.toMatchObject({ code: 'pricing_offerings.forbidden' });
    expect((await save(pricer, a.org, { draft: draftOf(RECEPTIONIST), offeringId, expectedRevision: 1 })).revision).toBe(2);
  });

  it('shows nothing and saves nothing for price.manage or report.read alone', async () => {
    for (const person of [priceOnly, reader]) {
      expect(await reads(person)).toBe(0);
      expect(await getOffering(as(person), { organizationId: a.org, offeringId })).toBeNull();
      const before = await revisionCount(a.org);
      await expect(save(person, a.org, { draft: draftOf(RECEPTIONIST) })).rejects.toMatchObject({ code: 'pricing_offerings.forbidden' });
      expect(await revisionCount(a.org)).toBe(before);
    }
  });

  it('shows nothing to another business, and saves nothing into it', async () => {
    expect(await getOffering(as(other.owner), { organizationId: a.org, offeringId })).toBeNull();
    expect((await pg.query('select count(*)::int as n from public.pricing_offering_revisions where organization_id = $1', [other.org])).rows[0].n).toBe(0);
    await expect(save(other.owner, a.org, { draft: draftOf(RECEPTIONIST) })).rejects.toMatchObject({ code: 'pricing_offerings.forbidden' });
  });

  it('refuses a business without a pricing Feature', async () => {
    await expect(save(unpriced.owner, unpriced.org, { draft: draftOf(RECEPTIONIST) })).rejects.toMatchObject({ code: 'pricing_offerings.unavailable' });
    expect(await reads(unpriced.owner, unpriced.org)).toBe(0);
  });

  it('stops a suspended member reading or saving', async () => {
    const suspended = await member(a, ['price.manage', 'cost.read'], 'suspended');
    expect(await reads(suspended)).toBeGreaterThan(0);
    await changeMembershipStatus(as(a.owner), { membershipId: suspended.membershipId!, status: 'suspended' });
    expect(await reads(suspended)).toBe(0);
    await expect(save(suspended, a.org, { draft: draftOf(RECEPTIONIST) })).rejects.toMatchObject({ code: 'pricing_offerings.forbidden' });
  });

  it('refuses anyone not signed in', async () => {
    const anon = createClient(SUPABASE_URL, ANON_KEY, options);
    const { data } = await anon.from('pricing_offerings').select('id');
    expect(data ?? []).toEqual([]);
    const { error } = await anon.rpc('save_pricing_offering', {
      p_organization_id: a.org, p_offering_id: null as never, p_expected_revision: null as never, p_request_id: randomUUID(), p_name: 'X', p_currency: 'CAD',
      p_currency_digits: 2, p_components: storedComponents(RECEPTIONIST) as never, p_rationale: null as never, p_reviewed: shown(draftOf(RECEPTIONIST)) as never,
    });
    expect(error).not.toBeNull();
  });
});
