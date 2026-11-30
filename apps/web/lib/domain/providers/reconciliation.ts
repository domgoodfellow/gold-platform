import type { RemoteSubaccount } from '@/lib/adapters/telephony';
import type { ProviderOrganizationStanding } from './accounts';

/**
 * Comparing what GOLD believes it provisioned with what the provider says exists.
 *
 * **Pure on purpose.** It takes two lists and returns findings; it reads nothing, writes nothing
 * and calls no one, so every situation an operator will meet is a plain test. Acting on a finding
 * is never this file's job — a scope the provider has and GOLD does not is *reported*, never
 * adopted here, and a scope GOLD expects and the provider lacks is *reported*, never recreated.
 * A stray scope that is unambiguously one organization's is reported as such; recovering it is
 * that organization's provisioning, which checks the same facts again at the provider.
 *
 * **Only bindings under the account being reconciled are judged against its remote list.** A
 * bootstrap binding (no provider account, provisioned from the deployment's own credential)
 * cannot be judged against an account it was never recorded under, so it is counted as known —
 * its scope must not surface as somebody else's — and left out of the verdicts.
 */

export type TenantHealth =
  | 'not_provisioned'
  | 'provisioning'
  | 'failed'
  | 'suspended'
  | 'in_sync'
  | 'remote_missing'
  | 'remote_changed'
  | 'unchecked';

export type TenantFinding = {
  organizationId: string;
  health: TenantHealth;
  detail: string | null;
};

export type UnmanagedRemote = {
  sid: string;
  friendlyName: string | null;
  status: string | null;
  /**
   * The organization this scope was evidently made for: it carries that organization's name, it
   * is the only open scope that does, and the organization records none. Provisioning that
   * organization again recovers it. Null when nothing matches or the match is ambiguous.
   */
  belongsTo: { organizationId: string; organizationName: string } | null;
};

export type Reconciliation = {
  findings: TenantFinding[];
  unmanaged: UnmanagedRemote[];
};

/** What an operator sees for a tenant before any remote comparison has been made. */
export function localHealth(row: ProviderOrganizationStanding): TenantHealth {
  if (!row.bindingId || !row.bindingStatus) return 'not_provisioned';
  if (row.bindingStatus === 'failed') return 'failed';
  if (row.bindingStatus === 'provisioning') return 'provisioning';
  if (row.bindingStatus === 'suspended') return 'suspended';
  return row.reconciliationState ?? 'unchecked';
}

export function compareWithRemote(input: {
  accountId: string;
  standings: ProviderOrganizationStanding[];
  remote: RemoteSubaccount[];
  /** The name GOLD gives a business's scope; a mismatch is the one drift worth reporting. */
  expectedName: (organizationId: string) => string;
}): Reconciliation {
  const remoteBySid = new Map(input.remote.map((row) => [row.sid, row]));
  const known = new Set(
    input.standings.map((row) => row.externalAccountId).filter((sid): sid is string => Boolean(sid)),
  );

  const findings: TenantFinding[] = input.standings.map((row) => {
    const base = localHealth(row);
    // Not provisioned, failed, provisioning and suspended are GOLD's own states and stay as they
    // are; only a binding GOLD believes is live is worth asking the provider about.
    if (row.bindingStatus !== 'active' || row.providerAccountId !== input.accountId) {
      const own: TenantHealth = row.bindingStatus === 'active' ? 'unchecked' : base;
      return { organizationId: row.organizationId, health: own, detail: row.lastError };
    }
    if (!row.externalAccountId) {
      return { organizationId: row.organizationId, health: 'remote_missing', detail: 'The binding is active but records no subaccount.' };
    }

    const remote = remoteBySid.get(row.externalAccountId);
    if (!remote) {
      return {
        organizationId: row.organizationId,
        health: 'remote_missing',
        detail: `${row.externalAccountId} is not among this account's subaccounts.`,
      };
    }
    if (remote.status !== 'active') {
      return { organizationId: row.organizationId, health: 'remote_changed', detail: `The vendor reports it as ${remote.status ?? 'unknown'}.` };
    }
    if (remote.friendlyName !== input.expectedName(row.organizationId)) {
      return {
        organizationId: row.organizationId,
        health: 'remote_changed',
        detail: `Its name at the vendor is now ${remote.friendlyName ?? 'empty'}.`,
      };
    }
    return { organizationId: row.organizationId, health: 'in_sync', detail: null };
  });

  const strays = input.remote.filter((row) => !known.has(row.sid));
  const open = strays.filter((row) => row.status !== 'closed');
  const unmanaged = strays.map((row): UnmanagedRemote => {
    const owner = input.standings.find(
      (standing) => !standing.externalAccountId && input.expectedName(standing.organizationId) === row.friendlyName,
    );
    const alone = open.filter((other) => other.friendlyName === row.friendlyName).length === 1;
    return {
      ...row,
      belongsTo:
        owner && alone && row.status !== 'closed'
          ? { organizationId: owner.organizationId, organizationName: owner.organizationName }
          : null,
    };
  });
  return { findings, unmanaged };
}

/** What GOLD has recorded of one subaccount, in any organization. */
export type RecordedSubaccount = {
  externalId: string;
  organizationId: string;
  status: 'pending' | 'active' | 'failed' | 'disabled';
};

/**
 * One subaccount the carrier reports beneath an account, and what it is to GOLD:
 *
 * - `bound`: recorded, not disabled, for one organization (`carrierStatus` may still say suspended
 *   or closed, which is a finding of its own);
 * - `orphaned`: unrecorded, open, and the only one named for an organization that records none;
 * - `duplicate`: unrecorded, open, named for an organization that already records one or has
 *   several such candidates;
 * - `unbound`: unrecorded and open, named for no organization (or recorded but disabled here);
 * - `closed`: unrecorded and closed at the carrier, which is history and blocks nothing.
 */
export type SubaccountKind = 'bound' | 'orphaned' | 'duplicate' | 'unbound' | 'closed';

export type InventoryRow = {
  sid: string;
  friendlyName: string | null;
  carrierStatus: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  kind: SubaccountKind;
  /** The organization it is recorded for, or (orphaned, duplicate) named for. */
  organization: { id: string; name: string } | null;
  /** Recorded for an organization but disabled there by an operator. */
  disabledHere: boolean;
};

export type DuplicateGroup = {
  organization: { id: string; name: string };
  /** The subaccount the organization already records, when it does. */
  boundSid: string | null;
  candidates: string[];
};

export type SubaccountInventory = { rows: InventoryRow[]; duplicates: DuplicateGroup[] };

/**
 * Every subaccount beneath one account, classified. Pure: it reads and writes nothing, so every
 * case an operator meets is a plain test. Acting on a row is never this function's job.
 */
export function classifySubaccounts(input: {
  remote: RemoteSubaccount[];
  recorded: RecordedSubaccount[];
  organizations: { id: string; name: string }[];
  expectedName: (organizationId: string) => string;
}): SubaccountInventory {
  const recordBySid = new Map(input.recorded.map((row) => [row.externalId, row]));
  const nameOf = new Map(input.organizations.map((org) => [org.id, org.name]));
  const orgByExpectedName = new Map(input.organizations.map((org) => [input.expectedName(org.id), org]));
  const liveFor = new Map<string, string>();
  for (const row of input.recorded) if (row.status !== 'disabled') liveFor.set(row.organizationId, row.externalId);

  const isOpen = (row: RemoteSubaccount) => row.status !== 'closed';
  // Candidates for an organization: open, carrying its name, and recorded nowhere.
  const candidatesByOrg = new Map<string, string[]>();
  for (const row of input.remote) {
    const owner = row.friendlyName ? orgByExpectedName.get(row.friendlyName) : undefined;
    if (owner && isOpen(row) && !recordBySid.has(row.sid)) {
      candidatesByOrg.set(owner.id, [...(candidatesByOrg.get(owner.id) ?? []), row.sid]);
    }
  }

  const rows = input.remote.map((row): InventoryRow => {
    const base = {
      sid: row.sid,
      friendlyName: row.friendlyName,
      carrierStatus: row.status,
      createdAt: row.createdAt ?? null,
      updatedAt: row.updatedAt ?? null,
    };
    const record = recordBySid.get(row.sid);
    if (record && record.status !== 'disabled') {
      return { ...base, kind: 'bound', organization: { id: record.organizationId, name: nameOf.get(record.organizationId) ?? 'Unknown organization' }, disabledHere: false };
    }
    const disabledHere = Boolean(record);
    if (!isOpen(row)) return { ...base, kind: 'closed', organization: null, disabledHere };
    if (disabledHere) {
      return { ...base, kind: 'unbound', organization: { id: record!.organizationId, name: nameOf.get(record!.organizationId) ?? 'Unknown organization' }, disabledHere };
    }
    const owner = row.friendlyName ? orgByExpectedName.get(row.friendlyName) : undefined;
    if (!owner) return { ...base, kind: 'unbound', organization: null, disabledHere: false };
    const candidates = candidatesByOrg.get(owner.id) ?? [];
    const kind: SubaccountKind = liveFor.has(owner.id) || candidates.length > 1 ? 'duplicate' : 'orphaned';
    return { ...base, kind, organization: { id: owner.id, name: owner.name }, disabledHere: false };
  });

  const duplicates: DuplicateGroup[] = [];
  for (const [organizationId, candidates] of candidatesByOrg) {
    const boundSid = liveFor.get(organizationId) ?? null;
    if (candidates.length > 1 || (boundSid && candidates.length > 0)) {
      duplicates.push({ organization: { id: organizationId, name: nameOf.get(organizationId) ?? 'Unknown organization' }, boundSid, candidates });
    }
  }
  duplicates.sort((a, b) => a.organization.name.localeCompare(b.organization.name));
  return { rows, duplicates };
}
