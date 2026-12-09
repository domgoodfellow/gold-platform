'use client';

import { formatPhoneForDisplay } from '@/lib/display/phone';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useActionState, useEffect, useId, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { Checkbox } from '@/components/ui/checkbox';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Badge } from '@/components/display/data';
import { Button } from '@/components/controls/button';
import { ConfirmSubmit } from '@/components/controls/confirm-submit';
import { ErrorText, FieldLabel, TextInput } from '@/components/controls/inputs';
import { SelectableCard } from '@/components/controls/selectable-card';
import { EmptyState, SectionHeading } from '@/components/surfaces/section';
import { platformHref } from '@/lib/navigation/administration';
import type { InventoryRow } from '@/lib/domain/providers/reconciliation';
import type { RemoteSubaccountDetail } from '@/lib/adapters/telephony';
import {
  changeSubaccountAction,
  releaseSubaccountRecordAction,
  resolveDuplicatesAction,
} from '@/features/administration/providers/subaccount-actions';
import {
  RESOLVE_INITIAL,
  SUBACCOUNT_COMMAND_INITIAL,
  type ResolveState,
} from '@/features/administration/providers/subaccount-action-states';
import { Card } from '@/components/surfaces/card';

/** Where each row leads. Changes happen on the subaccount's own page, which reads it fresh first. */
export function SubaccountRowMenu({ goldId, accountId, row }: { goldId: string; accountId: string; row: InventoryRow }) {
  const open = platformHref(goldId, `providers/twilio/subaccounts/${row.sid}?account=${accountId}`);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button tone="secondary" size="small" aria-label={`Actions for ${row.friendlyName ?? row.sid}`}>
          <MoreHorizontal aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        <DropdownMenuItem asChild><Link href={open}>Open</Link></DropdownMenuItem>
        {row.kind === 'duplicate' && row.organization ? (
          <DropdownMenuItem asChild>
            <Link href={platformHref(goldId, `providers/twilio/subaccounts/resolve?account=${accountId}&organization=${row.organization.id}`)}>Resolve duplicates</Link>
          </DropdownMenuItem>
        ) : null}
        {row.kind === 'orphaned' && row.organization ? (
          <DropdownMenuItem asChild>
            <Link href={platformHref(goldId, `organizations/${row.organization.id}/providers`)}>Recover for {row.organization.name}</Link>
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type CommandState = typeof SUBACCOUNT_COMMAND_INITIAL;

function useCommand(action: (state: CommandState, form: FormData) => Promise<CommandState>, initial: CommandState) {
  const router = useRouter();
  const [state, run, pending] = useActionState<CommandState, FormData>(action, initial);
  useEffect(() => {
    if (state.done) {
      toast.success(state.done);
      router.refresh();
    }
  }, [state, router]);
  return { state, run, pending };
}

export function SubaccountLifecycle({
  accountId,
  sid,
  friendlyName,
  carrierStatus,
  organizationName,
  numbers,
  apiKeyCount,
  applicationCount,
  closedButRecorded,
  subaccountsHref,
}: {
  accountId: string;
  sid: string;
  friendlyName: string | null;
  carrierStatus: string | null;
  organizationName: string | null;
  numbers: { sid: string; e164: string }[];
  apiKeyCount: number;
  applicationCount: number;
  closedButRecorded: boolean;
  subaccountsHref: string;
}) {
  const router = useRouter();
  const rename = useCommand(changeSubaccountAction, SUBACCOUNT_COMMAND_INITIAL);
  const status = useCommand(changeSubaccountAction, SUBACCOUNT_COMMAND_INITIAL);
  const close = useCommand(changeSubaccountAction, SUBACCOUNT_COMMAND_INITIAL);
  const release = useCommand(releaseSubaccountRecordAction, SUBACCOUNT_COMMAND_INITIAL);
  const ids = useId().replace(/:/g, '');
  const suspendFormId = `suspend-${ids}`;
  const closeFormId = `close-${ids}`;
  const releaseFormId = `release-${ids}`;

  useEffect(() => {
    if (close.state.done) router.push(subaccountsHref);
  }, [close.state.done, router, subaccountsHref]);

  const hidden = (
    <>
      <input type="hidden" name="accountId" value={accountId} />
      <input type="hidden" name="subaccountSid" value={sid} />
    </>
  );

  if (carrierStatus === 'closed' && !closedButRecorded) return null;

  if (closedButRecorded) {
    return (
      <Card as="section" className="flex flex-col gap-3">
        <SectionHeading>Manage</SectionHeading>
        <form id={releaseFormId} action={release.run}>{hidden}</form>
        <ConfirmSubmit
          formId={releaseFormId}
          label="Release record"
          confirmLabel="Release record"
          tone="secondary"
          description={`The carrier reports this subaccount as closed. ${organizationName ?? 'Its organization'} stops recording it, its calling account is marked failed, and provisioning gives it a new one. Nothing changes at the carrier.`}
          pending={release.pending}
          className="w-fit"
        />
        <ErrorText role="alert">{release.state.error}</ErrorText>
      </Card>
    );
  }

  const suspended = carrierStatus === 'suspended';
  const affected = [
    numbers.length ? `its ${numbers.length === 1 ? 'number' : `${numbers.length} numbers`} (${numbers.map((number) => formatPhoneForDisplay(number.e164)).join(', ')}) are released` : null,
    apiKeyCount ? `${apiKeyCount === 1 ? 'its API key stops' : `its ${apiKeyCount} API keys stop`} working` : null,
    applicationCount ? `${applicationCount === 1 ? 'its application is' : `its ${applicationCount} applications are`} removed` : null,
  ].filter(Boolean).join('; ');

  return (
    <Card as="section" className="flex flex-col gap-4">
      <SectionHeading>Manage</SectionHeading>
      <form action={rename.run} className="flex max-w-md flex-col gap-1">
        {hidden}
        <input type="hidden" name="change" value="rename" />
        <FieldLabel htmlFor={`name-${ids}`}>Name at carrier</FieldLabel>
        <div className="flex gap-2">
          <TextInput id={`name-${ids}`} name="friendlyName" required maxLength={64} defaultValue={friendlyName ?? ''} />
          <Button type="submit" tone="secondary" size="small" disabled={rename.pending}>{rename.pending ? 'Saving…' : 'Rename'}</Button>
        </div>
        <ErrorText role="alert">{rename.state.error}</ErrorText>
      </form>

      <div className="flex flex-wrap items-start gap-2">
        <form id={suspendFormId} action={status.run}>
          {hidden}
          <input type="hidden" name="change" value={suspended ? 'reactivate' : 'suspend'} />
        </form>
        {suspended ? (
          <Button type="submit" form={suspendFormId} tone="secondary" size="small" disabled={status.pending}>
            {status.pending ? 'Reactivating…' : 'Reactivate'}
          </Button>
        ) : (
          <ConfirmSubmit
            formId={suspendFormId}
            label="Suspend"
            confirmLabel="Suspend subaccount"
            tone="secondary"
            description={`${organizationName ? `${organizationName} cannot place or receive calls while it is suspended. ` : ''}Its numbers and keys are kept, and it can be reactivated.`}
            pending={status.pending}
          />
        )}
        <form id={closeFormId} action={close.run}>
          {hidden}
          <input type="hidden" name="change" value="close" />
          <input type="hidden" name="reviewedNumbers" value={numbers.map((number) => number.sid).join(',')} />
        </form>
        <ConfirmSubmit
          formId={closeFormId}
          label="Close"
          confirmLabel="Close subaccount permanently"
          description={`${friendlyName ?? sid} is closed at the carrier and cannot be reopened. ${affected ? `${affected[0].toUpperCase()}${affected.slice(1)}.` : 'It holds no numbers, keys or applications.'}${organizationName ? ` ${organizationName} loses its calling account and must be provisioned again.` : ''}`}
          pending={close.pending}
        />
      </div>
      <ErrorText role="alert">{status.state.error ?? close.state.error}</ErrorText>
    </Card>
  );
}

const OUTCOME: Record<string, { label: string; tone: 'neutral' | 'success' | 'danger' }> = {
  closed: { label: 'Closed', tone: 'success' },
  already_closed: { label: 'Already closed', tone: 'neutral' },
  skipped: { label: 'Not closed', tone: 'danger' },
  failed: { label: 'Failed', tone: 'danger' },
};

/**
 * Choose the subaccount to keep and which of the rest to close. What each holds is shown; the
 * server reads every one again and refuses any that changed since this page was drawn.
 */
export function DuplicateResolution({
  accountId,
  organizationId,
  organizationName,
  boundSid,
  candidates,
}: {
  accountId: string;
  organizationId: string;
  organizationName: string;
  boundSid: string | null;
  candidates: RemoteSubaccountDetail[];
}) {
  const router = useRouter();
  const [keep, setKeep] = useState<string | null>(boundSid ?? null);
  const [closing, setClosing] = useState<Set<string>>(() => new Set(candidates.map((candidate) => candidate.subaccount.sid)));
  const [state, run, pending] = useActionState(resolveDuplicatesAction, RESOLVE_INITIAL);
  const formId = `resolve-${useId().replace(/:/g, '')}`;

  useEffect(() => {
    if (state.resolved) {
      const closed = state.closures.filter((row) => row.outcome === 'closed' || row.outcome === 'already_closed').length;
      toast.success(`Kept the chosen subaccount and closed ${closed}.`);
      router.refresh();
    }
  }, [state, router]);

  const toClose = candidates.filter((candidate) => candidate.subaccount.sid !== keep && closing.has(candidate.subaccount.sid));
  const outcome = state.resolved ? <ResolutionOutcome state={state} /> : null;
  if (candidates.length === 0) {
    return <Card>{outcome ?? <EmptyState title="No duplicates remain" />}</Card>;
  }
  const numbersClosed = toClose.flatMap((candidate) => candidate.numbers.map((number) => formatPhoneForDisplay(number.e164)));
  const toggle = (sid: string, on: boolean) =>
    setClosing((current) => {
      const next = new Set(current);
      if (on) next.add(sid); else next.delete(sid);
      return next;
    });

  return (
    <Card className="flex flex-col gap-4">
      <form id={formId} action={run}>
        <input type="hidden" name="accountId" value={accountId} />
        <input type="hidden" name="organizationId" value={organizationId} />
        <input type="hidden" name="retainSid" value={keep ?? ''} />
        {toClose.map((candidate) => (
          <input
            key={candidate.subaccount.sid}
            type="hidden"
            name="close"
            value={`${candidate.subaccount.sid}:${candidate.numbers.map((number) => number.sid).join(',')}`}
          />
        ))}
      </form>

      {boundSid ? (
        <p className="text-sm">{organizationName} records <span className="font-mono text-xs">{boundSid}</span>, which is kept.</p>
      ) : null}

      <ul className="grid gap-3 @min-[48rem]:grid-cols-2">
        {candidates.map((candidate) => {
          const sid = candidate.subaccount.sid;
          const kept = keep === sid;
          return (
            <li key={sid} className="flex flex-col gap-2">
              {boundSid ? null : (
                <SelectableCard selected={kept} onClick={() => setKeep(sid)} aria-label={`Keep ${sid}`}>
                  <CandidateSummary candidate={candidate} kept={kept} />
                </SelectableCard>
              )}
              {boundSid ? <CandidateSummary candidate={candidate} kept={false} /> : null}
              {kept ? null : (
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={closing.has(sid)} onCheckedChange={(value) => toggle(sid, value === true)} />
                  Close {sid}
                </label>
              )}
            </li>
          );
        })}
      </ul>

      <div className="flex flex-col gap-2">
        <ConfirmSubmit
          formId={formId}
          label={!keep ? 'Choose one to keep' : toClose.length ? `Keep and close ${toClose.length}` : 'Keep'}
          confirmLabel={toClose.length ? `Close ${toClose.length} ${toClose.length === 1 ? 'subaccount' : 'subaccounts'} permanently` : 'Keep this subaccount'}
          tone={toClose.length ? 'danger' : 'primary'}
          disabled={!keep}
          description={
            toClose.length
              ? `${keep} is kept for ${organizationName}. ${toClose.map((candidate) => candidate.subaccount.sid).join(', ')} ${toClose.length === 1 ? 'is' : 'are'} closed at the carrier and cannot be reopened.${numbersClosed.length ? ` Released with them: ${numbersClosed.join(', ')}.` : ' None holds a number.'}`
              : `${keep} is kept for ${organizationName}. Nothing is closed.`
          }
          pending={pending}
          className="w-fit"
        />
        <ErrorText role="alert">{state.error}</ErrorText>
      </div>

      {outcome}
    </Card>
  );
}

function ResolutionOutcome({ state }: { state: ResolveState }) {
  return (
    <div className="flex flex-col gap-2">
      {state.provisioningError ? <ErrorText role="alert">{`Kept, but its calling account is not finished: ${state.provisioningError}`}</ErrorText> : null}
      {state.closures.length ? (
        <ul className="flex flex-col gap-1 text-sm">
          {state.closures.map((row) => (
            <li key={row.sid} className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs">{row.sid}</span>
              <Badge tone={OUTCOME[row.outcome].tone}>{OUTCOME[row.outcome].label}</Badge>
              {row.reason ? <span className="text-muted-foreground">{row.reason}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function CandidateSummary({ candidate, kept }: { candidate: RemoteSubaccountDetail; kept: boolean }) {
  const { subaccount, numbers } = candidate;
  return (
    <div className="flex w-full min-w-0 flex-col gap-1 text-sm [overflow-wrap:anywhere]">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 break-all font-mono text-xs">{subaccount.sid}</span>
        {kept ? <Badge tone="success">Keep</Badge> : null}
      </div>
      <span className="text-muted-foreground">
        {subaccount.status ?? 'unknown'} · created {subaccount.createdAt ? new Date(subaccount.createdAt).toLocaleDateString() : 'unknown'}
      </span>
      <span>{numbers.length ? numbers.map((number) => formatPhoneForDisplay(number.e164)).join(', ') : 'No numbers'}</span>
      <span className="text-muted-foreground">
        {candidate.apiKeyCount} API {candidate.apiKeyCount === 1 ? 'key' : 'keys'} · {candidate.applicationCount} {candidate.applicationCount === 1 ? 'application' : 'applications'}
        {candidate.usage?.amount != null ? ` · ${candidate.usage.currency ?? ''} ${candidate.usage.amount} this month` : ''}
      </span>
    </div>
  );
}
