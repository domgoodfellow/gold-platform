import type { Db } from '@/lib/db/types';
import { DomainError, fromDatabaseError } from '@/lib/domain/errors';
import { requireActor } from './actor';
import { isCapability, type Capability } from './capabilities';

export type Member = {
  id: string;
  userId: string;
  /** What this organization calls this person. Per-tenant, never a global profile. */
  displayName: string;
  role: { id: string; name: string; capabilities: Capability[] };
  createdAt: string;
};

export const MEMBERSHIP_STATUSES = ['active', 'suspended', 'removed'] as const;
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];

/**
 * A membership in any state, for Access and for putting names on history. A removed membership
 * holds no role, so `role` is null for it; a suspended one keeps the role it will be restored to.
 */
export type Membership = Omit<Member, 'role'> & {
  role: Member['role'] | null;
  status: MembershipStatus;
  statusChangedAt: string | null;
};

/** What still names a member: counts the person removing them can act on first. */
export type MemberDependencies = {
  phoneNumbers: number;
  callRoutes: number;
  conversations: number;
  /** Website conversations they have claimed; handed back to the queue when they stop being active. */
  websiteConversations: number;
  supportCases: number;
  tasks: number;
  opportunities: number;
  campaigns: number;
  resources: number;
};

const DISPLAY_NAME_MAX = 120;

// One string literal — supabase-js parses the select at the type level. Hinted with the
// constraint name because the reference to roles is composite.
const MEMBER_SELECT =
  'id, user_id, display_name, created_at, status, status_changed_at, role:roles!memberships_role_same_org (id, name, capabilities)';

function one<T>(value: T | T[] | null): T | undefined {
  if (value === null) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Every membership of the organization in any state, with resolved public names. Access lists
 * them all; history reads them to name people who have since left.
 */
export async function listMemberships(
  db: Db,
  input: { organizationId: string },
): Promise<Membership[]> {
  const { data, error } = await db
    .from('memberships')
    .select(MEMBER_SELECT)
    .eq('organization_id', input.organizationId)
    .order('created_at', { ascending: true });

  if (error) {
    throw fromDatabaseError(error, 'members.list_failed');
  }

  const names = await memberDisplayNames(db, input.organizationId);
  return (data ?? []).map((row) => {
    const role = one(row.role);
    return {
      id: row.id,
      userId: row.user_id,
      displayName: names.get(row.id) ?? row.display_name ?? 'Member',
      role: role ? { id: role.id, name: role.name, capabilities: role.capabilities.filter(isCapability) } : null,
      status: (MEMBERSHIP_STATUSES as readonly string[]).includes(row.status) ? (row.status as MembershipStatus) : 'removed',
      statusChangedAt: row.status_changed_at,
      createdAt: row.created_at,
    };
  });
}

/**
 * The organization's active members: the people work can be given to and who can act here. Every
 * picker, owner list and assignment target reads this. Suspended and removed members are left
 * out; their names on existing records come from those records.
 */
export async function listMembers(
  db: Db,
  input: { organizationId: string },
): Promise<Member[]> {
  return (await listMemberships(db, input)).flatMap((membership) =>
    membership.status === 'active' && membership.role ? [{ ...membership, role: membership.role }] : [],
  );
}

/**
 * Add someone who already has an account to this organization.
 *
 * Deliberately not an invitation system. The no-mirrored-profile rule: adding a person is a `memberships` row against
 * an existing `auth.users` id, and emailing a stranger to create an account is a different
 * feature with different questions. Someone without an account signs up first.
 *
 * Whether the caller may is decided inside `add_member_by_email`, not here — the function is
 * SECURITY DEFINER because `auth.users` is unreadable under the caller's own rights, so it
 * re-asserts `role.manage` itself rather than relying on RLS that it has bypassed.
 */
export async function addMember(
  db: Db,
  input: {
    organizationId: string;
    email: string;
    displayName?: string;
    roleId: string;
  },
): Promise<string> {
  await requireActor(db);

  const email = input.email.trim().toLowerCase();
  if (email.length === 0) {
    throw new DomainError('An email address is required.', 'members.email_required');
  }
  if (!email.includes('@')) {
    throw new DomainError('That email address is not valid.', 'members.email_invalid');
  }

  const displayName = (input.displayName ?? '').trim();
  if (displayName.length > DISPLAY_NAME_MAX) {
    throw new DomainError(
      `That name is longer than ${DISPLAY_NAME_MAX} characters.`,
      'members.name_too_long',
    );
  }

  if (!input.roleId) {
    throw new DomainError('A role is required.', 'members.role_required');
  }

  const { data, error } = await db.rpc('add_member_by_email', {
    p_organization_id: input.organizationId,
    p_email: email,
    p_display_name: displayName,
    p_role_id: input.roleId,
  });

  if (error) {
    if (error.code === 'P0002') {
      throw new DomainError(
        'Nobody with that address has an account yet. Ask them to sign up first.',
        'members.no_account',
      );
    }
    if (error.code === '23505' && error.details === 'suspended') {
      throw new DomainError('They are suspended here. Restore them instead.', 'members.suspended');
    }
    if (error.code === '23505') {
      throw new DomainError('They are already a member here.', 'members.already_member');
    }
    // A composite foreign key refusing a role that belongs to another organization. From
    // this caller's position that role does not exist.
    if (error.code === '23503') {
      throw new DomainError('No such role here.', 'members.role_not_found');
    }
    if (error.code === '42501' && error.details === 'grant_beyond_own') {
      throw new DomainError('You can only give permissions you have yourself.', 'roles.grant_beyond_own');
    }
    if (error.code === '42501') {
      throw new DomainError('You cannot manage people here.', 'members.forbidden');
    }
    throw fromDatabaseError(error, 'members.add_failed');
  }

  return data;
}

/** A colleague sees only the resolved public name, not another account's private profile. */
export async function memberDisplayNames(db: Db, organizationId: string): Promise<Map<string, string>> {
  const { data, error } = await db.rpc('member_display_names', { p_organization_id: organizationId });
  if (error) throw new DomainError('Unable to load member names.', 'members.names_failed');
  return new Map((data ?? []).map((row) => [row.membership_id, row.display_name]));
}

const STATUS_COMMANDS = {
  suspended: 'suspend_membership',
  active: 'restore_membership',
  removed: 'remove_membership',
} as const;

/**
 * Suspend, restore or remove a member. Whether the caller may, whether it would leave nobody able
 * to manage roles, and what happens to the member's phone numbers are all decided inside the
 * database command; this turns its refusals into sentences.
 */
export async function changeMembershipStatus(
  db: Db,
  input: { membershipId: string; status: MembershipStatus },
): Promise<MembershipStatus> {
  await requireActor(db);

  const { data, error } = await db.rpc(STATUS_COMMANDS[input.status], { p_membership_id: input.membershipId });

  if (error) {
    if (error.code === '23514') {
      throw new DomainError('That would leave nobody able to manage roles here.', 'roles.last_manager');
    }
    if (error.code === '42501' && error.details === 'self') {
      throw new DomainError('Someone else has to change your own access.', 'members.self');
    }
    if (error.code === '42501' && error.details === 'grant_beyond_own') {
      throw new DomainError('Their role has permissions you do not have.', 'roles.grant_beyond_own');
    }
    if (error.code === '42501') {
      throw new DomainError('You cannot manage people here.', 'members.forbidden');
    }
    if (error.code === '55000') {
      throw new DomainError('A removed member is added again, not restored.', 'members.removed');
    }
    throw fromDatabaseError(error, 'members.status_failed');
  }

  return data as MembershipStatus;
}

/** Counts of open work and configuration that still name this member. Role managers only. */
export async function memberDependencies(db: Db, input: { membershipId: string }): Promise<MemberDependencies> {
  const { data, error } = await db.rpc('membership_dependencies', { p_membership_id: input.membershipId });
  if (error) {
    if (error.code === '42501') throw new DomainError('You cannot manage people here.', 'members.forbidden');
    throw fromDatabaseError(error, 'members.dependencies_failed');
  }
  const counts = (data && typeof data === 'object' && !Array.isArray(data) ? data : {}) as Record<string, unknown>;
  const n = (key: string) => (typeof counts[key] === 'number' ? (counts[key] as number) : 0);
  return {
    phoneNumbers: n('phone_numbers'),
    callRoutes: n('call_routes'),
    conversations: n('conversations'),
    websiteConversations: n('website_conversations'),
    supportCases: n('support_cases'),
    tasks: n('tasks'),
    opportunities: n('opportunities'),
    campaigns: n('campaigns'),
    resources: n('resources'),
  };
}
