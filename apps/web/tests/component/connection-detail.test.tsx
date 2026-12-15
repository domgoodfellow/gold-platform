// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IntegrationConnection } from '@/lib/domain/integrations/connections';
import type { Connector, ConnectorApp } from '@/lib/domain/integrations/connectors';
import type { SourceRecord } from '@/lib/domain/integrations/resources';

/**
 * One connection's page: what a check, a fresh connection and an assistant switch say afterwards,
 * and how the body presents the account, its access and its resources. Server actions and toasts
 * are substituted; what is tested is what each control sends back to the person and where.
 */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const actions = vi.hoisted(() => ({
  checkConnectionAction: vi.fn(),
  setAssistantAccessAction: vi.fn(),
  disconnectAction: vi.fn(async () => ({ error: null })),
}));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/features/integrations/connections/actions', () => actions);

const { ConnectionFeedback, ConnectionAlerts } = await import('@/features/integrations/connections/connection-feedback');
const { CheckConnectionForm, AssistantAccessForm } = await import('@/features/integrations/connections/connection-controls');
const { ConnectionDetail } = await import('@/features/integrations/connections/connection-detail');
const { readResourceQuery, resourceFilters, resourceView } = await import('@/features/integrations/connections/connection-presentation');
const { RESOURCE_PAGE_SIZE } = await import('@/lib/domain/integrations/resources');

const PATH = '/organizations/org/settings/connections/c1';

beforeEach(() => window.history.replaceState(null, '', PATH));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

function CheckPage({ needsAttention = false, listingFailedOnConnect = false }: { needsAttention?: boolean; listingFailedOnConnect?: boolean }) {
  return (
    <ConnectionFeedback connectedName={null}>
      <header><CheckConnectionForm organizationId="org" connectionId="c1" /></header>
      <main><ConnectionAlerts needsAttention={needsAttention} lastError={null} listingFailedOnConnect={listingFailedOnConnect} /></main>
    </ConnectionFeedback>
  );
}

const check = async () => { await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Check connection' })); }); };

describe('after connecting', () => {
  it('announces the connection once and removes the flag, so a refresh does not repeat it', () => {
    window.history.replaceState(null, '', `${PATH}?connected=1&q=leads`);
    const { rerender, unmount } = render(<ConnectionFeedback connectedName="Google Workspace"><p>Body</p></ConnectionFeedback>);
    rerender(<ConnectionFeedback connectedName="Google Workspace"><p>Body</p></ConnectionFeedback>);
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith('Google Workspace connected.', { id: 'connection-connected' });
    expect(window.location.search).toBe('?q=leads');
    expect(screen.queryByText('Connected.')).not.toBeInTheDocument();
    unmount();

    // The refreshed page no longer carries the flag.
    render(<ConnectionFeedback connectedName={null}><p>Body</p></ConnectionFeedback>);
    expect(toast.success).toHaveBeenCalledTimes(1);
  });

  it('says when the account signed in but its resources could not be listed, until a check lists them', async () => {
    window.history.replaceState(null, '', `${PATH}?discovery=failed`);
    actions.checkConnectionAction.mockImplementation(async () => ({ outcome: 'checked', resources: 4, at: Date.now() }));
    render(<CheckPage listingFailedOnConnect />);
    expect(screen.getByRole('alert')).toHaveTextContent('Resources could not be listed');
    await check();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(window.location.search).toBe('');
  });
});

describe('checking a connection', () => {
  it('confirms every successful check, not only the first', async () => {
    actions.checkConnectionAction.mockImplementation(async () => ({ outcome: 'checked', resources: 12, at: Date.now() }));
    render(<CheckPage />);
    await check();
    await check();
    expect(toast.success).toHaveBeenCalledTimes(2);
    expect(toast.success).toHaveBeenLastCalledWith('Connection checked. 12 resources found.');
    expect(screen.queryByText('Checked.')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('never reports a refresh when the sign-in worked but listing failed', async () => {
    actions.checkConnectionAction.mockResolvedValueOnce({ outcome: 'listing_failed', reason: 'Resource discovery exceeds the supported page limit.', at: 1 });
    render(<CheckPage />);
    await check();
    expect(toast.success).not.toHaveBeenCalled();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Resources were not refreshed');
    expect(alert).toHaveTextContent('Resource discovery exceeds the supported page limit.');
    // Shown in the body, never under the header's button.
    expect(within(screen.getByRole('banner')).queryByText(/page limit/)).not.toBeInTheDocument();
  });

  it('keeps a failed sign-in as an alert in the body until a check succeeds', async () => {
    actions.checkConnectionAction
      .mockResolvedValueOnce({ outcome: 'failed', error: 'Token has been expired or revoked.', at: 1 })
      .mockResolvedValueOnce({ outcome: 'checked', resources: 0, at: 2 });
    render(<CheckPage />);
    await check();
    expect(screen.getByRole('alert')).toHaveTextContent('This connection needs attention');
    expect(screen.getByRole('alert')).toHaveTextContent('Token has been expired or revoked.');
    expect(toast.success).not.toHaveBeenCalled();
    await check();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(toast.success).toHaveBeenCalledWith('Connection checked. 0 resources found.');
  });

  it('keeps its label while it runs, so the header does not move', async () => {
    let finish: (value: unknown) => void = () => undefined;
    actions.checkConnectionAction.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    render(<CheckPage />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Check connection' })); });
    const button = screen.getByRole('button', { name: 'Check connection' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    await act(async () => { finish({ outcome: 'checked', resources: 1, at: 3 }); });
    expect(toast.success).toHaveBeenCalledWith('Connection checked. 1 resource found.');
  });
});

describe("the assistant's access to a resource", () => {
  it('confirms a grant and a withdrawal, and keeps a refusal beside the switch', async () => {
    actions.setAssistantAccessAction
      .mockResolvedValueOnce({ error: null, allowed: true, at: 1 })
      .mockResolvedValueOnce({ error: null, allowed: false, at: 2 })
      .mockResolvedValueOnce({ error: 'You cannot change what the assistant may read here.', allowed: null, at: 3 });
    const { rerender } = render(<AssistantAccessForm organizationId="org" connectionId="c1" resourceId="r1" resourceName="Leads" allowed={false} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Let assistant read' })); });
    expect(toast.success).toHaveBeenLastCalledWith('The assistant can read Leads.');
    rerender(<AssistantAccessForm organizationId="org" connectionId="c1" resourceId="r1" resourceName="Leads" allowed />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stop assistant reading' })); });
    expect(toast.success).toHaveBeenLastCalledWith('The assistant can no longer read Leads.');
    rerender(<AssistantAccessForm organizationId="org" connectionId="c1" resourceId="r1" resourceName="Leads" allowed={false} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Let assistant read' })); });
    expect(toast.success).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('alert')).toHaveTextContent('You cannot change what the assistant may read here.');
    expect(actions.setAssistantAccessAction.mock.calls.map(([, form]) => (form as FormData).get('allowed'))).toEqual(['true', 'false', 'true']);
  });
});

describe('the connection body', () => {
  const apps: ConnectorApp[] = [
    { key: 'drive', name: 'Drive', displayOrder: 1, implementationState: 'partial' },
    { key: 'calendar', name: 'Calendar', displayOrder: 2, implementationState: 'partial' },
    { key: 'gmail', name: 'Gmail', displayOrder: 3, implementationState: 'planned' },
    { key: 'sheets', name: 'Sheets', displayOrder: 5, implementationState: 'partial' },
    { key: 'meet', name: 'Meet', displayOrder: 9, implementationState: 'planned' },
  ].map((entry) => ({ ...entry, id: entry.key, description: '', vendorStatus: null, docsUrl: null, features: [] }) as ConnectorApp);
  const connector = { key: 'google_workspace', name: 'Google Workspace', iconRef: null, apps } as unknown as Connector;
  const connection = {
    id: 'c1',
    connectorKey: 'google_workspace',
    accountLabel: 'owner@acme.test',
    status: 'active',
    scopes: ['openid', 'https://www.googleapis.com/auth/calendar.readonly', 'https://www.googleapis.com/auth/gmail.readonly'],
    lastError: null,
    lastVerifiedAt: '2026-12-14T15:30:00Z',
    createdAt: '2026-12-01T09:05:00Z',
  } as unknown as IntegrationConnection;
  let next = 0;
  const resource = (resourceType: string, displayName: string, metadata: { parent_id?: string } = {}, externalId = `x${next + 1}`, status: SourceRecord['status'] = 'active'): SourceRecord => ({
    id: `r${++next}`, connectionId: 'c1', resourceType, kindKey: resourceType, displayName, externalId, status, createdAt: '2026-12-01T00:00:00Z',
    parentExternalId: metadata.parent_id ?? null, connectorKey: 'google_workspace', accountLabel: 'owner@example.test', connectionStatus: 'active',
    connectionCreatedAt: '2026-11-01T00:00:00Z', sync: null, availability: status === 'active' ? 'available' : status === 'disabled' ? 'not_found' : 'needs_attention',
  });
  const RANK = { needs_attention: 1, active: 2, disabled: 3 } as const;

  /**
   * Stands in for the database: per-type counts and one page, filtered the way
   * `listResourceTypeCounts` and `listResourcePage` filter (their own behaviour is proven against
   * Postgres in `resource-pagination.test.ts`). The component is given only what they return.
   */
  const serverRead = (resources: SourceRecord[], search: Record<string, string>) => {
    const query = readResourceQuery(search);
    const matches = (r: SourceRecord) => r.displayName.toLowerCase().includes(query.q.toLowerCase());
    const resourceCounts = [...new Set(resources.map((r) => r.resourceType))].map((resourceType) => ({
      resourceType,
      total: resources.filter((r) => r.resourceType === resourceType).length,
      matching: resources.filter((r) => r.resourceType === resourceType && matches(r)).length,
    }));
    const filters = resourceFilters(resourceCounts, query, 'google_workspace', apps);
    const matching = resources
      .filter((r) => matches(r) && (!filters.resourceTypes || filters.resourceTypes.includes(r.resourceType)))
      .sort((a, b) => RANK[a.status] - RANK[b.status] || a.displayName.localeCompare(b.displayName) || a.id.localeCompare(b.id));
    const pageCount = Math.max(1, Math.ceil(matching.length / RESOURCE_PAGE_SIZE));
    const page = Math.min(query.page, pageCount);
    const parents = new Map(resources.flatMap((r) => (r.externalId ? [[`c1:${r.externalId}`, r.displayName] as [string, string]] : [])));
    const rows = matching.slice((page - 1) * RESOURCE_PAGE_SIZE, page * RESOURCE_PAGE_SIZE);
    return { resourceCounts, view: resourceView(filters, { rows, total: matching.length, page, pageSize: RESOURCE_PAGE_SIZE, pageCount }, parents) };
  };

  const renderBody = (resources: SourceRecord[], search: Record<string, string> = {}, granted = new Set<string>()) =>
    render(
      <ConnectionDetail
        organizationId="org"
        connectionId="c1"
        connection={connection}
        connector={connector}
        logoUrl={null}
        timezone="America/Toronto"
        path={PATH}
        {...serverRead(resources, search)}
        grantedResourceIds={granted}
        repositories={null}
        mayManage
        listingFailedOnConnect={false}
      />,
    );

  it('shows the account, when it connected and was verified in the business time zone, and access by application', () => {
    renderBody([]);
    const overview = screen.getByRole('region', { name: 'Overview' });
    expect(within(overview).getByText('owner@acme.test')).toBeVisible();
    expect(within(overview).getByRole('img', { name: 'Google Workspace' })).toBeInTheDocument();
    expect(within(overview).getByText('Dec 1, 2026, 4:05 a.m.')).toHaveAttribute('dateTime', '2026-12-01T09:05:00Z');
    expect(within(overview).getByText('Dec 14, 2026, 10:30 a.m.')).toBeInTheDocument();

    const access = screen.getByRole('region', { name: 'Access' });
    expect(within(access).getByText('Google Calendar')).toBeVisible();
    expect(within(access).getByRole('list', { name: 'Permissions for Gmail' })).toHaveTextContent('Read email');
    expect(within(access).getByText('Planned')).toBeVisible();
    // A catalogue app the account granted nothing in is not listed as if it were reached.
    expect(within(access).queryByText(/Meet/)).not.toBeInTheDocument();
    // The exact scope addresses stay in the closed disclosure until someone opens it.
    expect(within(access).queryByText(/googleapis/)).not.toBeInTheDocument();
    fireEvent.click(within(access).getByRole('button', { name: 'Technical scopes' }));
    expect(within(access).getByText('https://www.googleapis.com/auth/gmail.readonly')).toBeVisible();
  });

  it('says plainly when the account has no resources, without a toolbar to filter nothing', () => {
    renderBody([]);
    const section = screen.getByRole('region', { name: 'Resources' });
    expect(within(section).getAllByText('No resources found on this account.').length).toBeGreaterThan(0);
    expect(within(section).queryByRole('searchbox')).not.toBeInTheDocument();
  });

  it('filters by application with its mark, links each resource to its Library source, and pages the rest', () => {
    const folders = Array.from({ length: 30 }, (_, index) => resource('google_drive_folder', `Folder ${String(index).padStart(2, '0')}`, { parent_id: 'root' }));
    const resources = [resource('google_drive_folder', 'My Drive', {}, 'root'), ...folders, resource('google_sheet', 'Leads'), resource('google_calendar', 'Team')];
    renderBody(resources, { app: 'drive', page: '2' });
    const section = screen.getByRole('region', { name: 'Resources' });

    const scopes = within(section).getByRole('navigation', { name: 'Applications' });
    expect(within(scopes).getAllByRole('link').map((link) => link.textContent)).toEqual(['All 33', 'Google Calendar 1', 'Google Drive 31', 'Google Sheets 1']);
    expect(within(scopes).getByRole('link', { name: /Google Drive/ })).toHaveAttribute('aria-current', 'page');
    expect(within(scopes).getByRole('img', { name: 'Google Sheets' })).toBeInTheDocument();
    expect(within(section).getByRole('status')).toHaveTextContent('31 of 33 resources match');

    const pages = within(section).getByRole('navigation', { name: 'Resource pages' });
    expect(pages).toHaveTextContent('26–31 of 31');
    expect(within(pages).getByRole('link', { name: 'Previous' })).toHaveAttribute('href', `${PATH}?app=drive#resources`);
    // The last page has nowhere further to go; Next stays in place, disabled.
    expect(within(pages).getByRole('button', { name: 'Next' })).toBeDisabled();
    const folder = within(section).getAllByRole('link', { name: 'Folder 29' })[0]!;
    expect(folder).toHaveAttribute('href', `/organizations/org/library/sources/${folders[29]!.id}`);
    expect(within(section).getAllByText('in My Drive').length).toBeGreaterThan(0);
    expect(within(section).getAllByText('Drive folder').length).toBeGreaterThan(0);
  });

  it('lets the pager alone say the range when nothing is filtered, even on one page', () => {
    renderBody([resource('google_sheet', 'Leads'), resource('google_sheet', 'Stock')]);
    const section = screen.getByRole('region', { name: 'Resources' });
    expect(within(section).queryByRole('status')).not.toBeInTheDocument();
    expect(section).toHaveTextContent('1–2 of 2');
    expect(within(section).queryByRole('navigation', { name: 'Resource pages' })).not.toBeInTheDocument();
  });

  it('orders what needs attention first, then what is available, then what is no longer found, each by name', () => {
    renderBody([resource('google_sheet', 'Alpha', {}, 'a', 'disabled'), resource('google_sheet', 'Bravo'), resource('google_sheet', 'Charlie', {}, 'c', 'needs_attention'), resource('google_sheet', 'Able')]);
    const section = screen.getByRole('region', { name: 'Resources' });
    const names = within(section).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('link')[0]!.textContent);
    expect(names).toEqual(['Charlie', 'Able', 'Bravo', 'Alpha']);
    expect(within(section).getAllByText('No longer found').length).toBeGreaterThan(0);
  });

  it('keeps search and type together in the toolbar, with removable chips for what is applied', () => {
    const resources = [resource('google_sheet', 'Leads 2026'), resource('google_sheet', 'Stock'), resource('google_calendar', 'Leads calls')];
    renderBody(resources, { q: 'leads', type: 'google_sheet' });
    const section = screen.getByRole('region', { name: 'Resources' });
    const search = within(section).getByRole('search');
    expect(within(search).getByRole('searchbox', { name: 'Search resources' })).toHaveValue('leads');
    expect(within(section).getByRole('status')).toHaveTextContent('1 of 3 resources match');
    const chips = within(section).getByRole('group', { name: 'Active filters' });
    expect(within(chips).getByRole('link', { name: /Type: Spreadsheet/ })).toHaveAttribute('href', `${PATH}?q=leads#resources`);
    expect(within(chips).getByRole('link', { name: 'Reset' })).toHaveAttribute('href', `${PATH}#resources`);
  });
});
