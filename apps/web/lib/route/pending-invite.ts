import { cookies } from 'next/headers';

/**
 * Carries one organization invitation token across a sign-in or sign-up detour. The token is a
 * credential, so it travels in this cookie and never in the sign-in address the way an ordinary
 * return address does (`return-path.ts`); an invitation outranks that address when both exist.
 *
 * The destination this ever produces is a closed template this file writes itself
 * (`/organizations/accept-invite/<token>`), never a URL taken from the cookie or from a caller —
 * the cookie holds only the token, checked against the exact shape `invite_member` generates
 * (64 lowercase hex, a sha256 digest) before it is trusted for anything. Server-set, `httpOnly`
 * so client script never sees it, and single-use: read once, deleted immediately after.
 */

const COOKIE_NAME = 'gold.pending-invite';
const TOKEN_SHAPE = /^[0-9a-f]{64}$/i;
const MAX_AGE_SECONDS = 24 * 60 * 60;

export async function storePendingInvite(token: string): Promise<void> {
  if (!TOKEN_SHAPE.test(token)) return;

  const store = await cookies();
  store.set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: MAX_AGE_SECONDS,
    path: '/',
  });
}

/** The pending invite's token without clearing it, so a sign-in or sign-up screen can say what it is for. */
export async function readPendingInviteToken(): Promise<string | null> {
  const token = (await cookies()).get(COOKIE_NAME)?.value;
  return token && TOKEN_SHAPE.test(token) ? token : null;
}

/**
 * Reads and clears the pending invite, if any. Called once, right after a sign-in or sign-up
 * actually succeeds — never before, since a failed attempt should leave the cookie in place for
 * the retry.
 */
export async function consumePendingInviteDestination(): Promise<string | null> {
  const store = await cookies();
  const token = store.get(COOKIE_NAME)?.value;
  store.delete(COOKIE_NAME);

  if (!token || !TOKEN_SHAPE.test(token)) return null;
  return `/organizations/accept-invite/${token}`;
}
