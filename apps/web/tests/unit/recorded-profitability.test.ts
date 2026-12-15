import { describe, expect, it } from 'vitest';
import { recordedAccountBalance, recordedProfitability, type RecordedFinancialFact } from '@/lib/domain/reporting/recorded-profitability';

const fact = (source: string, kind: RecordedFinancialFact['kind'], amount: number, currency = 'CAD', direction: RecordedFinancialFact['direction'] = 'record'): RecordedFinancialFact => ({ source, kind, amountMinor: BigInt(amount), currency, direction });
const activity = [fact('revenue:1', 'revenue', 1000000), fact('expense:1', 'cogs', 300000), fact('expense:2', 'opex', 200000)];

describe('recorded management profitability', () => {
  it('derives gross and operating results from distinct earned and incurred facts', () => {
    const [result] = recordedProfitability(activity, []);
    expect(result).toMatchObject({ revenueMinor: BigInt(1000000), grossProfitMinor: BigInt(700000), operatingProfitMinor: BigInt(500000), grossMarginBps: BigInt(7000), operatingMarginBps: BigInt(5000) });
  });

  it('keeps capital, other and unclassified spending separate from operating results', () => {
    const [result] = recordedProfitability([...activity, fact('expense:3', 'capex', 900000), fact('expense:4', 'other', 7000), fact('expense:5', 'unclassified', 5000)], ['Work costs lack classification']);
    expect(result.operatingProfitMinor).toBe(BigInt(500000));
    expect(result.capexMinor).toBe(BigInt(900000));
    expect(result.otherMinor).toBe(BigInt(7000));
    expect(result.unclassifiedMinor).toBe(BigInt(5000));
    expect(result.coverageLimitations).toHaveLength(2);
  });

  it('applies explicit correction facts without modifying their originals', () => {
    const [result] = recordedProfitability([...activity, fact('expense-reversal:1', 'cogs', 300000, 'CAD', 'reverse'), fact('expense:replacement', 'opex', 100000)], []);
    expect(result.cogsMinor).toBe(BigInt(0));
    expect(result.operatingProfitMinor).toBe(BigInt(700000));
    expect(activity[1].amountMinor).toBe(BigInt(300000));
  });

  it('keeps each currency independent without assuming two decimal places', () => {
    const result = recordedProfitability([...activity, fact('external:JPY', 'revenue', 999, 'JPY'), fact('external:KWD', 'revenue', 1234, 'KWD')], []);
    expect(result.map(row => [row.currency, row.revenueMinor])).toEqual([['CAD', BigInt(1000000)], ['JPY', BigInt(999)], ['KWD', BigInt(1234)]]);
  });

  it('does not invent records or zero results for an empty organization', () => {
    expect(recordedProfitability([], [])).toEqual([]);
  });

  it('leaves margins undefined without positive revenue and preserves losses', () => {
    expect(recordedProfitability([fact('cost', 'opex', 2500)], [])[0]).toMatchObject({ grossMarginBps: null, operatingMarginBps: null, operatingProfitMinor: BigInt(-2500) });
    expect(recordedProfitability([fact('reversal', 'revenue', 1000, 'CAD', 'reverse')], [])[0].grossMarginBps).toBeNull();
    expect(recordedProfitability([fact('income', 'revenue', 1000), fact('cost', 'cogs', 2000)], [])[0].grossMarginBps).toBe(BigInt(-10000));
  });

  it('rounds fractional margins once to basis points, symmetrically', () => {
    expect(recordedProfitability([fact('income', 'revenue', 3), fact('cost', 'cogs', 2)], [])[0].grossMarginBps).toBe(BigInt(3333));
    expect(recordedProfitability([fact('income', 'revenue', 3), fact('cost', 'cogs', 4)], [])[0].grossMarginBps).toBe(BigInt(-3333));
  });

  it('retains precision beyond JavaScript safe integers', () => {
    const amount = BigInt(Number.MAX_SAFE_INTEGER) + BigInt(123);
    expect(recordedProfitability([{ ...fact('large', 'revenue', 1), amountMinor: amount }, fact('cost', 'cogs', 1)], [])[0].grossProfitMinor).toBe(amount - BigInt(1));
  });

  it('refuses repeated canonical sources even across currencies or classifications', () => {
    expect(() => recordedProfitability([...activity, fact('expense:1', 'opex', 100)], [])).toThrow('exactly once');
    expect(() => recordedProfitability([...activity, fact('expense:1', 'cogs', 100, 'USD')], [])).toThrow('exactly once');
  });

  it('refuses signed form amounts and invalid currencies', () => {
    expect(() => recordedProfitability([fact('invalid', 'cogs', -1)], [])).toThrow('positive');
    expect(() => recordedProfitability([fact('invalid', 'cogs', 0)], [])).toThrow('positive');
    expect(() => recordedProfitability([fact('invalid', 'revenue', 10, 'cad')], [])).toThrow('currency');
  });
});

describe('recorded account balance', () => {
  const movements = [{ source: 'deposit', amountMinor: BigInt(100000), currency: 'CAD', direction: 'in' as const }, { source: 'withdrawal', amountMinor: BigInt(20000), currency: 'CAD', direction: 'out' as const }];
  it('derives $5,800 from a $5,000 opening balance, $1,000 deposit and $200 withdrawal', () => {
    expect(recordedAccountBalance('CAD', BigInt(500000), movements)).toBe(BigInt(580000));
  });
  it('conserves total recorded cash across a same-currency internal transfer', () => {
    const out = { source: 'transfer:out', amountMinor: BigInt(50000), currency: 'CAD', direction: 'out' as const };
    const before = recordedAccountBalance('CAD', BigInt(500000), movements);
    const from = recordedAccountBalance('CAD', BigInt(500000), [...movements, out]);
    const to = recordedAccountBalance('CAD', BigInt(0), [{ ...out, source: 'transfer:in', direction: 'in' }]);
    expect(from).toBe(BigInt(530000));
    expect(to).toBe(BigInt(50000));
    expect(from + to).toBe(before);
  });
  it('preserves a recorded negative balance', () => {
    expect(recordedAccountBalance('CAD', BigInt(0), [movements[1]])).toBe(BigInt(-20000));
  });
  it('refuses duplicate movements and cross-currency movements', () => {
    expect(() => recordedAccountBalance('CAD', BigInt(0), [movements[0], movements[0]])).toThrow('exactly once');
    expect(() => recordedAccountBalance('USD', BigInt(0), movements)).toThrow('currency');
  });
});
