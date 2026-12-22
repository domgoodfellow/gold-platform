import { DomainError } from '@/lib/domain/errors';
import { parseMoneyInput } from '@/lib/domain/pricing/money-input';
import { currencyPrecision } from '@/lib/domain/pricing/planning';

/**
 * What a person types into the package simulator, checked before anything is calculated or saved.
 * Money goes through the same parser as every Finance price (`parseMoneyInput`): no floating point,
 * the currency's own precision, nothing silently rounded or dropped. A blank field is unknown, never
 * zero; an explicit 0 stays a real price. Each problem names the field it belongs to.
 */

/** The most candidate prices a draft scenario keeps (`commercial_draft_scenario_versions`). */
export const MAX_CANDIDATE_PRICES = 12;
/** A quantity past this is a typing mistake, not a business; it also keeps every product a safe integer. */
const MAX_QUANTITY = 1_000_000_000_000;

export type FieldErrors = Record<string, string>;

/** The currency a scenario is priced in, if the platform can price in it. */
export function scenarioCurrency(raw: string): string | null {
  const currency = raw.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(currency) && currencyPrecision(currency) !== null ? currency : null;
}

/** One monthly price, in minor units. Refuses blank, malformed, negative, over-precise and unsafe values. */
export function parseMonthlyPrice(raw: string, currency: string): number {
  if (!raw.trim()) throw new DomainError('Enter a price.', 'money.required');
  if (scenarioCurrency(currency) === null) throw new DomainError('Choose a supported currency.', 'money.currency');
  const minor = parseMoneyInput(raw, currency);
  if (minor < 0) throw new DomainError('A price cannot be negative.', 'money.negative');
  return minor;
}

/**
 * The candidate prices of a draft scenario, one field each. A blank field adds no candidate (it is
 * an unused slot, not a price of zero); at least one is required. Order is kept.
 */
export function parseCandidatePrices(fields: { name: string; value: string }[], currency: string): { pricesMinor: number[]; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const pricesMinor: number[] = [];
  if (scenarioCurrency(currency) === null) {
    errors.currency = 'Choose a supported currency.';
    return { pricesMinor, errors };
  }
  for (const field of fields) {
    if (!field.value.trim()) continue;
    try {
      pricesMinor.push(parseMonthlyPrice(field.value, currency));
    } catch (error) {
      errors[field.name] = error instanceof DomainError ? error.message : 'Enter a valid amount.';
    }
  }
  if (!pricesMinor.length && !Object.keys(errors).length) errors[fields[0]?.name ?? 'candidatePrice'] = 'Enter at least one candidate monthly price.';
  if (pricesMinor.length > MAX_CANDIDATE_PRICES) errors[fields[0]?.name ?? 'candidatePrice'] = `Enter at most ${MAX_CANDIDATE_PRICES} candidate prices.`;
  return { pricesMinor, errors };
}

/** A non-negative quantity of usage, seats or resources; blank is not given (undefined), never zero. */
export function parseQuantity(raw: string): number | undefined {
  const value = raw.trim();
  if (!value) return undefined;
  if (!/^\d+(?:\.\d+)?$/.test(value)) throw new DomainError('Enter a quantity of 0 or more.', 'quantity.invalid');
  const quantity = Number(value);
  if (!Number.isFinite(quantity) || quantity > MAX_QUANTITY) throw new DomainError('That quantity is too large.', 'quantity.out_of_range');
  return quantity;
}

/** A whole count of seats or resources; blank is not given. */
export function parseCount(raw: string): number | undefined {
  const quantity = parseQuantity(raw);
  if (quantity !== undefined && !Number.isInteger(quantity)) throw new DomainError('Enter a whole number.', 'quantity.whole');
  return quantity;
}

/** Quantities as a server action receives them: each finite, non-negative and in range, or the whole set is refused. */
export function checkedQuantities(value: unknown): Record<string, number> | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) throw new DomainError('Enter valid quantities.', 'quantity.invalid');
  const quantities: Record<string, number> = {};
  for (const [key, quantity] of Object.entries(value)) {
    if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity < 0 || quantity > MAX_QUANTITY) throw new DomainError('Enter valid quantities.', 'quantity.invalid');
    quantities[key] = quantity;
  }
  return quantities;
}

/** Quantities typed for a custom simulation, by allowance; each problem names its allowance. */
export function parseCustomQuantities(values: Record<string, string>): { quantities: Record<string, number>; errors: FieldErrors } {
  const quantities: Record<string, number> = {};
  const errors: FieldErrors = {};
  for (const [key, raw] of Object.entries(values)) {
    try {
      const quantity = parseQuantity(raw);
      if (quantity !== undefined) quantities[key] = quantity;
    } catch (error) {
      errors[key] = error instanceof DomainError ? error.message : 'Enter a quantity of 0 or more.';
    }
  }
  return { quantities, errors };
}

/** A price already in minor units, as a server action receives it: a safe, non-negative integer or nothing. */
export function checkedMinor(value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new DomainError('Enter a valid price.', 'money.invalid');
  return value;
}
