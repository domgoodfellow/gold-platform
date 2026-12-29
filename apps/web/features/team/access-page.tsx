import { Hint } from '@/components/controls/inputs';
import { Plus } from 'lucide-react';
import { ButtonLink } from '@/components/controls/button';
import { ViewNav } from '@/components/navigation/view-nav';
import { SettingsPageFrame, SettingsPageHeader } from '@/features/settings/settings-page-frame';
import { listInvitationDeliveryStatus, listPendingInvitations } from '@/lib/domain/tenancy/invitations';
import { requireActor } from '@/lib/domain/tenancy/actor';
import { listMemberships, memberDependencies, type MemberDependencies } from '@/lib/domain/tenancy/members';
import { listRoles } from '@/lib/domain/tenancy/roles';
import { requireOrganization } from '@/lib/route/organization';
import { AddMemberDialogProvider, AddMemberTrigger } from '@/features/team/add-member-dialog';
import { InvitationsTable } from '@/features/team/invitations-table';
import { MembersTable } from '@/features/team/members-table';
import { RolesTable } from '@/features/team/roles-table';
import { teamViewHref, type TeamView } from '@/features/team/team-views';

export const dynamic = 'force-dynamic';

/**
 * Access: who works here and what each role may do. Members and Roles & permissions are Settings
 * destinations; Invitations is Members' second view, at its own address. All share this page's data
 * loading. Adding and inviting are a focused dialog; a role is created and edited on its own page.
 */
type OrganizationAccess = Awaited<ReturnType<typeof requireOrganization>>;

export async function AccessPage({
  organizationId,
  view,
  context,
  roleDeleted = false,
}: {
  organizationId: string;
  view: Exclude<TeamView, 'history'>;
  context: OrganizationAccess;
  roleDeleted?: boolean;
}) {
  const { db, organization } = context;
  const mayManage = organization.capabilities.includes('role.manage');

  const [roles, members, invitations, deliveryStatus, actor] = await Promise.all([
    listRoles(db, { organizationId }),
    listMemberships(db, { organizationId }),
    listPendingInvitations(db, { organizationId }),
    listInvitationDeliveryStatus(db, { organizationId }),
    requireActor(db),
  ]);

  // What still names each current member, for the suspend and remove confirmations.
  const dependencies = new Map<string, MemberDependencies>(
    view === 'members' && mayManage
      ? await Promise.all(
          members
            .filter((member) => member.status !== 'removed' && member.userId !== actor.id)
            .map(async (member) => [member.id, await memberDependencies(db, { membershipId: member.id })] as const),
        )
      : [],
  );

  // A manager can only put people on a role whose permissions they hold; the database refuses the rest.
  const held = new Set<string>(organization.capabilities);
  const assignable = roles.filter((role) => role.capabilities.every((capability) => held.has(capability)));

  return (
    <SettingsPageFrame width="fluid">
      <AddMemberDialogProvider organizationId={organizationId} roles={assignable}>
      <SettingsPageHeader
        title={view === 'members' ? 'Members' : view === 'invitations' ? 'Invitations' : 'Roles & permissions'}
        actions={
          mayManage ? (
            view === 'roles' ? <ButtonLink tone="primary" href={`${teamViewHref(organizationId, 'roles')}/new`}><Plus aria-hidden className="size-4" /> New role</ButtonLink> : <AddMemberTrigger />
          ) : null
        }
      />
      {view === 'roles' ? null : <ViewNav label="Members" current={view} views={[
        { key: 'members', label: 'Members', href: teamViewHref(organizationId, 'members') },
        { key: 'invitations', label: invitations.length ? `Invitations (${invitations.length})` : 'Invitations', href: teamViewHref(organizationId, 'invitations') },
      ]} />}
      {view === 'members' ? (
        <div>
          {!mayManage ? (
            <Hint className="mb-3">Your role, {organization.role}, cannot add people here.</Hint>
          ) : null}
          <MembersTable
            organizationId={organizationId}
            members={members}
            roles={roles}
            assignableRoleIds={new Set(assignable.map((role) => role.id))}
            mayManage={mayManage}
            currentUserId={actor.id}
            dependencies={dependencies}
          />
        </div>
      ) : null}

      {view === 'invitations' ? (
        <div>
          {!mayManage ? (
            <Hint className="mb-3">Your role, {organization.role}, cannot invite people here.</Hint>
          ) : null}
          <InvitationsTable
            organizationId={organizationId}
            invitations={invitations}
            deliveryStatus={deliveryStatus}
            mayManage={mayManage}
            assignableRoleIds={new Set(assignable.map((role) => role.id))}
          />
        </div>
      ) : null}

      {view === 'roles' ? (
        <div>
          {!mayManage ? (
            <Hint className="mb-3">Your role, {organization.role}, cannot manage roles here.</Hint>
          ) : null}
          <RolesTable
            deleted={roleDeleted}
            organizationId={organizationId}
            roles={roles}
            memberCounts={new Map(roles.map((role) => [role.id, members.filter((member) => member.role?.id === role.id).length]))}
            mayManage={mayManage}
          />
        </div>
      ) : null}
      </AddMemberDialogProvider>
    </SettingsPageFrame>
  );
}
