// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MembersTable } from '@/features/team/members-table';
import { dependencyLines } from '@/features/team/member-status-control';
import type { MemberDependencies, Membership } from '@/lib/domain/tenancy/members';
import type { Role } from '@/lib/domain/tenancy/roles';

const actions = vi.hoisted(() => ({ changeMemberStatusAction: vi.fn(), assignRoleAction: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('@/features/team/actions', () => actions);
vi.mock('sonner', () => ({ toast }));

beforeEach(() => { vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const caller: Role = { id: 'role-caller', name: 'Caller', capabilities: ['call.place'] } as Role;
const admin: Role = { id: 'role-admin', name: 'Admin', capabilities: ['role.manage', 'call.place'] } as Role;

function member(id: string, name: string, status: Membership['status'], role: Role | null, userId = `user-${id}`): Membership {
  return {
    id,
    userId,
    displayName: name,
    role: role ? { id: role.id, name: role.name, capabilities: role.capabilities } : null,
    status,
    statusChangedAt: status === 'active' ? null : '2026-12-01T12:00:00Z',
    createdAt: '2026-01-01T00:00:00Z',
  };
}

const none: MemberDependencies = { phoneNumbers: 0, callRoutes: 0, conversations: 0, websiteConversations: 0, supportCases: 0, tasks: 0, opportunities: 0, campaigns: 0, resources: 0 };

const members = [
  member('me', 'Me', 'active', admin, 'user-me'),
  member('sam', 'Sam', 'active', caller),
  member('kit', 'Kit', 'suspended', caller),
  member('lee', 'Lee', 'removed', null),
];

function table(overrides: Partial<Parameters<typeof MembersTable>[0]> = {}) {
  return render(
    <MembersTable
      organizationId="org"
      members={members}
      roles={[caller, admin]}
      assignableRoleIds={new Set([caller.id, admin.id])}
      mayManage
      currentUserId="user-me"
      dependencies={new Map([['sam', { ...none, tasks: 2, phoneNumbers: 1, websiteConversations: 2 }], ['kit', none]])}
      {...overrides}
    />,
  );
}

describe('Members shows the lifecycle', () => {
  it('lists current members first with suspended marked, then removed members with when, and no actions for them', () => {
    table();
    const rows = screen.getAllByRole('row').map((row) => row.textContent ?? '');
    const order = ['Me', 'Sam', 'Kit', 'Lee'].map((name) => rows.findIndex((text) => text.includes(name)));
    expect(order.every((index, n) => index >= 0 && (n === 0 || index > order[n - 1]))).toBe(true);
    expect(screen.getAllByText('Suspended').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/^Removed /).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /Lee/ })).toBeNull();
  });

  it('offers nothing on the manager’s own row, Suspend and Remove for an active member, Restore for a suspended one', () => {
    table();
    expect(screen.queryByRole('button', { name: 'Suspend Me' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Suspend Sam' }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Remove Sam' }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Restore Kit' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Suspend Kit' })).toBeNull();
  });

  it('offers no actions to someone who cannot manage people', () => {
    table({ mayManage: false });
    expect(screen.queryByRole('button', { name: /Suspend|Remove|Restore/ })).toBeNull();
  });

  it('says a role’s permissions are out of reach instead of offering the actions', () => {
    table({ assignableRoleIds: new Set([admin.id]) });
    expect(screen.queryByRole('button', { name: 'Suspend Sam' })).toBeNull();
    expect(screen.getAllByText('Requires all permissions in their role.').length).toBeGreaterThan(0);
  });
});

describe('suspending and removing are confirmed with what still names the person', () => {
  it('names open work and released numbers before suspending, and submits only on confirmation', async () => {
    actions.changeMemberStatusAction.mockResolvedValue({ error: null, status: 'suspended', savedAt: 1 });
    table();
    const user = userEvent.setup();
    await user.click(screen.getAllByRole('button', { name: 'Suspend Sam' })[0]);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('They lose access straight away and keep their role, Caller,');
    expect(dialog).toHaveTextContent('Still assigned to them: 2 open tasks.');
    expect(dialog).toHaveTextContent('1 phone number is released from them. The numbers stay with the business.');
    expect(dialog).toHaveTextContent('2 website conversations they claimed go back to Human requested.');
    expect(actions.changeMemberStatusAction).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Suspend member' }));
    await waitFor(() => expect(actions.changeMemberStatusAction).toHaveBeenCalled());
    const form = actions.changeMemberStatusAction.mock.calls[0][1] as FormData;
    expect(Object.fromEntries(form.entries())).toEqual({ organizationId: 'org', membershipId: 'sam', status: 'suspended' });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Member suspended'));
  });

  it('shows a refusal on the row', async () => {
    actions.changeMemberStatusAction.mockResolvedValue({ error: 'That would leave nobody able to manage roles here.', status: null, savedAt: null });
    table();
    const user = userEvent.setup();
    await user.click(screen.getAllByRole('button', { name: 'Remove Sam' })[0]);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Their name stays on past records');
    await user.click(within(dialog).getByRole('button', { name: 'Remove member' }));
    expect((await screen.findAllByRole('alert')).map((alert) => alert.textContent)).toContain('That would leave nobody able to manage roles here.');
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('words every kind of dependency and leaves out what there is none of', () => {
    expect(dependencyLines(none)).toEqual([]);
    expect(dependencyLines({ ...none, conversations: 1, supportCases: 3, opportunities: 1, campaigns: 2, callRoutes: 1, resources: 1 })).toEqual([
      '1 open conversation', '3 open cases', '1 open opportunity', '2 campaigns', '1 call route', '1 scheduling resource',
    ]);
  });
});
