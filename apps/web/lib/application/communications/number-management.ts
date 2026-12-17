import type { Db } from '@/lib/db/types';
import { currentMembershipId } from '@/lib/domain/reception/inbox';
import { listPhoneNumberAssignments, listPhoneNumbers, resolveOutboundNumber, type PhoneNumber } from '@/lib/domain/reception/numbers';
import { listRoutes } from '@/lib/domain/reception/routing';
import { listMembers } from '@/lib/domain/tenancy/members';

/** Everything one number's configuration sections show, read once for the whole inventory. */
export type NumberManagement = {
  organizationId: string;
  number: PhoneNumber;
  assignments: { id: string; name: string; isDefault: boolean }[];
  assignable: { id: string; displayName: string }[];
  routes: { id: string; name: string }[];
  mayManage: boolean;
  roleName: string;
  iAmAssigned: boolean;
  iDialFromIt: boolean;
};

/**
 * The Numbers surface's reads, composed: the inventory, who is assigned to each number, who could
 * be, which routes answer it, and which number the viewer dials from. One loader for the list's
 * drawers and the number's own page, so the two never show a number differently.
 */
export async function loadNumberManagement(
  db: Db,
  input: { organizationId: string; capabilities: readonly string[]; roleName: string },
): Promise<NumberManagement[]> {
  const { organizationId } = input;
  const mayManage = input.capabilities.includes('organization.manage');
  const mayCall = input.capabilities.includes('call.place');
  const [numbers, assignments, members, mine, usual, routes] = await Promise.all([
    listPhoneNumbers(db, { organizationId }),
    listPhoneNumberAssignments(db, { organizationId }),
    listMembers(db, { organizationId }),
    currentMembershipId(db, { organizationId }),
    mayCall ? resolveOutboundNumber(db, { organizationId }) : Promise.resolve(null),
    listRoutes(db, { organizationId }),
  ]);
  const memberName = new Map(members.map((member) => [member.id, member.displayName]));
  const assignable = members
    .filter((member) => member.role.capabilities.includes('call.place'))
    .map((member) => ({ id: member.id, displayName: member.displayName }));

  return numbers.map((number) => {
    const own = assignments.filter((assignment) => assignment.phoneNumberId === number.id);
    return {
      organizationId,
      number,
      assignments: own.map((assignment) => ({
        id: assignment.id,
        name: assignment.memberId ? (memberName.get(assignment.memberId) ?? 'A member') : 'A resource',
        isDefault: assignment.isDefault,
      })),
      assignable,
      routes: routes.filter((route) => route.numberId === number.id && route.enabled).map((route) => ({ id: route.id, name: route.name })),
      mayManage,
      roleName: input.roleName,
      iAmAssigned: own.some((assignment) => assignment.memberId === mine),
      iDialFromIt: usual?.phoneNumberId === number.id,
    };
  });
}
