import { Badge } from '@/components/display/data';
import { DataTable } from '@/components/display/table';
import type { MemberDependencies, Membership } from '@/lib/domain/tenancy/members';
import type { Role } from '@/lib/domain/tenancy/roles';
import { MemberStatusControl } from './member-status-control';
import { RoleAssignmentControl } from './role-assignment-control';

/**
 * Members as a compact collection — name, role and, when it is not active, the membership's
 * state. Current members come first; removed ones follow, with no role and no actions (they are
 * added again, as the same membership). Role assignment stays inline for a manager; suspend,
 * restore and remove are row actions behind a confirmation. The last-manager and grant
 * invariants stay in the database, not here.
 */
export function MembersTable({
  organizationId,
  members,
  roles,
  assignableRoleIds,
  mayManage,
  currentUserId,
  dependencies,
}: {
  organizationId: string;
  members: Membership[];
  roles: Role[];
  /** Roles the person managing may put somebody on: those whose permissions they hold themselves. */
  assignableRoleIds: ReadonlySet<string>;
  mayManage: boolean;
  currentUserId: string;
  dependencies: ReadonlyMap<string, MemberDependencies>;
}) {
  const rows = [
    ...members.filter((member) => member.status !== 'removed'),
    ...members.filter((member) => member.status === 'removed'),
  ];
  return (
    <DataTable
      rows={rows}
      rowKey={(member) => member.id}
      empty="Nobody here yet."
      columns={[
        { key: 'name', header: 'Name', emphasis: 'primary', cell: (member) => member.displayName },
        {
          key: 'role',
          header: 'Role',
          cell: (member) =>
            !member.role ? (
              <span className="text-muted">—</span>
            ) : mayManage ? (
              <RoleAssignmentControl
                organizationId={organizationId}
                membershipId={member.id}
                memberName={member.displayName}
                currentRoleId={member.role.id}
                roles={roles}
                assignableRoleIds={assignableRoleIds}
              />
            ) : (
              <Badge>{member.role.name}</Badge>
            ),
        },
        {
          key: 'status',
          header: 'Status',
          cell: (member) =>
            member.status === 'suspended' ? (
              <Badge>Suspended</Badge>
            ) : member.status === 'removed' ? (
              <span>Removed{member.statusChangedAt ? ` ${new Date(member.statusChangedAt).toLocaleDateString()}` : ''}</span>
            ) : null,
        },
      ]}
      actions={
        mayManage
          ? (member) =>
              member.userId === currentUserId || member.status === 'removed' ? null : member.role && !assignableRoleIds.has(member.role.id) ? (
                <span className="text-sm text-muted">Requires all permissions in their role.</span>
              ) : (
                <MemberStatusControl
                  organizationId={organizationId}
                  membershipId={member.id}
                  memberName={member.displayName}
                  roleName={member.role?.name ?? null}
                  status={member.status}
                  dependencies={dependencies.get(member.id) ?? null}
                />
              )
          : undefined
      }
    />
  );
}
