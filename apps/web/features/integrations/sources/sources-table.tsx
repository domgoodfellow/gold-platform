import Link from 'next/link';
import type { ReactNode } from 'react';
import { ButtonLink } from '@/components/controls/button';
import { DataTable, type Column } from '@/components/display/table';
import { parentName, syncStatus, type SourceRecord } from '@/lib/domain/integrations/resources';
import { libraryNewImportHref, librarySourceHref } from '@/lib/route/library';
import { ResourceIcon, StatusBadge, Timestamp } from '../resources/resource-display';
import { AVAILABILITY, SYNC_STATUS, kindLabel } from '../resources/resource-presentation';
import type { SourceSort } from './sources-query';

/** Types an import can read rows from. */
const IMPORTABLE = ['file_upload', 'google_sheet', 'microsoft_workbook'];

/** Each sortable column: the sort its heading applies first, the one it toggles to, and which sorts mean it is sorted. */
const SORTS: Record<string, { first: SourceSort; second: SourceSort; ascending: readonly SourceSort[]; descending: readonly SourceSort[] }> = {
  name: { first: 'name', second: 'name-desc', ascending: ['name'], descending: ['name-desc'] },
  type: { first: 'type', second: 'type', ascending: ['type'], descending: [] },
  availability: { first: 'availability', second: 'availability', ascending: ['availability'], descending: [] },
  synced: { first: 'synced', second: 'synced-oldest', ascending: ['synced-oldest'], descending: ['synced'] },
  seen: { first: '', second: 'oldest', ascending: ['oldest'], descending: [''] },
};

const notApplicable = (label: string) => (
  <span className="text-subtle">
    <span aria-hidden>—</span>
    <span className="sr-only">{label}</span>
  </span>
);

/**
 * One page of what this business's connections reached and the files it uploaded, each with the
 * account it came from, whether it can be used, and its synchronization. A source is a reachable
 * thing (a sheet, a calendar, a folder), not imported data; what was brought in is Imports'.
 * The table folds application and account into one column before it gives way to cards; a card
 * keeps the name, where it came from, anything abnormal and when it last synchronized, and the
 * source's own page holds the rest.
 */
export function SourcesTable({
  organizationId,
  rows,
  timeZone,
  accountNames,
  parents = new Map(),
  view = '',
  mayImport = false,
  sort,
  empty,
}: {
  organizationId: string;
  rows: SourceRecord[];
  timeZone: string;
  /** Each connection's account, told apart (`accountNames`). */
  accountNames: ReadonlyMap<string, string>;
  /** Folder names from `listParentNames`. */
  parents?: ReadonlyMap<string, string>;
  /** The Sources view's query, carried to each source so its breadcrumb returns to this view. */
  view?: string;
  mayImport?: boolean;
  /** Sortable headings: the current sort and the address of another. */
  sort?: { current: SourceSort; hrefFor: (sort: SourceSort) => string };
  empty: ReactNode;
}) {
  const account = (row: SourceRecord) =>
    row.connectionId ? accountNames.get(row.connectionId) ?? 'Account not shown' : 'Uploaded to GildOps';
  const sortable = (key: keyof typeof SORTS): Column<SourceRecord>['sort'] => {
    if (!sort) return undefined;
    const spec = SORTS[key]!;
    const direction = spec.ascending.includes(sort.current) ? 'ascending' : spec.descending.includes(sort.current) ? 'descending' : null;
    return { href: sort.hrefFor(direction && sort.current === spec.first ? spec.second : spec.first), direction };
  };
  const importable = (row: SourceRecord) => mayImport && IMPORTABLE.includes(row.resourceType) && row.availability === 'available';
  const anyAction = rows.some(importable);

  const columns: Column<SourceRecord>[] = [
    {
      key: 'name',
      header: 'Resource',
      emphasis: 'primary',
      sort: sortable('name'),
      cell: (row) => {
        const folder = parentName(parents, row);
        return (
          <span className="flex min-w-0 items-start gap-2">
            <span className="pt-0.5"><ResourceIcon resourceType={row.resourceType} connectorKey={row.connectorKey} /></span>
            <span className="min-w-0">
              <Link href={librarySourceHref(organizationId, row.id, view)} className="wrap-break-word underline underline-offset-4">
                {row.displayName}
              </Link>
              {folder ? <span className="block wrap-break-word text-xs font-normal text-muted">in {folder}</span> : null}
            </span>
          </span>
        );
      },
    },
    { key: 'kind', header: 'Type', visibility: 'wide-table-and-card', sort: sortable('type'), cell: (row) => kindLabel(row.kindKey) },
    { key: 'account', header: 'Account', visibility: 'wide-table-and-card', cell: (row) => <span className="wrap-break-word">{account(row)}</span> },
    {
      key: 'source',
      header: 'Type and account',
      visibility: 'narrow-table',
      sort: sortable('type'),
      cell: (row) => (
        <span className="block min-w-0">
          {kindLabel(row.kindKey)}
          <span className="block wrap-break-word text-xs text-muted">{account(row)}</span>
        </span>
      ),
    },
    {
      key: 'availability',
      header: 'Availability',
      sort: sortable('availability'),
      cell: (row) => <StatusBadge status={AVAILABILITY[row.availability]} />,
      // A card says only what is wrong.
      cardValue: (row) => (row.availability === 'available' ? null : <StatusBadge status={AVAILABILITY[row.availability]} />),
    },
    {
      key: 'sync',
      header: 'Sync',
      cell: (row) => {
        const status = syncStatus(row);
        if (status === 'not_applicable') return notApplicable(SYNC_STATUS.not_applicable.label);
        if (status === 'failed') return <StatusBadge status={SYNC_STATUS.failed} />;
        return <span className={status === 'off' ? 'text-muted' : undefined}>{SYNC_STATUS[status].label}</span>;
      },
      cardValue: (row) => {
        const status = syncStatus(row);
        if (status === 'not_applicable' || status === 'off' || status === 'enabled') return null;
        return status === 'failed' ? <StatusBadge status={SYNC_STATUS.failed} /> : SYNC_STATUS[status].label;
      },
    },
    {
      key: 'synced',
      header: 'Last synced',
      sort: sortable('synced'),
      cell: (row) => {
        const status = syncStatus(row);
        if (status === 'not_applicable') return notApplicable('Not applicable');
        return row.sync?.lastSuccessAt ? <Timestamp value={row.sync.lastSuccessAt} timeZone={timeZone} /> : <span className="text-muted">Never</span>;
      },
      cardValue: (row) => {
        if (syncStatus(row) === 'not_applicable') return null;
        return row.sync?.lastSuccessAt ? <Timestamp value={row.sync.lastSuccessAt} timeZone={timeZone} /> : <span className="text-muted">Never</span>;
      },
    },
    {
      key: 'seen',
      header: 'First seen',
      visibility: 'wide-table-and-card',
      sort: sortable('seen'),
      cell: (row) => <Timestamp value={row.createdAt} timeZone={timeZone} />,
      cardValue: () => null,
    },
  ];

  return (
    <DataTable
      rows={rows}
      rowKey={(row) => row.id}
      empty={empty}
      tableFrom="medium"
      columns={columns}
      actions={anyAction
        ? (row) => (importable(row) ? (
            <ButtonLink href={libraryNewImportHref(organizationId, row.id)} tone="secondary" size="small" aria-label={`Import ${row.displayName}`}>
              Import
            </ButtonLink>
          ) : null)
        : undefined}
    />
  );
}
