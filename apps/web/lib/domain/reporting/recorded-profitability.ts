/** Management reporting over recorded facts. Invoices, receipts and estimates are not inputs. */
export const EXPENSE_CLASSIFICATIONS = ['cogs', 'opex', 'capex', 'other', 'unclassified'] as const;
export type ExpenseClassification = typeof EXPENSE_CLASSIFICATIONS[number];
export type RecordedFinancialFact = {
  /** Stable canonical source identity, including its owning domain. */
  source: string;
  currency: string;
  amountMinor: bigint;
  kind: 'revenue' | ExpenseClassification;
  /** Corrections are distinct facts; their sign is explicit rather than an edited amount. */
  direction: 'record' | 'reverse';
};
export type RecordedProfitability = {
  currency: string;
  revenueMinor: bigint;
  cogsMinor: bigint;
  opexMinor: bigint;
  capexMinor: bigint;
  otherMinor: bigint;
  unclassifiedMinor: bigint;
  grossProfitMinor: bigint;
  operatingProfitMinor: bigint;
  /** Basis points, rounded once using integer arithmetic; null at zero or negative revenue. */
  grossMarginBps: bigint | null;
  operatingMarginBps: bigint | null;
  coverageLimitations: string[];
};

function currencyCode(value: string) {
  if (!/^[A-Z]{3}$/.test(value)) throw new Error('A recorded ISO currency is required.');
}

function margin(profit: bigint, revenue: bigint): bigint | null {
  if (revenue <= BigInt(0)) return null;
  const scaled = profit * BigInt(10000);
  const sign = scaled < BigInt(0) ? -BigInt(1) : BigInt(1);
  return sign * ((scaled * sign + revenue / BigInt(2)) / revenue);
}

/** Caller supplies full authorized period coverage, never a collection page or preview. */
export function recordedProfitability(facts: readonly RecordedFinancialFact[], coverageLimitations: readonly string[]): RecordedProfitability[] {
  const seen = new Set<string>();
  const currencies = new Map<string, RecordedProfitability>();
  for (const fact of facts) {
    currencyCode(fact.currency);
    if (!fact.source || seen.has(fact.source)) throw new Error('A canonical financial source must appear exactly once.');
    if (typeof fact.amountMinor !== 'bigint' || fact.amountMinor <= BigInt(0)) throw new Error('Record a positive integer minor-unit amount.');
    if (fact.direction !== 'record' && fact.direction !== 'reverse') throw new Error('Choose a financial direction.');
    if (fact.kind !== 'revenue' && !EXPENSE_CLASSIFICATIONS.includes(fact.kind)) throw new Error('Choose a financial classification.');
    seen.add(fact.source);
    const row = currencies.get(fact.currency) ?? {
      currency: fact.currency, revenueMinor: BigInt(0), cogsMinor: BigInt(0), opexMinor: BigInt(0),
      capexMinor: BigInt(0), otherMinor: BigInt(0), unclassifiedMinor: BigInt(0), grossProfitMinor: BigInt(0),
      operatingProfitMinor: BigInt(0), grossMarginBps: null, operatingMarginBps: null,
      coverageLimitations: [...new Set(coverageLimitations)],
    };
    const key = `${fact.kind}Minor` as 'revenueMinor' | 'cogsMinor' | 'opexMinor' | 'capexMinor' | 'otherMinor' | 'unclassifiedMinor';
    row[key] += fact.amountMinor * (fact.direction === 'reverse' ? -BigInt(1) : BigInt(1));
    currencies.set(fact.currency, row);
  }
  return [...currencies.values()].sort((a, b) => a.currency.localeCompare(b.currency)).map(row => {
    row.grossProfitMinor = row.revenueMinor - row.cogsMinor;
    row.operatingProfitMinor = row.grossProfitMinor - row.opexMinor;
    row.grossMarginBps = margin(row.grossProfitMinor, row.revenueMinor);
    row.operatingMarginBps = margin(row.operatingProfitMinor, row.revenueMinor);
    if (row.unclassifiedMinor !== BigInt(0)) row.coverageLimitations.push('Unclassified expenses are excluded from gross and operating profit.');
    return row;
  });
}

export type RecordedMovement = {
  source: string;
  currency: string;
  amountMinor: bigint;
  direction: 'in' | 'out';
};

/** A single account's full posted history. Transfers are movements, never profitability facts. */
export function recordedAccountBalance(currency: string, openingBalanceMinor: bigint, movements: readonly RecordedMovement[]): bigint {
  currencyCode(currency);
  if (typeof openingBalanceMinor !== 'bigint') throw new Error('Opening balance must use integer minor units.');
  let balance = openingBalanceMinor;
  const seen = new Set<string>();
  for (const movement of movements) {
    if (movement.currency !== currency) throw new Error('Account movements must retain the account currency.');
    if (!movement.source || seen.has(movement.source)) throw new Error('A movement must appear exactly once.');
    if (typeof movement.amountMinor !== 'bigint' || movement.amountMinor <= BigInt(0)) throw new Error('Record a positive integer minor-unit amount.');
    if (movement.direction !== 'in' && movement.direction !== 'out') throw new Error('Choose money in or money out.');
    seen.add(movement.source);
    balance += movement.amountMinor * (movement.direction === 'in' ? BigInt(1) : -BigInt(1));
  }
  return balance;
}
