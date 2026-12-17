import { formatPhoneForDisplay } from '@/lib/display/phone';
import { Badge } from '@/components/display/data';
import { DataTable } from '@/components/display/table';
import type { NumberManagement } from '@/lib/application/communications/number-management';
import { PURPOSE_LABEL, READINESS_LABEL, READINESS_TONE, outboundSummary } from './labels';
import { NumberDrawer } from './number-drawer';
import { NumberSections } from './number-sections';

export function numberTitle(number: { label: string | null; e164: string }): string {
  return number.label ? `${number.label} (${formatPhoneForDisplay(number.e164)})` : formatPhoneForDisplay(number.e164);
}

/**
 * The canonical responsive rendering of a business's number inventory. A number opens in the
 * shared drawer with its configuration sections; its own page keeps its call history.
 */
export function NumberList({ organizationId, rows, filtered }: { organizationId: string; rows: NumberManagement[]; filtered: boolean }) {
  return (
    <DataTable
      rows={rows}
      rowKey={(row) => row.number.id}
      empty={filtered ? 'No numbers match these filters.' : 'This business has no numbers yet.'}
      columns={[
        {
          key: 'number',
          header: 'Number',
          emphasis: 'primary',
          cell: (row) => (
            <NumberDrawer
              title={numberTitle(row.number)}
              status={<Badge tone={READINESS_TONE[row.number.readiness]}>{READINESS_LABEL[row.number.readiness]}</Badge>}
              href={`/organizations/${organizationId}/comms/configuration/numbers/${row.number.id}`}
            >
              <NumberSections data={row} surface="plain" />
            </NumberDrawer>
          ),
        },
        { key: 'purpose', header: 'Used for', cell: (row) => <Badge>{PURPOSE_LABEL[row.number.purpose]}</Badge> },
        {
          key: 'outbound',
          header: 'Outbound',
          cell: (row) => {
            const summary = outboundSummary(row.number);
            return <Badge tone={summary.tone}>{summary.text}</Badge>;
          },
        },
        { key: 'readiness', header: 'Status', cell: (row) => <Badge tone={READINESS_TONE[row.number.readiness]}>{READINESS_LABEL[row.number.readiness]}</Badge> },
        { key: 'assignments', header: 'Assigned to', numeric: true, cell: (row) => row.assignments.length },
        { key: 'shared', header: 'Shared', cell: (row) => (row.number.outboundShared ? <Badge>Shared</Badge> : <span className="text-subtle">No</span>) },
      ]}
    />
  );
}
