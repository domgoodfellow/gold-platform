/**
 * The arithmetic Finance's calculators share. Each calculator keeps its own rules: item pricing
 * (`lib/domain/pricing/planning`), package economics (`lib/domain/commercial/package-economics`) and
 * recorded profitability each decide what goes in; this module only decides how money is divided,
 * rounded, converted and normalized, so the same figure is never computed two ways.
 *
 * Money is integer minor units (cents). Usage and supplier prices are micros: millionths of a minor
 * unit. Fractions travel as scaled integers (BigInt) until the one place they are rounded, and every
 * rounding names its direction.
 */

export type BillingInterval = 'month' | 'year' | 'one_time';

/** Digits after the decimal point for a currency, as formatMoney shows it; null for a code Intl does not know. */
export function currencyPrecision(currency: string): number | null {
  try {
    if (!Intl.supportedValuesOf('currency').includes(currency)) return null;
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return null;
  }
}

export const MAX_SAFE_MINOR = BigInt(Number.MAX_SAFE_INTEGER);
const ONE = BigInt(1);
const ZERO = BigInt(0);
/** A margin or percentage is held in basis points: 50% is 5,000. */
export const BASIS_POINTS = BigInt(10_000);

/** Non-negative decimal text to a scaled integer with `digits` places; null for anything else or more places. */
export function parseScaled(value: string, digits: number): bigint | null {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!match || (match[2]?.length ?? 0) > digits || value.length > 40) return null;
  return BigInt(match[1]) * BigInt(10) ** BigInt(digits) + BigInt((match[2] ?? '').padEnd(digits, '0') || '0');
}

/** a ÷ b rounded up, for non-negative a and positive b. */
export function ceilDivide(a: bigint, b: bigint): bigint {
  return (a + b - ONE) / b;
}

/** a ÷ b rounded half away from zero, for positive b. */
export function divideHalfUp(a: bigint, b: bigint): bigint {
  const negative = a < ZERO;
  const magnitude = negative ? -a : a;
  const quotient = (magnitude * BigInt(2) + b) / (b * BigInt(2));
  return negative ? -quotient : quotient;
}

/** A micros amount (millionths of a minor unit) to minor units, rounded half away from zero. */
export function microsToMinor(micros: number): number {
  return Math.sign(micros) * Math.round(Math.abs(micros) / 1_000_000);
}

/** A margin given as a fraction (0.5) in basis points (5,000), rounded to the nearest point. */
export function marginBasisPoints(fraction: number): number {
  return Math.round(fraction * 10_000);
}

/**
 * Gross margin: profit as a share of revenue (not markup on cost). No revenue has no margin, even
 * when the cost is known, so this answers null rather than zero or infinity.
 */
export function grossMargin(profitMinor: number, revenueMinor: number): number | null {
  return revenueMinor > 0 ? profitMinor / revenueMinor : null;
}

/**
 * The lowest price whose margin over `costMinor` is at least `marginBp` basis points, rounded up so
 * the margin holds after rounding. Null for a margin of 100% or more, or a price outside the safe range.
 */
export function priceForMargin(costMinor: bigint, marginBp: bigint): bigint | null {
  if (marginBp < ZERO || marginBp >= BASIS_POINTS || costMinor < ZERO) return null;
  const price = ceilDivide(costMinor * BASIS_POINTS, BASIS_POINTS - marginBp);
  return price > MAX_SAFE_MINOR ? null : price;
}

/** An amount in another currency at a recorded rate (quote per one unit of base). No rate, no answer. */
export function convertAtRate(amount: number, rate: number | null): number | null {
  return rate === null || !Number.isFinite(rate) || rate <= 0 ? null : amount * rate;
}

export type BillingNormalization = {
  interval: BillingInterval;
  /** The amount as contracted: CAD 1,200 for a year is 120,000 here, never 10,000. */
  contractedMinor: number;
  /** Whether this price repeats. A one-time fee is revenue, never recurring revenue. */
  recurring: boolean;
  /** Recurring revenue per month for analysis. Null for a one-time fee. */
  monthlyEquivalentMinor: number | null;
  /** Recurring revenue per year. Null for a one-time fee. */
  annualEquivalentMinor: number | null;
  /**
   * What twelve rounded months leave over against the contract: contracted − 12 × monthly
   * equivalent, for a yearly price. Zero when it divides evenly, and for monthly and one-time prices.
   */
  roundingResidualMinor: number;
  /** Cash collected in each month of the first year: a monthly price every month; a yearly or one-time price up front. */
  firstYearCashMinor: number[];
};

/**
 * One price, read for analysis without changing what was contracted. A yearly price becomes a
 * monthly equivalent (rounded half up) beside the cash actually collected, which arrives at once:
 * CAD 1,200 a year is CAD 100 a month for comparison and CAD 1,200 in the first month, never twelve
 * payments. A one-time fee stays out of recurring revenue.
 */
export function normalizeBilling(amountMinor: number, interval: BillingInterval): BillingNormalization {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) throw new RangeError('A price is a non-negative whole number of minor units.');
  const upFront = [amountMinor, ...Array<number>(11).fill(0)];
  if (interval === 'one_time') {
    return { interval, contractedMinor: amountMinor, recurring: false, monthlyEquivalentMinor: null, annualEquivalentMinor: null, roundingResidualMinor: 0, firstYearCashMinor: upFront };
  }
  if (interval === 'month') {
    return { interval, contractedMinor: amountMinor, recurring: true, monthlyEquivalentMinor: amountMinor, annualEquivalentMinor: amountMinor * 12, roundingResidualMinor: 0, firstYearCashMinor: Array<number>(12).fill(amountMinor) };
  }
  const monthly = Number(divideHalfUp(BigInt(amountMinor), BigInt(12)));
  return { interval, contractedMinor: amountMinor, recurring: true, monthlyEquivalentMinor: monthly, annualEquivalentMinor: amountMinor, roundingResidualMinor: amountMinor - monthly * 12, firstYearCashMinor: upFront };
}

/**
 * What a figure on an analysis screen is. Unknown is never shown as zero, and an incomplete total is
 * never shown as healthy.
 * - `known`: a figure the calculation could state; `basis` says whether it is an estimate or recorded.
 * - `zero`: an explicit, stated zero (a documented assumption), distinct from not knowing.
 * - `unknown`: an input is missing; `reason` names it.
 * - `unavailable`: the business does not hold what would produce it, or the reader may not see it.
 * - `not_applicable`: the question does not arise (no margin without revenue).
 */
export type Figure =
  | { state: 'known'; valueMinor: number; basis: 'estimated' | 'recorded' }
  | { state: 'zero'; note: string }
  | { state: 'unknown'; reason: string }
  | { state: 'unavailable' }
  | { state: 'not_applicable' };

export function knownFigure(valueMinor: number | null, basis: 'estimated' | 'recorded', missing: string): Figure {
  return valueMinor === null ? { state: 'unknown', reason: missing } : { state: 'known', valueMinor, basis };
}
