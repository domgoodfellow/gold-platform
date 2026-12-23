'use server';

import { z } from 'zod';
import { DomainError } from '@/lib/domain/errors';
import { planningViews } from '@/lib/application/finance/planning';
import {
  getOffering, getOfferingRevision, listOfferingRevisions, listOfferings, saveOffering,
  type OfferingDraft, type OfferingRevision, type OfferingSummary,
} from '@/lib/domain/pricing/offerings';
import { listMemberships } from '@/lib/domain/tenancy/members';
import { requireOperatingArea } from '@/lib/route/workspace-configuration';

/**
 * Saved offerings (ADR-074). They hold an organization's direct costs, so every action proves the
 * Planning area, the Offerings view and `cost.read` first; saving also needs `price.manage`, as for
 * saved pricing scenarios. A member who may simulate without `cost.read` is answered exactly as for
 * an offering that does not exist. The database asks the same again. Nothing here changes a catalog
 * price, a quote, a subscription, an entitlement or an invoice, and nothing is provisioned.
 */

export type OfferingFailure = { ok: false; error: string; code: string; currentRevision?: number | null };
export type OpenedOffering = { offering: OfferingSummary; revision: OfferingRevision };
export type OfferingHistoryRow = OfferingRevision & { author: string };

const NOT_AVAILABLE = 'That offering is not available.';

async function offeringArea(organizationId: string, manage: boolean) {
  const area = await requireOperatingArea(organizationId, 'finance-planning');
  const capabilities = area.organization.capabilities;
  if (!planningViews(area.gate).includes('offerings') || !capabilities.includes('cost.read')) throw new DomainError(NOT_AVAILABLE, 'pricing_offerings.missing');
  if (manage && !capabilities.includes('price.manage')) throw new DomainError('Your role cannot change offerings.', 'pricing_offerings.forbidden');
  return area;
}

function failure(error: unknown): OfferingFailure {
  if (error instanceof DomainError) {
    return { ok: false, error: error.message, code: error.code, currentRevision: (error as DomainError & { currentRevision?: number | null }).currentRevision };
  }
  console.error('offering action failed', error);
  return { ok: false, error: 'Something went wrong. Try again.', code: 'pricing_offerings.failed' };
}

const uuid = z.string().uuid();
const revisionNumber = z.number().int().min(1).max(999_999_999);
const pageNumber = (value: unknown) => Math.min(1_000_000, Math.max(1, Math.trunc(Number(value) || 1)));
const text = (max: number) => z.string().max(max);
const amount = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const componentShape = z.object({
  key: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
  name: text(200),
  source: z.enum(['catalog', 'custom']),
  catalogItemId: z.union([uuid, z.literal('')]),
  inclusion: z.enum(['included', 'optional']),
  selected: z.boolean(),
  quantity: text(20), oneTime: text(40), recurring: text(40), interval: z.enum(['month', 'year']),
  usage: z.object({ unit: text(60), included: text(20), allowance: z.enum(['shared', 'per_unit']), rate: text(40), expected: text(20) }).strict().nullable(),
  oneTimeCost: text(40), monthlyCost: text(40), usageCost: text(40),
  scenario: z.object({
    scenarioId: uuid, revision: revisionNumber, name: text(200), costMinor: amount, use: z.enum(['cost', 'cost_and_price']),
    strategy: z.enum(['conservative', 'balanced', 'premium']), priceMinor: amount.nullable(),
  }).strict().nullable(),
}).strict();
const draftShape = z.object({ currency: z.string().regex(/^[A-Z]{3}$/), components: z.array(componentShape).min(1).max(60) }).strict();
const reviewedShape = z.object({
  one_time_revenue_minor: amount, one_time_cost_minor: amount.nullable(), monthly_revenue_minor: amount, monthly_cost_minor: amount.nullable(),
}).strict();

async function opened(db: Awaited<ReturnType<typeof offeringArea>>['db'], organizationId: string, offeringId: string, revision?: number): Promise<OpenedOffering> {
  const offering = await getOffering(db, { organizationId, offeringId });
  if (!offering) throw new DomainError(NOT_AVAILABLE, 'pricing_offerings.missing');
  const read = await getOfferingRevision(db, { organizationId, offeringId, revision: revision ?? offering.currentRevision });
  if (!read) throw new DomainError('That revision is not available.', 'pricing_offerings.missing');
  return { offering, revision: read };
}

/** Offerings a page at a time, most recently updated first; a search covers every offering this member may read. */
export async function listOfferingsAction(input: { organizationId: string; q: string; page: number }) {
  try {
    const { db } = await offeringArea(input.organizationId, false);
    return { ok: true as const, ...(await listOfferings(db, { organizationId: input.organizationId, q: String(input.q ?? ''), page: pageNumber(input.page) })) };
  } catch (error) {
    return failure(error);
  }
}

export async function openOfferingAction(input: { organizationId: string; offeringId: string; revision?: number }) {
  try {
    const { db } = await offeringArea(input.organizationId, false);
    if (!uuid.safeParse(input.offeringId).success || (input.revision !== undefined && !revisionNumber.safeParse(input.revision).success)) throw new DomainError(NOT_AVAILABLE, 'pricing_offerings.missing');
    return { ok: true as const, ...(await opened(db, input.organizationId, input.offeringId, input.revision)) };
  } catch (error) {
    return failure(error);
  }
}

/** An offering's revisions a page at a time, newest first, each with the name of who saved it. */
export async function offeringHistoryAction(input: { organizationId: string; offeringId: string; page: number }): Promise<{ ok: true; rows: OfferingHistoryRow[]; total: number; page: number; pageSize: number } | OfferingFailure> {
  try {
    const { db } = await offeringArea(input.organizationId, false);
    if (!uuid.safeParse(input.offeringId).success) throw new DomainError(NOT_AVAILABLE, 'pricing_offerings.missing');
    const [history, members] = await Promise.all([
      listOfferingRevisions(db, { organizationId: input.organizationId, offeringId: input.offeringId, page: pageNumber(input.page) }),
      listMemberships(db, { organizationId: input.organizationId }),
    ]);
    const names = new Map(members.map((member) => [member.userId, member.displayName]));
    return { ok: true, ...history, rows: history.rows.map((row) => ({ ...row, author: names.get(row.createdBy) ?? 'Former member' })) };
  } catch (error) {
    return failure(error);
  }
}

/** Saves a new offering or its next revision, with the figures the person reviewed. */
export async function saveOfferingAction(input: {
  organizationId: string; offeringId: string | null; expectedRevision: number | null; requestId: string;
  name: string; draft: OfferingDraft; rationale: string | null; reviewed: unknown;
}): Promise<({ ok: true } & OpenedOffering) | OfferingFailure> {
  try {
    const { db } = await offeringArea(input.organizationId, true);
    const draft = draftShape.safeParse(input.draft);
    const reviewed = reviewedShape.safeParse(input.reviewed);
    if (!draft.success || !reviewed.success || !uuid.safeParse(input.requestId).success
      || (input.offeringId !== null && !uuid.safeParse(input.offeringId).success)
      || (input.expectedRevision !== null && !revisionNumber.safeParse(input.expectedRevision).success)) {
      throw new DomainError('Complete every component before saving.', 'pricing_offerings.incomplete');
    }
    const name = String(input.name ?? '').trim();
    if (!name || name.length > 120) throw new DomainError('Name the offering, in up to 120 characters.', 'pricing_offerings.incomplete');
    const saved = await saveOffering(db, {
      organizationId: input.organizationId, offeringId: input.offeringId, expectedRevision: input.expectedRevision, requestId: input.requestId,
      name, draft: draft.data, rationale: input.rationale ? String(input.rationale).slice(0, 2000) : null, reviewed: reviewed.data,
    });
    return { ok: true, ...(await opened(db, input.organizationId, saved.offeringId, saved.revision)) };
  } catch (error) {
    return failure(error);
  }
}
