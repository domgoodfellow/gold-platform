import { describe, expect, it } from 'vitest';
import { expenseEntry, expenseQuery } from '@/lib/domain/finance/expenses';
import { moneyInputText, parseMoneyInput } from '@/lib/domain/pricing/money-input';
const entry = { supplier: 'Supplier', description: 'Materials', amount: '123.45', currency: 'CAD', incurred_on: '2026-12-15', classification: 'cogs' as const, category_id: '00000000-0000-4000-8000-000000000001' };
describe('expense entry and collection address', () => {
  it('round-trips correction amounts without losing minor units at the safe integer limit', () => {
    for (const currency of ['CAD', 'JPY', 'KWD']) for (const amount of [1, 12345, Number.MAX_SAFE_INTEGER]) {
      expect(parseMoneyInput(moneyInputText(amount, currency), currency)).toBe(amount);
    }
  });
  it('uses canonical currency precision and integer input grammar', () => {
    expect(expenseEntry(entry).amount_minor).toBe(12345);
    expect(expenseEntry({ ...entry, currency: 'JPY', amount: '123' }).amount_minor).toBe(123);
    expect(expenseEntry({ ...entry, currency: 'KWD', amount: '1.234' }).amount_minor).toBe(1234);
    for (const amount of ['0', '-2', '1.234', '1e3', '9007199254740992']) expect(() => expenseEntry({ ...entry, amount })).toThrow();
  });
  it('refuses invalid dates and mandatory fields without guessing classification', () => {
    for (const patch of [{ incurred_on: '2026-02-30' }, { supplier: '' }, { description: '' }, { category_id: '' }]) expect(() => expenseEntry({ ...entry, ...patch })).toThrow();
    expect(expenseEntry({ ...entry, classification: 'unclassified' }).classification).toBe('unclassified');
  });
  it('validates URL filters and repeated parameters and bounds pages', () => {
    expect(expenseQuery({ classification: 'invented', currency: 'cad', category: 'foreign', from: '2026-02-30', page: ['2', '3'], sort: 'sql' })).toMatchObject({ classification: '', currency: '', category: '', from: '', page: 1, sort: 'newest' });
    expect(expenseQuery({ q: 'parts', currency: 'USD', classification: 'capex', page: '2', sort: 'amount' })).toMatchObject({ q: 'parts', currency: 'USD', classification: 'capex', page: 2, sort: 'amount' });
  });
});
