import type { ForecastAssumptions, ForecastResults } from '@/lib/domain/pricing/forecasts';

/** Shared by the editor's calculation and the database's, with figures worked out by hand. */
export const DIALER: ForecastAssumptions = {
  offering: null, niche: 'Mobile massage', competitors: [],
  startingCustomers: 0, leads: 20, winBp: 1_000, leaveBp: 0,
  oneTimePriceMinor: 50_000, monthlyPriceMinor: 29_900, oneTimeCostMinor: 10_000, monthlyCostMinor: 7_000,
  marketingMinor: 40_000, fixedMinor: 60_000, setupHours: 1_000, monthlyHours: 100, availableHours: 4_000,
};

export const FORECAST_CASES: { name: string; assumptions: ForecastAssumptions; expected: Partial<ForecastResults>; months: Record<number, Partial<ForecastResults['months'][number]>> }[] = [
  {
    // 2 new a month. Month 1: 2 × 299 + 2 × 500 = 1,598; costs 2 × 70 + 2 × 100 + 400 + 600 = 1,340.
    // Month 12: 24 × 299 = 7,176 recurring; costs 24 × 70 + 200 + 1,000 = 2,880. Hours pass 40 in month 11 (2 × 10 + 22).
    // Year: customers billed 2 + 4 + … + 24 = 156, so recurring 46,644, one-time 12,000, costs 10,920 + 2,400 + 12,000 = 25,320.
    name: 'follows two new customers a month to a full year',
    assumptions: DIALER,
    expected: {
      missingCosts: 0, customers: 240_000, recurringMinor: 717_600, yearRecurringMinor: 4_664_400, yearOneTimeMinor: 1_200_000, yearRevenueMinor: 5_864_400,
      yearCostsMinor: 2_532_000, yearProfitMinor: 3_332_400, costToWinMinor: 20_000, firstProfitableMonth: 1, firstMonthOverHours: 11,
    },
    months: {
      1: { new: 20_000, left: 0, customers: 20_000, recurringMinor: 59_800, oneTimeMinor: 100_000, directMinor: 34_000, costsMinor: 134_000, profitMinor: 25_800, hours: 2_200 },
      12: { customers: 240_000, costsMinor: 288_000, profitMinor: 529_600, hours: 4_400 },
    },
  },
  {
    // 3 leads at 12.5% is 0.375 of a customer; 10% of 10 leave, then 10% of 9.375 (0.9375, held to the ten-thousandth).
    name: 'carries part of a customer and rounds each amount once',
    assumptions: { ...DIALER, startingCustomers: 10, leads: 3, winBp: 1_250, leaveBp: 1_000, oneTimePriceMinor: null, oneTimeCostMinor: null, monthlyPriceMinor: 1_001, monthlyCostMinor: 0, marketingMinor: 0, fixedMinor: 0, availableHours: null },
    expected: { missingCosts: 0, costToWinMinor: 0, firstProfitableMonth: 1, firstMonthOverHours: null },
    months: { 1: { new: 3_750, left: 10_000, customers: 93_750, recurringMinor: 9_384, oneTimeMinor: 0, costsMinor: 0 }, 2: { left: 9_375, customers: 88_125, recurringMinor: 8_821 } },
  },
  {
    name: 'leaves profit unknown while a cost is missing, and keeps what is known',
    assumptions: { ...DIALER, monthlyCostMinor: null, fixedMinor: null, setupHours: null },
    expected: { missingCosts: 2, yearProfitMinor: null, firstProfitableMonth: null, firstMonthOverHours: null, yearCostsMinor: 720_000, recurringMinor: 717_600 },
    months: { 1: { directMinor: 20_000, costsMinor: 60_000, profitMinor: null, hours: null } },
  },
  {
    name: 'has no cost to win a customer when nobody is won, and no profitable month',
    assumptions: { ...DIALER, winBp: 0 },
    expected: { customers: 0, yearRevenueMinor: 0, yearCostsMinor: 1_200_000, yearProfitMinor: -1_200_000, costToWinMinor: null, firstProfitableMonth: null },
    months: { 12: { profitMinor: -100_000, hours: 0 } },
  },
  {
    name: 'loses every customer at 100% leaving, keeping only the month’s new ones',
    assumptions: { ...DIALER, startingCustomers: 50, leaveBp: 10_000 },
    expected: { customers: 20_000 },
    months: { 1: { left: 500_000, customers: 20_000 }, 2: { left: 20_000, customers: 20_000 } },
  },
];
