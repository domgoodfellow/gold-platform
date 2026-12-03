import Link from 'next/link';
import { Section, SectionHeader } from '@/components/surfaces/section';
import { DataTable } from '@/components/display/table';
import { Badge } from '@/components/display/data';
import { platformHref } from '@/lib/platform-navigation';
import type { ProviderOperation } from '@/lib/domain/providers/operation-history';
import { ReviewWithAgent } from './review-with-agent';

export function ProviderOperationHistory({ goldId, operations, accounts }: {
  operations: ProviderOperation[]; goldId: string; accounts: { id: string; providerKey: string; label: string }[];
}) {
  return <Section aria-label="Recent operations">
    <SectionHeader title="Recent operations" />
    <DataTable tableFrom="wide" rows={operations} rowKey={operation => operation.id} empty="No operations recorded."
      columns={[
        { key: 'operation', header: 'Operation', emphasis: 'primary', cell: operation => {
          const account = accounts.find(row => row.id === operation.accountId) ?? operation.account;
          return <div className="max-w-56 whitespace-normal break-words [overflow-wrap:anywhere]"><span className="font-medium">{operation.result?.operation === 'verify' ? 'Verify connection' : operation.result?.operation === 'reconcile' ? 'Reconcile account' : operation.action.replace(/^provider\./, '').replaceAll('.', ' ')}</span>
            {account ? <Link className="block text-sm underline-offset-4 hover:underline" href={platformHref(goldId, `providers/${account.providerKey}?account=${account.id}`)}>{account.label}</Link> : null}</div>;
        } },
        { key: 'result', header: 'Result', cell: operation => <div className="max-w-80 whitespace-normal break-words [overflow-wrap:anywhere]">
          <Badge tone={operation.result?.outcome === 'failed' ? 'danger' : 'neutral'}>{operation.result?.outcome ?? 'Recorded'}</Badge>
          {operation.result?.error ? <p className="max-w-prose break-words text-sm text-danger [overflow-wrap:anywhere]">{operation.result.error}</p> : null}
          {operation.result?.operation === 'reconcile' ? <p className="text-sm text-muted">{operation.result.findingsTotal} organizations checked · {operation.result.unmanagedOpenTotal ?? operation.result.unmanagedTotal} unmanaged open subaccounts</p> : null}
          {operation.result?.findings.filter(row => ['remote_missing', 'remote_changed', 'failed'].includes(row.health)).slice(0, 5).map(row =>
            <Link key={row.organizationId} className="block text-sm underline-offset-4 hover:underline" href={platformHref(goldId, `organizations/${row.organizationId}/providers`)}>{row.health.replaceAll('_', ' ')} · Review organization</Link>)}
        </div> },
        { key: 'time', header: 'When', cell: operation => <time dateTime={operation.occurredAt}>{new Date(operation.occurredAt).toLocaleString()}</time> },
        { key: 'trigger', header: 'Trigger', cell: operation => operation.trigger === 'agent' ? 'Agent' : 'Operator' },
        { key: 'actor', header: 'Actor', visibility: 'card-only', cell: operation => <span className="break-all font-mono text-xs">{operation.actorId}</span> },
      ]}
      actions={operation => <ReviewWithAgent accountId={operation.accountId} operationId={operation.id} />} />
  </Section>;
}
