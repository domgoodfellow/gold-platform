import type { Db } from '@/lib/db/types';
import type { NumberType } from '@/lib/adapters/telephony';
import { requireAccessToken } from '@/lib/api/client';
import { publishedRate } from '@/lib/api/exchange-rates';
import { estimate, torontoDay, type Estimate } from '@/lib/domain/currency/exchange-rates';
import { callerOperatingOrganization } from '@/lib/domain/platform/operating-organization';
import { criteriaFromParams, type AcquisitionCriteria } from '@/lib/domain/providers/number-search';
import { offeredNumberTypes, searchAvailableNumbers, type AcquisitionSearch } from '@/lib/domain/providers/telephony-management';

/**
 * Number acquisition for one business, read for one address. The criteria travel in the address,
 * so a refused search, an empty one and a retry all keep exactly what was asked.
 *
 * The carrier's price is GildOps' own cost of a number it buys for a business, shown to GildOps'
 * staff at the point of purchase: estimated in GildOps' operating currency, with the carrier's own
 * amount and currency beside it. The purchase confirms and re-checks the carrier's amount; an
 * estimate is never what is charged or recorded.
 */

export type AcquisitionForm = {
  criteria: AcquisitionCriteria;
  /** Whether the address holds a submitted search, rather than a first visit. */
  submitted: boolean;
  /** What the carrier offers in the chosen country now; null when it could not be asked. */
  offeredTypes: NumberType[] | null;
  today: string;
};

export function acquisitionCriteria(params: Record<string, string | string[] | undefined>) {
  return { criteria: criteriaFromParams(params), submitted: typeof params.type === 'string' };
}

export async function loadAcquisitionForm(
  db: Db,
  input: { organizationId: string; params: Record<string, string | string[] | undefined>; now?: Date },
): Promise<AcquisitionForm> {
  const { criteria, submitted } = acquisitionCriteria(input.params);
  const offered = await offeredNumberTypes(db, { organizationId: input.organizationId, country: criteria.country }).catch(() => null);
  return {
    criteria,
    submitted,
    offeredTypes: offered ? (offered.offered ? offered.types : []) : null,
    today: torontoDay(input.now ?? new Date()),
  };
}

export type AcquisitionResults = {
  search: AcquisitionSearch;
  /** GildOps' operating currency, the one an estimate is shown in. */
  operatingCurrency: string;
  /** The carrier's monthly price as an estimate in the operating currency; only beside numbers. */
  estimate: Estimate | null;
};

/**
 * GildOps' operating currency: the configured operating organization's own, never the currency of
 * whichever organization an address happens to name.
 */
async function operatingCurrencyOf(db: Db): Promise<string> {
  const operating = await callerOperatingOrganization(db);
  // The caller is a member of it (the Administration guard proved so), so its own row answers.
  const { data } = operating ? await db.from('organizations').select('currency').eq('id', operating.id).maybeSingle() : { data: null };
  if (!data?.currency) throw new Error('GildOps’ operating organization could not be read.');
  return data.currency;
}

export async function loadAcquisitionResults(
  db: Db,
  input: { organizationId: string; criteria: AcquisitionCriteria; now?: Date },
): Promise<AcquisitionResults> {
  const today = torontoDay(input.now ?? new Date());
  const [search, operatingCurrency] = await Promise.all([
    searchAvailableNumbers(db, { organizationId: input.organizationId, criteria: input.criteria, today }),
    operatingCurrencyOf(db),
  ]);

  // A price is shown only beside numbers that can be bought, never on its own.
  let estimated: Estimate | null = null;
  if (search.status === 'searched' && search.numbers.length && search.price.status === 'stated') {
    const original = { amount: search.price.monthly, currency: search.price.currency };
    const answer = original.currency === operatingCurrency
      ? { rate: null, reason: null, refreshError: null }
      : await publishedRate({ token: await requireAccessToken(db), base: original.currency, quote: operatingCurrency });
    estimated = estimate(original, operatingCurrency, answer, today);
  }
  return { search, operatingCurrency, estimate: estimated };
}
