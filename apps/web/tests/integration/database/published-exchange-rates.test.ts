import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Bank of Canada rates in `platform_fx_rates`, against real PostgreSQL: only the exchange-rate
 * importer may record or read one through these functions, a rate is a dated period that the next
 * observation closes, repeating one changes nothing, and nonsense is refused. Everything runs in
 * one transaction that is rolled back, so no rate is left behind.
 */

const pg = new Client(process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres');
const IMPORTER = '00000000-0000-4000-8000-0000000000d1';
const PERSON = '00000000-0000-4000-8000-00000000d1d1';

beforeAll(async () => {
  await pg.connect();
  await pg.query('begin');
  // A test currency nothing else records, so earlier rows cannot affect what this sees.
  await pg.query("delete from public.platform_fx_rates where base_currency = 'XTS'");
});
afterAll(async () => {
  await pg.query('rollback');
  await pg.end();
});

async function as<T>(role: 'authenticated' | 'anon' | 'exchange_rate_importer', user: string, run: () => Promise<T>): Promise<T> {
  await pg.query('savepoint rate_actor');
  try {
    await pg.query(`set local role ${role}`);
    await pg.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, role })]);
    return await run();
  } finally {
    await pg.query('rollback to savepoint rate_actor');
  }
}

const record = (rate: string, day: string, base = 'XTS') => pg.query('select public.record_published_exchange_rate($1,$2::numeric,$3::date)', [base, rate, day]);
const latest = (base = 'XTS', quote = 'CAD') => pg.query('select * from public.latest_published_exchange_rate($1,$2)', [base, quote]);
const periods = () =>
  pg.query(
    `select rate::text, (effective_from at time zone 'America/Toronto')::date::text as from_day,
            (effective_to at time zone 'America/Toronto')::date::text as to_day, source, recorded_by
       from public.platform_fx_rates where base_currency = 'XTS' order by effective_from`,
  );

describe('published exchange rates', () => {
  it('lets only the importer record or read one', async () => {
    for (const role of ['authenticated', 'anon'] as const) {
      await expect(as(role, PERSON, () => record('1.3912', '2026-12-07'))).rejects.toMatchObject({ code: '42501' });
      await expect(as(role, PERSON, () => latest())).rejects.toMatchObject({ code: '42501' });
    }
    await as('exchange_rate_importer', IMPORTER, async () => {
      await record('1.3912', '2026-12-07');
      const { rows } = await latest();
      expect(rows).toEqual([
        expect.objectContaining({ base_currency: 'XTS', quote_currency: 'CAD', observed_on: expect.any(Date), source: 'Bank of Canada FXXTSCAD' }),
      ]);
      expect(Number(rows[0].rate)).toBe(1.3912);
    });
  });

  it('gives the importer no table grant of its own', async () => {
    await expect(as('exchange_rate_importer', IMPORTER, () => pg.query('select count(*) from public.platform_fx_rates'))).rejects.toMatchObject({ code: '42501' });
    await expect(
      as('exchange_rate_importer', IMPORTER, () =>
        pg.query("insert into public.platform_fx_rates (base_currency, quote_currency, rate, effective_from, source) values ('XTS','CAD',9,now(),'forged')"),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('records each observation as a dated period the next one closes, in any order, and repeats nothing', async () => {
    await as('exchange_rate_importer', IMPORTER, async () => {
      await record('1.3900', '2026-12-03');
      await record('1.3950', '2026-12-07');
      await record('1.3920', '2026-12-04'); // arrives late: bounded by the later one, and closes the earlier one
      await record('9.9999', '2026-12-07'); // a repeat of a recorded day changes nothing
      expect(Number((await latest()).rows[0].rate)).toBe(1.395);
      await pg.query('reset role'); // the importer may not read the table itself; inspect it as its owner
      const { rows } = await periods();
      expect(rows.map((row) => [row.rate, row.from_day, row.to_day])).toEqual([
        ['1.390000000000', '2026-12-03', '2026-12-04'],
        ['1.392000000000', '2026-12-04', '2026-12-07'],
        ['1.395000000000', '2026-12-07', null],
      ]);
      expect(rows.every((row) => row.source === 'Bank of Canada FXXTSCAD' && row.recorded_by === IMPORTER)).toBe(true);
    });
  });

  it('answers only a Bank of Canada rate for the pair asked', async () => {
    await as('exchange_rate_importer', IMPORTER, async () => {
      await record('1.3912', '2026-12-07');
      expect((await latest('XTS', 'USD')).rows).toEqual([]);
      expect((await latest('CAD', 'XTS')).rows).toEqual([]);
    });
  });

  it('refuses the Canadian dollar against itself, a nonsense rate and a day not yet begun', async () => {
    await as('exchange_rate_importer', IMPORTER, async () => {
      for (const attempt of [() => record('1', '2026-12-07', 'CAD'), () => record('1', '2026-12-07', 'dollars'), () => record('0', '2026-12-07'), () => record('-1', '2026-12-07'), () => record('1.39', '2999-01-01')]) {
        await pg.query('savepoint refused');
        await expect(attempt()).rejects.toMatchObject({ code: '22023' });
        await pg.query('rollback to savepoint refused');
      }
    });
  });
});
