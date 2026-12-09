/**
 * Converting an amount into another currency, as an estimate with its provenance.
 *
 * **A conversion is a published rate with a date, or nothing.** The rate is the one
 * `apps/api`'s exchange-rate service answers: the Bank of Canada's daily rate of a currency against
 * the Canadian dollar, as recorded in `platform_fx_rates`. Only pairs with the Canadian dollar on one
 * side convert; anything else has no estimate, and says so. No rate is ever made up, averaged or
 * chained.
 *
 * **Exact arithmetic, one explicit rounding.** Amounts and rates are decimal text. The conversion is
 * done in integers and rounded once, half away from zero, to the target currency's own minor unit.
 *
 * **The original is never replaced.** An estimate carries the amount it came from, so whoever shows
 * it shows both, and whoever records money records the original.
 */

export type PublishedRate = {
  /** The Bank's orientation: one `base` costs `rate` of `quote` (`quote` is always CAD). */
  base: string;
  quote: string;
  rate: string;
  observedOn: string;
  source: string;
  importedAt: string;
};

export type Money = { amount: string; currency: string };

export type Estimate =
  | { status: 'same_currency'; original: Money; converted: Money }
  | { status: 'estimated'; original: Money; converted: Money; rate: PublishedRate; stale: boolean }
  | { status: 'unavailable'; original: Money; target: string; reason: 'not_published' | 'unavailable'; detail: string | null };

/** A published rate older than this many days is shown as out of date. Covers weekends and holidays. */
export const STALE_AFTER_DAYS = 5;

const DECIMAL = /^(\d+)(?:\.(\d+))?$/;
const ZERO = BigInt(0);
const TWO = BigInt(2);
const TEN = BigInt(10);

function parse(text: string): { units: bigint; scale: number } {
  const match = DECIMAL.exec(text.trim());
  if (!match) throw new Error(`Not a decimal amount: ${text}`);
  const fraction = match[2] ?? '';
  return { units: BigInt(match[1] + fraction), scale: fraction.length };
}

export function currencyDigits(currency: string): number {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

/** `numerator / denominator` rounded half away from zero to `digits` decimals, as decimal text. */
function divideRounded(numerator: bigint, denominator: bigint, digits: number): string {
  const scaled = numerator * TEN ** BigInt(digits);
  const quotient = (scaled * TWO + denominator) / (denominator * TWO);
  const text = quotient.toString().padStart(digits + 1, '0');
  return digits ? `${text.slice(0, -digits)}.${text.slice(-digits)}` : text;
}

/**
 * `amount` of `from`, in `to`, at a published rate between them. Throws when the rate does not join
 * the two currencies: a rate is never applied to a pair it was not published for.
 */
export function convert(amount: string, from: string, to: string, rate: PublishedRate): string {
  const value = parse(amount);
  const published = parse(rate.rate);
  if (published.units === ZERO) throw new Error('A rate is a positive number.');
  const digits = currencyDigits(to);
  if (from === rate.base && to === rate.quote) {
    // amount × rate
    return divideRounded(value.units * published.units, TEN ** BigInt(value.scale + published.scale), digits);
  }
  if (from === rate.quote && to === rate.base) {
    // amount ÷ rate
    return divideRounded(value.units * TEN ** BigInt(published.scale), published.units * TEN ** BigInt(value.scale), digits);
  }
  throw new Error(`A ${rate.base}/${rate.quote} rate does not convert ${from} to ${to}.`);
}

/** Whole days from the observation date to `today`, both `YYYY-MM-DD`. */
export function rateAgeInDays(observedOn: string, today: string): number {
  return Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${observedOn}T00:00:00Z`)) / 86_400_000);
}

/** The rate service's answer, as an estimate of `original` in `target`. */
export function estimate(
  original: Money,
  target: string,
  answer: { rate: PublishedRate | null; reason: 'not_published' | 'unavailable' | null; refreshError: string | null },
  today: string,
): Estimate {
  if (original.currency === target) return { status: 'same_currency', original, converted: original };
  if (!answer.rate) {
    return { status: 'unavailable', original, target, reason: answer.reason ?? 'unavailable', detail: answer.refreshError };
  }
  return {
    status: 'estimated',
    original,
    converted: { amount: convert(original.amount, original.currency, target, answer.rate), currency: target },
    rate: answer.rate,
    stale: rateAgeInDays(answer.rate.observedOn, today) > STALE_AFTER_DAYS,
  };
}

/** An amount for reading, in its own currency's convention (`US$1.15`, `CA$1.60`). */
export function formatMoney(money: Money, locale = 'en-CA'): string {
  const digits = currencyDigits(money.currency);
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency: money.currency, minimumFractionDigits: digits }).format(Number(money.amount));
  } catch {
    return `${money.currency} ${money.amount}`;
  }
}

/** A date as Toronto counts it, where the Bank publishes, as `YYYY-MM-DD`. */
export function torontoDay(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
