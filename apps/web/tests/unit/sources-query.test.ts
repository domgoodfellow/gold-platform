import { describe, expect, it } from 'vitest';
import {
  EMPTY_QUERY,
  activeFilters,
  filterOptions,
  isCanonical,
  isFiltered,
  pageInput,
  readSourcesQuery,
  sourcesHref,
  viewQueryString,
} from '@/features/integrations/sources/sources-query';
import { accountNames, applicationLabel, kindGroupsByLabel, kindLabel, resourceKindLabel } from '@/features/integrations/resources/resource-presentation';
import { syncStatus } from '@/lib/domain/integrations/resources';

/**
 * Library → Sources as an address: values are checked against what the business holds,
 * contradictions are resolved toward the broader choice, a canonical address never redirects,
 * filters reset the page, unrelated parameters survive, and dates are the business's own days.
 */

const GOOGLE_A = '11111111-1111-4111-8111-111111111111';
const GOOGLE_B = '22222222-2222-4222-8222-222222222222';
const MICROSOFT = '33333333-3333-4333-8333-333333333333';
const accounts = [
  { id: GOOGLE_A, connectorKey: 'google_workspace' },
  { id: GOOGLE_B, connectorKey: 'google_workspace' },
  { id: MICROSOFT, connectorKey: 'microsoft_365' },
];
const facets = [
  { connectionId: null, resourceType: 'file_upload', kindKey: 'file_upload.csv', total: 2 },
  { connectionId: GOOGLE_A, resourceType: 'google_calendar', kindKey: 'google_calendar', total: 3 },
  { connectionId: GOOGLE_A, resourceType: 'google_sheet', kindKey: 'google_sheet', total: 1100 },
  { connectionId: GOOGLE_B, resourceType: 'google_drive_folder', kindKey: 'google_drive_folder', total: 4 },
  { connectionId: MICROSOFT, resourceType: 'microsoft_workbook', kindKey: 'microsoft_workbook', total: 5 },
];
const context = { accounts, facets };
const PATH = '/organizations/org/library/sources';

describe('readSourcesQuery', () => {
  it('reads a provider, then one of its accounts, then an application of that account', () => {
    const query = readSourcesQuery({ provider: 'google_workspace', account: GOOGLE_A, app: 'google_workspace.sheets' }, context);
    expect(query).toMatchObject({ provider: 'google_workspace', account: GOOGLE_A, app: 'google_workspace.sheets' });
    expect(pageInput('org', query, context, 'UTC')).toMatchObject({ connectorKey: 'google_workspace', connectionId: GOOGLE_A, resourceTypes: ['google_sheet'] });
  });

  it('drops an account of another provider, an application the account does not hold, and a type outside the application', () => {
    expect(readSourcesQuery({ provider: 'google_workspace', account: MICROSOFT }, context)).toMatchObject({ provider: 'google_workspace', account: '' });
    expect(readSourcesQuery({ account: GOOGLE_B, app: 'google_workspace.sheets' }, context)).toMatchObject({ account: GOOGLE_B, app: '' });
    expect(readSourcesQuery({ app: 'google_workspace.calendar', type: 'google_sheet' }, context)).toMatchObject({ app: 'google_workspace.calendar', type: '' });
  });

  it('keeps uploads apart from everything only a connection has', () => {
    const query = readSourcesQuery({ origin: 'uploaded', provider: 'google_workspace', account: GOOGLE_A, health: 'active', type: 'file_upload' }, context);
    expect(query).toMatchObject({ origin: 'uploaded', provider: '', account: '', health: '', type: 'file_upload' });
    expect(pageInput('org', query, context, 'UTC')).toMatchObject({ origin: 'uploaded', connectorKey: undefined, connectionId: undefined });
  });

  it('reads never synchronized as a filter of its own', () => {
    const query = readSourcesQuery({ sync: 'never' }, context);
    expect(query.sync).toBe('never');
    expect(activeFilters(PATH, { sync: 'never' }, query, { accounts: new Map(), providers: new Map() }).map((chip) => chip.label)).toEqual(['Synchronization: Never synchronized']);
  });

  it('ignores unknown values, repeated parameters and impossible dates, and orders a reversed range', () => {
    const query = readSourcesQuery({ provider: 'dropbox', account: 'not-an-id', availability: 'great', sync: ['off', 'failed'], seenFrom: '2026-02-30', syncedFrom: '2026-12-10', syncedTo: '2026-12-01', sort: 'random', page: '-2' }, context);
    expect(query).toEqual({ ...EMPTY_QUERY, syncedFrom: '2026-12-01', syncedTo: '2026-12-10' });
  });

  it('turns first-seen days into the business’s own midnight, across a daylight-saving change', () => {
    // Toronto leaves daylight saving on 2026-11-01: that day is 25 hours long.
    const query = readSourcesQuery({ seenFrom: '2026-11-01', seenTo: '2026-11-01' }, context);
    expect(pageInput('org', query, context, 'America/Toronto').firstSeen).toEqual({ from: '2026-11-01T04:00:00.000Z', before: '2026-11-02T05:00:00.000Z' });
  });
});

describe('Sources addresses', () => {
  it('writes the view in one order, starts a changed view on page 1, and keeps parameters it does not own', () => {
    const params = { q: 'leads', page: '4', importsPage: '2' };
    const query = readSourcesQuery(params, context);
    expect(sourcesHref(PATH, params, query, { sort: 'name' })).toBe(`${PATH}?q=leads&sort=name&importsPage=2`);
    expect(sourcesHref(PATH, params, query, { page: 5 })).toBe(`${PATH}?q=leads&page=5&importsPage=2`);
    expect(viewQueryString(query)).toBe('q=leads&page=4');
  });

  it('writes no empty parameter into a link, whether it came from the view or from elsewhere on the page', () => {
    const submitted = { q: '', provider: '', account: '', sort: '', from: '', to: '', importsPage: '3', other: '' };
    const query = readSourcesQuery(submitted, context);
    expect(sourcesHref(PATH, submitted, query, { page: 2 })).toBe(`${PATH}?page=2&importsPage=3`);
    expect(sourcesHref(PATH, submitted, query, { sort: 'name' })).toBe(`${PATH}?sort=name&importsPage=3`);
    expect(sourcesHref(PATH, { q: '', other: '' }, readSourcesQuery({ q: '' }, context), {})).toBe(PATH);
  });

  it('treats a submitted form’s empty fields as absent, and anything else that does not apply as not canonical', () => {
    const submitted = { q: 'leads', provider: '', account: '', sort: '' };
    expect(isCanonical(submitted, readSourcesQuery(submitted, context))).toBe(true);
    for (const params of [{ page: '1' }, { page: 'abc' }, { provider: 'dropbox' }, { q: ' leads ' }, { sort: ['name', 'oldest'] }]) {
      expect(isCanonical(params, readSourcesQuery(params, context))).toBe(false);
    }
  });

  it('lists each filter as a chip that removes only itself; removing an application removes its type too', () => {
    const params = { app: 'google_workspace.calendar', type: 'google_calendar', sync: 'failed', importsPage: '3' };
    const query = readSourcesQuery(params, context);
    const chips = activeFilters(PATH, params, query, { accounts: new Map(), providers: new Map() });
    expect(chips.map((chip) => chip.label)).toEqual(['Application: Google Calendar', 'Type: Google Calendar', 'Synchronization: Failed']);
    expect(chips[0]!.removeHref).toBe(`${PATH}?sync=failed&importsPage=3`);
    expect(chips[2]!.removeHref).toBe(`${PATH}?app=google_workspace.calendar&type=google_calendar&importsPage=3`);
    expect(isFiltered(query)).toBe(true);
    expect(isFiltered({ ...EMPTY_QUERY, sort: 'name', page: 3 })).toBe(false);
  });
});

describe('filterOptions', () => {
  const names = { accounts: new Map([[GOOGLE_A, 'a@example.test'], [GOOGLE_B, 'b@example.test'], [MICROSOFT, 'a@example.test']]), providers: new Map([['google_workspace', 'Google Workspace'], ['microsoft_365', 'Microsoft 365']]) };

  it('offers only what the business holds, narrowed by the broader choices', () => {
    const all = filterOptions(EMPTY_QUERY, context, names);
    expect(all.providers.map((option) => option.label)).toEqual(['Google Workspace', 'Microsoft 365']);
    expect(all.accounts.map((option) => option.label)).toEqual(['a@example.test · Google Workspace', 'a@example.test · Microsoft 365', 'b@example.test · Google Workspace']);
    const google = filterOptions(readSourcesQuery({ provider: 'google_workspace' }, context), context, names);
    expect(google.accounts.map((option) => option.value)).toEqual([GOOGLE_A, GOOGLE_B]);
    expect(google.apps.map((option) => option.label)).toEqual(['Google Calendar', 'Google Drive', 'Google Sheets']);
    const oneAccount = filterOptions(readSourcesQuery({ account: GOOGLE_A }, context), context, names);
    expect(oneAccount.apps.map((option) => option.label)).toEqual(['Google Calendar', 'Google Sheets']);
  });
});

describe('shared resource vocabulary', () => {
  it('names a resource by what people call it, an upload by its format', () => {
    expect(resourceKindLabel('google_sheet')).toBe('Google Sheets');
    expect(resourceKindLabel('microsoft_workbook')).toBe('Microsoft Excel');
    expect(resourceKindLabel('cloudflare_zone')).toBe('Cloudflare DNS zone');
    expect(resourceKindLabel('file_upload', 'Leads.CSV')).toBe('Uploaded CSV');
    expect(resourceKindLabel('file_upload', 'notes')).toBe('Uploaded file');
    expect(resourceKindLabel('some_new_thing')).toBe('Some new thing');
    expect(applicationLabel('microsoft_365.excel')).toBe('Excel');
  });

  it('tells two connections of one account apart without reading anything into the address', () => {
    const names = accountNames([
      { id: 'aaaa-1', connectorKey: 'google_workspace', accountLabel: 'Owner@Example.test', createdAt: '2026-11-01T12:00:00Z' },
      { id: 'bbbb-2', connectorKey: 'google_workspace', accountLabel: 'owner@example.test', createdAt: '2026-12-02T12:00:00Z' },
      { id: 'cccc-3', connectorKey: 'google_workspace', accountLabel: 'owner@example.test', createdAt: '2026-12-02T13:00:00Z' },
      { id: 'dddd-4', connectorKey: 'microsoft_365', accountLabel: 'owner@example.test', createdAt: '2026-12-02T12:00:00Z' },
      { id: 'eeee-5', connectorKey: 'cloudflare', accountLabel: null, createdAt: '2026-12-02T12:00:00Z' },
    ], 'UTC', new Map([['cloudflare', 'Cloudflare']]));
    expect(names.get('aaaa-1')).toBe('Owner@Example.test · connected Nov 1, 2026');
    expect(names.get('bbbb-2')).toBe('owner@example.test · connected Dec 2, 2026 · bbbb');
    expect(names.get('cccc-3')).toBe('owner@example.test · connected Dec 2, 2026 · cccc');
    // Another provider's account with the same address is a different thing, already told apart by its provider.
    expect(names.get('dddd-4')).toBe('owner@example.test');
    expect(names.get('eeee-5')).toBe('Cloudflare account');
  });

  it('reads no synchronization record as off, never as a failure', () => {
    expect(syncStatus({ resourceType: 'google_sheet', sync: null })).toBe('off');
    expect(syncStatus({ resourceType: 'google_sheet', sync: { enabled: false, state: 'error', lastSuccessAt: null } })).toBe('off');
    expect(syncStatus({ resourceType: 'google_sheet', sync: { enabled: true, state: 'error', lastSuccessAt: null } })).toBe('failed');
    expect(syncStatus({ resourceType: 'google_sheet', sync: { enabled: true, state: 'pending', lastSuccessAt: null } })).toBe('waiting');
    expect(syncStatus({ resourceType: 'file_upload', sync: null })).toBe('not_applicable');
  });
});

describe('the type order follows the labels a person reads', () => {
  it('groups kinds that read the same and orders the groups alphabetically, an unknown type by its words', () => {
    const groups = kindGroupsByLabel(['google_sheet', 'file_upload.xlsx', 'cloudflare_zone', 'file_upload.xls', 'zz_new_kind', 'file_upload.pdf', 'file_upload.', 'google_calendar', 'file_upload.csv', 'google_sheet']);
    expect(groups.map((group) => kindLabel(group[0]!))).toEqual(['Cloudflare DNS zone', 'Google Calendar', 'Google Sheets', 'Uploaded CSV', 'Uploaded file', 'Uploaded spreadsheet', 'Zz new kind']);
    expect(groups.find((group) => group.includes('file_upload.xls'))).toEqual(['file_upload.xls', 'file_upload.xlsx']);
    expect(groups.find((group) => group.includes('file_upload.pdf'))).toEqual(['file_upload.', 'file_upload.pdf']);
    // By internal key, every upload (file_upload.*) would have come before Google Calendar.
    expect(kindLabel('constructor')).toBe('Constructor');
  });
});
