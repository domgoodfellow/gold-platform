import type { IntegrationConnection } from '@/lib/domain/integrations/connections';
import type { ConnectorApp } from '@/lib/domain/integrations/connectors';
import { readPageParam } from '@/lib/route/pagination';
import type { IntegrationResource, ResourcePage, ResourceTypeCount } from '@/lib/domain/integrations/resources';

/**
 * How a connection and what it reaches read on screen. Pure presentation over facts the API
 * recorded: nothing here decides access, and nothing is invented. An application, a type or a
 * permission is shown only when the connection actually holds it or discovery actually found it.
 */

export const CONNECTION_STATUS: Record<IntegrationConnection['status'], { label: string; tone: 'success' | 'danger' | 'neutral' }> = {
  connecting: { label: 'Connecting', tone: 'neutral' },
  active: { label: 'Connected', tone: 'success' },
  needs_attention: { label: 'Needs attention', tone: 'danger' },
  disconnected: { label: 'Disconnected', tone: 'neutral' },
};

export const RESOURCE_STATUS: Record<IntegrationResource['status'], { label: string; tone: 'success' | 'danger' | 'neutral' }> = {
  active: { label: 'Available', tone: 'success' },
  needs_attention: { label: 'Needs attention', tone: 'danger' },
  // Not found by the last listing: removed, moved out of reach, or no longer shared.
  disabled: { label: 'No longer found', tone: 'neutral' },
};

/** A suite's applications by their catalogue key, in the names people know them by. */
const APP_NAMES: Record<string, Record<string, string>> = {
  google_workspace: {
    calendar: 'Google Calendar',
    drive: 'Google Drive',
    sheets: 'Google Sheets',
    gmail: 'Gmail',
    people: 'Google Contacts',
  },
  microsoft_365: { calendar: 'Outlook Calendar', onedrive: 'OneDrive', excel: 'Excel', outlook: 'Outlook' },
};

/** Each discovered resource type: what to call one, and which application of its suite it belongs to. */
const RESOURCE_KINDS: Record<string, { label: string; app?: string }> = {
  google_calendar: { label: 'Calendar', app: 'calendar' },
  google_drive: { label: 'Drive', app: 'drive' },
  google_drive_folder: { label: 'Drive folder', app: 'drive' },
  google_sheet: { label: 'Spreadsheet', app: 'sheets' },
  microsoft_calendar: { label: 'Calendar', app: 'calendar' },
  microsoft_drive: { label: 'OneDrive', app: 'onedrive' },
  microsoft_drive_folder: { label: 'OneDrive folder', app: 'onedrive' },
  microsoft_workbook: { label: 'Workbook', app: 'excel' },
  dropbox_folder: { label: 'Folder' },
  notion_database: { label: 'Database' },
  slack_channel: { label: 'Channel' },
  hubspot_pipeline: { label: 'Pipeline' },
  cloudflare_zone: { label: 'DNS zone' },
  file_upload: { label: 'Uploaded file' },
};

const sentence = (value: string) => {
  const words = value.replace(/_/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export function resourceTypeLabel(resourceType: string): string {
  return RESOURCE_KINDS[resourceType]?.label ?? sentence(resourceType);
}

/** The application a resource type belongs to, or null for a single-application connector. */
export function resourceApp(resourceType: string): string | null {
  return RESOURCE_KINDS[resourceType]?.app ?? null;
}

export function appName(connectorKey: string, appKey: string, catalogue: readonly ConnectorApp[] = []): string {
  return APP_NAMES[connectorKey]?.[appKey] ?? catalogue.find((app) => app.key === appKey)?.name ?? sentence(appKey);
}

// --- Permissions -------------------------------------------------------------------------

/**
 * Each OAuth scope a connector asks for, in words, and the application it belongs to. A scope with
 * no application belongs to the account as a whole (who signed in). An unknown scope is still
 * shown, by its own text, so nothing the account granted is hidden.
 */
const SCOPES: Record<string, Record<string, { label: string; app?: string }>> = {
  google_workspace: {
    openid: { label: 'Confirm who signed in' },
    email: { label: 'See the email address' },
    profile: { label: 'See the name and picture' },
    'https://www.googleapis.com/auth/userinfo.email': { label: 'See the email address' },
    'https://www.googleapis.com/auth/userinfo.profile': { label: 'See the name and picture' },
    'https://www.googleapis.com/auth/calendar.readonly': { label: 'See calendars and events', app: 'calendar' },
    'https://www.googleapis.com/auth/calendar.events': { label: 'Create and change events', app: 'calendar' },
    'https://www.googleapis.com/auth/drive.readonly': { label: 'See files and folders', app: 'drive' },
    'https://www.googleapis.com/auth/spreadsheets.readonly': { label: 'See spreadsheets', app: 'sheets' },
    'https://www.googleapis.com/auth/gmail.readonly': { label: 'Read email', app: 'gmail' },
    'https://www.googleapis.com/auth/contacts.readonly': { label: 'See contacts', app: 'people' },
  },
  microsoft_365: {
    openid: { label: 'Confirm who signed in' },
    email: { label: 'See the email address' },
    profile: { label: 'See the name' },
    offline_access: { label: 'Stay signed in' },
    'User.Read': { label: 'See the signed-in profile' },
    'Calendars.Read': { label: 'See calendars and events', app: 'calendar' },
    'Files.Read': { label: 'See files', app: 'onedrive' },
    'Files.ReadWrite': { label: 'See and change files', app: 'onedrive' },
    'Mail.Read': { label: 'Read email', app: 'outlook' },
  },
  hubspot: {
    oauth: { label: 'Confirm who signed in' },
    'crm.objects.contacts.read': { label: 'See contacts' },
    'crm.objects.companies.read': { label: 'See companies' },
    'crm.objects.deals.read': { label: 'See deals' },
  },
  slack: {
    'channels:read': { label: 'See channels' },
    'channels:history': { label: 'Read channel messages' },
    'chat:write': { label: 'Post messages' },
  },
  dropbox: {
    'account_info.read': { label: 'See account details' },
    'files.metadata.read': { label: 'See file and folder names' },
  },
  cloudflare: {
    'zone.read': { label: 'See zones' },
    'dns.read': { label: 'See DNS records' },
    'dns.write': { label: 'Change DNS records' },
    'user-details.read': { label: 'See account details' },
  },
};

/** Microsoft may report a scope as a full Graph address; its last part is the scope's name. */
const scopeName = (scope: string) => scope.replace(/^https:\/\/graph\.microsoft\.com\//, '');

export type AccessGroup = {
  /** Null for what the account as a whole granted. */
  appKey: string | null;
  name: string;
  permissions: string[];
  /** Discovered resources that belong to this application. */
  resources: number;
  /** What GildOps runs for this application, from the catalogue; null when the catalogue does not list it. */
  support: ConnectorApp['implementationState'] | null;
};

/**
 * What this connection may do, grouped by application: the permissions the account granted, how
 * many resources discovery found there, and how much of that application GildOps runs. An
 * application appears only when the account granted it something or discovery found something in
 * it, so a catalogue entry alone never reads as access.
 */
export function accessGroups(input: {
  connectorKey: string;
  connectorName: string;
  scopes: readonly string[];
  /** How many resources of each type discovery found on the connection, counted over the whole inventory. */
  resourceCounts: readonly Pick<ResourceTypeCount, 'resourceType' | 'total'>[];
  catalogue: readonly ConnectorApp[];
}): AccessGroup[] {
  const known = SCOPES[input.connectorKey] ?? {};
  const permissions = new Map<string | null, string[]>();
  for (const scope of input.scopes) {
    const entry = known[scope] ?? known[scopeName(scope)];
    const key = entry?.app ?? null;
    const label = entry?.label ?? scope;
    const list = permissions.get(key) ?? [];
    if (!list.includes(label)) list.push(label);
    permissions.set(key, list);
  }

  const found = new Map<string, number>();
  for (const { resourceType, total } of input.resourceCounts) {
    const app = resourceApp(resourceType);
    if (app && total > 0) found.set(app, (found.get(app) ?? 0) + total);
  }

  const order = (key: string) => {
    const index = input.catalogue.findIndex((app) => app.key === key);
    return index === -1 ? Number.MAX_SAFE_INTEGER : input.catalogue[index]!.displayOrder;
  };
  const appKeys = [...new Set([...permissions.keys(), ...found.keys()])].filter((key): key is string => key !== null).sort((a, b) => order(a) - order(b));

  const groups: AccessGroup[] = appKeys.map((key) => ({
    appKey: key,
    name: appName(input.connectorKey, key, input.catalogue),
    permissions: permissions.get(key) ?? [],
    resources: found.get(key) ?? 0,
    support: input.catalogue.find((app) => app.key === key)?.implementationState ?? null,
  }));

  const account = permissions.get(null);
  if (account?.length) {
    // A single-application connector's resources belong to the account as a whole.
    const unassigned = input.resourceCounts.reduce((sum, { resourceType, total }) => sum + (resourceApp(resourceType) === null ? total : 0), 0);
    groups.push({ appKey: null, name: input.connectorName, permissions: account, resources: unassigned, support: null });
  }
  return groups;
}

// --- Resource inventory ------------------------------------------------------------------

export type ResourceQuery = { q: string; app: string; type: string; page: number };

const one = (value: string | string[] | undefined) => (typeof value === 'string' ? value : '');

export function readResourceQuery(params: Record<string, string | string[] | undefined>): ResourceQuery {
  return { q: one(params.q).trim().slice(0, 200), app: one(params.app), type: one(params.type), page: readPageParam(params.page) };
}

export type ResourceOption = { key: string; label: string; count: number };

/**
 * The inventory's filters as they apply, worked out from counts the database made over the whole
 * connection: which applications and types to offer and how many match each, and which types the
 * page read should be limited to.
 */
export type ResourceFilters = {
  /** Applications present, with how many match the search in each. Empty when there is only one. */
  apps: ResourceOption[];
  /** Types present in the chosen application, with how many match. Empty when there is only one. */
  types: ResourceOption[];
  /** The query as applied: an application or type that is not present is ignored. */
  applied: Omit<ResourceQuery, 'page'>;
  /** The types the page read is limited to; undefined for every type. */
  resourceTypes: string[] | undefined;
};

export type ResourceView = Omit<ResourceFilters, 'applied' | 'resourceTypes'> & {
  /** The query as applied, with the page actually shown (a page past the end is the last page). */
  applied: ResourceQuery;
  rows: IntegrationResource[];
  /** How many match every filter, across all pages. */
  total: number;
  pages: number;
  pageSize: number;
  /** The folder each resource sits in, where discovery recorded it and the folder was found too. */
  parentName: (resource: IntegrationResource) => string | null;
};

const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

/** The folder a resource sits in, by the provider's own id, where discovery recorded one. */
export function parentId(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const value = (metadata as Record<string, unknown>).parent_id;
  return typeof value === 'string' && value ? value : null;
}

/**
 * Search, then application, then type — so the counts, the rows and the pages always agree. The
 * counts come from `listResourceTypeCounts`, so they describe every resource on the connection,
 * not only the page on screen.
 */
export function resourceFilters(counts: readonly ResourceTypeCount[], query: ResourceQuery, connectorKey: string, catalogue: readonly ConnectorApp[] = []): ResourceFilters {
  const present = counts.filter((count) => count.total > 0);

  const appCounts = new Map<string, number>();
  for (const { resourceType, matching } of present) {
    const app = resourceApp(resourceType);
    if (app) appCounts.set(app, (appCounts.get(app) ?? 0) + matching);
  }
  const app = appCounts.has(query.app) ? query.app : '';
  const apps = appCounts.size > 1
    ? [...appCounts].map(([key, count]) => ({ key, label: appName(connectorKey, key, catalogue), count })).sort((a, b) => collator.compare(a.label, b.label))
    : [];

  const typeCounts = new Map<string, number>();
  for (const { resourceType, matching } of present) {
    if (!app || resourceApp(resourceType) === app) typeCounts.set(resourceType, matching);
  }
  const type = typeCounts.has(query.type) ? query.type : '';
  const types = typeCounts.size > 1
    ? [...typeCounts].map(([key, count]) => ({ key, label: resourceTypeLabel(key), count })).sort((a, b) => collator.compare(a.label, b.label))
    : [];

  return {
    apps,
    types,
    applied: { q: query.q, app, type },
    resourceTypes: type ? [type] : app ? [...typeCounts.keys()] : undefined,
  };
}

/** The filters, the page the database returned, and the names of the folders its rows sit in, as one view. */
export function resourceView(filters: ResourceFilters, page: ResourcePage, parents: ReadonlyMap<string, string>): ResourceView {
  return {
    apps: filters.apps,
    types: filters.types,
    applied: { ...filters.applied, page: page.page },
    rows: page.rows,
    total: page.total,
    pages: page.pageCount,
    pageSize: page.pageSize,
    parentName: (resource) => {
      const id = parentId(resource.metadata);
      return id ? parents.get(id) ?? null : null;
    },
  };
}

/** The connection page's address with these inventory filters, landing on the Resources section. */
export function resourceHref(path: string, query: Partial<ResourceQuery>): string {
  const params = new URLSearchParams();
  if (query.q) params.set('q', query.q);
  if (query.app) params.set('app', query.app);
  if (query.type) params.set('type', query.type);
  if (query.page && query.page > 1) params.set('page', String(query.page));
  return `${path}${params.size ? `?${params}` : ''}#resources`;
}
