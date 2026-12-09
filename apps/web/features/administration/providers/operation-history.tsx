import Link from 'next/link';
import { SectionHeader } from '@/components/surfaces/section';
import { Card } from '@/components/surfaces/card';
import { DataTable } from '@/components/display/table';
import { Badge } from '@/components/display/data';
import { platformHref } from '@/lib/navigation/administration';
import type { ProviderOperation } from '@/lib/domain/providers/operation-history';
import { checkResultLabel, healthLabel, operationLabel, reconciliationSummary, triggerLabel } from './labels';
import { ReviewWithAgent } from './review-with-agent';

/** Who acted, as a person reads it: a name, the person an Agent worked for, or a scheduled check and its delegator. */
function actor(operation: ProviderOperation): string {
  const person = operation.actorName ?? 'Former member';
  if (operation.trigger === 'schedule') return `${operation.principalName ?? 'Scheduled check'} · for ${operation.delegatedByName ?? 'a former member'}`;
  if (operation.trigger === 'agent') return `Agent · for ${person}`;
  return person;
}

export function ProviderOperationHistory({ goldId, operations, accounts }: {
  operations: ProviderOperation[]; goldId: string; accounts: { id: string; providerKey: string; label: string }[];
}) {
  return <Card as="section" aria-label="Recent operations">
    <SectionHeader title="Recent operations" />
    <DataTable tableFrom="wide" rows={operations} rowKey={operation => operation.id} empty="No operations recorded."
      columns={[
        { key: 'operation', header: 'Operation', emphasis: 'primary', cell: operation => {
          const account = accounts.find(row => row.id === operation.accountId) ?? operation.account;
          return <div className="max-w-56 whitespace-normal break-words [overflow-wrap:anywhere]"><span className="font-medium">{operationLabel(operation)}</span>
            {account ? <Link className="block text-sm underline-offset-4 hover:underline" href={platformHref(goldId, `providers/${account.providerKey}?account=${account.id}`)}>{account.label}</Link> : null}</div>;
        } },
        { key: 'result', header: 'Result', cell: operation => {
          const result = operation.result;
          const shown = checkResultLabel(result);
          const summary = result?.operation === 'reconcile' && (result.conclusion === 'no_problems' || result.conclusion === 'problems_found' || (!result.conclusion && result.outcome === 'succeeded'))
            ? reconciliationSummary(result.counts ?? {}) : null;
          const unmanaged = result?.unmanagedOpenTotal ?? 0;
          return <div className="max-w-80 whitespace-normal break-words [overflow-wrap:anywhere]">
            <Badge tone={shown.tone}>{shown.label}</Badge>
            {result?.error ? <p className="max-w-prose break-words text-sm text-danger [overflow-wrap:anywhere]">{result.error}</p> : null}
            {summary?.drift ? <p className="text-sm text-muted">Twilio: {summary.drift}{unmanaged ? ` · ${unmanaged} unrecorded open ${unmanaged === 1 ? 'subaccount' : 'subaccounts'}` : ''}</p> : null}
            {summary?.provisioning ? <p className="text-sm text-muted">Calling accounts: {summary.provisioning}</p> : null}
            {result?.findings?.filter(row => ['remote_missing', 'remote_changed', 'failed'].includes(row.health)).slice(0, 5).map(row =>
              <Link key={row.organizationId} className="block text-sm underline-offset-4 hover:underline" href={platformHref(goldId, `organizations/${row.organizationId}/providers`)}>{healthLabel(row.health)} · Review organization</Link>)}
          </div>;
        } },
        { key: 'time', header: 'When', cell: operation => <time dateTime={operation.occurredAt}>{new Date(operation.occurredAt).toLocaleString()}</time> },
        { key: 'trigger', header: 'Trigger', cell: operation => triggerLabel(operation.trigger) },
        { key: 'actor', header: 'By', cell: operation => <span className="block max-w-48 whitespace-normal break-words [overflow-wrap:anywhere]">{actor(operation)}</span> },
      ]}
      actions={operation => <ReviewWithAgent accountId={operation.accountId} operationId={operation.id} />} />
  </Card>;
}
