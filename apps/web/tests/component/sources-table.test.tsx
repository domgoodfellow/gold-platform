// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { DataTable } from '@/components/display/table';
import { ImportRunsTable } from '@/features/integrations/imports/import-runs-table';
import { SourcesTable } from '@/features/integrations/sources/sources-table';
import type { ImportRun } from '@/lib/domain/integrations/import-runs';
import type { SourceRecord } from '@/lib/domain/integrations/resources';
import { kindKey } from '@/lib/domain/integrations/resource-kinds';
import { describeViolations, runAxe } from '@/tests/support/axe';

/**
 * Library → Sources as a person reads it: business words for every type, account and state, a
 * resource of a disconnected account never shown as available, synchronization that tells off,
 * never and not applicable apart, actions only where they apply, and links that keep the view.
 */

afterEach(cleanup);

const ZONE = 'America/Toronto';
let next = 0;
const source = (overrides: Partial<SourceRecord> = {}): SourceRecord => ({
  id: `r${++next}`, connectionId: 'c1', resourceType: 'google_sheet', displayName: `Sheet ${next}`, externalId: `x${next}`, status: 'active',
  createdAt: '2026-12-15T03:30:00Z', parentExternalId: null, connectorKey: 'google_workspace', accountLabel: 'owner@example.test',
  connectionStatus: 'active', connectionCreatedAt: '2026-11-01T00:00:00Z', sync: null, availability: 'available', ...overrides,
  // The view derives it from the type and name; so does the builder.
  kindKey: kindKey(overrides.resourceType ?? 'google_sheet', overrides.displayName ?? `Sheet ${next}`),
});
const accounts = new Map([['c1', 'owner@example.test'], ['c2', 'owner@example.test · connected Dec 2, 2026']]);
const table = (rows: SourceRecord[], props: Partial<Parameters<typeof SourcesTable>[0]> = {}) =>
  render(<SourcesTable organizationId="org" rows={rows} timeZone={ZONE} accountNames={accounts} empty="No sources yet." {...props} />);

describe('SourcesTable', () => {
  it('names applications, types and states in business words, never stored values', () => {
    const { container } = table([
      source({ resourceType: 'google_calendar', displayName: 'Team' }),
      source({ resourceType: 'file_upload', displayName: 'leads.csv', connectionId: null, connectorKey: null, accountLabel: null, connectionStatus: null }),
      source({ resourceType: 'google_drive_folder', status: 'needs_attention', availability: 'needs_attention' }),
    ]);
    expect(screen.getAllByText('Google Calendar').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Uploaded CSV').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Uploaded to GildOps').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Google Drive folder').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Needs attention').length).toBeGreaterThan(0);
    for (const raw of ['google_calendar', 'file_upload', 'needs_attention', 'google_drive_folder']) expect(container.textContent).not.toContain(raw);
  });

  it('never shows a resource of a disconnected account as available', () => {
    table([source({ connectionStatus: 'disconnected', availability: 'account_disconnected' })]);
    const row = screen.getAllByRole('row')[1]!;
    expect(within(row).getByText('Account disconnected')).toBeInTheDocument();
    expect(within(row).queryByText('Available')).not.toBeInTheDocument();
  });

  it('tells synchronization off, never synchronized, failed and not applicable apart', () => {
    table([
      source({ displayName: 'Unsynced' }),
      source({ displayName: 'Failing', sync: { enabled: true, state: 'error', lastSuccessAt: '2026-12-14T15:00:00Z' } }),
      source({ displayName: 'Zone', resourceType: 'cloudflare_zone', connectorKey: 'cloudflare' }),
    ]);
    const [never, failing, zone] = screen.getAllByRole('row').slice(1);
    expect(within(never!).getByText('Off')).toBeInTheDocument();
    expect(within(never!).getByText('Never')).toBeInTheDocument();
    expect(within(failing!).getByText('Failed')).toBeInTheDocument();
    // The day in the business's zone, with the exact time for assistive technology.
    const time = within(failing!).getAllByText('Dec 14, 2026')[0]!.closest('time')!;
    expect(time).toHaveAttribute('dateTime', '2026-12-14T15:00:00Z');
    expect(time).toHaveTextContent('10:00');
    expect(within(zone!).getByText('Does not synchronize')).toBeInTheDocument();
    expect(within(zone!).getByText('Not applicable')).toBeInTheDocument();
  });

  it('shows first seen as the business’s own day', () => {
    // 03:30 UTC on the 15th is still the 14th in Toronto.
    table([source()]);
    expect(screen.getAllByText('Dec 14, 2026').length).toBeGreaterThan(0);
  });

  it('offers Import only where it applies, and no action column at all when nothing on the page can be imported', () => {
    table([source({ displayName: 'Sheet' }), source({ displayName: 'Calendar', resourceType: 'google_calendar' }), source({ displayName: 'Gone', availability: 'not_found', status: 'disabled' })], { mayImport: true });
    expect(screen.getAllByRole('link', { name: 'Import Sheet' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: /Import Calendar|Import Gone/ })).not.toBeInTheDocument();
    cleanup();
    table([source()], { mayImport: false });
    expect(screen.queryByRole('columnheader', { name: 'Actions' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Import/ })).not.toBeInTheDocument();
  });

  it('opens each source carrying the whole view it was opened from', () => {
    const row = source({ displayName: 'Leads' });
    table([row], { view: 'provider=google_workspace&sort=name&page=3' });
    expect(screen.getAllByRole('link', { name: 'Leads' })[0]).toHaveAttribute('href', `/organizations/org/library/sources/${row.id}?provider=google_workspace&sort=name&page=3`);
  });

  it('sorts by its headings, saying the current order, and toggles a sorted column', () => {
    table([source()], { sort: { current: 'name', hrefFor: (sort) => `/sources?sort=${sort}` } });
    const resource = screen.getByRole('columnheader', { name: /Resource/ });
    expect(resource).toHaveAttribute('aria-sort', 'ascending');
    expect(within(resource).getByRole('link', { name: 'Sort by Resource' })).toHaveAttribute('href', '/sources?sort=name-desc');
    const seen = screen.getByRole('columnheader', { name: /First seen/ });
    expect(seen).not.toHaveAttribute('aria-sort');
    expect(within(seen).getByRole('link')).toHaveAttribute('href', '/sources?sort=');
  });

  it('has no accessibility violations', async () => {
    const { container } = table([source(), source({ connectionStatus: 'disconnected', availability: 'account_disconnected' })], {
      mayImport: true, sort: { current: '', hrefFor: (sort) => `/sources?sort=${sort}` },
    });
    const violations = await runAxe(container);
    expect(violations, describeViolations(violations)).toEqual([]);
  });
});

describe('DataTable column widths', () => {
  it('folds two wide columns into one narrower one in the table, and keeps the wide ones in cards', () => {
    render(<DataTable rows={[{ id: '1' }]} rowKey={(row) => row.id} empty="None" columns={[
      { key: 'name', header: 'Name', emphasis: 'primary', cell: () => 'One' },
      { key: 'a', header: 'Wide A', visibility: 'wide-table-and-card', cell: () => 'A' },
      { key: 'both', header: 'Folded', visibility: 'narrow-table', cell: () => 'A and B' },
    ]} />);
    expect(screen.getByRole('columnheader', { name: 'Wide A' })).toHaveClass('hidden');
    expect(screen.getByRole('columnheader', { name: 'Folded' })).not.toHaveClass('hidden');
    const card = screen.getByRole('listitem');
    expect(within(card).getByText('Wide A')).toBeInTheDocument();
    expect(within(card).queryByText('Folded')).not.toBeInTheDocument();
  });
});

describe('ImportRunsTable', () => {
  const run = (overrides: Partial<ImportRun>): ImportRun => ({
    id: 'run1', resourceId: 'r1', mappingId: null, connectorKey: 'google_workspace', targetEntity: 'customer', status: 'completed',
    rowsSeen: 10, rowsCreated: 4, rowsUpdated: 3, rowsSkipped: 2, rowsFailed: 1, startedAt: '2026-12-15T03:30:00Z', finishedAt: null, ...overrides,
  });

  it('shows skipped and failed rows, the destination, a partial run as a warning and the business’s time', () => {
    const sheet = source({ id: 'r1', displayName: 'Prospects', connectionId: 'c2' });
    render(<ImportRunsTable organizationId="org" runs={[run({ status: 'completed_with_errors' })]} sources={new Map([['r1', sheet]])} accountNames={accounts} providers={new Map()} timeZone={ZONE} />);
    expect(screen.getByRole('columnheader', { name: 'Skipped' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Failed' })).toBeInTheDocument();
    expect(screen.getAllByText('CRM contacts').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Partly imported')[0]).toHaveClass('text-warning');
    expect(screen.getAllByText(/Dec 14, 2026/).length).toBeGreaterThan(0);
    // The run's own account, told apart from the other account with the same address.
    expect(screen.getAllByText('Google Sheets · owner@example.test · connected Dec 2, 2026').length).toBeGreaterThan(0);
  });

  it('names only the provider when the source is gone, never another account of it', () => {
    render(<ImportRunsTable organizationId="org" runs={[run({ status: 'failed' })]} sources={new Map()} accountNames={accounts} providers={new Map([['google_workspace', 'Google Workspace']])} timeZone={ZONE} />);
    expect(screen.getAllByText('Source no longer available').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Google Workspace').length).toBeGreaterThan(0);
    expect(screen.queryByText(/owner@example\.test/)).not.toBeInTheDocument();
    expect(screen.getAllByText('Failed').some((element) => element.classList.contains('text-danger'))).toBe(true);
  });
});
