import type { Db } from '@/lib/db/types';
import { DomainError, fromDatabaseError } from '@/lib/domain/errors';
import { requireAccessToken } from '@/lib/api/client';
import {
  TELEPHONY_RESOURCE_TYPES,
  telephonyAccountOperations,
  telephonyNumberCallbacks,
  telephonyProviderKey,
  telephonySubaccountName,
  type AddressRequirement,
  type AvailableNumber,
  type NumberType,
  type OfferedNumberTypes,
  type RemoteNumber,
  type RemoteSubaccountDetail,
  type TelephonyAccountOperations,
} from '@/lib/adapters/telephony';
import { getProviderAccount, listProviderOrganizationStandings, type ProviderAccount } from './accounts';
import {
  listProviderResources,
  recordProviderResource,
  setProviderBindingStatus,
  setProviderResourceStatus,
  type ProviderResource,
} from './bindings';
import { classifySubaccounts, type InventoryRow, type RecordedSubaccount, type SubaccountInventory } from './reconciliation';
import type { IsoDay } from '@/lib/domain/communications/canadian-numbering';
import {
  alternativesFrom,
  areaCodeOf,
  criteriaProblems,
  planSearch,
  type AcquisitionCriteria,
  type Alternative,
  type CriteriaProblem,
  type SearchedCode,
  type SearchStep,
} from './number-search';

/**
 * Managing GOLD's carrier infrastructure from Platform: the subaccounts beneath a parent account,
 * and the numbers inside a business's calling account.
 *
 * **The carrier is read again before every change.** What a page showed is never the authority for
 * an irreversible act: each change reads the subaccount (and, for a close, what it holds) afresh,
 * refuses if that differs from what the operator reviewed, and acts only then.
 *
 * **Carrier state and GOLD's record are kept apart.** A local status follows only what the carrier
 * reports after the change, never what was asked for. Resource tables show that recorded status;
 * only the provider-specific lifecycle operations change it from this surface.
 *
 * **Each confirmed operation is recorded** (`record_provider_operation`), in GOLD's own history.
 */

type Operations = TelephonyAccountOperations;

async function operationsFor(db: Db, accountId: string): Promise<{ account: ProviderAccount; operations: Operations }> {
  const account = await getProviderAccount(db, accountId);
  if (!account || account.providerKey !== telephonyProviderKey()) {
    throw new DomainError('No such parent calling account.', 'providers.account_missing');
  }
  if (account.status !== 'active') throw new DomainError('That parent account is disabled.', 'providers.account_inactive');
  if (account.verificationState !== 'verified') {
    throw new DomainError('Verify the parent account before managing what is beneath it.', 'providers.account_unverified');
  }
  const operations = await telephonyAccountOperations({ token: await requireAccessToken(db), accountId });
  return { account, operations };
}

async function recordOperation(
  db: Db,
  input: { accountId: string; action: string; subject: string; organizationId?: string | null; payload?: Record<string, unknown> },
): Promise<void> {
  const { error } = await db.rpc('record_provider_operation', {
    p_provider_account_id: input.accountId,
    p_action: input.action,
    p_subject: input.subject,
    p_organization_id: input.organizationId ?? undefined,
    p_payload: (input.payload ?? {}) as never,
  });
  if (error) throw fromDatabaseError(error, 'providers.operation_unrecorded');
}

/** Every subaccount GOLD has recorded, in any organization. Identifiers and status only. */
async function listRecordedSubaccounts(db: Db): Promise<RecordedSubaccount[]> {
  const { data, error } = await db
    .from('organization_provider_resources')
    .select('external_id, organization_id, status')
    .eq('resource_type', TELEPHONY_RESOURCE_TYPES.subaccount);
  if (error) throw fromDatabaseError(error, 'providers.resources_failed');
  return (data ?? []).map((row) => ({
    externalId: row.external_id,
    organizationId: row.organization_id,
    status: row.status as RecordedSubaccount['status'],
  }));
}

async function organizations(db: Db) {
  const standings = await listProviderOrganizationStandings(db, { providerKey: telephonyProviderKey() });
  return { standings, organizations: standings.map((row) => ({ id: row.organizationId, name: row.organizationName })) };
}

// --- Inventory ---------------------------------------------------------------------------------

export type SubaccountInventoryResult = SubaccountInventory & { account: ProviderAccount; checkedAt: string };

/** What the carrier reports beneath one account, classified against what GOLD has recorded. */
export async function loadSubaccountInventory(db: Db, input: { accountId: string }): Promise<SubaccountInventoryResult> {
  const { account, operations } = await operationsFor(db, input.accountId);
  const [remote, recorded, { organizations: orgs }] = await Promise.all([
    operations.listSubaccounts(),
    listRecordedSubaccounts(db),
    organizations(db),
  ]);
  const inventory = classifySubaccounts({ remote, recorded, organizations: orgs, expectedName: telephonySubaccountName });
  return { ...inventory, account, checkedAt: new Date().toISOString() };
}

export type SubaccountInspection = {
  account: ProviderAccount;
  row: InventoryRow;
  detail: RemoteSubaccountDetail;
  /** What GOLD records beneath the organization it is bound to, when it is bound. */
  resources: ProviderResource[];
  checkedAt: string;
};

/** One subaccount, read now, with what it holds and what GOLD records of it. */
export async function inspectSubaccount(db: Db, input: { accountId: string; subaccountSid: string }): Promise<SubaccountInspection> {
  const { account, operations } = await operationsFor(db, input.accountId);
  if (input.subaccountSid === account.externalAccountId) {
    throw new DomainError('The parent account is not a subaccount.', 'providers.parent_protected');
  }
  const [detail, recorded, { organizations: orgs }, siblings] = await Promise.all([
    operations.inventory.inspectSubaccount({ subaccountSid: input.subaccountSid }),
    listRecordedSubaccounts(db),
    organizations(db),
    operations.listSubaccounts(),
  ]);
  // Classified among its siblings, so a duplicate is still called one on its own page.
  const remote = siblings.some((row) => row.sid === detail.subaccount.sid)
    ? siblings.map((row) => (row.sid === detail.subaccount.sid ? detail.subaccount : row))
    : [...siblings, detail.subaccount];
  const row = classifySubaccounts({ remote, recorded, organizations: orgs, expectedName: telephonySubaccountName }).rows.find(
    (candidate) => candidate.sid === detail.subaccount.sid,
  )!;
  const resources = row.kind === 'bound' && row.organization
    ? await listProviderResources(db, { organizationId: row.organization.id, providerKey: telephonyProviderKey() })
    : [];
  return { account, row, detail, resources, checkedAt: new Date().toISOString() };
}

// --- Lifecycle ---------------------------------------------------------------------------------

export type SubaccountChange =
  | { action: 'rename'; friendlyName: string }
  | { action: 'suspend' }
  | { action: 'reactivate' }
  /** `reviewedNumbers` are the number identifiers the operator was shown; anything else refuses. */
  | { action: 'close'; reviewedNumbers: string[] };

const TARGET = { suspend: 'suspended', reactivate: 'active', close: 'closed' } as const;
const RECORDED = { rename: 'subaccount.renamed', suspend: 'subaccount.suspended', reactivate: 'subaccount.reactivated', close: 'subaccount.closed' } as const;

function sameSet(a: string[], b: string[]): boolean {
  const left = new Set(a);
  return left.size === new Set(b).size && b.every((value) => left.has(value));
}

/**
 * Rename, suspend, reactivate or close one subaccount. The carrier's answer afterwards is what is
 * recorded; a bound organization's own record follows it (closed: its calling account fails and
 * its numbers become unavailable; suspended and reactivated: the binding follows).
 */
export async function changeSubaccount(
  db: Db,
  input: { accountId: string; subaccountSid: string; change: SubaccountChange },
): Promise<{ status: string | null; friendlyName: string | null }> {
  const inspection = await inspectSubaccount(db, input);
  const { account, row, detail } = inspection;
  const { change } = input;
  const operations = await telephonyAccountOperations({ token: await requireAccessToken(db), accountId: account.id });

  if (change.action === 'close') {
    if (!sameSet(detail.numbers.map((number) => number.sid), change.reviewedNumbers)) {
      throw new DomainError('What this subaccount holds changed since you reviewed it. Review it again.', 'providers.inventory_changed');
    }
  }
  if (change.action === 'rename' && !change.friendlyName.trim()) {
    throw new DomainError('A subaccount needs a name.', 'providers.subaccount_invalid');
  }

  const observed = await operations.inventory.updateSubaccount(
    change.action === 'rename'
      ? { subaccountSid: input.subaccountSid, friendlyName: change.friendlyName.trim() }
      : { subaccountSid: input.subaccountSid, status: TARGET[change.action] },
  );
  if (change.action !== 'rename' && observed.status !== TARGET[change.action]) {
    throw new DomainError(`The carrier reports this subaccount as ${observed.status ?? 'unknown'}; nothing was recorded.`, 'providers.carrier_disagrees');
  }

  const organizationId = row.kind === 'bound' ? row.organization?.id ?? null : null;
  if (organizationId) await followCarrier(db, { organizationId, change, detail });

  await recordOperation(db, {
    accountId: account.id,
    action: RECORDED[change.action],
    subject: input.subaccountSid,
    organizationId,
    payload: change.action === 'rename'
      ? { from: detail.subaccount.friendlyName, to: observed.friendlyName }
      : change.action === 'close'
        ? { numbers: detail.numbers.map((number) => number.e164) }
        : {},
  });
  return { status: observed.status, friendlyName: observed.friendlyName };
}

/** A bound organization's own record, brought into line with what the carrier now reports. */
async function followCarrier(db: Db, input: { organizationId: string; change: SubaccountChange; detail: RemoteSubaccountDetail }) {
  const { organizationId, change, detail } = input;
  const providerKey = telephonyProviderKey();
  if (change.action === 'close') {
    await releaseRecord(db, { organizationId, subaccountSid: detail.subaccount.sid });
  } else if (change.action === 'suspend') {
    await setProviderBindingStatus(db, { organizationId, providerKey, status: 'suspended' });
  } else if (change.action === 'reactivate') {
    try {
      await setProviderBindingStatus(db, { organizationId, providerKey, status: 'active' });
    } catch (cause) {
      // The carrier reopened it, but GOLD's record of it is incomplete: provisioning finishes it.
      await setProviderBindingStatus(db, {
        organizationId,
        providerKey,
        status: 'failed',
        error: cause instanceof Error ? cause.message : 'The calling account is incomplete. Provision it again.',
      });
    }
  }
}

/** Disables the closed subaccount's record and its numbers, and fails the binding that named it. */
async function releaseRecord(db: Db, input: { organizationId: string; subaccountSid: string }) {
  const { organizationId } = input;
  const providerKey = telephonyProviderKey();
  const resources = await listProviderResources(db, { organizationId, providerKey });
  const subaccount = resources.find((resource) => resource.resourceType === TELEPHONY_RESOURCE_TYPES.subaccount && resource.externalId === input.subaccountSid);
  if (subaccount) {
    await setProviderResourceStatus(db, { organizationId, resourceId: subaccount.id, status: 'disabled', error: 'Closed at the carrier.' });
  }
  // Every other part of that calling account went with it.
  for (const resource of resources) {
    if (resource.id === subaccount?.id || resource.status === 'disabled') continue;
    if (resource.resourceType === TELEPHONY_RESOURCE_TYPES.phoneNumber) {
      await retireNumber(db, { organizationId, resource });
    } else if (resource.resourceType === TELEPHONY_RESOURCE_TYPES.apiKey || resource.resourceType === TELEPHONY_RESOURCE_TYPES.twimlApp) {
      await setProviderResourceStatus(db, { organizationId, resourceId: resource.id, status: 'disabled', error: 'Its subaccount was closed.' });
    }
  }
  await setProviderBindingStatus(db, {
    organizationId,
    providerKey,
    status: 'failed',
    error: 'Its subaccount was closed. Provision it again to give it a new one.',
  });
}

/**
 * A bound subaccount the carrier reports as closed, though GOLD still records it: release GOLD's
 * record so provisioning can give the organization a working one. Nothing changes at the carrier.
 */
export async function releaseClosedSubaccountRecord(db: Db, input: { accountId: string; subaccountSid: string }): Promise<void> {
  const { account, row, detail } = await inspectSubaccount(db, input);
  if (row.kind !== 'bound' || !row.organization) throw new DomainError('No organization records this subaccount.', 'providers.subaccount_unbound');
  if (detail.subaccount.status !== 'closed') {
    throw new DomainError('The carrier still reports this subaccount as open.', 'providers.carrier_disagrees');
  }
  await releaseRecord(db, { organizationId: row.organization.id, subaccountSid: input.subaccountSid });
  await recordOperation(db, { accountId: account.id, action: 'subaccount.record_released', subject: input.subaccountSid, organizationId: row.organization.id });
}

// --- Duplicate resolution ----------------------------------------------------------------------

/** The open subaccounts carrying one organization's name, each with what it holds, read now. */
export async function loadDuplicateCandidates(
  db: Db,
  input: { accountId: string; organizationId: string },
): Promise<{ account: ProviderAccount; organizationName: string; boundSid: string | null; candidates: RemoteSubaccountDetail[] }> {
  const { account, operations } = await operationsFor(db, input.accountId);
  const { standings } = await organizations(db);
  const standing = standings.find((row) => row.organizationId === input.organizationId);
  if (!standing) throw new DomainError('No such organization.', 'providers.organization_missing');
  if (standing.bindingId && standing.providerAccountId && standing.providerAccountId !== account.id) {
    throw new DomainError('This organization’s calling account lives under another parent account.', 'providers.account_mismatch');
  }
  const recorded = await listRecordedSubaccounts(db);
  const taken = new Set(recorded.map((row) => row.externalId));
  const named = await operations.provisioner.findSubaccounts({ friendlyName: telephonySubaccountName(input.organizationId) });
  const open = named.filter((row) => row.status !== 'closed' && !taken.has(row.sid));
  const candidates = await Promise.all(open.map((row) => operations.inventory.inspectSubaccount({ subaccountSid: row.sid })));
  const bound = recorded.find((row) => row.organizationId === input.organizationId && row.status !== 'disabled');
  return { account, organizationName: standing.organizationName, boundSid: bound?.externalId ?? null, candidates };
}

export type ClosureResult = { sid: string; outcome: 'closed' | 'already_closed' | 'skipped' | 'failed'; reason: string | null };

export type DuplicateResolutionInput = {
  accountId: string;
  organizationId: string;
  retainSid: string;
  close: { sid: string; reviewedNumbers: string[] }[];
};

/** The approved duplicates, checked; handed from `reviewDuplicateClosures` to `closeReviewedDuplicates`. */
export type ReviewedClosures = {
  account: ProviderAccount;
  input: DuplicateResolutionInput;
  reviewed: { sid: string; detail: RemoteSubaccountDetail; reviewedNumbers: string[] }[];
};

/**
 * The first half of keeping one subaccount and closing its duplicates: every subaccount to close is
 * checked now (the parent's, named for this organization, recorded by no organization, holding
 * exactly what the operator reviewed), and nothing changes. Recording the kept one is provisioning's
 * job (`lib/application/administration/telephony-duplicates.ts`), under provisioning's own claim, so two
 * operators cannot keep two different ones.
 */
export async function reviewDuplicateClosures(db: Db, input: DuplicateResolutionInput): Promise<ReviewedClosures> {
  const { account, operations } = await operationsFor(db, input.accountId);
  const expected = telephonySubaccountName(input.organizationId);
  if (input.close.some((target) => target.sid === input.retainSid)) {
    throw new DomainError('The subaccount kept cannot also be closed.', 'providers.resolution_invalid');
  }
  if (input.close.some((target) => target.sid === account.externalAccountId) || input.retainSid === account.externalAccountId) {
    throw new DomainError('The parent account is not a subaccount.', 'providers.parent_protected');
  }

  const { standings } = await organizations(db);
  const standing = standings.find((row) => row.organizationId === input.organizationId);
  if (!standing) throw new DomainError('No such organization.', 'providers.organization_missing');
  if (standing.bindingId && standing.providerAccountId && standing.providerAccountId !== account.id) {
    throw new DomainError('This organization’s calling account lives under another parent account.', 'providers.account_mismatch');
  }
  const recordedBefore = await listRecordedSubaccounts(db);
  const already = recordedBefore.find((row) => row.organizationId === input.organizationId && row.status !== 'disabled');
  if (already && already.externalId !== input.retainSid) {
    throw new DomainError(`This organization already records ${already.externalId}. Review the subaccounts again.`, 'providers.resolution_invalid');
  }

  // 1. Each approved duplicate, read now.
  const reviewed: { sid: string; detail: RemoteSubaccountDetail; reviewedNumbers: string[] }[] = [];
  for (const target of input.close) {
    const detail = await operations.inventory.inspectSubaccount({ subaccountSid: target.sid });
    if (detail.subaccount.friendlyName !== expected && detail.subaccount.status !== 'closed') {
      throw new DomainError(`${target.sid} is not named for this organization; it is not closed from here.`, 'providers.resolution_invalid');
    }
    if (recordedBefore.some((row) => row.externalId === target.sid)) {
      throw new DomainError(`${target.sid} is recorded for an organization; it is not closed from here.`, 'providers.resolution_invalid');
    }
    if (detail.subaccount.status !== 'closed' && !sameSet(detail.numbers.map((number) => number.sid), target.reviewedNumbers)) {
      throw new DomainError(`What ${target.sid} holds changed since you reviewed it. Review again.`, 'providers.inventory_changed');
    }
    reviewed.push({ sid: target.sid, detail, reviewedNumbers: target.reviewedNumbers });
  }
  return { account, input, reviewed };
}

/**
 * The second half, once provisioning has run: nothing is closed unless the organization now records
 * the subaccount the operator chose. Then each approved duplicate is closed and the carrier's
 * closure confirmed, one at a time; one that changed, or that some organization recorded meanwhile,
 * is skipped and reported. A duplicate already closed counts as closed, so a retry repeats nothing.
 */
export async function closeReviewedDuplicates(
  db: Db,
  review: ReviewedClosures,
  provisioning: { ok: true } | { ok: false; error: string },
): Promise<ClosureResult[]> {
  const { account, input, reviewed } = review;
  const operations = await telephonyAccountOperations({ token: await requireAccessToken(db), accountId: account.id });
  const recorded = await listRecordedSubaccounts(db);
  const kept = recorded.find((row) => row.organizationId === input.organizationId && row.status !== 'disabled');
  if (!kept) {
    // Nothing is closed unless the organization now records a subaccount of its own.
    throw new DomainError(provisioning.ok ? 'The kept subaccount was not recorded.' : provisioning.error, 'providers.resolution_failed');
  }
  if (kept.externalId !== input.retainSid) {
    throw new DomainError(`This organization already records ${kept.externalId}. Review the subaccounts again.`, 'providers.resolution_invalid');
  }
  await recordOperation(db, { accountId: account.id, action: 'subaccount.retained', subject: input.retainSid, organizationId: input.organizationId });

  // 3. The approved duplicates, one at a time.
  const closures: ClosureResult[] = [];
  for (const target of reviewed) {
    if (target.detail.subaccount.status === 'closed') {
      closures.push({ sid: target.sid, outcome: 'already_closed', reason: null });
      continue;
    }
    try {
      if (recorded.some((row) => row.externalId === target.sid)) {
        closures.push({ sid: target.sid, outcome: 'skipped', reason: 'An organization recorded it meanwhile.' });
        continue;
      }
      const now = await operations.inventory.inspectSubaccount({ subaccountSid: target.sid });
      if (!sameSet(now.numbers.map((number) => number.sid), target.reviewedNumbers)) {
        closures.push({ sid: target.sid, outcome: 'skipped', reason: 'What it holds changed since you reviewed it.' });
        continue;
      }
      const observed = await operations.inventory.updateSubaccount({ subaccountSid: target.sid, status: 'closed' });
      if (observed.status !== 'closed') {
        closures.push({ sid: target.sid, outcome: 'failed', reason: `The carrier reports it as ${observed.status ?? 'unknown'}.` });
        continue;
      }
      await recordOperation(db, {
        accountId: account.id,
        action: 'subaccount.closed',
        subject: target.sid,
        organizationId: input.organizationId,
        payload: { duplicate_of: input.retainSid, numbers: now.numbers.map((number) => number.e164) },
      });
      closures.push({ sid: target.sid, outcome: 'closed', reason: null });
    } catch (cause) {
      closures.push({ sid: target.sid, outcome: 'failed', reason: cause instanceof Error ? cause.message : String(cause) });
    }
  }
  return closures;
}

// --- Numbers -----------------------------------------------------------------------------------

type CallingAccount = { account: ProviderAccount; operations: Operations; subaccountSid: string; bindingStatus: string | null };

/** The organization's own calling account and the parent account it lives under. */
async function callingAccount(db: Db, organizationId: string, options: { requireActive: boolean }): Promise<CallingAccount> {
  const [standing] = await listProviderOrganizationStandings(db, { providerKey: telephonyProviderKey(), organizationId });
  if (!standing?.bindingId || !standing.externalAccountId) {
    throw new DomainError('This organization has no calling account yet. Provision it first.', 'providers.calling_account_missing');
  }
  if (!standing.providerAccountId) {
    throw new DomainError('This calling account predates recorded parent accounts and is not managed from here.', 'providers.calling_account_unmanaged');
  }
  if (options.requireActive && standing.bindingStatus !== 'active') {
    throw new DomainError('Numbers are bought only into an active calling account.', 'providers.calling_account_inactive');
  }
  const { account, operations } = await operationsFor(db, standing.providerAccountId);
  return { account, operations, subaccountSid: standing.externalAccountId, bindingStatus: standing.bindingStatus };
}

function callbacks() {
  const found = telephonyNumberCallbacks();
  if (!found) throw new DomainError('GildOps has no HTTPS callback address for calls.', 'providers.telephony_unconfigured');
  return found;
}

function callbacksMatch(number: RemoteNumber, expected: { voiceUrl: string; statusCallback: string }): boolean {
  return number.voiceUrl === expected.voiceUrl && number.statusCallback === expected.statusCallback;
}

/** The carrier's monthly price for a number type in a country: stated, not stated, or not readable. */
export type NumberPrice =
  | { status: 'stated'; monthly: string; currency: string }
  | { status: 'unstated' }
  | { status: 'unreadable'; error: string };

async function priceFor(operations: Operations, country: string, numberType: NumberType): Promise<NumberPrice> {
  try {
    const prices = await operations.inventory.numberPrices({ country });
    const price = prices.prices.find((row) => row.numberType === numberType);
    const monthly = price?.currentPrice ?? price?.basePrice ?? null;
    return monthly && prices.currency ? { status: 'stated', monthly, currency: prices.currency } : { status: 'unstated' };
  } catch (cause) {
    return { status: 'unreadable', error: cause instanceof Error ? cause.message : String(cause) };
  }
}

/** The number types the carrier offers in a country now, for the organization's calling account. */
export async function offeredNumberTypes(db: Db, input: { organizationId: string; country: string }): Promise<OfferedNumberTypes> {
  const { operations } = await callingAccount(db, input.organizationId, { requireActive: true });
  return operations.inventory.numberTypes({ country: input.country.trim().toUpperCase() });
}

/** A number offered for purchase, with what stands in the way of buying it from here. */
export type AcquisitionNumber = AvailableNumber & {
  areaCode: string | null;
  /** Null when it can be bought here; otherwise why not, in words. */
  blocker: string | null;
};

export type AcquisitionSearch =
  | { status: 'invalid'; problems: CriteriaProblem[] }
  | { status: 'country_not_offered' }
  | { status: 'type_not_offered'; offeredTypes: NumberType[] }
  | { status: 'unavailable'; error: string }
  | {
      status: 'searched';
      numbers: AcquisitionNumber[];
      /** Every area code searched, in order, with how many it found or why it could not be searched. */
      searched: SearchedCode[];
      /** True when the preferred area code had nothing and the region's other codes were searched. */
      equivalentsSearched: boolean;
      alternatives: Alternative[];
      price: NumberPrice;
      checkedAt: string;
    };

/** At most this many numbers are shown from one search. */
export const ACQUISITION_RESULT_LIMIT = 50;

const ADDRESS_BLOCKERS: Record<Exclude<AddressRequirement, 'none'>, string> = {
  any: 'Needs a registered address',
  local: 'Needs an address in its country',
  foreign: 'Needs an address outside its country',
};

async function runSteps(operations: Operations, steps: SearchStep[]) {
  const settled = await Promise.allSettled(steps.map((item) => operations.inventory.searchNumbers(item.query)));
  return settled.map((outcome, index) => ({ step: steps[index], outcome }));
}

/**
 * Search the carrier's inventory for criteria, in the order the plan gives (`number-search.ts`).
 * An empty answer is a successful search; a carrier that refused or did not answer is reported as
 * such, per area code, and a search that partly failed keeps what the rest found. Nothing is bought.
 */
export async function searchAvailableNumbers(
  db: Db,
  input: { organizationId: string; criteria: AcquisitionCriteria; today: IsoDay },
): Promise<AcquisitionSearch> {
  const { criteria, today } = input;
  const problems = criteriaProblems(criteria, today);
  if (problems.length) return { status: 'invalid', problems };
  const { operations } = await callingAccount(db, input.organizationId, { requireActive: true });

  let offered: OfferedNumberTypes;
  try {
    offered = await operations.inventory.numberTypes({ country: criteria.country });
  } catch (cause) {
    return { status: 'unavailable', error: cause instanceof Error ? cause.message : String(cause) };
  }
  if (!offered.offered) return { status: 'country_not_offered' };
  if (!offered.types.includes(criteria.numberType)) return { status: 'type_not_offered', offeredTypes: offered.types };

  const plan = planSearch(criteria, today);
  const [first, price] = await Promise.all([runSteps(operations, plan.first), priceFor(operations, criteria.country, criteria.numberType)]);
  let ran = first;
  const succeeded = (rows: typeof first) => rows.filter((row) => row.outcome.status === 'fulfilled');
  const found = (rows: typeof first) =>
    rows.flatMap((row) => (row.outcome.status === 'fulfilled' ? row.outcome.value.numbers : []));

  if (!succeeded(first).length) {
    const failure = first.find((row) => row.outcome.status === 'rejected')?.outcome as PromiseRejectedResult | undefined;
    return { status: 'unavailable', error: failure?.reason instanceof Error ? failure.reason.message : String(failure?.reason ?? 'The carrier did not answer.') };
  }
  if (first.some((row) => row.outcome.status === 'fulfilled' && !row.outcome.value.offered)) {
    return { status: 'type_not_offered', offeredTypes: offered.types.filter((type) => type !== criteria.numberType) };
  }

  // The preferred code answered with nothing: the same place under its other codes.
  const exhausted = found(first).length === 0 && first.every((row) => row.outcome.status === 'fulfilled');
  let equivalentsSearched = false;
  if (exhausted && plan.equivalents.length) {
    ran = [...first, ...(await runSteps(operations, plan.equivalents))];
    equivalentsSearched = true;
  }

  const seen = new Set<string>();
  const numbers: AcquisitionNumber[] = [];
  for (const number of found(ran)) {
    if (seen.has(number.e164) || numbers.length >= ACQUISITION_RESULT_LIMIT) continue;
    seen.add(number.e164);
    numbers.push({
      ...number,
      areaCode: areaCodeOf(number.e164),
      blocker:
        number.addressRequirements !== 'none'
          ? ADDRESS_BLOCKERS[number.addressRequirements]
          : price.status === 'stated' ? null : 'No price stated',
    });
  }

  const searched: SearchedCode[] = ran.map((row) => ({
    areaCode: row.step.areaCode,
    found: row.outcome.status === 'fulfilled' ? row.outcome.value.numbers.length : null,
    error: row.outcome.status === 'rejected' ? (row.outcome.reason instanceof Error ? row.outcome.reason.message : String(row.outcome.reason)) : null,
  }));

  // Nothing here, and every search answered: what a broader search has, offered and never merged.
  let alternatives: Alternative[] = [];
  if (!numbers.length && plan.broader && ran.every((row) => row.outcome.status === 'fulfilled')) {
    const [broader] = await runSteps(operations, [plan.broader]);
    if (broader.outcome.status === 'fulfilled') {
      alternatives = alternativesFrom(criteria, broader.outcome.value.numbers, searched.map((row) => row.areaCode).filter((code): code is string => Boolean(code)));
    }
  }

  return { status: 'searched', numbers, searched, equivalentsSearched, alternatives, price, checkedAt: new Date().toISOString() };
}

type PhoneNumberRow = { id: string; e164: string; provider_resource_id: string; lifecycle: string };

async function phoneNumbers(db: Db, organizationId: string): Promise<PhoneNumberRow[]> {
  const { data, error } = await db
    .from('phone_numbers')
    .select('id, e164, provider_resource_id, lifecycle')
    .eq('organization_id', organizationId);
  if (error) throw fromDatabaseError(error, 'providers.numbers_failed');
  return (data ?? []) as PhoneNumberRow[];
}

/** Records a carrier number as this business's provider resource and Communications number. */
async function registerCarrierNumber(db: Db, organizationId: string, number: RemoteNumber, expected: { voiceUrl: string; statusCallback: string }) {
  const ready = callbacksMatch(number, expected);
  const resourceId = await recordProviderResource(db, {
    organizationId,
    providerKey: telephonyProviderKey(),
    resourceType: TELEPHONY_RESOURCE_TYPES.phoneNumber,
    externalId: number.sid,
    status: ready ? 'active' : 'pending',
    config: { e164: number.e164, capabilities: number.capabilities },
  });
  const { error } = await db.rpc('sync_phone_number', {
    p_organization_id: organizationId,
    p_provider_resource_id: resourceId,
    p_e164: number.e164,
    p_status: 'active',
  });
  if (error) throw fromDatabaseError(error, 'providers.number_unrecorded');
  return { resourceId, ready };
}

/**
 * Buy one number into the organization's calling account, after confirming its monthly price.
 * The price is read again first and must match what the operator confirmed. A purchase whose
 * answer is lost is found again in the subaccount rather than bought twice.
 */
export async function purchaseNumber(
  db: Db,
  input: { organizationId: string; e164: string; country: string; numberType: NumberType; confirmedMonthly: string; confirmedCurrency: string },
): Promise<{ e164: string; ready: boolean }> {
  const { account, operations, subaccountSid } = await callingAccount(db, input.organizationId, { requireActive: true });
  const expected = callbacks();
  if ((await phoneNumbers(db, input.organizationId)).some((row) => row.e164 === input.e164)) {
    throw new DomainError(`${input.e164} is already one of this organization’s numbers.`, 'providers.number_exists');
  }
  const quote = await priceFor(operations, input.country.trim().toUpperCase(), input.numberType);
  if (quote.status !== 'stated') {
    throw new DomainError('The carrier did not state this number’s price, so nothing was bought.', 'providers.price_unknown');
  }
  if (quote.monthly !== input.confirmedMonthly || quote.currency !== input.confirmedCurrency) {
    throw new DomainError(`The price is now ${quote.currency} ${quote.monthly} a month. Review it before buying.`, 'providers.price_changed');
  }

  let bought: RemoteNumber;
  try {
    bought = await operations.inventory.purchaseNumber({ subaccountSid, e164: input.e164, ...expected });
  } catch (cause) {
    const detail = await operations.inventory.inspectSubaccount({ subaccountSid }).catch(() => null);
    const found = detail?.numbers.find((number) => number.e164 === input.e164);
    if (!found) throw new DomainError(`${input.e164} was not bought: ${cause instanceof Error ? cause.message : String(cause)}`, 'providers.number_purchase_failed');
    bought = found;
  }

  let ready: boolean;
  try {
    ({ ready } = await registerCarrierNumber(db, input.organizationId, bought, expected));
  } catch (cause) {
    throw new DomainError(
      `${bought.e164} was bought but could not be recorded (${cause instanceof Error ? cause.message : String(cause)}). Register it from this organization’s numbers.`,
      'providers.number_unrecorded',
    );
  }
  await recordOperation(db, {
    accountId: account.id,
    action: 'number.purchased',
    subject: bought.sid,
    organizationId: input.organizationId,
    payload: { e164: bought.e164, monthly: quote.monthly, currency: quote.currency },
  });
  return { e164: bought.e164, ready };
}

export type NumberFinding = 'ready' | 'callbacks_wrong' | 'unregistered' | 'missing_at_carrier' | 'released';

export type NumberInventoryRow = {
  sid: string;
  e164: string;
  carrier: RemoteNumber | null;
  resource: ProviderResource | null;
  finding: NumberFinding;
  /** Members and resources it is currently assigned to in the business. */
  assignments: number;
};

/** The carrier's numbers in the organization's calling account, against what GOLD records. */
export async function loadNumberInventory(db: Db, input: { organizationId: string }): Promise<{ rows: NumberInventoryRow[]; checkedAt: string }> {
  const { operations, subaccountSid } = await callingAccount(db, input.organizationId, { requireActive: false });
  const expected = telephonyNumberCallbacks();
  const [detail, resources, numbers, assigned] = await Promise.all([
    operations.inventory.inspectSubaccount({ subaccountSid }),
    listProviderResources(db, { organizationId: input.organizationId, providerKey: telephonyProviderKey() }),
    phoneNumbers(db, input.organizationId),
    db.from('phone_number_assignments').select('phone_number_id').eq('organization_id', input.organizationId).is('released_at', null),
  ]);
  if (assigned.error) throw fromDatabaseError(assigned.error, 'providers.numbers_failed');
  const assignmentsOf = (resource: ProviderResource | null) => {
    const number = resource ? numbers.find((row) => row.provider_resource_id === resource.id) : undefined;
    return number ? (assigned.data ?? []).filter((row) => row.phone_number_id === number.id).length : 0;
  };
  const recordedNumbers = resources.filter((resource) => resource.resourceType === TELEPHONY_RESOURCE_TYPES.phoneNumber);
  const e164Of = (resource: ProviderResource) =>
    numbers.find((row) => row.provider_resource_id === resource.id)?.e164 ?? (typeof resource.config.e164 === 'string' ? resource.config.e164 : resource.externalId);

  const rows: NumberInventoryRow[] = detail.numbers.map((carrier) => {
    const resource = recordedNumbers.find((candidate) => candidate.externalId === carrier.sid) ?? null;
    const finding: NumberFinding = !resource || resource.status === 'disabled'
      ? 'unregistered'
      : expected && callbacksMatch(carrier, expected) ? 'ready' : 'callbacks_wrong';
    return { sid: carrier.sid, e164: carrier.e164, carrier, resource, finding, assignments: assignmentsOf(resource) };
  });
  for (const resource of recordedNumbers) {
    if (detail.numbers.some((carrier) => carrier.sid === resource.externalId)) continue;
    rows.push({
      sid: resource.externalId,
      e164: e164Of(resource),
      carrier: null,
      resource,
      finding: resource.status === 'disabled' ? 'released' : 'missing_at_carrier',
      assignments: assignmentsOf(resource),
    });
  }
  return { rows, checkedAt: new Date().toISOString() };
}

/** Record a number the carrier holds in this calling account but GOLD does not. */
export async function registerNumber(db: Db, input: { organizationId: string; numberSid: string }): Promise<{ e164: string; ready: boolean }> {
  const { account, operations, subaccountSid } = await callingAccount(db, input.organizationId, { requireActive: false });
  const detail = await operations.inventory.inspectSubaccount({ subaccountSid });
  const number = detail.numbers.find((candidate) => candidate.sid === input.numberSid);
  if (!number) throw new DomainError('The carrier no longer holds that number in this calling account.', 'providers.number_missing');
  const { ready } = await registerCarrierNumber(db, input.organizationId, number, callbacks());
  await recordOperation(db, { accountId: account.id, action: 'number.registered', subject: number.sid, organizationId: input.organizationId, payload: { e164: number.e164 } });
  return { e164: number.e164, ready };
}

/** Point a number's voice callbacks at this deployment, and mark it ready once the carrier holds them. */
export async function configureNumberCallbacks(db: Db, input: { organizationId: string; numberSid: string }): Promise<{ ready: boolean }> {
  const { account, operations, subaccountSid } = await callingAccount(db, input.organizationId, { requireActive: false });
  const expected = callbacks();
  const number = await operations.inventory.configureNumber({ subaccountSid, numberSid: input.numberSid, ...expected });
  const ready = callbacksMatch(number, expected);
  const resource = (await listProviderResources(db, { organizationId: input.organizationId, providerKey: telephonyProviderKey() })).find(
    (candidate) => candidate.resourceType === TELEPHONY_RESOURCE_TYPES.phoneNumber && candidate.externalId === input.numberSid,
  );
  if (resource && resource.status !== 'disabled') {
    await setProviderResourceStatus(db, { organizationId: input.organizationId, resourceId: resource.id, status: ready ? 'active' : 'pending' });
  }
  await recordOperation(db, { accountId: account.id, action: 'number.configured', subject: input.numberSid, organizationId: input.organizationId, payload: { e164: number.e164, ready } });
  return { ready };
}

async function retireNumber(db: Db, input: { organizationId: string; resource: ProviderResource }) {
  await setProviderResourceStatus(db, { organizationId: input.organizationId, resourceId: input.resource.id, status: 'disabled', error: 'Released at the carrier.' });
  const number = (await phoneNumbers(db, input.organizationId)).find((row) => row.provider_resource_id === input.resource.id);
  if (number) {
    const { error } = await db.rpc('sync_phone_number', {
      p_organization_id: input.organizationId,
      p_provider_resource_id: input.resource.id,
      p_e164: number.e164,
      p_status: 'inactive',
    });
    if (error) throw fromDatabaseError(error, 'providers.number_unrecorded');
  }
}

/**
 * Release a number at the carrier. Once the carrier no longer lists it, GOLD's record of it is
 * disabled and the business's number becomes inactive; its assignments and routes stay as they
 * are, as history, and the number can no longer be used.
 */
export async function releaseNumber(db: Db, input: { organizationId: string; numberSid: string }): Promise<{ e164: string }> {
  const { account, operations, subaccountSid } = await callingAccount(db, input.organizationId, { requireActive: false });
  const detail = await operations.inventory.inspectSubaccount({ subaccountSid });
  const carrier = detail.numbers.find((number) => number.sid === input.numberSid);
  const resource = (await listProviderResources(db, { organizationId: input.organizationId, providerKey: telephonyProviderKey() })).find(
    (candidate) => candidate.resourceType === TELEPHONY_RESOURCE_TYPES.phoneNumber && candidate.externalId === input.numberSid,
  );
  if (!carrier && !resource) throw new DomainError('That number is neither held at the carrier nor recorded here.', 'providers.number_missing');
  if (carrier) await operations.inventory.releaseNumber({ subaccountSid, numberSid: input.numberSid });
  if (resource && resource.status !== 'disabled') await retireNumber(db, { organizationId: input.organizationId, resource });
  const e164 = carrier?.e164 ?? (typeof resource?.config.e164 === 'string' ? resource.config.e164 : input.numberSid);
  await recordOperation(db, { accountId: account.id, action: 'number.released', subject: input.numberSid, organizationId: input.organizationId, payload: { e164 } });
  return { e164 };
}
