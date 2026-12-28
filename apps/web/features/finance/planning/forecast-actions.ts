'use server';

import { z } from 'zod';
import { DomainError } from '@/lib/domain/errors';
import { planningViews } from '@/lib/application/finance/planning';
import {
  getForecast, getForecastRevision, listForecastRevisions, listForecasts, MAX_COMPETITORS, saveForecast,
  type ForecastDraft, type ForecastRevision, type ForecastSummary,
} from '@/lib/domain/pricing/forecasts';
import { listMemberships } from '@/lib/domain/tenancy/members';
import { requireOperatingArea } from '@/lib/route/workspace-configuration';

/**
 * Saved forecasts (ADR-077). Every action proves the Planning area and the Forecast view (which needs
 * `cost.read`) first; saving also needs `price.manage`. The database asks the same again. Nothing here
 * changes a lead, a job, a price, a subscription, an invoice or an expense.
 */

export type ForecastFailure = { ok: false; error: string; code: string };
export type OpenedForecast = { forecast: ForecastSummary; revision: ForecastRevision };
export type ForecastHistoryRow = ForecastRevision & { author: string };

const NOT_AVAILABLE = 'That forecast is not available.';

async function forecastArea(organizationId: string, manage: boolean) {
  const area = await requireOperatingArea(organizationId, 'finance-planning');
  if (!planningViews(area.gate).includes('forecast')) throw new DomainError(NOT_AVAILABLE, 'pricing_forecasts.missing');
  if (manage && !area.organization.capabilities.includes('price.manage')) throw new DomainError('Your role cannot change forecasts.', 'pricing_forecasts.forbidden');
  return area;
}

function failure(error: unknown): ForecastFailure {
  if (error instanceof DomainError) return { ok: false, error: error.message, code: error.code };
  console.error('forecast action failed', error);
  return { ok: false, error: 'Something went wrong. Try again.', code: 'pricing_forecasts.failed' };
}

const uuid = z.string().uuid();
const revisionNumber = z.number().int().min(1).max(999_999_999);
const pageNumber = (value: unknown) => Math.min(1_000_000, Math.max(1, Math.trunc(Number(value) || 1)));
const typed = z.string().max(40);
const amount = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const draftShape = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/),
  offering: z.object({
    offeringId: uuid, revision: revisionNumber, name: z.string().max(200), oneTimePriceMinor: amount, monthlyPriceMinor: amount,
    oneTimeCostMinor: amount.nullable(), monthlyCostMinor: amount.nullable(),
  }).strict().nullable(),
  niche: z.string().max(200),
  competitors: z.array(z.object({ key: z.string().max(60), name: z.string().max(200), price: typed, source: z.string().max(1000) }).strict()).max(MAX_COMPETITORS),
  startingCustomers: typed, leads: typed, win: typed, leave: typed, oneTimePrice: typed, monthlyPrice: typed, oneTimeCost: typed, monthlyCost: typed,
  marketing: typed, fixed: typed, setupHours: typed, monthlyHours: typed, availableHours: typed,
}).strict();
const reviewedShape = z.object({
  customers: amount, recurring_minor: amount, year_revenue_minor: amount, year_costs_minor: amount, year_profit_minor: z.number().int().nullable(),
}).strict();

async function opened(db: Awaited<ReturnType<typeof forecastArea>>['db'], organizationId: string, forecastId: string, revision?: number): Promise<OpenedForecast> {
  const forecast = await getForecast(db, { organizationId, forecastId });
  if (!forecast) throw new DomainError(NOT_AVAILABLE, 'pricing_forecasts.missing');
  const read = await getForecastRevision(db, { organizationId, forecastId, revision: revision ?? forecast.currentRevision });
  if (!read) throw new DomainError('That revision is not available.', 'pricing_forecasts.missing');
  return { forecast, revision: read };
}

export async function listForecastsAction(input: { organizationId: string; q: string; page: number }) {
  try {
    const { db } = await forecastArea(input.organizationId, false);
    return { ok: true as const, ...(await listForecasts(db, { organizationId: input.organizationId, q: String(input.q ?? ''), page: pageNumber(input.page) })) };
  } catch (error) {
    return failure(error);
  }
}

export async function openForecastAction(input: { organizationId: string; forecastId: string; revision?: number }): Promise<({ ok: true } & OpenedForecast) | ForecastFailure> {
  try {
    const { db } = await forecastArea(input.organizationId, false);
    if (!uuid.safeParse(input.forecastId).success || (input.revision !== undefined && !revisionNumber.safeParse(input.revision).success)) throw new DomainError(NOT_AVAILABLE, 'pricing_forecasts.missing');
    return { ok: true, ...(await opened(db, input.organizationId, input.forecastId, input.revision)) };
  } catch (error) {
    return failure(error);
  }
}

/** A forecast's revisions a page at a time, newest first, each with the name of who saved it. */
export async function forecastHistoryAction(input: { organizationId: string; forecastId: string; page: number }): Promise<{ ok: true; rows: ForecastHistoryRow[]; total: number; page: number; pageSize: number } | ForecastFailure> {
  try {
    const { db } = await forecastArea(input.organizationId, false);
    if (!uuid.safeParse(input.forecastId).success) throw new DomainError(NOT_AVAILABLE, 'pricing_forecasts.missing');
    const [history, members] = await Promise.all([
      listForecastRevisions(db, { organizationId: input.organizationId, forecastId: input.forecastId, page: pageNumber(input.page) }),
      listMemberships(db, { organizationId: input.organizationId }),
    ]);
    const names = new Map(members.map((member) => [member.userId, member.displayName]));
    return { ok: true, ...history, rows: history.rows.map((row) => ({ ...row, author: names.get(row.createdBy) ?? 'Former member' })) };
  } catch (error) {
    return failure(error);
  }
}

/** Saves a new forecast or its next revision, with the figures the person reviewed. */
export async function saveForecastAction(input: {
  organizationId: string; forecastId: string | null; expectedRevision: number | null; requestId: string;
  name: string; draft: ForecastDraft; rationale: string | null; reviewed: unknown;
}): Promise<({ ok: true } & OpenedForecast) | ForecastFailure> {
  try {
    const { db } = await forecastArea(input.organizationId, true);
    const draft = draftShape.safeParse(input.draft);
    const reviewed = reviewedShape.safeParse(input.reviewed);
    if (!draft.success || !reviewed.success || !uuid.safeParse(input.requestId).success
      || (input.forecastId !== null && !uuid.safeParse(input.forecastId).success)
      || (input.expectedRevision !== null && !revisionNumber.safeParse(input.expectedRevision).success)) {
      throw new DomainError('Complete the assumptions before saving.', 'pricing_forecasts.incomplete');
    }
    const name = String(input.name ?? '').trim();
    if (!name || name.length > 120) throw new DomainError('Name the forecast, in up to 120 characters.', 'pricing_forecasts.incomplete');
    const saved = await saveForecast(db, {
      organizationId: input.organizationId, forecastId: input.forecastId, expectedRevision: input.expectedRevision, requestId: input.requestId,
      name, draft: draft.data, rationale: input.rationale ? String(input.rationale).slice(0, 2000) : null, reviewed: reviewed.data,
    });
    return { ok: true, ...(await opened(db, input.organizationId, saved.forecastId, saved.revision)) };
  } catch (error) {
    return failure(error);
  }
}
