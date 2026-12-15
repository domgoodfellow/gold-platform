import type { IntegrationConnection } from '@/lib/domain/integrations/connections';
import type { ConnectorApp } from '@/lib/domain/integrations/connectors';
import type { IntegrationResource, SourceAvailability, SyncFailure, SyncFilter, SyncStatus } from '@/lib/domain/integrations/resources';
import { UPLOAD_KIND_PREFIX, kindKey } from '@/lib/domain/integrations/resource-kinds';

/**
 * How a resource and the account it came from read on screen, wherever they appear (Library →
 * Sources, a source's page, a connection's Resources). Pure presentation over facts the API
 * recorded: nothing here decides access, and nothing is invented. Four facts stay apart: the
 * provider (the connector: Google Workspace), the application inside it (Google Sheets), the type
 * of thing (Spreadsheet) and the connected account (an address the provider reported).
 */

export type StatusTone = 'success' | 'danger' | 'warning' | 'neutral';

export const CONNECTION_STATUS: Record<IntegrationConnection['status'], { label: string; tone: StatusTone }> = {
  connecting: { label: 'Connecting', tone: 'neutral' },
  active: { label: 'Connected', tone: 'success' },
  needs_attention: { label: 'Needs attention', tone: 'danger' },
  disconnected: { label: 'Disconnected', tone: 'neutral' },
};

/** The resource's own state, apart from its connection's. */
export const RESOURCE_STATUS: Record<IntegrationResource['status'], { label: string; tone: StatusTone }> = {
  active: { label: 'Available', tone: 'success' },
  needs_attention: { label: 'Needs attention', tone: 'danger' },
  // Not found by the last listing: removed, moved out of reach, or no longer shared.
  disabled: { label: 'No longer found', tone: 'neutral' },
};

/**
 * Whether a resource can be used, its connection's health included: a resource of a disconnected
 * account is never shown as available, whatever its own last state was.
 */
export const AVAILABILITY: Record<SourceAvailability, { label: string; tone: StatusTone }> = {
  available: { label: 'Available', tone: 'success' },
  needs_attention: { label: 'Needs attention', tone: 'danger' },
  connection_unavailable: { label: 'Connection unavailable', tone: 'warning' },
  account_disconnected: { label: 'Account disconnected', tone: 'warning' },
  not_found: { label: 'No longer found', tone: 'neutral' },
};

export const SYNC_STATUS: Record<SyncStatus, { label: string; tone: StatusTone }> = {
  enabled: { label: 'Enabled', tone: 'neutral' },
  waiting: { label: 'Waiting', tone: 'neutral' },
  synchronizing: { label: 'Synchronizing', tone: 'neutral' },
  failed: { label: 'Failed', tone: 'danger' },
  off: { label: 'Off', tone: 'neutral' },
  not_applicable: { label: 'Does not synchronize', tone: 'neutral' },
};

/**
 * What a failed synchronization means and what fixes it. `reconnect` is fixed on the account's
 * connection page, `retry` by synchronizing again (it also retries on its own), `none` by nobody in the
 * business. The provider's own words stay with operators (`syncFailure`).
 */
export const SYNC_FAILURE: Record<SyncFailure, { message: string; recovery: 'reconnect' | 'retry' | 'none' }> = {
  reconnect: { message: 'The account\'s sign-in no longer works. Reconnect the account to synchronize again.', recovery: 'reconnect' },
  unreachable: { message: 'The service could not be reached. Synchronization tries again on its own.', recovery: 'retry' },
  refused: { message: 'The service refused to share this source. Check that the account can still open it, then synchronize again.', recovery: 'retry' },
  unavailable: { message: 'Synchronization is not available for this service yet.', recovery: 'none' },
  not_applied: { message: 'Calendar changes could not be applied. They will be read again.', recovery: 'retry' },
  failed: { message: 'The last synchronization failed. Synchronize again to retry.', recovery: 'retry' },
};

/** A synchronization filter's name: a status, or never synchronized. */
export function syncFilterLabel(filter: SyncFilter): string {
  return filter === 'never' ? 'Never synchronized' : SYNC_STATUS[filter].label;
}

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

/**
 * Each discovered resource type: what one is (`type`), what to call it in a mixed list (`kind`),
 * the provider whose connector discovers it and the application of that provider it belongs to.
 */
const RESOURCE_KINDS: Record<string, { type: string; kind: string; provider?: string; app?: string }> = {
  google_calendar: { type: 'Calendar', kind: 'Google Calendar', provider: 'google_workspace', app: 'calendar' },
  google_drive: { type: 'Drive', kind: 'Google Drive', provider: 'google_workspace', app: 'drive' },
  google_drive_folder: { type: 'Drive folder', kind: 'Google Drive folder', provider: 'google_workspace', app: 'drive' },
  google_sheet: { type: 'Spreadsheet', kind: 'Google Sheets', provider: 'google_workspace', app: 'sheets' },
  microsoft_calendar: { type: 'Calendar', kind: 'Outlook Calendar', provider: 'microsoft_365', app: 'calendar' },
  microsoft_drive: { type: 'OneDrive', kind: 'OneDrive', provider: 'microsoft_365', app: 'onedrive' },
  microsoft_drive_folder: { type: 'OneDrive folder', kind: 'OneDrive folder', provider: 'microsoft_365', app: 'onedrive' },
  microsoft_workbook: { type: 'Workbook', kind: 'Microsoft Excel', provider: 'microsoft_365', app: 'excel' },
  dropbox_folder: { type: 'Folder', kind: 'Dropbox folder', provider: 'dropbox' },
  notion_database: { type: 'Database', kind: 'Notion database', provider: 'notion' },
  slack_channel: { type: 'Channel', kind: 'Slack channel', provider: 'slack' },
  hubspot_pipeline: { type: 'Pipeline', kind: 'HubSpot pipeline', provider: 'hubspot' },
  cloudflare_zone: { type: 'DNS zone', kind: 'Cloudflare DNS zone', provider: 'cloudflare' },
  cloudflare_dns_record: { type: 'DNS record', kind: 'Cloudflare DNS record', provider: 'cloudflare' },
  github_repository: { type: 'Repository', kind: 'GitHub repository', provider: 'github' },
  file_upload: { type: 'Uploaded file', kind: 'Uploaded file' },
};

const sentence = (value: string) => {
  const words = value.replace(/_/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** What one resource of this type is: Spreadsheet, Drive folder, DNS zone. */
export function resourceTypeLabel(resourceType: string): string {
  return RESOURCE_KINDS[resourceType]?.type ?? sentence(resourceType);
}

/** The application a resource type belongs to, or null for a single-application connector. */
export function resourceApp(resourceType: string): string | null {
  return RESOURCE_KINDS[resourceType]?.app ?? null;
}

/** The provider (connector key) whose connector discovers this type, where the type says so. */
export function resourceProvider(resourceType: string): string | null {
  return RESOURCE_KINDS[resourceType]?.provider ?? null;
}

/** An uploaded file is named by its format: the extension, not a connector. */
const UPLOAD_KINDS: Readonly<Record<string, string>> = { csv: 'Uploaded CSV', xlsx: 'Uploaded spreadsheet', xls: 'Uploaded spreadsheet' };

/**
 * What a kind (`kindKey`) reads as: Google Sheets, Google Drive folder, Uploaded CSV. The only
 * place these labels are written; the Type column, its filter and its sort all read them here.
 * A type this module does not know reads as its key in words, and sorts by that.
 */
export function kindLabel(key: string): string {
  if (key.startsWith(UPLOAD_KIND_PREFIX)) {
    const extension = key.slice(UPLOAD_KIND_PREFIX.length);
    return Object.hasOwn(UPLOAD_KINDS, extension) ? UPLOAD_KINDS[extension] : 'Uploaded file';
  }
  return Object.hasOwn(RESOURCE_KINDS, key) ? RESOURCE_KINDS[key].kind : sentence(key);
}

/**
 * What a resource is, in a list that mixes providers. An upload is named by its file's format
 * where the name says it.
 */
export function resourceKindLabel(resourceType: string, displayName = ''): string {
  return kindLabel(kindKey(resourceType, displayName));
}

/**
 * The kinds present, grouped by the label a person reads and in that label's alphabetical order
 * for `locale` (then by key, so the order is fixed), for a type sort the database runs before
 * paging (`ResourcePageInput.kindGroups`). Kinds that read the same share a group, so their rows
 * interleave by name.
 */
export function kindGroupsByLabel(keys: Iterable<string>, locale = 'en'): string[][] {
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
  const groups = new Map<string, string[]>();
  for (const key of new Set(keys)) {
    const label = kindLabel(key);
    groups.set(label, [...(groups.get(label) ?? []), key]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0))
    .map(([, members]) => members.sort());
}

export function appName(connectorKey: string, appKey: string, catalogue: readonly ConnectorApp[] = []): string {
  return APP_NAMES[connectorKey]?.[appKey] ?? catalogue.find((app) => app.key === appKey)?.name ?? sentence(appKey);
}

/** An application across providers, as one filter value: `google_workspace.sheets`. */
export function applicationId(resourceType: string): string | null {
  const kind = RESOURCE_KINDS[resourceType];
  return kind?.provider && kind.app ? `${kind.provider}.${kind.app}` : null;
}

export function applicationLabel(id: string): string {
  const [provider, app] = id.split('.');
  return provider && app ? appName(provider, app) : sentence(id);
}

/** The provider's name from the connector catalogue; its key in words where the catalogue does not list it. */
export function providerName(connectorKey: string, catalogue: ReadonlyMap<string, string>): string {
  return catalogue.get(connectorKey) ?? sentence(connectorKey);
}

// --- Dates -------------------------------------------------------------------------------

/** "Dec 15, 2026" in the business's own time zone. */
export function formatDay(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso));
}

/** "Dec 15, 2026, 2:05 p.m." in the business's own time zone. */
export function formatDateTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
}

// --- Accounts ----------------------------------------------------------------------------

type AccountSource = Pick<IntegrationConnection, 'id' | 'connectorKey' | 'accountLabel' | 'createdAt'>;

/**
 * Each connection's account as people tell them apart. The label is what the provider reported
 * (an address); two connections of one provider with the same label add when each was connected,
 * then the start of the connection's id, so the same account connected twice is never read as one.
 * Nothing is inferred from the address itself.
 */
export function accountNames(connections: readonly AccountSource[], timeZone: string, catalogue: ReadonlyMap<string, string> = new Map()): Map<string, string> {
  const base = (connection: AccountSource) => connection.accountLabel?.trim() || `${providerName(connection.connectorKey, catalogue)} account`;
  const key = (connection: AccountSource) => `${connection.connectorKey}\u0000${base(connection).toLowerCase()}`;
  const groups = new Map<string, AccountSource[]>();
  for (const connection of connections) groups.set(key(connection), [...(groups.get(key(connection)) ?? []), connection]);

  const names = new Map<string, string>();
  for (const group of groups.values()) {
    if (group.length === 1) {
      names.set(group[0]!.id, base(group[0]!));
      continue;
    }
    const days = group.map((connection) => formatDay(connection.createdAt, timeZone));
    group.forEach((connection, index) => {
      const day = days[index]!;
      const shared = days.filter((other) => other === day).length > 1;
      names.set(connection.id, `${base(connection)} · connected ${day}${shared ? ` · ${connection.id.slice(0, 4)}` : ''}`);
    });
  }
  return names;
}
