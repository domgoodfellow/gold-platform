import type { BrowserContext } from '@playwright/test';
import type { NavigationLayout } from '@/lib/navigation/layout-preference';
import { navigationOverrideCookie } from '@/lib/route/navigation-layout';

/** The signed-in account's id, read from the Supabase session cookie (which may be split into chunks) the context already holds. */
async function signedInAccountId(context: BrowserContext): Promise<string> {
  const cookies = await context.cookies();
  const parts = cookies.filter((cookie) => /^sb-.+-auth-token(\.\d+)?$/.test(cookie.name)).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  if (!parts.length) throw new Error('No signed-in session in this browser context.');
  const raw = parts.map((cookie) => cookie.value).join('');
  const json = raw.startsWith('base64-') ? Buffer.from(raw.slice('base64-'.length), 'base64').toString('utf8') : decodeURIComponent(raw);
  const id = (JSON.parse(json) as { user?: { id?: string } }).user?.id;
  if (!id) throw new Error('The session cookie names no account.');
  return id;
}

/**
 * Draws `layout` for the signed-in account in this browser, the way "Layout in this browser" does:
 * the per-account override cookie the server reads before the first paint. A presentation choice; it grants nothing.
 */
export async function useNavigationLayout(context: BrowserContext, layout: NavigationLayout, baseURL: string): Promise<void> {
  const accountId = await signedInAccountId(context);
  await context.addCookies([{ name: navigationOverrideCookie(accountId), value: layout, url: baseURL, sameSite: 'Lax' }]);
}
