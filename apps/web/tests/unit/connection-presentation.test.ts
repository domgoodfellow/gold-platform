import { describe, expect, it } from 'vitest';
import {
  accessGroups,
  parentId,
  readResourceQuery,
  resourceFilters,
  resourceHref,
  resourceTypeLabel,
  resourceView,
} from '@/features/integrations/connections/connection-presentation';
import type { ConnectorApp } from '@/lib/domain/integrations/connectors';
import type { ResourceTypeCount, SourceRecord } from '@/lib/domain/integrations/resources';

/**
 * A connection page's inventory and access, as presentation over what the API recorded: filters
 * apply before pages, only what was discovered or granted is offered, and a catalogue entry alone
 * never reads as access. The counts here are what `listResourceTypeCounts` returns; the rows,
 * their order and their pages are the database's, proven in `resource-pagination.test.ts`.
 */

let next = 0;
/** A row as `listResourcePage` returns it; `metadata.parent_id` is what discovery recorded, read by the view as `parentExternalId`. */
const resource = (resourceType: string, displayName: string, extra: Partial<SourceRecord> & { metadata?: { parent_id?: string } } = {}): SourceRecord => {
  const { metadata, ...rest } = extra;
  return {
    id: `r${++next}`, connectionId: 'c1', resourceType, displayName, externalId: `x${next}`, status: 'active', createdAt: '2026-12-01T00:00:00Z',
    parentExternalId: metadata?.parent_id ?? null, connectorKey: 'google_workspace', accountLabel: null, connectionStatus: 'active',
    connectionCreatedAt: null, sync: null, availability: 'available', kindKey: resourceType, ...rest,
  };
};

const app = (key: string, name: string, displayOrder: number, implementationState: ConnectorApp['implementationState']): ConnectorApp =>
  ({ id: key, key, name, description: '', displayOrder, implementationState, vendorStatus: null, docsUrl: null, features: [] });

const GOOGLE_APPS = [
  app('drive', 'Drive', 1, 'partial'),
  app('calendar', 'Calendar', 2, 'partial'),
  app('gmail', 'Gmail', 3, 'planned'),
  app('docs', 'Docs', 4, 'planned'),
  app('sheets', 'Sheets', 5, 'partial'),
  app('people', 'People', 14, 'planned'),
  app('meet', 'Meet', 9, 'planned'),
];

const query = (overrides: Partial<ReturnType<typeof readResourceQuery>> = {}) => ({ q: '', app: '', type: '', page: 1, ...overrides });

/** Per-type counts as the database makes them: every resource of the type, and those whose name contains the search. */
const countsOf = (resources: readonly SourceRecord[], search = ''): ResourceTypeCount[] =>
  [...new Set(resources.map((r) => r.resourceType))].map((resourceType) => ({
    resourceType,
    total: resources.filter((r) => r.resourceType === resourceType).length,
    matching: resources.filter((r) => r.resourceType === resourceType && r.displayName.toLowerCase().includes(search.toLowerCase())).length,
  }));

describe('resource types', () => {
  it('reads each discovered type in plain words, and an unknown one as a sentence', () => {
    expect(resourceTypeLabel('google_calendar')).toBe('Calendar');
    expect(resourceTypeLabel('google_drive_folder')).toBe('Drive folder');
    expect(resourceTypeLabel('google_sheet')).toBe('Spreadsheet');
    expect(resourceTypeLabel('microsoft_workbook')).toBe('Workbook');
    expect(resourceTypeLabel('zendesk_brand')).toBe('Zendesk brand');
  });
});

describe('the resource inventory', () => {
  const inventory = [
    resource('google_drive_folder', 'My Drive', { externalId: 'root' }),
    resource('google_drive_folder', 'Clients', { externalId: 'f-clients', metadata: { parent_id: 'root' } }),
    resource('google_drive_folder', 'Invoices', { externalId: 'f-inv-a', metadata: { parent_id: 'f-clients' } }),
    resource('google_drive_folder', 'Invoices', { externalId: 'f-inv-b', metadata: { parent_id: 'root' } }),
    resource('google_sheet', 'Leads 2026', { metadata: { parent_id: 'f-clients' } }),
    resource('google_sheet', 'Invoices summary', { metadata: { parent_id: 'shared-folder-not-found' } }),
    resource('google_calendar', 'Team'),
    resource('google_calendar', 'Old rota', { status: 'disabled' }),
  ];

  it('offers only the applications and types that were discovered, with how many each holds', () => {
    const filters = resourceFilters(countsOf(inventory), query(), 'google_workspace', GOOGLE_APPS);
    expect(filters.apps).toEqual([
      { key: 'calendar', label: 'Google Calendar', count: 2 },
      { key: 'drive', label: 'Google Drive', count: 4 },
      { key: 'sheets', label: 'Google Sheets', count: 2 },
    ]);
    // No Gmail, Docs or Contacts: the connector never discovered any.
    expect(filters.types.map((type) => type.label)).toEqual(['Calendar', 'Drive folder', 'Spreadsheet']);
    // No application or type chosen: the page read is not limited by type.
    expect(filters.resourceTypes).toBeUndefined();
  });

  it('applies search, application and type together, and counts what remains in each', () => {
    const filters = resourceFilters(countsOf(inventory, 'invoices'), query({ q: 'invoices', app: 'drive', type: 'google_drive_folder' }), 'google_workspace', GOOGLE_APPS);
    expect(filters.applied).toEqual({ q: 'invoices', app: 'drive', type: 'google_drive_folder' });
    expect(filters.resourceTypes).toEqual(['google_drive_folder']);
    // Application counts follow the search; the chosen application has only one type, so no type filter is offered.
    expect(filters.apps.find((entry) => entry.key === 'sheets')?.count).toBe(1);
    expect(filters.apps.find((entry) => entry.key === 'calendar')?.count).toBe(0);
    expect(filters.types).toEqual([]);
  });

  it('limits the page read to the chosen application\'s types', () => {
    const filters = resourceFilters(countsOf(inventory), query({ app: 'drive' }), 'google_workspace', GOOGLE_APPS);
    expect(filters.resourceTypes).toEqual(['google_drive_folder']);
    const microsoft = resourceFilters(countsOf([resource('microsoft_drive', 'OneDrive'), resource('microsoft_drive_folder', 'Shared'), resource('microsoft_workbook', 'Stock')]), query({ app: 'onedrive' }), 'microsoft_365');
    expect(microsoft.resourceTypes).toEqual(['microsoft_drive', 'microsoft_drive_folder']);
  });

  it('names the folder each item sits in, so two folders with one name can be told apart', () => {
    const rows = inventory.filter((row) => row.displayName.toLowerCase().includes('invoices'));
    const parents = new Map(inventory.flatMap((row) => (row.externalId ? [[`c1:${row.externalId}`, row.displayName] as [string, string]] : [])));
    const view = resourceView(resourceFilters(countsOf(inventory, 'invoices'), query({ q: 'invoices' }), 'google_workspace', GOOGLE_APPS), { rows, total: rows.length, page: 1, pageSize: 25, pageCount: 1 }, parents);
    expect(view.rows.map((row) => [row.displayName, view.parentName(row)])).toEqual([
      ['Invoices', 'Clients'],
      ['Invoices', 'My Drive'],
      ['Invoices summary', null],
    ]);
    expect(parentId({ parent_id: 'root' })).toBe('root');
    expect(parentId({ parent_id: '' })).toBeNull();
    expect(parentId(null)).toBeNull();
  });

  it('ignores an application or type that is not present, and shows the page the database returned', () => {
    const filters = resourceFilters(countsOf(inventory), query({ app: 'gmail', type: 'gmail_label', page: 9 }), 'google_workspace', GOOGLE_APPS);
    expect(filters.applied).toEqual({ q: '', app: '', type: '' });
    expect(filters.resourceTypes).toBeUndefined();
    // A page past the end comes back from the query as the last page; the view keeps what it was given.
    const view = resourceView(filters, { rows: [], total: 8, page: 1, pageSize: 25, pageCount: 1 }, new Map());
    expect(view.applied).toEqual({ q: '', app: '', type: '', page: 1 });
    expect(view.total).toBe(8);
  });

  it('counts the whole inventory, not only one page of it', () => {
    const many = Array.from({ length: 2101 }, (_, index) => resource(index % 2 ? 'google_sheet' : 'google_drive_folder', `Item ${String(index).padStart(4, '0')}`));
    const filters = resourceFilters(countsOf(many), query({ app: 'sheets' }), 'google_workspace', GOOGLE_APPS);
    expect(filters.apps).toEqual([
      { key: 'drive', label: 'Google Drive', count: 1051 },
      { key: 'sheets', label: 'Google Sheets', count: 1050 },
    ]);
    expect(filters.resourceTypes).toEqual(['google_sheet']);
  });

  it('never offers a type the counts say has no resources', () => {
    const filters = resourceFilters([{ resourceType: 'google_drive', total: 0, matching: 0 }, ...countsOf(inventory)], query({ type: 'google_drive' }), 'google_workspace', GOOGLE_APPS);
    expect(filters.types.map((type) => type.key)).not.toContain('google_drive');
    expect(filters.applied.type).toBe('');
  });

  it('offers no application filter for a connector with one application', () => {
    const filters = resourceFilters(countsOf([resource('slack_channel', '#general'), resource('slack_channel', '#ops')]), query(), 'slack');
    expect(filters.apps).toEqual([]);
    expect(filters.types).toEqual([]);
  });

  it('reads its filters from the address and writes them back, landing on the section', () => {
    expect(readResourceQuery({ q: '  leads ', app: 'sheets', page: '3', type: ['a', 'b'] })).toEqual({ q: 'leads', app: 'sheets', type: '', page: 3 });
    expect(readResourceQuery({ page: 'x' }).page).toBe(1);
    expect(readResourceQuery({ page: '-2' }).page).toBe(1);
    expect(readResourceQuery({ page: '2.5' }).page).toBe(1);
    expect(resourceHref('/c', { q: 'a b', app: 'drive', page: 2 })).toBe('/c?q=a+b&app=drive&page=2#resources');
    expect(resourceHref('/c', { page: 1 })).toBe('/c#resources');
  });
});

describe('access by application', () => {
  const scopes = [
    'openid',
    'https://www.googleapis.com/auth/userinfo.email',
    'https://www.googleapis.com/auth/calendar.readonly',
    'https://www.googleapis.com/auth/calendar.events',
    'https://www.googleapis.com/auth/drive.readonly',
    'https://www.googleapis.com/auth/spreadsheets.readonly',
    'https://www.googleapis.com/auth/gmail.readonly',
    'https://www.googleapis.com/auth/contacts.readonly',
  ];

  it('groups permissions by application, says how far GildOps supports each, and counts what was found there', () => {
    const groups = accessGroups({
      connectorKey: 'google_workspace',
      connectorName: 'Google Workspace',
      scopes,
      resourceCounts: countsOf([resource('google_calendar', 'Team'), resource('google_sheet', 'Leads'), resource('google_sheet', 'Stock')]),
      catalogue: GOOGLE_APPS,
    });
    expect(groups.map((group) => [group.name, group.support, group.resources, group.permissions])).toEqual([
      ['Google Drive', 'partial', 0, ['See files and folders']],
      ['Google Calendar', 'partial', 1, ['See calendars and events', 'Create and change events']],
      ['Gmail', 'planned', 0, ['Read email']],
      ['Google Sheets', 'partial', 2, ['See spreadsheets']],
      ['Google Contacts', 'planned', 0, ['See contacts']],
      ['Google Workspace', null, 0, ['Confirm who signed in', 'See the email address']],
    ]);
  });

  it('never lists a catalogue application the account granted nothing in and discovery found nothing in', () => {
    const groups = accessGroups({ connectorKey: 'google_workspace', connectorName: 'Google Workspace', scopes: ['openid'], resourceCounts: [], catalogue: GOOGLE_APPS });
    expect(groups.map((group) => group.name)).toEqual(['Google Workspace']);
  });

  it('shows an application whose resources were found through another permission as having none of its own', () => {
    const groups = accessGroups({
      connectorKey: 'google_workspace',
      connectorName: 'Google Workspace',
      scopes: ['https://www.googleapis.com/auth/drive.readonly'],
      resourceCounts: countsOf([resource('google_sheet', 'Leads')]),
      catalogue: GOOGLE_APPS,
    });
    expect(groups.find((group) => group.appKey === 'sheets')).toMatchObject({ permissions: [], resources: 1 });
  });

  it('keeps a scope it has no words for, by its own text, and reads a full Graph address by its name', () => {
    const groups = accessGroups({
      connectorKey: 'microsoft_365',
      connectorName: 'Microsoft 365',
      scopes: ['https://graph.microsoft.com/Calendars.Read', 'Sites.Read.All'],
      resourceCounts: [],
      catalogue: [],
    });
    expect(groups).toEqual([
      { appKey: 'calendar', name: 'Outlook Calendar', permissions: ['See calendars and events'], resources: 0, support: null },
      { appKey: null, name: 'Microsoft 365', permissions: ['Sites.Read.All'], resources: 0, support: null },
    ]);
  });
});
