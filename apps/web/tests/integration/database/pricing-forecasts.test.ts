import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { calculateForecast, forecastResultsFromStored, reviewedForecast, storedAssumptions, type ForecastAssumptions } from '@/lib/domain/pricing/forecasts';
import { calculateOffering, reviewedOfferingFigures, storedComponents } from '@/lib/domain/pricing/offerings';
import { CAPABILITIES } from '@/lib/domain/tenancy/capabilities';
import { DIALER, FORECAST_CASES } from '@/tests/support/forecast-calculation-fixtures';
import { RECEPTIONIST } from '@/tests/support/offering-calculation-fixtures';

/**
 * Saved forecasts (ADR-077) in the database: the same figures as the editor, who may read and save, and
 * a revision that never changes. One transaction on one connection, rolled back at the end, with each
 * command run as the person who would run it.
 */

const pg = new Client({ connectionString: process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
const owner = randomUUID(), analyst = randomUUID(), pricer = randomUUID(), stranger = randomUUID();
let org: string, other: string;

type Saved = { forecast_id: string; revision: number };
async function as<T>(who: string | null, sql: string, params: unknown[] = []): Promise<T[]> {
  await pg.query(`set local role ${who ? 'authenticated' : 'anon'}`);
  await pg.query("select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)", [JSON.stringify(who ? { sub: who, role: 'authenticated' } : { role: 'anon' }), who ?? '']);
  const { rows } = await pg.query(sql, params);
  await pg.query('reset role');
  return rows as T[];
}
/** Runs something that must be refused, without ending the transaction it runs in. */
async function refused(run: () => Promise<unknown>): Promise<{ message: string; detail?: string }> {
  await pg.query('savepoint attempt');
  try {
    await run();
  } catch (error) {
    await pg.query('rollback to savepoint attempt');
    return error as { message: string; detail?: string };
  }
  throw new Error('That was allowed.');
}
const save = async (who: string | null, a: ForecastAssumptions, over: { id?: string; expected?: number; request?: string; reviewed?: unknown; organization?: string; currency?: string } = {}) =>
  (await as<Saved>(who, 'select * from public.save_pricing_forecast($1,$2,$3,$4,$5,$6,2,$7,$8,$9)', [
    over.organization ?? org, over.id ?? null, over.expected ?? null, over.request ?? randomUUID(), 'First niche', over.currency ?? 'CAD', storedAssumptions(a), null, over.reviewed ?? reviewedForecast(calculateForecast(a)),
  ]))[0];
const offering = async () => (await as<{ offering_id: string; revision: number }>(owner, 'select * from public.save_pricing_offering($1,null,null,$2,$3,$4,2,$5,null,$6)', [
  org, randomUUID(), 'Digital Receptionist', 'CAD', JSON.stringify(storedComponents(RECEPTIONIST.map((c) => ({ ...c, source: 'custom', catalogItemId: null, scenario: null })))),
  reviewedOfferingFigures(calculateOffering(RECEPTIONIST)),
]))[0];
const using = (saved: { offering_id: string; revision: number }): ForecastAssumptions => ({
  ...DIALER, offering: { offeringId: saved.offering_id, revision: saved.revision, name: '', oneTimePriceMinor: 0, monthlyPriceMinor: 0, oneTimeCostMinor: null, monthlyCostMinor: null },
});

describe('saved forecasts', () => {
  beforeEach(async () => { await pg.query('savepoint test'); });
  afterEach(async () => { await pg.query('rollback to savepoint test'); });
  beforeAll(async () => {
    await pg.connect();
    await pg.query('begin');
    for (const id of [owner, analyst, pricer, stranger]) await pg.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id}@example.test`]);
    const member = async (organization: string, who: string, name: string, capabilities: readonly string[]) => {
      const role = await pg.query('insert into public.roles (organization_id, name, capabilities, created_by) values ($1,$2,$3,$4) returning id', [organization, name, capabilities, who]);
      await pg.query('insert into public.memberships (organization_id, user_id, role_id, display_name, created_by) values ($1,$2,$3,$4,$2)', [organization, who, role.rows[0].id, name]);
    };
    const found = async (who: string, name: string) => {
      const id = randomUUID();
      await pg.query("insert into public.organizations (id, name, slug, currency, timezone, created_by) values ($1,$2,$3,'CAD','America/Toronto',$4)", [id, name, `o-${id.slice(0, 8)}`, who]);
      await member(id, who, 'Admin', CAPABILITIES);
      return id;
    };
    org = await found(owner, 'Operator');
    other = await found(stranger, 'Another business');
    await member(org, analyst, 'Analyst', ['cost.read']);
    await member(org, pricer, 'Pricer', ['price.manage']);
    const plan = (await pg.query("select id from public.platform_plans where label = 'GildOps Internal'")).rows[0].id;
    await pg.query("insert into public.organization_plan_assignments (organization_id, plan_id, plan_kind, period_start, period_end, assigned_by) values ($1,$2,'plan',current_date,'9999-12-31',$3)", [org, plan, owner]);
  });
  afterAll(async () => { await pg.query('rollback'); await pg.end(); });

  for (const c of FORECAST_CASES) {
    it(`calculates as the editor does: ${c.name}`, async () => {
      const { rows } = await pg.query('select app.pricing_forecast_results(app.pricing_forecast_assumptions($1)) as r', [storedAssumptions(c.assumptions)]);
      expect(forecastResultsFromStored(rows[0].r)).toEqual(calculateForecast(c.assumptions));
    });
  }

  it('refuses assumptions it cannot use', async () => {
    const read = (patch: Record<string, unknown>) => refused(() => pg.query('select app.pricing_forecast_assumptions($1)', [{ ...storedAssumptions(DIALER), ...patch }]));
    expect((await read({ leads: null })).message).toContain('Enter customers today');
    expect((await read({ win_bp: 10_001 })).message).toContain('out of range');
    expect((await read({ leads: 1.5 })).message).toContain('out of range');
    expect((await read({ monthly_price_minor: 'free' })).message).toContain('not a number');
    expect((await read({ monthly_price_minor: null, one_time_price_minor: null })).message).toContain('a one-time price or a monthly price');
    expect((await read({ competitors: [{ name: '', price_minor: 1 }] })).message).toContain('a name and a monthly price');
  });

  it('saves revisions that never change, answers a repeated request once, and names the current revision in a conflict', async () => {
    const request = randomUUID();
    const first = await save(owner, DIALER, { request });
    expect(first.revision).toBe(1);
    expect(await save(owner, DIALER, { request })).toEqual(first);
    const second = await save(owner, { ...DIALER, winBp: 2_000 }, { id: first.forecast_id, expected: 1 });
    expect(second).toEqual({ forecast_id: first.forecast_id, revision: 2 });
    expect(await refused(() => save(owner, DIALER, { id: first.forecast_id, expected: 1 }))).toMatchObject({ detail: 'pricing_forecast_conflict', message: expect.stringContaining('revision 2') });
    expect((await refused(() => pg.query("update public.pricing_forecast_revisions set rationale = 'x' where forecast_id = $1", [first.forecast_id]))).message).toContain('cannot be changed');
    const rows = await as<{ revision: number; results: unknown }>(analyst, 'select revision, results from public.pricing_forecast_revisions where forecast_id = $1 order by revision', [first.forecast_id]);
    expect(rows.map((row) => forecastResultsFromStored(row.results).customers)).toEqual([240_000, 480_000]);
  });

  it('refuses a save whose figures are not the ones reviewed', async () => {
    const reviewed = { ...reviewedForecast(calculateForecast(DIALER)), year_profit_minor: 1 };
    expect((await refused(() => save(owner, DIALER, { reviewed }))).detail).toBe('pricing_forecast_figures_changed');
  });

  it('keeps the offering it started from as evidence, and refuses one from another business or currency', async () => {
    const mine = await offering();
    const saved = await save(owner, using(mine));
    const [row] = await as<{ o: Record<string, unknown> }>(owner, "select assumptions -> 'offering' as o from public.pricing_forecast_revisions where forecast_id = $1", [saved.forecast_id]);
    expect(row.o).toEqual({ offering_id: mine.offering_id, revision: 1, name: 'Digital Receptionist', one_time_price_minor: 150_000, monthly_price_minor: 30_200, one_time_cost_minor: 40_000, monthly_cost_minor: 7_200 });
    expect((await refused(() => save(owner, using(mine), { currency: 'USD' }))).message).toContain('is in CAD, not USD');
    // Another business's offering, copied from this one so only its owner differs.
    const theirs = { offering_id: randomUUID(), revision: 1 };
    await pg.query('insert into public.pricing_offerings (organization_id, id, name, current_revision, created_by) values ($1,$2,$3,1,$4)', [other, theirs.offering_id, 'Theirs', stranger]);
    await pg.query(`insert into public.pricing_offering_revisions (organization_id, offering_id, revision, offering_name, currency, currency_digits, components, results, calculation_version, request_id, created_by)
      select $1, $2, 1, 'Theirs', currency, currency_digits, components, results, 1, gen_random_uuid(), $3 from public.pricing_offering_revisions where offering_id = $4`, [other, theirs.offering_id, stranger, mine.offering_id]);
    expect((await refused(() => save(owner, using(theirs)))).message).toContain('not in this business');
  });

  it('reads with Package economics and cost.read, and saves only with price.manage as well', async () => {
    const saved = await save(owner, DIALER);
    const seen = async (who: string) => (await as(who, 'select id from public.pricing_forecasts where id = $1', [saved.forecast_id])).length;
    expect([await seen(owner), await seen(analyst), await seen(pricer), await seen(stranger)]).toEqual([1, 1, 0, 0]);
    for (const who of [analyst, pricer, stranger]) expect((await refused(() => save(who, DIALER))).message).toContain('you may not change forecasts');
    // A business without Package economics is refused even for its owner.
    expect((await refused(() => save(stranger, DIALER, { organization: other }))).detail).toBe('feature_unavailable');
    await refused(() => save(null, DIALER));
    await refused(() => as(null, 'select id from public.pricing_forecasts'));
    await refused(() => as(owner, "insert into public.pricing_forecasts (organization_id, name, current_revision, created_by) values ($1,'x',1,$2)", [org, owner]));
    await refused(() => as(owner, 'select app.pricing_forecast_results($1)', [storedAssumptions(DIALER)]));
  });
});
