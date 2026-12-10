'use client';

import { useActionState, useEffect } from 'react';
import { toast } from 'sonner';
import { ConfirmSubmit } from '@/components/controls/confirm-submit';
import { ErrorText } from '@/components/controls/inputs';
import type { MemberDependencies, MembershipStatus } from '@/lib/domain/tenancy/members';
import { changeMemberStatusAction, type MemberStatusState } from '@/features/team/actions';

const INITIAL: MemberStatusState = { error: null, status: null, savedAt: null };

const DONE: Record<MembershipStatus, string> = {
  active: 'Member restored',
  suspended: 'Member suspended',
  removed: 'Member removed',
};

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** What still names this person, in words, leaving out anything there is none of. */
export function dependencyLines(dependencies: MemberDependencies): string[] {
  return [
    dependencies.conversations ? plural(dependencies.conversations, 'open conversation', 'open conversations') : null,
    dependencies.supportCases ? plural(dependencies.supportCases, 'open case', 'open cases') : null,
    dependencies.tasks ? plural(dependencies.tasks, 'open task', 'open tasks') : null,
    dependencies.opportunities ? plural(dependencies.opportunities, 'open opportunity', 'open opportunities') : null,
    dependencies.campaigns ? plural(dependencies.campaigns, 'campaign', 'campaigns') : null,
    dependencies.callRoutes ? plural(dependencies.callRoutes, 'call route', 'call routes') : null,
    dependencies.resources ? plural(dependencies.resources, 'scheduling resource', 'scheduling resources') : null,
  ].filter((line): line is string => line !== null);
}

function Consequences({ dependencies }: { dependencies: MemberDependencies | null }) {
  if (!dependencies) return null;
  const lines = dependencyLines(dependencies);
  if (lines.length === 0 && dependencies.phoneNumbers === 0 && dependencies.websiteConversations === 0) return null;
  return (
    <span className="mt-2 block">
      {lines.length > 0 ? <>Still assigned to them: {lines.join(', ')}.</> : null}
      {dependencies.phoneNumbers > 0 ? (
        <span className="block">{plural(dependencies.phoneNumbers, 'phone number is', 'phone numbers are')} released from them. The numbers stay with the business.</span>
      ) : null}
      {dependencies.websiteConversations > 0 ? (
        <span className="block">{plural(dependencies.websiteConversations, 'website conversation they claimed goes', 'website conversations they claimed go')} back to Human requested.</span>
      ) : null}
    </span>
  );
}

/**
 * Suspend, restore or remove one member, each behind the shared confirmation. The confirmation
 * names the person and, for suspend and remove, what still names them, so the manager can hand it
 * on. A refusal (most often the last person able to manage roles) is shown on the row.
 */
export function MemberStatusControl({
  organizationId,
  membershipId,
  memberName,
  roleName,
  status,
  dependencies,
}: {
  organizationId: string;
  membershipId: string;
  memberName: string;
  roleName: string | null;
  status: MembershipStatus;
  dependencies: MemberDependencies | null;
}) {
  const [state, formAction, pending] = useActionState(changeMemberStatusAction, INITIAL);

  useEffect(() => {
    if (state.savedAt && state.status) toast.success(DONE[state.status]);
  }, [state.savedAt, state.status]);

  if (status === 'removed') return null;

  const formId = (target: MembershipStatus) => `member-status-${membershipId}-${target}`;
  const form = (target: MembershipStatus) => (
    <form id={formId(target)} action={formAction} className="hidden">
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="membershipId" value={membershipId} />
      <input type="hidden" name="status" value={target} />
    </form>
  );

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {status === 'active' ? (
          <>
            {form('suspended')}
            <ConfirmSubmit
              formId={formId('suspended')}
              label="Suspend"
              ariaLabel={`Suspend ${memberName}`}
              confirmLabel="Suspend member"
              description={<>Suspend {memberName}? They lose access straight away and keep their role{roleName ? `, ${roleName},` : ''} until they are restored.<Consequences dependencies={dependencies} /></>}
              tone="secondary"
              pending={pending}
            />
          </>
        ) : (
          <>
            {form('active')}
            <ConfirmSubmit
              formId={formId('active')}
              label="Restore"
              ariaLabel={`Restore ${memberName}`}
              confirmLabel="Restore member"
              description={`Restore ${memberName}${roleName ? ` as ${roleName}` : ''}? They get their access back straight away.`}
              tone="secondary"
              pending={pending}
            />
          </>
        )}
        {form('removed')}
        <ConfirmSubmit
          formId={formId('removed')}
          label="Remove"
          ariaLabel={`Remove ${memberName}`}
          confirmLabel="Remove member"
          description={<>Remove {memberName}? They lose access straight away. Their name stays on past records, and adding them again later brings back the same membership.<Consequences dependencies={dependencies} /></>}
          pending={pending}
        />
      </div>
      <ErrorText role="alert">{state.error}</ErrorText>
    </div>
  );
}
