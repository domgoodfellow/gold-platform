'use server';

import { z } from 'zod';
import { DomainError } from '@/lib/domain/errors';
import { planningViews } from '@/lib/application/finance/planning';
import type { PricingDraft } from '@/lib/domain/pricing/planning';
import {
  compareRevisions, duplicatePricingScenario, getPricingScenario, getScenarioRevision, listPricingScenarios, listScenarioRevisions,
  previewCatalogRefresh, renamePricingScenario, restoreScenarioRevision, savePricingScenario, setPricingScenarioArchived,
  type CatalogRefreshPreview, type PricingScenarioRevision, type PricingScenarioSummary, type ReviewedFigures, type RevisionComparison,
} from '@/lib/domain/pricing/scenarios';
import { listMemberships } from '@/lib/domain/tenancy/members';
import { requireOperatingArea } from '@/lib/route/workspace-configuration';

/**
 * Saved Product pricing scenarios (ADR-073). Saved scenarios hold an organization's costs and
 * margins, so every action here proves the Planning area, the Product pricing view and `cost.read`
 * first; a change also needs `price.manage`. A member who may use the scratch calculator without
 * `cost.read` is answered exactly as for a scenario that does not exist: no name, figure, identifier
 * or count. The database asks the same again (row policies and each command), so these checks are
 * the first refusal, not the only one. Nothing here changes a catalog price, a quote, a subscription,
 * a plan, an entitlement or an invoice.
 */

export type ScenarioFailure = { ok: false; error: string; code: string; currentRevision?: number | null };
export type OpenedScenario = { scenario: PricingScenarioSummary; revision: PricingScenarioRevision };
export type HistoryRow = PricingScenarioRevision & { author: string };

const NOT_AVAILABLE = 'That scenario is not available.';

async function scenarioArea(organizationId: string, manage: boolean) {
  const area = await requireOperatingArea(organizationId, 'finance-planning');
  const capabilities = area.organization.capabilities;
  if (!planningViews(area.gate).includes('pricing') || !capabilities.includes('cost.read')) throw new DomainError(NOT_AVAILABLE, 'pricing_scenarios.missing');
  if (manage && !capabilities.includes('price.manage')) throw new DomainError('Your role cannot change pricing scenarios.', 'pricing_scenarios.forbidden');
  return area;
}

function failure(error: unknown): ScenarioFailure {
  if (error instanceof DomainError) {
    return { ok: false, error: error.message, code: error.code, currentRevision: (error as DomainError & { currentRevision?: number | null }).currentRevision };
  }
  console.error('pricing scenario action failed', error);
  return { ok: false, error: 'Something went wrong. Try again.', code: 'pricing_scenarios.failed' };
}

const uuid = z.string().uuid();
const revisionNumber = z.number().int().min(1).max(999_999_999);
const pageNumber = (value: unknown) => Math.min(1_000_000, Math.max(1, Math.trunc(Number(value) || 1)));
const amount = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const strategyFigures = z.object({
  price_minor: amount,
  catalog_difference_minor: z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER).nullable(),
}).strict();
const reviewedShape = z.object({
  cost_minor: amount,
  strategies: z.object({ conservative: strategyFigures, balanced: strategyFigures, premium: strategyFigures }).strict(),
}).strict();

async function opened(db: Awaited<ReturnType<typeof scenarioArea>>['db'], organizationId: string, scenarioId: string, revision?: number): Promise<OpenedScenario> {
  const scenario = await getPricingScenario(db, { organizationId, scenarioId });
  if (!scenario) throw new DomainError(NOT_AVAILABLE, 'pricing_scenarios.missing');
  const read = await getScenarioRevision(db, { organizationId, scenarioId, revision: revision ?? scenario.currentRevision });
  if (!read) throw new DomainError('That revision is not available.', 'pricing_scenarios.missing');
  return { scenario, revision: read };
}

/** Scenarios a page at a time, most recently updated first; a search covers every scenario this member may read. */
export async function listScenariosAction(input: { organizationId: string; q: string; archived: boolean; page: number }) {
  try {
    const { db } = await scenarioArea(input.organizationId, false);
    return { ok: true as const, ...(await listPricingScenarios(db, { organizationId: input.organizationId, q: String(input.q ?? ''), archived: Boolean(input.archived), page: pageNumber(input.page) })) };
  } catch (error) {
    return failure(error);
  }
}

export async function openScenarioAction(input: { organizationId: string; scenarioId: string; revision?: number }) {
  try {
    const { db } = await scenarioArea(input.organizationId, false);
    if (!uuid.safeParse(input.scenarioId).success || (input.revision !== undefined && !revisionNumber.safeParse(input.revision).success)) throw new DomainError(NOT_AVAILABLE, 'pricing_scenarios.missing');
    return { ok: true as const, ...(await opened(db, input.organizationId, input.scenarioId, input.revision)) };
  } catch (error) {
    return failure(error);
  }
}

/** A scenario's revisions a page at a time, newest first, each with the name of who saved it. */
export async function scenarioHistoryAction(input: { organizationId: string; scenarioId: string; page: number }): Promise<{ ok: true; rows: HistoryRow[]; total: number; page: number; pageSize: number } | ScenarioFailure> {
  try {
    const { db } = await scenarioArea(input.organizationId, false);
    if (!uuid.safeParse(input.scenarioId).success) throw new DomainError(NOT_AVAILABLE, 'pricing_scenarios.missing');
    const [history, members] = await Promise.all([
      listScenarioRevisions(db, { organizationId: input.organizationId, scenarioId: input.scenarioId, page: pageNumber(input.page) }),
      listMemberships(db, { organizationId: input.organizationId }),
    ]);
    const names = new Map(members.map((member) => [member.userId, member.displayName]));
    return { ok: true, ...history, rows: history.rows.map((row) => ({ ...row, author: names.get(row.createdBy) ?? 'Former member' })) };
  } catch (error) {
    return failure(error);
  }
}

/** Two or three exact revisions, of one scenario or several, compared on the server from what each stored. */
export async function compareScenariosAction(input: { organizationId: string; picks: { scenarioId: string; revision: number }[] }): Promise<{ ok: true; comparison: RevisionComparison; labels: string[] } | ScenarioFailure> {
  try {
    const { db } = await scenarioArea(input.organizationId, false);
    const picks = Array.isArray(input.picks) ? input.picks.slice(0, 3) : [];
    if (picks.length < 2 || picks.some((pick) => !uuid.safeParse(pick.scenarioId).success || !revisionNumber.safeParse(pick.revision).success)) {
      throw new DomainError('Choose two or three revisions to compare.', 'pricing_scenarios.compare_invalid');
    }
    const items = await Promise.all(picks.map(async (pick) => {
      const { scenario, revision } = await opened(db, input.organizationId, pick.scenarioId, pick.revision);
      return { name: scenario.name, scenarioId: scenario.id, revision };
    }));
    // Revisions of one scenario are told apart by number alone; across scenarios each column names its scenario.
    const oneScenario = items.every((item) => item.scenarioId === items[0].scenarioId);
    const labels = items.map((item) => (oneScenario ? `Revision ${item.revision.revision}` : `${item.name} · Revision ${item.revision.revision}`));
    return { ok: true, comparison: compareRevisions(items.map((item, index) => ({ label: labels[index], revision: item.revision }))), labels };
  } catch (error) {
    return failure(error);
  }
}

export async function saveScenarioAction(input: {
  organizationId: string; scenarioId: string | null; expectedRevision: number | null; requestId: string;
  name: string | null; pricedUnit: string; draft: PricingDraft; rationale: string | null; reviewed: ReviewedFigures;
  /** The revision the edit started from, when its catalog comparison is kept as saved. */
  catalogFromRevision: number | null;
}): Promise<({ ok: true } & OpenedScenario) | ScenarioFailure> {
  try {
    const { db } = await scenarioArea(input.organizationId, true);
    if (!uuid.safeParse(input.requestId).success) throw new DomainError('Try saving again.', 'pricing_scenarios.request_invalid');
    if (input.scenarioId !== null && (!uuid.safeParse(input.scenarioId).success || !revisionNumber.safeParse(input.expectedRevision).success)) {
      throw new DomainError(NOT_AVAILABLE, 'pricing_scenarios.missing');
    }
    if (input.catalogFromRevision !== null && (input.scenarioId === null || !revisionNumber.safeParse(input.catalogFromRevision).success)) {
      throw new DomainError('That revision is not available.', 'pricing_scenarios.missing');
    }
    const reviewed = reviewedShape.safeParse(input.reviewed);
    if (!reviewed.success) throw new DomainError('Review the figures before saving.', 'pricing_scenarios.incomplete');
    const saved = await savePricingScenario(db, {
      organizationId: input.organizationId, scenarioId: input.scenarioId, expectedRevision: input.expectedRevision, requestId: input.requestId,
      name: input.name, pricedUnit: String(input.pricedUnit ?? ''), draft: input.draft, rationale: input.rationale, reviewed: reviewed.data,
      catalogFromRevision: input.catalogFromRevision,
    });
    return { ok: true, ...(await opened(db, input.organizationId, saved.scenarioId, saved.revision)) };
  } catch (error) {
    return failure(error);
  }
}

/** What refreshing a revision's catalog comparison would change, read from the catalog now. Saves nothing. */
export async function previewCatalogRefreshAction(input: { organizationId: string; scenarioId: string; revision: number }): Promise<({ ok: true } & CatalogRefreshPreview) | ScenarioFailure> {
  try {
    const { db } = await scenarioArea(input.organizationId, true);
    if (!uuid.safeParse(input.scenarioId).success || !revisionNumber.safeParse(input.revision).success) throw new DomainError(NOT_AVAILABLE, 'pricing_scenarios.missing');
    const { revision } = await opened(db, input.organizationId, input.scenarioId, input.revision);
    return { ok: true, ...(await previewCatalogRefresh(db, { organizationId: input.organizationId, revision })) };
  } catch (error) {
    return failure(error);
  }
}

export async function restoreRevisionAction(input: { organizationId: string; scenarioId: string; revision: number; expectedRevision: number; requestId: string }): Promise<({ ok: true } & OpenedScenario) | ScenarioFailure> {
  try {
    const { db } = await scenarioArea(input.organizationId, true);
    if (!uuid.safeParse(input.scenarioId).success || !uuid.safeParse(input.requestId).success || !revisionNumber.safeParse(input.revision).success || !revisionNumber.safeParse(input.expectedRevision).success) {
      throw new DomainError('That revision is not available.', 'pricing_scenarios.missing');
    }
    const saved = await restoreScenarioRevision(db, input);
    return { ok: true, ...(await opened(db, input.organizationId, saved.scenarioId, saved.revision)) };
  } catch (error) {
    return failure(error);
  }
}

export async function duplicateScenarioAction(input: { organizationId: string; scenarioId: string; revision: number; name: string; requestId: string }): Promise<({ ok: true } & OpenedScenario) | ScenarioFailure> {
  try {
    const { db } = await scenarioArea(input.organizationId, true);
    if (!uuid.safeParse(input.scenarioId).success || !uuid.safeParse(input.requestId).success || !revisionNumber.safeParse(input.revision).success) {
      throw new DomainError('That revision is not available.', 'pricing_scenarios.missing');
    }
    const saved = await duplicatePricingScenario(db, { ...input, name: String(input.name ?? '') });
    return { ok: true, ...(await opened(db, input.organizationId, saved.scenarioId, saved.revision)) };
  } catch (error) {
    return failure(error);
  }
}

export async function renameScenarioAction(input: { organizationId: string; scenarioId: string; name: string; decisionNote: string | null }): Promise<{ ok: true; scenario: PricingScenarioSummary } | ScenarioFailure> {
  try {
    const { db } = await scenarioArea(input.organizationId, true);
    if (!uuid.safeParse(input.scenarioId).success) throw new DomainError(NOT_AVAILABLE, 'pricing_scenarios.missing');
    await renamePricingScenario(db, { organizationId: input.organizationId, scenarioId: input.scenarioId, name: String(input.name ?? ''), decisionNote: input.decisionNote });
    const scenario = await getPricingScenario(db, input);
    if (!scenario) throw new DomainError(NOT_AVAILABLE, 'pricing_scenarios.missing');
    return { ok: true, scenario };
  } catch (error) {
    return failure(error);
  }
}

export async function archiveScenarioAction(input: { organizationId: string; scenarioId: string; archived: boolean }): Promise<{ ok: true; scenario: PricingScenarioSummary } | ScenarioFailure> {
  try {
    const { db } = await scenarioArea(input.organizationId, true);
    if (!uuid.safeParse(input.scenarioId).success) throw new DomainError(NOT_AVAILABLE, 'pricing_scenarios.missing');
    await setPricingScenarioArchived(db, { organizationId: input.organizationId, scenarioId: input.scenarioId, archived: Boolean(input.archived) });
    const scenario = await getPricingScenario(db, input);
    if (!scenario) throw new DomainError(NOT_AVAILABLE, 'pricing_scenarios.missing');
    return { ok: true, scenario };
  } catch (error) {
    return failure(error);
  }
}
