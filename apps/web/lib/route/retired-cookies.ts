/**
 * Cookies GildOps no longer reads, cleared from any browser that still carries one.
 *
 * `gold.chosen-plan` was written by a GET to `/start` from Pricing, so a link prefetch could write
 * it without anybody choosing anything, and sign-in then sent existing members to found a new
 * business on that plan. Nothing reads it now; the proxy deletes it on the next request that
 * carries it. Only the names listed here are touched: the session, the last business worked in and
 * an invitation on its way through sign-in are left alone.
 *
 * Plain TypeScript with no Next.js runtime import, so `retired-cookies.test.ts` exercises it with
 * a stand-in request and response.
 */
export const RETIRED_COOKIES = ['gold.chosen-plan'] as const;

type CookieReader = { cookies: { has(name: string): boolean } };
type CookieWriter = { cookies: { delete(options: { name: string; path: string }): unknown } };

export function clearRetiredCookies<Response extends CookieWriter>(request: CookieReader, response: Response): Response {
  for (const name of RETIRED_COOKIES) {
    if (request.cookies.has(name)) response.cookies.delete({ name, path: '/' });
  }
  return response;
}
