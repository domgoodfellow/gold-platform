import { describe, expect, it } from 'vitest';
import { convert, estimate, rateAgeInDays, torontoDay, type PublishedRate } from '@/lib/domain/currency/exchange-rates';

const USD: PublishedRate = { base: 'USD', quote: 'CAD', rate: '1.3912', observedOn: '2026-12-07', source: 'Bank of Canada FXUSDCAD', importedAt: '2026-12-07T21:00:00Z' };
const JPY: PublishedRate = { base: 'JPY', quote: 'CAD', rate: '0.009123', observedOn: '2026-12-07', source: 'Bank of Canada FXJPYCAD', importedAt: '2026-12-07T21:00:00Z' };
const answer = (rate: PublishedRate | null, reason: 'not_published' | 'unavailable' | null = null) => ({ rate, reason, refreshError: null });

describe('converting at a published rate', () => {
  it('multiplies into the quote currency and rounds once, half away from zero, to its minor unit', () => {
    expect(convert('1.15', 'USD', 'CAD', USD)).toBe('1.60'); // 1.59988
    expect(convert('2.00', 'USD', 'CAD', USD)).toBe('2.78'); // 2.7824
    expect(convert('0.0125', 'USD', 'CAD', { ...USD, rate: '1.4' })).toBe('0.02'); // 0.0175
    expect(convert('0.0125', 'USD', 'CAD', { ...USD, rate: '1.2' })).toBe('0.02'); // 0.015 exactly rounds up
    expect(convert('0.0124', 'USD', 'CAD', { ...USD, rate: '1.2' })).toBe('0.01'); // 0.01488
  });

  it('divides into the base currency, exactly, without a float in between', () => {
    expect(convert('1.60', 'CAD', 'USD', USD)).toBe('1.15'); // 1.150086…
    expect(convert('100', 'CAD', 'USD', USD)).toBe('71.88'); // 71.8804…
  });

  it('rounds to a currency with no minor unit', () => {
    expect(convert('1.00', 'CAD', 'JPY', JPY)).toBe('110'); // 109.6130…
  });

  it('never applies a rate to a pair it was not published for', () => {
    expect(() => convert('1.00', 'EUR', 'CAD', USD)).toThrow();
    expect(() => convert('1.00', 'USD', 'EUR', USD)).toThrow();
  });
});

describe('an estimate in the operating currency', () => {
  it('keeps the original amount and currency beside the converted one, with the rate it used', () => {
    const result = estimate({ amount: '1.15', currency: 'USD' }, 'CAD', answer(USD), '2026-12-08');
    expect(result).toEqual({
      status: 'estimated',
      original: { amount: '1.15', currency: 'USD' },
      converted: { amount: '1.60', currency: 'CAD' },
      rate: USD,
      stale: false,
    });
  });

  it('marks a rate older than five days as out of date, and still shows it with its date', () => {
    expect(estimate({ amount: '1.15', currency: 'USD' }, 'CAD', answer(USD), '2026-12-12')).toMatchObject({ status: 'estimated', stale: false });
    expect(estimate({ amount: '1.15', currency: 'USD' }, 'CAD', answer(USD), '2026-12-13')).toMatchObject({ status: 'estimated', stale: true });
  });

  it('has no estimate when there is no rate, and never makes one up', () => {
    expect(estimate({ amount: '1.15', currency: 'USD' }, 'EUR', answer(null, 'not_published'), '2026-12-08')).toEqual({
      status: 'unavailable', original: { amount: '1.15', currency: 'USD' }, target: 'EUR', reason: 'not_published', detail: null,
    });
    expect(estimate({ amount: '1.15', currency: 'USD' }, 'CAD', answer(null, 'unavailable'), '2026-12-08')).toMatchObject({ status: 'unavailable', reason: 'unavailable' });
  });

  it('needs no rate when the currencies are the same', () => {
    expect(estimate({ amount: '1.15', currency: 'CAD' }, 'CAD', answer(null), '2026-12-08')).toMatchObject({ status: 'same_currency', converted: { amount: '1.15', currency: 'CAD' } });
  });

  it('counts days the way Toronto does, where the Bank publishes', () => {
    expect(rateAgeInDays('2026-12-04', '2026-12-08')).toBe(4);
    expect(torontoDay(new Date('2026-12-09T03:30:00Z'))).toBe('2026-12-08');
  });
});
