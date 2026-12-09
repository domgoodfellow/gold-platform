'use client';

import { useActionState } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { TextInput } from '@/components/controls/inputs';
import { TableFrame } from '@/components/display/table';
import { Card } from '@/components/surfaces/card';
import { SectionHeading } from '@/components/surfaces/section';
import type { SupportMember, SupportSession } from '@/lib/domain/platform/support';
import {
  endSupportSessionAction,
  startSupportSessionAction,
} from '@/features/administration/organizations/actions';
import { SUPPORT_SESSION_INITIAL } from '@/features/administration/organizations/action-states';

/**
 * Support access, on screen. There is no button anywhere that reaches a tenant's own operating
 * data (customers, work items, and the rest) — opening a session only reveals what
 * `platform_staff` could already read in full: the organization itself and who is a
 * member of it. `requireOrganization`'s own boundary for the tenant's real shell is unchanged.
 */

export function SupportSessionOpener({ organizationId }: { organizationId: string }) {
  const [state, formAction, pending] = useActionState(startSupportSessionAction, SUPPORT_SESSION_INITIAL);

  return (
    <form action={formAction} className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <input type="hidden" name="organizationId" value={organizationId} />
      <TextInput
        name="reason"
        placeholder="Reason for support access (optional)"
        className="flex-1"
        aria-label="Reason"
      />
      <Button type="submit" disabled={pending}>
        {pending ? 'Opening…' : 'Open organization'}
      </Button>
      {state.error ? <p className="text-sm text-destructive">{state.error}</p> : null}
    </form>
  );
}

export function SupportSessionBanner({
  organizationId,
  session,
  members,
}: {
  organizationId: string;
  session: SupportSession;
  members: SupportMember[];
}) {
  const [state, formAction, pending] = useActionState(endSupportSessionAction, SUPPORT_SESSION_INITIAL);
  const expires = new Date(session.expiresAt).toLocaleString();

  return (
    <div className="flex flex-col gap-4">
      <Alert>
        <AlertTitle>Platform Support View</AlertTitle>
        <AlertDescription>
          <p>
            You opened this organization as GildOps staff{session.reason ? ` — “${session.reason}”` : ''}.
            This session ends {expires} unless you end it now.
          </p>
          <form action={formAction} className="mt-2">
            <input type="hidden" name="organizationId" value={organizationId} />
            <input type="hidden" name="sessionId" value={session.id} />
            <Button type="submit" variant="outline" size="sm" disabled={pending}>
              {pending ? 'Ending…' : 'End support view'}
            </Button>
            {state.error ? <p className="mt-1 text-sm text-destructive">{state.error}</p> : null}
          </form>
        </AlertDescription>
      </Alert>

      <Card as="section">
        <SectionHeading className="mb-2">People ({members.length})</SectionHeading>
        {members.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nobody here yet.</p>
        ) : (
          <TableFrame>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Joined</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {members.map((member) => (
                <TableRow key={member.id}>
                  <TableCell>{member.displayName}</TableCell>
                  <TableCell>{new Date(member.createdAt).toLocaleDateString()}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          </TableFrame>
        )}
      </Card>
    </div>
  );
}
