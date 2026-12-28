import type { PlatformCapability } from '@/lib/domain/platform/permissions';
import type { WorkspaceKey } from '@/lib/navigation/workspaces';

/**
 * Administration's destinations and what each one takes to reach. One registry for the sidebar,
 * the phone menu, breadcrumbs and the route guard, so a destination cannot be offered by one and
 * refused by another. Presentation (icons) lives with the renderer, keyed by `key`.
 *
 * Administration is a privileged context of GildOps' own organization, drawn by the same
 * organization shell as every workspace and served at `/organizations/{goldId}/administration/**`.
 * It runs the platform: provisioning, starting templates, providers, runtimes and reliability.
 * It has no financial destination: plans, prices, subscriptions, supplier costs and margins are
 * GildOps' Finance (ADR-057), reached with Finance permissions and never with these.
 *
 * Developer is the section that engineers the platform rather than operating it (ADR-062): the
 * technical registries of Products, meters and connectors, and Navigation design, beneath `administration/developer`, under
 * its own permission. It is a section of this context, not a second shell.
 */
export const ADMINISTRATION_LABEL = 'Administration';
// ui-copy-allow: Providers is the canonical Administration record name (workstream 03).
export const PROVIDERS_LABEL = 'Providers';
// ui-copy-allow: Provider is the canonical Administration record name (workstream 03).
export const PROVIDER_LABEL = 'Provider';

export type PlatformGroupKey = 'infrastructure' | 'reliability' | 'developer';

/**
 * The navigation groups: headings with no page of their own, each opening its first page.
 *
 * `linkedFrom` names a workspace whose own navigation also links in, because GildOps operators
 * reach this administration from that work (AI answering from AI). The pages stay in
 * Administration — the link is a way in, never a second home.
 */
export const PLATFORM_GROUPS: readonly { key: PlatformGroupKey; label: string; linkedFrom?: WorkspaceKey }[] = [
  { key: 'infrastructure', label: 'Infrastructure' },
  { key: 'reliability', label: 'Reliability' },
  { key: 'developer', label: 'Developer' },
];

export type PlatformDestination = {
  key: string;
  label: string;
  /** Beneath `/organizations/{goldId}/administration`; the empty string is the overview. Read it with `platformHref`. */
  path: string;
  /** Null for the common Dashboard, which requires any live platform permission. */
  requires: PlatformCapability | null;
  /** The group it sits under. Absent means top level of Administration. */
  under?: PlatformGroupKey;
  /** A workspace whose own navigation also links here; see `PLATFORM_GROUPS`. */
  linkedFrom?: WorkspaceKey;
};

/** Every operator enters the same Dashboard; its content respects their individual permissions. */
export const PLATFORM_DESTINATIONS: readonly PlatformDestination[] = [
  { key: 'overview', label: 'Dashboard', path: '', requires: null },
  { key: 'organizations', label: 'Organizations', path: 'organizations', requires: 'platform.organizations' },
  { key: 'templates', label: 'Starting templates', path: 'templates', requires: 'platform.catalogue' },
  { key: 'providers', label: PROVIDERS_LABEL, path: 'providers', requires: 'platform.providers', under: 'infrastructure' },
  { key: 'ai-runtime', label: 'AI answering', path: 'ai-runtime', requires: 'platform.providers', under: 'infrastructure', linkedFrom: 'ai' },
  { key: 'workflows', label: 'Workflows', path: 'workflows', requires: 'platform.health', under: 'reliability' },
  { key: 'failures', label: 'Failures', path: 'failures', requires: 'platform.health', under: 'reliability' },
  { key: 'billing-deliveries', label: 'Billing deliveries', path: 'billing-deliveries', requires: 'platform.health', under: 'reliability' },
  { key: 'products', label: 'Products', path: 'developer/products', requires: 'platform.developer', under: 'developer' },
  { key: 'meters', label: 'Meters', path: 'developer/meters', requires: 'platform.developer', under: 'developer' },
  { key: 'connectors', label: 'Connectors', path: 'developer/connectors', requires: 'platform.developer', under: 'developer' },
  // GildOps' own navigation design: compares the sidebar layouts over the real projection (ADR-064).
  { key: 'navigation-design', label: 'Navigation design', path: 'developer/navigation', requires: 'platform.developer', under: 'developer' },
];

/** The segment beneath Administration that holds the Developer section (ADR-062). */
export const DEVELOPER_SEGMENT = 'developer';

/** Organization administration views retain their own platform authority, independent of a tab. */
export const PLATFORM_ORGANIZATION_VIEWS: readonly { key: string; label: string; suffix: string; requires: PlatformCapability }[] = [
  { key: 'overview', label: 'Overview', suffix: '', requires: 'platform.organizations' },
  { key: 'providers', label: PROVIDERS_LABEL, suffix: '/providers', requires: 'platform.providers' },
  { key: 'connections', label: 'Connections', suffix: '/integrations', requires: 'platform.organizations' },
  { key: 'usage', label: 'Usage', suffix: '/usage', requires: 'platform.organizations' },
  { key: 'failures', label: 'Failures', suffix: '/failures', requires: 'platform.organizations' },
];

export function platformOrganizationViewsFor(permissions: ReadonlySet<PlatformCapability>) {
  return PLATFORM_ORGANIZATION_VIEWS.filter((view) => permissions.has(view.requires));
}

/** The organization view a path belongs to; a page nested beneath a view (`/providers/numbers`) is that view's. */
export function platformOrganizationView(path: string) {
  const match = /^organizations\/[^/]+(\/.*)?$/.exec(path);
  if (!match) return undefined;
  const rest = match[1] ?? '';
  return PLATFORM_ORGANIZATION_VIEWS.filter((view) => view.suffix === rest || (view.suffix !== '' && rest.startsWith(`${view.suffix}/`))).sort(
    (a, b) => b.suffix.length - a.suffix.length,
  )[0];
}

/** The route segment Administration is served under, beneath GildOps' organization. */
export const ADMINISTRATION_SEGMENT = 'administration';

/**
 * The one way to spell an Administration address. `organizationId` is GildOps' operating
 * organization — the context the operator is working in — never the subject of the page.
 */
export function platformHref(organizationId: string, path = ''): string {
  return `/organizations/${organizationId}/${ADMINISTRATION_SEGMENT}${path ? `/${path}` : ''}`;
}

/** The destinations a set of permissions reaches, in registry order. */
export function platformDestinationsFor(permissions: ReadonlySet<PlatformCapability>): PlatformDestination[] {
  if (permissions.size === 0) return [];
  return PLATFORM_DESTINATIONS.filter((destination) => destination.requires === null || permissions.has(destination.requires));
}

/**
 * The permission an Administration path takes, given the path **beneath the Administration root**
 * (`developer/meters`, not the whole URL): the longest registered prefix wins, so
 * `developer/products/{key}` is Developer's and `organizations/{id}/usage` is the organizations'.
 * A path that matches nothing takes the overview's permission — refusing is the safe answer for a
 * route nobody has classified.
 */
export function platformRouteRequires(path: string): PlatformCapability | null {
  const view = platformOrganizationView(path);
  if (view) return view.requires;
  const matches = PLATFORM_DESTINATIONS.filter((destination) =>
    destination.path === '' ? path === '' : path === destination.path || path.startsWith(`${destination.path}/`),
  );
  // Anything beneath Developer is Developer's, registered or not.
  if (matches.length === 0) return path === DEVELOPER_SEGMENT || path.startsWith(`${DEVELOPER_SEGMENT}/`) ? 'platform.developer' : 'platform.health';
  return matches.reduce((best, item) => (item.path.length > best.path.length ? item : best)).requires;
}

/**
 * The ancestor trail for a destination's own page, read from this registry rather than a page
 * hand-writing a group name. `Administration` always leads, linking to its root. The group
 * is omitted because a group opens no page of its own. The destination's own
 * page is never included — `PageHeader` appends it. A page nested further (a product, a
 * provider) extends this with its own crumb.
 */
export function platformAncestry(organizationId: string, destinationKey: string): { label: string; href?: string }[] {
  const destination = PLATFORM_DESTINATIONS.find((candidate) => candidate.key === destinationKey);
  if (!destination) throw new Error(`No platform destination has the key "${destinationKey}".`);
  const trail: { label: string; href?: string }[] = [{ label: ADMINISTRATION_LABEL, href: platformHref(organizationId, '') }];
  return trail;
}

const ADMINISTRATION_ROOT = /^\/organizations\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/administration(?:\/(.*))?$/i;

/** The part of a pathname beneath the Administration root, or `null` when the path is not an Administration address. */
export function platformSubpath(pathname: string): string | null {
  const match = ADMINISTRATION_ROOT.exec(pathname.split(/[?#]/)[0].replace(/\/$/, ''));
  return match ? (match[1] ?? '') : null;
}
