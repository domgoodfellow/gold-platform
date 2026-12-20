/**
 * The page a signed-out person asked for, carried through sign-in so they arrive where they meant
 * to go (`docs/security.md`, Return after sign-in).
 *
 * A return address is a request, never authority. It is accepted only as a path inside the
 * application's own operator surfaces — a business (`/organizations/{uuid}/…`) or personal Settings
 * (`/settings…`) — checked here when it is written into the sign-in address and again when sign-in
 * completes, and the landing honours a business path only for a member of that business
 * (`resolvePostAuthDestination`). The page it opens then applies every authorization check it
 * always does, so a return address can never reach anything a direct visit could not.
 *
 * Plain TypeScript with no Next.js runtime import, so the proxy can use it and unit tests can call
 * it directly.
 */
export const RETURN_PARAM = 'next';

const BASE = 'https://return.invalid';
const MAX_LENGTH = 2048;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const ORGANIZATION_PATH = new RegExp(`^/organizations/(${UUID})(?:/|$)`, 'i');
const SETTINGS_PATH = /^\/settings(?:\/|$)/;
/** Next's own transport parameter for server-component requests; never part of a destination. */
const TRANSPORT_PARAMS = ['_rsc'];

/**
 * The normalized path and query of an acceptable return address, or null. Rejects anything that is
 * not a same-origin absolute path (`//host`, backslashes, control characters, a scheme), anything
 * that normalizes outside the two operator prefixes (`/organizations/{id}/../../login`), and the
 * fragment, which a server never sees anyway.
 */
export function safeReturnPath(candidate: unknown): string | null {
  if (typeof candidate !== 'string' || candidate.length === 0 || candidate.length > MAX_LENGTH) return null;
  if (!candidate.startsWith('/') || candidate.startsWith('//') || candidate.includes('\\')) return null;
  if ([...candidate].some((char) => { const code = char.charCodeAt(0); return code < 32 || code === 127; })) return null;
  let url: URL;
  try {
    url = new URL(candidate, BASE);
  } catch {
    return null;
  }
  if (url.origin !== BASE) return null;
  if (!ORGANIZATION_PATH.test(url.pathname) && !SETTINGS_PATH.test(url.pathname)) return null;
  for (const param of TRANSPORT_PARAMS) url.searchParams.delete(param);
  return `${url.pathname}${url.search}`;
}

/** The business a return address belongs to, or null for a personal path. */
export function returnPathOrganizationId(path: string): string | null {
  return ORGANIZATION_PATH.exec(path)?.[1]?.toLowerCase() ?? null;
}

/**
 * The page a completed sign-in may open: personal Settings, or a business the person is an active
 * member of. Null otherwise, and the landing decides as if nothing had been asked for.
 */
export function requestedDestination(requested: unknown, organizations: readonly { id: string }[]): string | null {
  const path = safeReturnPath(requested);
  if (!path) return null;
  const organizationId = returnPathOrganizationId(path);
  if (organizationId && !organizations.some((organization) => organization.id.toLowerCase() === organizationId)) return null;
  return path;
}

/**
 * Inside a business, the page to go back to after a detour (`?from=`): a safe path in that same
 * business, or null. Like a sign-in return it is a request, never authority; the page it opens
 * checks access as it always does.
 */
export const FROM_PARAM = 'from';

export function businessReturnPath(candidate: unknown, organizationId: string): string | null {
  const path = safeReturnPath(candidate);
  if (!path || returnPathOrganizationId(path) !== organizationId.toLowerCase()) return null;
  return path;
}

/** `href` inside a business, carrying the page to come back to. */
export function withBusinessReturn(href: string, organizationId: string, from: string | null | undefined): string {
  const path = businessReturnPath(from, organizationId);
  if (!path) return href;
  const url = new URL(href, BASE);
  url.searchParams.set(FROM_PARAM, path);
  return `${url.pathname}${url.search}`;
}

/** `href` with the return address attached, when there is one. */
export function withReturnPath(href: string, returnPath: string | null | undefined): string {
  const safe = safeReturnPath(returnPath);
  return safe ? `${href}?${RETURN_PARAM}=${encodeURIComponent(safe)}` : href;
}

/**
 * The address the proxy redirects to, given what `decideRedirect` decided.
 *
 * - Sending a signed-out GET to `/login` keeps the requested page as the return address.
 * - A signed-in person who opens `/login?next=…` goes straight to that page rather than to the
 *   ordinary landing: there is nothing left to sign in to, and the page checks access itself.
 * - Anything else is the decided target with no query at all.
 */
export function redirectTarget(input: {
  target: string;
  signedIn: boolean;
  method: string;
  pathname: string;
  search: string;
}): string {
  const { target, signedIn, method, pathname, search } = input;
  if (target === '/login' && !signedIn && (method === 'GET' || method === 'HEAD')) {
    return withReturnPath('/login', `${pathname}${search}`);
  }
  if (signedIn && (pathname === '/login' || pathname === '/sign-up')) {
    const requested = new URLSearchParams(search).get(RETURN_PARAM);
    return safeReturnPath(requested) ?? target;
  }
  return target;
}
