import type { Db } from '@/lib/db/types';
import { DomainError, fromDatabaseError, isFeatureUnavailable, type DatabaseErrorLike } from '@/lib/domain/errors';
import { currencyPrecision, divideHalfUp, MAX_SAFE_MINOR, parseScaled } from '@/lib/domain/finance/calculations';
import type { OfferingRevision } from '@/lib/domain/pricing/offerings';

/**
 * Forecasts in Finance → Planning (ADR-077): one set of assumptions (what is sold, leads, the share
 * won, the share who leave, hours and costs) followed for twelve months. Each save is an immutable
 * revision whose results the database computes (`save_pricing_forecast`, calculation version 1) and
 * checks against the figures the person was shown; `calculateForecast` is the same arithmetic.
 *
 * Planning only: saving changes no lead, job, price, subscription, invoice or expense.
 */

export const FORECAST_MONTHS = 12;
export const FORECAST_PAGE_SIZE = 20;
export const FORECAST_REVISION_PAGE_SIZE = 25;
export const MAX_COMPETITORS = 12;

export type Competitor = { name: string; priceMinor: number; source: string | null };

/** The offering revision a forecast started from, with its figures for one customer when it was used. */
export type ForecastOffering = {
  offeringId: string; revision: number; name: string;
  oneTimePriceMinor: number; monthlyPriceMinor: number; oneTimeCostMinor: number | null; monthlyCostMinor: number | null;
};

/** Amounts are minor units, shares basis points (12.5% is 1,250), hours hundredths of an hour. Null is unknown. */
export type ForecastAssumptions = {
  offering: ForecastOffering | null;
  niche: string | null;
  competitors: Competitor[];
  startingCustomers: number;
  leads: number;
  winBp: number;
  leaveBp: number;
  oneTimePriceMinor: number | null;
  monthlyPriceMinor: number | null;
  oneTimeCostMinor: number | null;
  monthlyCostMinor: number | null;
  marketingMinor: number | null;
  fixedMinor: number | null;
  setupHours: number | null;
  monthlyHours: number | null;
  availableHours: number | null;
};

/** One month. Customer counts are ten-thousandths of a customer. */
export type ForecastMonth = {
  month: number; new: number; left: number; customers: number;
  recurringMinor: number; oneTimeMinor: number; directMinor: number; costsMinor: number; profitMinor: number | null; hours: number | null;
};

export type ForecastResults = {
  months: ForecastMonth[];
  missingCosts: number;
  /** At the end of month 12. */
  customers: number;
  recurringMinor: number;
  yearRevenueMinor: number;
  yearRecurringMinor: number;
  yearOneTimeMinor: number;
  yearCostsMinor: number;
  yearProfitMinor: number | null;
  /** Marketing divided by new customers. Null without marketing or without a new customer. */
  costToWinMinor: number | null;
  firstProfitableMonth: number | null;
  firstMonthOverHours: number | null;
};

const ZERO = BigInt(0);
const UNIT = BigInt(10_000);
const share = (count: bigint, amount: number | null) => divideHalfUp(count * BigInt(amount ?? 0), UNIT);

/**
 * The forecast's figures, calculation version 1, exactly as `app.pricing_forecast_results` computes
 * them. Each month: new = leads × share won; left = customers at the start × share who leave;
 * customers = start − left + new, who are billed that month. A share of a customer is carried, never
 * rounded away. Costs = direct + marketing + fixed. A priced part without its cost, or no marketing or
 * fixed amount, leaves profit unknown and is counted, never read as zero.
 */
export function calculateForecast(a: ForecastAssumptions): ForecastResults {
  const gained = BigInt(a.leads) * BigInt(a.winBp);
  const missingCosts = [
    a.oneTimePriceMinor !== null && a.oneTimeCostMinor === null, a.monthlyPriceMinor !== null && a.monthlyCostMinor === null,
    a.marketingMinor === null, a.fixedMinor === null,
  ].filter(Boolean).length;
  const overhead = BigInt(a.marketingMinor ?? 0) + BigInt(a.fixedMinor ?? 0);
  const hoursKnown = a.setupHours !== null && a.monthlyHours !== null;
  const months: ForecastMonth[] = [];
  let customers = BigInt(a.startingCustomers) * UNIT;
  let recurringYear = ZERO, oneTimeYear = ZERO, costsYear = ZERO;
  let firstProfitableMonth: number | null = null, firstMonthOverHours: number | null = null;
  for (let month = 1; month <= FORECAST_MONTHS; month += 1) {
    const left = share(customers, a.leaveBp);
    customers = customers - left + gained;
    const recurring = share(customers, a.monthlyPriceMinor);
    const oneTime = share(gained, a.oneTimePriceMinor);
    const direct = share(customers, a.monthlyCostMinor) + share(gained, a.oneTimeCostMinor);
    const costs = direct + overhead;
    const hours = hoursKnown ? Number(divideHalfUp(gained * BigInt(a.setupHours!) + customers * BigInt(a.monthlyHours!), UNIT)) : null;
    recurringYear += recurring;
    oneTimeYear += oneTime;
    costsYear += costs;
    if (!missingCosts && firstProfitableMonth === null && recurring + oneTime > costs) firstProfitableMonth = month;
    if (firstMonthOverHours === null && hours !== null && a.availableHours !== null && hours > a.availableHours) firstMonthOverHours = month;
    months.push({
      month, new: Number(gained), left: Number(left), customers: Number(customers), recurringMinor: Number(recurring), oneTimeMinor: Number(oneTime),
      directMinor: Number(direct), costsMinor: Number(costs), profitMinor: missingCosts ? null : Number(recurring + oneTime - costs), hours,
    });
  }
  const revenue = recurringYear + oneTimeYear;
  for (const value of [revenue, costsYear, customers]) {
    if (value > MAX_SAFE_MINOR) throw new DomainError('These amounts are too large to calculate.', 'pricing_forecasts.out_of_range');
  }
  const last = months[months.length - 1];
  return {
    months, missingCosts, customers: last.customers, recurringMinor: last.recurringMinor,
    yearRevenueMinor: Number(revenue), yearRecurringMinor: Number(recurringYear), yearOneTimeMinor: Number(oneTimeYear), yearCostsMinor: Number(costsYear),
    yearProfitMinor: missingCosts ? null : Number(revenue - costsYear),
    costToWinMinor: a.marketingMinor !== null && gained > ZERO ? Number(divideHalfUp(BigInt(a.marketingMinor) * UNIT, gained)) : null,
    firstProfitableMonth, firstMonthOverHours,
  };
}

// ——— Editor drafts —————————————————————————————————————————————————————————————————————————

export type CompetitorDraft = { key: string; name: string; price: string; source: string };

/** The assumptions as typed: every number is text until it is read, so nothing typed is lost. */
export type ForecastDraft = {
  currency: string;
  offering: ForecastOffering | null;
  niche: string;
  competitors: CompetitorDraft[];
  startingCustomers: string; leads: string; win: string; leave: string;
  oneTimePrice: string; monthlyPrice: string; oneTimeCost: string; monthlyCost: string;
  marketing: string; fixed: string;
  setupHours: string; monthlyHours: string; availableHours: string;
};

export type ForecastField = Exclude<keyof ForecastDraft, 'currency' | 'offering' | 'competitors'>;

export const emptyForecastDraft = (currency: string): ForecastDraft => ({
  currency, offering: null, niche: '', competitors: [], startingCustomers: '0', leads: '', win: '', leave: '',
  oneTimePrice: '', monthlyPrice: '', oneTimeCost: '', monthlyCost: '', marketing: '', fixed: '', setupHours: '', monthlyHours: '', availableHours: '',
});

const AMOUNTS = ['oneTimePrice', 'monthlyPrice', 'oneTimeCost', 'monthlyCost', 'marketing', 'fixed'] as const;
/** Whether any amount is typed, which a change of currency would clear. */
export const hasAmounts = (draft: ForecastDraft) => draft.offering !== null || draft.competitors.length > 0 || AMOUNTS.some((field) => draft[field].trim() !== '');
export const withoutAmounts = (draft: ForecastDraft, currency: string): ForecastDraft => ({
  ...draft, currency, offering: null, competitors: [], ...Object.fromEntries(AMOUNTS.map((field) => [field, ''])),
});

export type ParsedForecast = {
  assumptions: ForecastAssumptions | null;
  errors: Partial<Record<ForecastField, string>>;
  competitorErrors: Record<string, string>;
  /** Required assumptions still blank: not mistakes, only not yet entered. */
  waiting: string[];
};

/** Every assumption read, with an error per field that cannot be. A competitor row that does not read never stops the calculation. */
export function parseForecast(draft: ForecastDraft): ParsedForecast {
  const digits = currencyPrecision(draft.currency) ?? 2;
  const errors: ParsedForecast['errors'] = {};
  const waiting: string[] = [];
  const read = (field: ForecastField, places: number, most: number, wrong: string) => {
    const typed = draft[field].trim();
    if (!typed) return null;
    const value = parseScaled(typed, places);
    if (value === null || value > BigInt(most)) { errors[field] = wrong; return null; }
    return Number(value);
  };
  const money = (field: ForecastField) => read(field, digits, Number.MAX_SAFE_INTEGER, digits ? `Enter an amount with up to ${digits} decimal places.` : 'Enter a whole amount.');
  const hours = (field: ForecastField, most: number) => read(field, 2, most, 'Enter hours with up to 2 decimal places.');
  const need = <T>(value: T | null, field: ForecastField, name: string) => { if (value === null && !errors[field]) waiting.push(name); return value; };

  const startingCustomers = need(read('startingCustomers', 0, 1_000_000, 'Enter a whole number.'), 'startingCustomers', 'customers today');
  const leads = need(read('leads', 0, 1_000_000, 'Enter a whole number.'), 'leads', 'leads a month');
  const winBp = need(read('win', 2, 10_000, 'Enter a percentage from 0 to 100.'), 'win', 'leads won');
  const leaveBp = need(read('leave', 2, 10_000, 'Enter a percentage from 0 to 100.'), 'leave', 'customers who leave');
  const oneTimePriceMinor = money('oneTimePrice');
  const monthlyPriceMinor = money('monthlyPrice');
  if (oneTimePriceMinor === null && monthlyPriceMinor === null && !errors.oneTimePrice && !errors.monthlyPrice) waiting.push('a price');
  const rest = {
    oneTimeCostMinor: money('oneTimeCost'), monthlyCostMinor: money('monthlyCost'), marketingMinor: money('marketing'), fixedMinor: money('fixed'),
    setupHours: hours('setupHours', 10_000_000), monthlyHours: hours('monthlyHours', 10_000_000), availableHours: hours('availableHours', 1_000_000_000),
  };
  if (draft.niche.trim().length > 120) errors.niche = 'Use up to 120 characters.';

  const competitors: Competitor[] = [];
  const competitorErrors: Record<string, string> = {};
  for (const row of draft.competitors) {
    const name = row.name.trim(), price = parseScaled(row.price.trim(), digits), source = row.source.trim();
    if (!name || name.length > 120) competitorErrors[row.key] = 'Enter a name.';
    else if (price === null || price > MAX_SAFE_MINOR) competitorErrors[row.key] = 'Enter a monthly price.';
    else if (source.length > 500) competitorErrors[row.key] = 'Use a shorter source.';
    else competitors.push({ name, priceMinor: Number(price), source: source || null });
  }

  const complete = !waiting.length && !Object.keys(errors).length;
  return {
    errors, competitorErrors, waiting,
    assumptions: complete ? {
      offering: draft.offering, niche: draft.niche.trim() || null, competitors, startingCustomers: startingCustomers!, leads: leads!, winBp: winBp!, leaveBp: leaveBp!,
      oneTimePriceMinor, monthlyPriceMinor, ...rest,
    } : null,
  };
}

/** A whole number with `places` decimals back as typed text: 1250 at 2 places is "12.5" trimmed, "12.50" as money. */
function text(value: number | null, places: number, trim: boolean): string {
  if (value === null) return '';
  const digits = BigInt(value).toString().padStart(places + 1, '0');
  if (!places) return digits;
  const whole = digits.slice(0, -places), fraction = trim ? digits.slice(-places).replace(/0+$/, '') : digits.slice(-places);
  return fraction ? `${whole}.${fraction}` : whole;
}

export function draftFromAssumptions(a: ForecastAssumptions, currency: string, digits: number): ForecastDraft {
  const money = (value: number | null) => text(value, digits, false);
  const hours = (value: number | null) => text(value, 2, true);
  return {
    currency, offering: a.offering, niche: a.niche ?? '',
    competitors: a.competitors.map((c, index) => ({ key: `saved-${index}`, name: c.name, price: money(c.priceMinor), source: c.source ?? '' })),
    startingCustomers: String(a.startingCustomers), leads: String(a.leads), win: text(a.winBp, 2, true), leave: text(a.leaveBp, 2, true),
    oneTimePrice: money(a.oneTimePriceMinor), monthlyPrice: money(a.monthlyPriceMinor), oneTimeCost: money(a.oneTimeCostMinor), monthlyCost: money(a.monthlyCostMinor),
    marketing: money(a.marketingMinor), fixed: money(a.fixedMinor), setupHours: hours(a.setupHours), monthlyHours: hours(a.monthlyHours), availableHours: hours(a.availableHours),
  };
}

/**
 * Prices and costs for one customer taken from a saved offering's projected figures. A part the offering
 * does not have (no one-time fee) is left blank; an unknown cost stays unknown.
 */
export function draftFromOffering(draft: ForecastDraft, revision: Pick<OfferingRevision, 'offeringId' | 'revision' | 'name' | 'currency' | 'currencyDigits' | 'results'>): ForecastDraft {
  const r = revision.results;
  const money = (value: number | null) => text(value, revision.currencyDigits, false);
  const oneTime = r.oneTimeRevenueMinor > 0, monthly = r.monthlyRevenueMinor > 0;
  return {
    ...draft,
    offering: {
      offeringId: revision.offeringId, revision: revision.revision, name: revision.name, oneTimePriceMinor: r.oneTimeRevenueMinor, monthlyPriceMinor: r.monthlyRevenueMinor,
      oneTimeCostMinor: r.oneTimeCostMinor, monthlyCostMinor: r.monthlyCostMinor,
    },
    oneTimePrice: oneTime ? money(r.oneTimeRevenueMinor) : '', monthlyPrice: monthly ? money(r.monthlyRevenueMinor) : '',
    oneTimeCost: oneTime || r.oneTimeCostMinor ? money(r.oneTimeCostMinor) : '', monthlyCost: monthly || r.monthlyCostMinor ? money(r.monthlyCostMinor) : '',
  };
}

/** The assumptions as the database takes them. */
export function storedAssumptions(a: ForecastAssumptions) {
  return {
    offering: a.offering ? { offering_id: a.offering.offeringId, revision: a.offering.revision } : null,
    niche: a.niche, competitors: a.competitors.map((c) => ({ name: c.name, price_minor: c.priceMinor, source: c.source })),
    starting_customers: a.startingCustomers, leads: a.leads, win_bp: a.winBp, leave_bp: a.leaveBp,
    one_time_price_minor: a.oneTimePriceMinor, monthly_price_minor: a.monthlyPriceMinor, one_time_cost_minor: a.oneTimeCostMinor, monthly_cost_minor: a.monthlyCostMinor,
    marketing_minor: a.marketingMinor, fixed_minor: a.fixedMinor, setup_hours: a.setupHours, monthly_hours: a.monthlyHours, available_hours: a.availableHours,
  };
}

/** Whether what is on screen reads as exactly the saved revision (1500 and 1500.00 are the same amount). */
export function draftMatchesForecast(draft: ForecastDraft, revision: Pick<ForecastRevision, 'currency' | 'assumptions'>): boolean {
  const parsed = parseForecast(draft);
  return draft.currency === revision.currency && parsed.assumptions !== null && !Object.keys(parsed.competitorErrors).length
    && JSON.stringify(storedAssumptions(parsed.assumptions)) === JSON.stringify(storedAssumptions(revision.assumptions));
}

export type ReviewedForecast = { customers: number; recurring_minor: number; year_revenue_minor: number; year_costs_minor: number; year_profit_minor: number | null };
export const reviewedForecast = (r: ForecastResults): ReviewedForecast => ({
  customers: r.customers, recurring_minor: r.recurringMinor, year_revenue_minor: r.yearRevenueMinor, year_costs_minor: r.yearCostsMinor, year_profit_minor: r.yearProfitMinor,
});

// ——— Saved forecasts ——————————————————————————————————————————————————————————————————————

export type ForecastSummary = { id: string; name: string; currentRevision: number; updatedAt: string };
export type ForecastRevision = {
  forecastId: string; revision: number; name: string; currency: string; currencyDigits: number;
  assumptions: ForecastAssumptions; results: ForecastResults; rationale: string | null; createdBy: string; createdAt: string;
};

const FORECAST_COLUMNS = 'id,name,current_revision,updated_at';
const REVISION_COLUMNS = 'forecast_id,revision,forecast_name,currency,currency_digits,assumptions,rationale,results,created_by,created_at';

type ForecastRow = { id: string; name: string; current_revision: number; updated_at: string };
type Stored = Record<string, number | null>;
type StoredAssumptions = Stored & {
  offering: (Stored & { offering_id: string; name: string }) | null; niche: string | null; competitors: { name: string; price_minor: number; source: string | null }[];
};
type StoredResults = Stored & { months: Stored[] };
type RevisionRow = {
  forecast_id: string; revision: number; forecast_name: string; currency: string; currency_digits: number; assumptions: unknown; results: unknown;
  rationale: string | null; created_by: string; created_at: string;
};

const summaryFromRow = (row: ForecastRow): ForecastSummary => ({ id: row.id, name: row.name, currentRevision: row.current_revision, updatedAt: row.updated_at });
const maybe = (value: number | null | undefined) => (value === null || value === undefined ? null : Number(value));

function assumptionsFromStored(a: StoredAssumptions): ForecastAssumptions {
  return {
    offering: a.offering ? {
      offeringId: a.offering.offering_id, revision: Number(a.offering.revision), name: a.offering.name,
      oneTimePriceMinor: Number(a.offering.one_time_price_minor), monthlyPriceMinor: Number(a.offering.monthly_price_minor),
      oneTimeCostMinor: maybe(a.offering.one_time_cost_minor), monthlyCostMinor: maybe(a.offering.monthly_cost_minor),
    } : null,
    niche: a.niche, competitors: a.competitors.map((c) => ({ name: c.name, priceMinor: Number(c.price_minor), source: c.source })),
    startingCustomers: Number(a.starting_customers), leads: Number(a.leads), winBp: Number(a.win_bp), leaveBp: Number(a.leave_bp),
    oneTimePriceMinor: maybe(a.one_time_price_minor), monthlyPriceMinor: maybe(a.monthly_price_minor), oneTimeCostMinor: maybe(a.one_time_cost_minor), monthlyCostMinor: maybe(a.monthly_cost_minor),
    marketingMinor: maybe(a.marketing_minor), fixedMinor: maybe(a.fixed_minor), setupHours: maybe(a.setup_hours), monthlyHours: maybe(a.monthly_hours), availableHours: maybe(a.available_hours),
  };
}

export function forecastResultsFromStored(value: unknown): ForecastResults {
  const r = value as StoredResults;
  return {
    months: r.months.map((m) => ({
      month: Number(m.month), new: Number(m.new), left: Number(m.left), customers: Number(m.customers), recurringMinor: Number(m.recurring_minor), oneTimeMinor: Number(m.one_time_minor),
      directMinor: Number(m.direct_minor), costsMinor: Number(m.costs_minor), profitMinor: maybe(m.profit_minor), hours: maybe(m.hours),
    })),
    missingCosts: Number(r.missing_costs), customers: Number(r.customers), recurringMinor: Number(r.recurring_minor), yearRevenueMinor: Number(r.year_revenue_minor),
    yearRecurringMinor: Number(r.year_recurring_minor), yearOneTimeMinor: Number(r.year_one_time_minor), yearCostsMinor: Number(r.year_costs_minor), yearProfitMinor: maybe(r.year_profit_minor),
    costToWinMinor: maybe(r.cost_to_win_minor), firstProfitableMonth: maybe(r.first_profitable_month), firstMonthOverHours: maybe(r.first_month_over_hours),
  };
}

const revisionFromRow = (row: RevisionRow): ForecastRevision => ({
  forecastId: row.forecast_id, revision: row.revision, name: row.forecast_name, currency: row.currency, currencyDigits: row.currency_digits,
  assumptions: assumptionsFromStored(row.assumptions as StoredAssumptions), results: forecastResultsFromStored(row.results), rationale: row.rationale, createdBy: row.created_by, createdAt: row.created_at,
});

function forecastError(error: NonNullable<DatabaseErrorLike>): DomainError {
  if (error.code === '40001' && error.details === 'pricing_forecast_figures_changed') return new DomainError('These figures changed since they were shown. Review them before saving.', 'pricing_forecasts.figures_changed');
  if (error.code === '40001' && error.details === 'pricing_forecast_conflict') return new DomainError(error.message ?? 'This forecast was saved elsewhere.', 'pricing_forecasts.conflict');
  if (isFeatureUnavailable(error)) return new DomainError('Forecasts are not available for this business.', 'pricing_forecasts.unavailable');
  if (error.code === '42501') return new DomainError('Your role cannot change forecasts.', 'pricing_forecasts.forbidden');
  return fromDatabaseError(error, 'pricing_forecasts.save_failed');
}

export async function listForecasts(db: Db, input: { organizationId: string; q?: string; page?: number }) {
  const page = Math.max(1, input.page ?? 1), pageSize = FORECAST_PAGE_SIZE;
  let query = db.from('pricing_forecasts').select(FORECAST_COLUMNS, { count: 'exact' }).eq('organization_id', input.organizationId);
  const q = (input.q ?? '').trim().slice(0, 100);
  if (q) query = query.ilike('name', `%${q.replace(/[\\%_]/g, (match) => `\\${match}`)}%`);
  const { data, error, count } = await query.order('updated_at', { ascending: false }).order('id').range((page - 1) * pageSize, page * pageSize - 1);
  if (error) throw fromDatabaseError(error, 'pricing_forecasts.read_failed');
  return { rows: (data as ForecastRow[]).map(summaryFromRow), total: count ?? 0, page, pageSize };
}

export async function getForecast(db: Db, input: { organizationId: string; forecastId: string }): Promise<ForecastSummary | null> {
  const { data, error } = await db.from('pricing_forecasts').select(FORECAST_COLUMNS).eq('organization_id', input.organizationId).eq('id', input.forecastId).maybeSingle();
  if (error) throw fromDatabaseError(error, 'pricing_forecasts.read_failed');
  return data ? summaryFromRow(data as ForecastRow) : null;
}

export async function getForecastRevision(db: Db, input: { organizationId: string; forecastId: string; revision: number }): Promise<ForecastRevision | null> {
  const { data, error } = await db.from('pricing_forecast_revisions').select(REVISION_COLUMNS)
    .eq('organization_id', input.organizationId).eq('forecast_id', input.forecastId).eq('revision', input.revision).maybeSingle();
  if (error) throw fromDatabaseError(error, 'pricing_forecasts.read_failed');
  return data ? revisionFromRow(data as RevisionRow) : null;
}

export async function listForecastRevisions(db: Db, input: { organizationId: string; forecastId: string; page?: number }) {
  const page = Math.max(1, input.page ?? 1), pageSize = FORECAST_REVISION_PAGE_SIZE;
  const { data, error, count } = await db.from('pricing_forecast_revisions').select(REVISION_COLUMNS, { count: 'exact' })
    .eq('organization_id', input.organizationId).eq('forecast_id', input.forecastId).order('revision', { ascending: false }).range((page - 1) * pageSize, page * pageSize - 1);
  if (error) throw fromDatabaseError(error, 'pricing_forecasts.read_failed');
  return { rows: (data as RevisionRow[]).map(revisionFromRow), total: count ?? 0, page, pageSize };
}

/** Creates a forecast (no `forecastId`) or saves its next revision. A stale `expectedRevision` is a conflict. */
export async function saveForecast(db: Db, input: {
  organizationId: string; forecastId: string | null; expectedRevision: number | null; requestId: string; name: string; draft: ForecastDraft; rationale: string | null;
  /** The figures the person was shown; the database refuses the save if it computes others. */
  reviewed: ReviewedForecast;
}): Promise<{ forecastId: string; revision: number }> {
  const parsed = parseForecast(input.draft);
  const digits = currencyPrecision(input.draft.currency);
  if (!parsed.assumptions || Object.keys(parsed.competitorErrors).length || digits === null) throw new DomainError('Complete the assumptions before saving.', 'pricing_forecasts.incomplete');
  const { data, error } = await db.rpc('save_pricing_forecast', {
    p_organization_id: input.organizationId, p_forecast_id: input.forecastId as string, p_expected_revision: input.expectedRevision as number, p_request_id: input.requestId,
    p_name: input.name, p_currency: input.draft.currency, p_currency_digits: digits, p_assumptions: storedAssumptions(parsed.assumptions) as never,
    p_rationale: (input.rationale?.trim() || null) as string, p_reviewed: input.reviewed as never,
  });
  if (error) throw forecastError(error);
  const row = (Array.isArray(data) ? data[0] : data) as { forecast_id: string; revision: number };
  return { forecastId: row.forecast_id, revision: row.revision };
}
