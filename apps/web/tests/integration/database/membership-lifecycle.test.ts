import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCustomer, listCustomers } from '@/lib/domain/customers/customers';
import { createOpportunity, updateOpportunity } from '@/lib/domain/opportunities/opportunities';
import { platformPermissions } from '@/lib/domain/platform/permissions';
import { beginProviderBinding, recordProviderResource } from '@/lib/domain/providers/bindings';
import { assignPhoneNumber } from '@/lib/domain/reception/numbers';
import { createTask } from '@/lib/domain/tasks/tasks';
import { listAccessChanges } from '@/lib/domain/tenancy/access-history';
import { inviteMember } from '@/lib/domain/tenancy/invitations';
import {
  addMember,
  changeMembershipStatus,
  listMembers,
  listMemberships,
  memberDependencies,
  memberDisplayNames,
} from '@/lib/domain/tenancy/members';
import { getOrganization, listMyOrganizations } from '@/lib/domain/tenancy/organizations';
import { assignRole, createRole, deleteRole } from '@/lib/domain/tenancy/roles';
import { asPlatformStaff, foundBusiness } from '@/tests/support/founding';

/**
 * A membership is suspended, restored and removed, and access follows it on the very next
 * request. Every person below keeps the signed-in client they had before their membership
 * changed: the token in it stays valid, and the database still refuses them, because every
 * access check reads the membership's state rather than the token.
 */

const SUPABASE_URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const ANON_KEY = process.env.SUPABASE_ANON_KEY ?? '';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
const CONNECTION = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

type Person = { db: SupabaseClient; userId: string; email: string };

async function person(label: string): Promise<Person> {
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const email = `${label}-${randomUUID().slice(0, 8)}@example.test`;
  const password = `pw-${randomUUID()}`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  const db = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const signIn = await db.auth.signInWithPassword({ email, password });
  if (signIn.error) throw signIn.error;
  return { db, userId: created.data.user.id, email };
}

async function roleId(db: SupabaseClient, organizationId: string, name: string): Promise<string> {
  const { data, error } = await db.from('roles').select('id').eq('organization_id', organizationId).eq('name', name).single();
  if (error) throw error;
  return data.id;
}

async function stateOf(membershipId: string) {
  const { rows } = await pg.query<{ status: string; role_id: string | null; status_changed_by: string | null }>(
    'select status, role_id::text, status_changed_by::text from public.memberships where id = $1',
    [membershipId],
  );
  return rows[0];
}

let pg: Client;
let owner: Person;
let worker: Person;
let partner: Person;
let limited: Person;
let stranger: Person;
let organizationId: string;
let otherOrganizationId: string;
let adminRoleId: string;
let workerRoleId: string;
let workerMembership: string;
let partnerMembership: string;
let limitedMembership: string;
let customerId: string;

beforeAll(async () => {
  if (!ANON_KEY || !SERVICE_ROLE_KEY) throw new Error('SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY must be set.');
  pg = new Client(CONNECTION);
  await pg.connect();
  [owner, worker, partner, limited, stranger] = await Promise.all([
    person('life-owner'), person('life-worker'), person('life-partner'), person('life-limited'), person('life-stranger'),
  ]);
  organizationId = await foundBusiness({ ownerEmail: owner.email, name: `Lifecycle ${randomUUID().slice(0, 6)}`, displayName: 'Owner', currency: 'CAD' });
  otherOrganizationId = await foundBusiness({ ownerEmail: stranger.email, name: `Elsewhere ${randomUUID().slice(0, 6)}`, displayName: 'Stranger', currency: 'CAD' });
  adminRoleId = await roleId(owner.db, organizationId, 'Admin');
  workerRoleId = await createRole(owner.db, { organizationId, name: 'Caller', capabilities: ['customer.read', 'customer.create', 'call.place'] });
  const limitedRoleId = await createRole(owner.db, { organizationId, name: 'People only', capabilities: ['role.manage', 'customer.read'] });
  workerMembership = await addMember(owner.db, { organizationId, email: worker.email, displayName: 'Worker', roleId: workerRoleId });
  partnerMembership = await addMember(owner.db, { organizationId, email: partner.email, displayName: 'Partner', roleId: adminRoleId });
  limitedMembership = await addMember(owner.db, { organizationId, email: limited.email, displayName: 'Limited', roleId: limitedRoleId });
  customerId = await createCustomer(owner.db, { organizationId, name: 'Lifecycle customer' });
}, 120_000);

afterAll(async () => {
  await pg?.end();
});

describe('suspending a member', () => {
  it('takes their access away on the next request, through the token they already hold', async () => {
    expect(await getOrganization(worker.db, organizationId)).not.toBeNull();
    expect((await listCustomers(worker.db, { organizationId })).length).toBeGreaterThan(0);

    await expect(changeMembershipStatus(owner.db, { membershipId: workerMembership, status: 'suspended' })).resolves.toBe('suspended');

    expect(await getOrganization(worker.db, organizationId)).toBeNull();
    expect((await listMyOrganizations(worker.db)).map((organization) => organization.id)).not.toContain(organizationId);
    // RLS: the tables answer as if the business did not exist.
    expect(await listCustomers(worker.db, { organizationId })).toEqual([]);
    const roles = await worker.db.from('roles').select('id').eq('organization_id', organizationId);
    expect(roles.data).toEqual([]);
    // Commands: refused at the database, not only hidden.
    await expect(createCustomer(worker.db, { organizationId, name: 'Should not exist' })).rejects.toBeTruthy();
  });

  it('keeps their role, records who did it, and drops them from every operational list', async () => {
    expect(await stateOf(workerMembership)).toMatchObject({ status: 'suspended', role_id: workerRoleId, status_changed_by: owner.userId });
    expect((await listMembers(owner.db, { organizationId })).map((member) => member.id)).not.toContain(workerMembership);
    const all = await listMemberships(owner.db, { organizationId });
    expect(all.find((member) => member.id === workerMembership)).toMatchObject({ status: 'suspended', role: { id: workerRoleId } });
  });

  it('is undone by restoring, on the same role', async () => {
    await expect(changeMembershipStatus(owner.db, { membershipId: workerMembership, status: 'active' })).resolves.toBe('active');
    const organization = await getOrganization(worker.db, organizationId);
    expect(organization?.role).toBe('Caller');
    expect((await listCustomers(worker.db, { organizationId })).length).toBeGreaterThan(0);
  });

  it('asked twice, finds the work done', async () => {
    await changeMembershipStatus(owner.db, { membershipId: workerMembership, status: 'suspended' });
    await expect(changeMembershipStatus(owner.db, { membershipId: workerMembership, status: 'suspended' })).resolves.toBe('suspended');
    const { rows } = await pg.query(
      `select count(*)::int as n from public.events where entity_id = $1 and action = 'membership.suspended'`,
      [workerMembership],
    );
    expect(rows[0].n).toBe(2);
    await changeMembershipStatus(owner.db, { membershipId: workerMembership, status: 'active' });
  });
});

describe('who may change a membership', () => {
  it('refuses another business, a non-manager, and the caller themselves', async () => {
    await expect(changeMembershipStatus(stranger.db, { membershipId: workerMembership, status: 'suspended' })).rejects.toMatchObject({ code: 'members.forbidden' });
    await expect(memberDependencies(stranger.db, { membershipId: workerMembership })).rejects.toMatchObject({ code: 'members.forbidden' });
    await expect(changeMembershipStatus(worker.db, { membershipId: partnerMembership, status: 'suspended' })).rejects.toMatchObject({ code: 'members.forbidden' });
    const self = await pg.query('select id from public.memberships where organization_id = $1 and user_id = $2', [organizationId, owner.userId]);
    await expect(changeMembershipStatus(owner.db, { membershipId: self.rows[0].id, status: 'suspended' })).rejects.toMatchObject({ code: 'members.self' });
    expect((await stateOf(workerMembership)).status).toBe('active');
  });

  it('refuses a manager acting on someone whose role holds more than theirs', async () => {
    await expect(changeMembershipStatus(limited.db, { membershipId: partnerMembership, status: 'suspended' })).rejects.toMatchObject({ code: 'roles.grant_beyond_own' });
    expect((await stateOf(partnerMembership)).status).toBe('active');
  });

  it('has no direct write: status is not a column a member may update', async () => {
    const { error } = await owner.db.from('memberships').update({ status: 'suspended' }).eq('id', workerMembership);
    expect(error).not.toBeNull();
    expect((await stateOf(workerMembership)).status).toBe('active');
  });
});

describe('someone can always manage roles', () => {
  it('counts only active managers, and refuses two managers locking each other out at once', async () => {
    const a = await person('life-a');
    const b = await person('life-b');
    const org = await foundBusiness({ ownerEmail: a.email, name: `Two managers ${randomUUID().slice(0, 6)}`, displayName: 'A', currency: 'CAD' });
    const admin = await roleId(a.db, org, 'Admin');
    const viewer = await createRole(a.db, { organizationId: org, name: 'Viewer', capabilities: ['customer.read'] });
    const bMembership = await addMember(a.db, { organizationId: org, email: b.email, displayName: 'B', roleId: admin });
    const aMembership = (await pg.query('select id from public.memberships where organization_id = $1 and user_id = $2', [org, a.userId])).rows[0].id as string;

    const results = await Promise.allSettled([
      changeMembershipStatus(a.db, { membershipId: bMembership, status: 'suspended' }),
      changeMembershipStatus(b.db, { membershipId: aMembership, status: 'suspended' }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    // Refused either by the invariant (both started while the other could still manage roles) or
    // because the first finished before the second began, leaving its caller no longer a manager.
    const refused = results.find((result) => result.status === 'rejected') as PromiseRejectedResult;
    expect(['roles.last_manager', 'members.forbidden']).toContain(refused.reason.code);

    const { rows } = await pg.query<{ n: number }>(
      `select count(*)::int as n from public.memberships m join public.roles r on r.id = m.role_id
        where m.organization_id = $1 and m.status = 'active' and 'role.manage' = any (r.capabilities)`,
      [org],
    );
    expect(rows[0].n).toBe(1);

    // The suspended manager still holds Admin, and still does not count.
    const [survivor, survivorMembership] = results[0].status === 'fulfilled' ? [a, aMembership] : [b, bMembership];
    await expect(assignRole(survivor.db, { membershipId: survivorMembership, roleId: viewer })).rejects.toMatchObject({ code: 'roles.last_manager' });
  });
});

describe('removing a member', () => {
  let opportunityId: string;

  it('lists what still names them before they go', async () => {
    opportunityId = await createOpportunity(owner.db, { organizationId, customerId, title: 'Kept after removal', ownerMembershipId: workerMembership });
    await createTask(owner.db, { organizationId, customerId, kind: 'call', title: 'Ring back', dueAt: new Date(Date.now() + 86_400_000).toISOString(), ownerMembershipId: workerMembership });
    expect(await memberDependencies(owner.db, { membershipId: workerMembership })).toMatchObject({ opportunities: 1, tasks: 1 });
  });

  it('ends access, clears the role and keeps the row, its id and its name on history', async () => {
    await changeMembershipStatus(owner.db, { membershipId: workerMembership, status: 'removed' });
    expect(await stateOf(workerMembership)).toMatchObject({ status: 'removed', role_id: null });
    expect(await getOrganization(worker.db, organizationId)).toBeNull();

    const names = await memberDisplayNames(owner.db, organizationId);
    expect(names.get(workerMembership)).toBe('Worker');
    const { data } = await owner.db
      .from('opportunities')
      .select('owner_membership_id, owner:memberships!opportunities_owner_same_org(display_name)')
      .eq('id', opportunityId)
      .single();
    expect(data).toMatchObject({ owner_membership_id: workerMembership, owner: { display_name: 'Worker' } });
    const history = await listAccessChanges(owner.db, { organizationId });
    expect(history.map((change) => change.summary)).toContain('Removed Worker');
  });

  it('keeps existing records editable but refuses giving them new work', async () => {
    await expect(updateOpportunity(owner.db, { organizationId, opportunityId, title: 'Renamed', ownerMembershipId: workerMembership })).resolves.toBeUndefined();
    await expect(createOpportunity(owner.db, { organizationId, customerId, title: 'New work', ownerMembershipId: workerMembership })).rejects.toBeTruthy();
  });

  it('is not restored: they are added again, as the same membership', async () => {
    await expect(changeMembershipStatus(owner.db, { membershipId: workerMembership, status: 'active' })).rejects.toMatchObject({ code: 'members.removed' });
    const readmitted = await addMember(owner.db, { organizationId, email: worker.email, displayName: 'Worker again', roleId: workerRoleId });
    expect(readmitted).toBe(workerMembership);
    const { rows } = await pg.query('select count(*)::int as n from public.memberships where organization_id = $1 and user_id = $2', [organizationId, worker.userId]);
    expect(rows[0].n).toBe(1);
    expect((await getOrganization(worker.db, organizationId))?.role).toBe('Caller');
  });

  it('may be invited back, and accepting returns the same membership', async () => {
    await changeMembershipStatus(owner.db, { membershipId: workerMembership, status: 'removed' });
    const token = await inviteMember(owner.db, { organizationId, email: worker.email, roleId: workerRoleId });
    const { error } = await worker.db.rpc('accept_invitation', { p_token: token, p_display_name: 'Worker invited back' });
    expect(error).toBeNull();
    expect(await stateOf(workerMembership)).toMatchObject({ status: 'active', role_id: workerRoleId });
  });

  it('refuses adding or inviting someone suspended: they are restored instead', async () => {
    await changeMembershipStatus(owner.db, { membershipId: workerMembership, status: 'suspended' });
    await expect(addMember(owner.db, { organizationId, email: worker.email, roleId: workerRoleId })).rejects.toMatchObject({ code: 'members.suspended' });
    await expect(inviteMember(owner.db, { organizationId, email: worker.email, roleId: workerRoleId })).rejects.toBeTruthy();
    await changeMembershipStatus(owner.db, { membershipId: workerMembership, status: 'active' });
  });
});

describe('roles and removed members', () => {
  it('a suspended holder still keeps a role from being deleted; a removed one does not', async () => {
    const temp = await person('life-temp');
    const tempRole = await createRole(owner.db, { organizationId, name: `Temporary ${randomUUID().slice(0, 4)}`, capabilities: ['customer.read'] });
    const tempMembership = await addMember(owner.db, { organizationId, email: temp.email, displayName: 'Temp', roleId: tempRole });
    await changeMembershipStatus(owner.db, { membershipId: tempMembership, status: 'suspended' });
    await expect(deleteRole(owner.db, { roleId: tempRole })).rejects.toBeTruthy();
    await changeMembershipStatus(owner.db, { membershipId: tempMembership, status: 'removed' });
    await expect(deleteRole(owner.db, { roleId: tempRole })).resolves.toBeUndefined();
    expect(await stateOf(tempMembership)).toMatchObject({ status: 'removed', role_id: null });
  });

  it('a removed member has no role to assign', async () => {
    const temp = await person('life-gone');
    const membership = await addMember(owner.db, { organizationId, email: temp.email, displayName: 'Gone', roleId: workerRoleId });
    await changeMembershipStatus(owner.db, { membershipId: membership, status: 'removed' });
    await expect(assignRole(owner.db, { membershipId: membership, roleId: workerRoleId })).rejects.toBeTruthy();
    expect(await stateOf(membership)).toMatchObject({ status: 'removed', role_id: null });
  });
});

describe('numbers follow membership', () => {
  let staff: SupabaseClient;
  let numberId: string;

  beforeAll(async () => {
    staff = await asPlatformStaff();
    await beginProviderBinding(staff, { organizationId, providerKey: 'twilio' });
    const resourceId = await recordProviderResource(staff, {
      organizationId,
      providerKey: 'twilio',
      resourceType: 'twilio_phone_number',
      externalId: `PN${randomUUID().replace(/-/g, '').slice(0, 32)}`,
    });
    const { data, error } = await staff.rpc('sync_phone_number', {
      p_organization_id: organizationId,
      p_provider_resource_id: resourceId,
      p_e164: `+1416555${Math.floor(1000 + Math.random() * 8999)}`,
    });
    if (error) throw error;
    numberId = data as string;
  });

  it('assigns only to an active member who may place calls', async () => {
    await expect(assignPhoneNumber(owner.db, { organizationId, phoneNumberId: numberId, memberId: limitedMembership })).rejects.toMatchObject({ code: 'numbers.member_not_eligible' });
    await assignPhoneNumber(owner.db, { organizationId, phoneNumberId: numberId, memberId: workerMembership, isDefault: true });
    expect(await memberDependencies(owner.db, { membershipId: workerMembership })).toMatchObject({ phoneNumbers: 1 });
  });

  it('releases a suspended member’s assignment, keeps it as history, and keeps the number', async () => {
    await changeMembershipStatus(owner.db, { membershipId: workerMembership, status: 'suspended' });
    const assignments = await pg.query<{ released_at: Date | null; is_default: boolean }>(
      'select released_at, is_default from public.phone_number_assignments where phone_number_id = $1 and member_id = $2',
      [numberId, workerMembership],
    );
    expect(assignments.rows).toHaveLength(1);
    expect(assignments.rows[0].released_at).not.toBeNull();
    expect(assignments.rows[0].is_default).toBe(false);
    const number = await pg.query<{ lifecycle: string }>('select lifecycle from public.phone_numbers where id = $1', [numberId]);
    expect(number.rows[0].lifecycle).toBe('active');
    const event = await pg.query<{ payload: Record<string, unknown> }>(
      `select payload from public.events where entity_id = $1 and action = 'phone_number.released' order by occurred_at desc limit 1`,
      [numberId],
    );
    expect(event.rows[0].payload).toMatchObject({ reason: 'membership_suspended' });
  });

  it('refuses assigning a number to a suspended member', async () => {
    await expect(assignPhoneNumber(owner.db, { organizationId, phoneNumberId: numberId, memberId: workerMembership })).rejects.toMatchObject({ code: 'numbers.member_not_eligible' });
    await changeMembershipStatus(owner.db, { membershipId: workerMembership, status: 'active' });
  });
});

describe('website conversations follow membership', () => {
  async function thread(claimedBy: string): Promise<string> {
    const { rows } = await pg.query<{ id: string }>(
      `insert into public.communication_threads (organization_id, channel, state, claimed_by) values ($1, 'web', 'claimed', $2) returning id`,
      [organizationId, claimedBy],
    );
    return rows[0].id;
  }
  async function threadState(id: string) {
    const { rows } = await pg.query<{ state: string; claimed_by: string | null }>('select state, claimed_by::text from public.communication_threads where id = $1', [id]);
    return rows[0];
  }

  it('hands a departing member’s claims back to the queue, leaves everyone else’s, and lets another member claim them', async () => {
    const theirs = await thread(worker.userId);
    const ownersOwn = await thread(owner.userId);
    expect(await memberDependencies(owner.db, { membershipId: workerMembership })).toMatchObject({ websiteConversations: 1 });

    await changeMembershipStatus(owner.db, { membershipId: workerMembership, status: 'suspended' });
    try {
      expect(await threadState(theirs)).toEqual({ state: 'handoff_requested', claimed_by: null });
      expect(await threadState(ownersOwn)).toEqual({ state: 'claimed', claimed_by: owner.userId });
      expect(await memberDependencies(owner.db, { membershipId: workerMembership })).toMatchObject({ websiteConversations: 0 });
      const event = await pg.query<{ payload: Record<string, unknown> }>(
        `select payload from public.events where entity_id = $1 and action = 'membership.suspended' order by occurred_at desc limit 1`,
        [workerMembership],
      );
      expect(event.rows[0].payload).toMatchObject({ handed_back_website_conversations: 1 });

      const { error } = await partner.db.rpc('handle_website_conversation', { p_organization_id: organizationId, p_thread_id: theirs, p_action: 'claim' });
      expect(error).toBeNull();
      expect(await threadState(theirs)).toEqual({ state: 'claimed', claimed_by: partner.userId });
    } finally {
      await changeMembershipStatus(owner.db, { membershipId: workerMembership, status: 'active' });
    }
    // Restoring the member does not take the conversation back from whoever picked it up.
    expect(await threadState(theirs)).toEqual({ state: 'claimed', claimed_by: partner.userId });
  });
});

describe('platform authority is a separate question', () => {
  it('suspending a staff member’s membership leaves their platform permissions alone', async () => {
    await pg.query(`insert into public.platform_staff (user_id, name, capabilities) values ($1, 'Lifecycle staff', array['platform.organizations'])`, [worker.userId]);
    try {
      await changeMembershipStatus(owner.db, { membershipId: workerMembership, status: 'suspended' });
      expect(await platformPermissions(worker.db)).toEqual(new Set(['platform.organizations']));
      expect(await getOrganization(worker.db, organizationId)).toBeNull();
      // Platform staff may read memberships, their own suspended one included; it still opens nothing.
      expect((await listMyOrganizations(worker.db)).map((organization) => organization.id)).not.toContain(organizationId);
    } finally {
      await pg.query('delete from public.platform_staff where user_id = $1', [worker.userId]);
      await changeMembershipStatus(owner.db, { membershipId: workerMembership, status: 'active' });
    }
  });

  it('another business is unaffected', async () => {
    expect(await getOrganization(stranger.db, otherOrganizationId)).not.toBeNull();
  });
});
