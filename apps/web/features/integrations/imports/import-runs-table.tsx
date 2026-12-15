import { DataTable } from '@/components/display/table';
import type { ImportRun, ImportRunStatus } from '@/lib/domain/integrations/import-runs';
import type { SourceRecord } from '@/lib/domain/integrations/resources';
import { libraryImportHref } from '@/lib/route/library';
import { StatusBadge, Timestamp } from '../resources/resource-display';
import { kindLabel, providerName, type StatusTone } from '../resources/resource-presentation';

export const IMPORT_STATUS: Record<ImportRunStatus, { label: string; tone: StatusTone }> = {
  pending: { label: 'Waiting for review', tone: 'neutral' },
  running: { label: 'Running', tone: 'neutral' },
  completed: { label: 'Completed', tone: 'success' },
  completed_with_errors: { label: 'Partly imported', tone: 'warning' },
  failed: { label: 'Failed', tone: 'danger' },
};

const DESTINATION: Record<ImportRun['targetEntity'], string> = { customer: 'CRM contacts', price_book_item: 'Price book' };

/**
 * One page of this business's imports, newest first — what was brought in, from where, into what,
 * and how many rows went each way. A run names its source and that source's own account; when the
 * source is gone or not readable, it says so and names only the provider, never another account of it.
 */
export function ImportRunsTable({
  organizationId,
  runs,
  sources,
  accountNames,
  providers,
  timeZone,
}: {
  organizationId: string;
  runs: ImportRun[];
  /** Each run's source with its account (`listSourceSummaries`). */
  sources: ReadonlyMap<string, SourceRecord>;
  accountNames: ReadonlyMap<string, string>;
  /** Provider names from the connector catalogue. */
  providers: ReadonlyMap<string, string>;
  timeZone: string;
}) {
  const origin = (run: ImportRun) => {
    const source = run.resourceId ? sources.get(run.resourceId) : undefined;
    if (!source) return { name: 'Source no longer available', from: providerName(run.connectorKey, providers) };
    return {
      name: source.displayName,
      from: source.connectionId
        ? `${kindLabel(source.kindKey)} · ${accountNames.get(source.connectionId) ?? 'Account not shown'}`
        : kindLabel(source.kindKey),
    };
  };
  return (
    <DataTable
      rows={runs}
      rowKey={(run) => run.id}
      empty="No imports yet."
      tableFrom="medium"
      columns={[
        {
          key: 'source',
          header: 'Source',
          emphasis: 'primary',
          cell: (run) => {
            const { name, from } = origin(run);
            return (
              <span className="block min-w-0">
                <a href={libraryImportHref(organizationId, run.id)} className="wrap-break-word underline underline-offset-4">{name}</a>
                <span className="block wrap-break-word text-xs font-normal text-muted">{from}</span>
              </span>
            );
          },
        },
        { key: 'destination', header: 'Into', cell: (run) => DESTINATION[run.targetEntity] },
        { key: 'started', header: 'Started', cell: (run) => <Timestamp value={run.startedAt} timeZone={timeZone} precision="minute" /> },
        { key: 'status', header: 'Status', cell: (run) => <StatusBadge status={IMPORT_STATUS[run.status] ?? { label: 'Unknown', tone: 'neutral' }} /> },
        { key: 'created', header: 'Created', numeric: true, cell: (run) => run.rowsCreated },
        { key: 'updated', header: 'Updated', numeric: true, cell: (run) => run.rowsUpdated },
        { key: 'skipped', header: 'Skipped', numeric: true, cell: (run) => run.rowsSkipped },
        { key: 'failed', header: 'Failed', numeric: true, cell: (run) => (run.rowsFailed ? <span className="font-medium text-danger">{run.rowsFailed}</span> : 0) },
      ]}
    />
  );
}
