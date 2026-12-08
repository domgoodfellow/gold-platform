import { Alert, AlertDescription, AlertTitle } from '@gold/ui/components/alert';
import { Badge, Detail, DefinitionList } from '@/components/display/data';
import { EmptyState, SectionHeader } from '@/components/surfaces/section';
import { Card } from '@/components/surfaces/card';
import type { ProviderAccount } from '@/lib/domain/providers/accounts';
import type { ProviderCheckDelegation } from '@/lib/domain/providers/check-delegations';
import { checkResultLabel, checksLabel, delegationRefusalLabel, everyLabel } from './labels';
import { ScheduledCheckManage, ScheduledCheckRunNow, ScheduledCheckSetup } from './scheduled-check-controls';

const when = (value: string) => new Date(value).toLocaleString();

/**
 * The selected account's scheduled check (ADR-061): what it runs, how often, who delegated it and
 * how its last run came out. Results themselves are in Recent operations, beside every other check.
 */
export function ScheduledCheckSection({ account, delegation, canReconcile }: {
  account: ProviderAccount; delegation: ProviderCheckDelegation | null; canReconcile: boolean;
}) {
  if (!delegation) {
    return <Card as="section" aria-label="Scheduled check" className="flex flex-col gap-3">
      <SectionHeader title="Scheduled check" action={account.status === 'active'
        ? <ScheduledCheckSetup accountId={account.id} accountLabel={account.label} canReconcile={canReconcile} /> : undefined} />
      <EmptyState>{account.status === 'active' ? 'No scheduled check.' : 'Enable this account to schedule its check.'}</EmptyState>
    </Card>;
  }
  const last = delegation.lastRun ? checkResultLabel(delegation.lastRun) : null;
  const overdue = delegation.overdue && !delegation.refusal;
  return <Card as="section" aria-label="Scheduled check" className="flex flex-col gap-3">
    <SectionHeader title="Scheduled check" action={<ScheduledCheckRunNow accountId={account.id} operations={delegation.operations} />} />
    {delegation.refusal ? <Alert variant="destructive">
      <AlertTitle>Scheduled runs are refused</AlertTitle>
      <AlertDescription>{delegationRefusalLabel(delegation.refusal)} Revoke it and set it up again.</AlertDescription>
    </Alert> : null}
    <DefinitionList>
      <Detail label="Name"><span className="break-words [overflow-wrap:anywhere]">{delegation.name}</span></Detail>
      <Detail label="State"><Badge tone={delegation.refusal ? 'danger' : delegation.enabled ? 'success' : 'neutral'}>
        {delegation.refusal ? 'Refused' : delegation.enabled ? 'Active' : 'Paused'}</Badge></Detail>
      <Detail label="Checks">{checksLabel(delegation.operations)}</Detail>
      <Detail label="Runs">{everyLabel(delegation.intervalMinutes)}</Detail>
      <Detail label="Next run">{delegation.enabled ? <>{when(delegation.nextRunAt)}{overdue ? <Badge className="ml-2">Overdue</Badge> : null}</> : 'Paused'}</Detail>
      <Detail label="Last run">{delegation.lastRun && last
        ? <><Badge tone={last.tone}>{last.label}</Badge><span className="ml-2">{when(delegation.lastRun.occurredAt)}</span></>
        : 'Not run yet'}</Detail>
      <Detail label="Delegated by">{delegation.grantedByName ?? 'Former member'} · {when(delegation.grantedAt)}</Detail>
    </DefinitionList>
    <ScheduledCheckManage delegation={delegation} accountLabel={account.label} />
  </Card>;
}
