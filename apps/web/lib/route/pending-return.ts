import { cookies } from 'next/headers';
import { safeReturnPath } from '@/lib/route/return-path';

/**
 * The return address for the two sign-in legs that leave the sign-in page: Google's redirect and
 * email verification. On the page itself the address travels in its own URL and form, so a later,
 * unrelated sign-in in the same browser never inherits it.
 *
 * Written only when one of those legs starts, with the address that sign-in attempt carried; read
 * once and deleted by the leg's end (`/auth/callback`, `verifyEmailAction`), and deleted by every
 * password sign-in, which carries its own. Checked again on read, so the cookie is never trusted.
 */
const COOKIE_NAME = 'gold.pending-return';
const MAX_AGE_SECONDS = 30 * 60;

/** Remembers `path` for the leg about to start, or forgets any earlier one when there is none. */
export async function storePendingReturn(path: unknown): Promise<void> {
  const store = await cookies();
  const safe = safeReturnPath(path);
  if (!safe) {
    store.delete(COOKIE_NAME);
    return;
  }
  store.set(COOKIE_NAME, safe, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: MAX_AGE_SECONDS,
    path: '/',
  });
}

/** The remembered return address, cleared as it is read. */
export async function takePendingReturn(): Promise<string | null> {
  const store = await cookies();
  const value = store.get(COOKIE_NAME)?.value;
  store.delete(COOKIE_NAME);
  return safeReturnPath(value);
}

export async function clearPendingReturn(): Promise<void> {
  (await cookies()).delete(COOKIE_NAME);
}
