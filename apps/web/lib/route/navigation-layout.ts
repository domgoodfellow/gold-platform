import { createHash } from 'node:crypto';
import { cookies } from 'next/headers';
import { NAVIGATION_OVERRIDE_COOKIE_PREFIX, NAVIGATION_OVERRIDE_MAX_AGE, resolveNavigationLayout, type NavigationLayout, type NavigationPreference } from '@/lib/navigation/layout-preference';

/**
 * One account's name for its browser-held preferences: a one-way digest of the account id, so two
 * accounts signed in to the same browser in turn each keep their own, and nothing stored spells out
 * whose it is. Server only; the shell passes the digest, never the id, to the browser.
 */
export function accountPreferenceScope(accountId: string): string {
  return createHash('sha256').update(accountId).digest('hex').slice(0, 16);
}

/** The cookie that holds one account's navigation override in this browser. */
export function navigationOverrideCookie(accountId: string): string {
  return `${NAVIGATION_OVERRIDE_COOKIE_PREFIX}${accountPreferenceScope(accountId)}`;
}

/**
 * The navigation this request draws, read on the server so the first paint already has it: no
 * sidebar that changes shape after load. `accountDefault` is the account's saved choice, read by
 * the caller under its own session.
 */
export async function readNavigationPreference(accountId: string, accountDefault: NavigationLayout | null): Promise<NavigationPreference> {
  const store = await cookies();
  return resolveNavigationLayout(store.get(navigationOverrideCookie(accountId))?.value, accountDefault);
}

/** Sets or clears this browser's override for one account. A presentation hint: it grants nothing. */
export async function writeNavigationOverride(accountId: string, layout: NavigationLayout | null): Promise<void> {
  const store = await cookies();
  const name = navigationOverrideCookie(accountId);
  if (!layout) {
    store.delete(name);
    return;
  }
  store.set(name, layout, {
    path: '/',
    maxAge: NAVIGATION_OVERRIDE_MAX_AGE,
    sameSite: 'lax',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
  });
}
