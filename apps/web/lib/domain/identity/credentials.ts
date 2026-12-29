import type { Db } from '@/lib/db/types';
import { DomainError } from '@/lib/domain/errors';
import { requireActor } from '@/lib/domain/tenancy/actor';
import { PASSWORD_MIN } from './password-policy';

/** Identity is global; membership binds a user to an organization — kept separate so one person can belong to several businesses. */

function normaliseEmail(raw: string): string {
  const email = raw.trim().toLowerCase();
  // Not a full validator — the address is proven by whether the account can be reached.
  if (email.length === 0 || !email.includes('@')) {
    throw new DomainError('Enter an email address.', 'identity.email_invalid');
  }
  return email;
}

function checkPassword(password: string, confirmation: string): void {
  if (Array.from(password).length < PASSWORD_MIN) {
    throw new DomainError(
      `Use at least ${PASSWORD_MIN} characters.`,
      'identity.password_too_short',
    );
  }

  if (password !== confirmation) {
    throw new DomainError('Those passwords do not match.', 'identity.password_mismatch');
  }
}

export async function signInWithPassword(
  db: Db,
  input: { email: string; password: string },
): Promise<void> {
  const email = normaliseEmail(input.email);

  if (input.password.length === 0) {
    throw new DomainError('Enter your password.', 'identity.password_required');
  }

  const { error } = await db.auth.signInWithPassword({ email, password: input.password });

  if (error) {
    if (error.code === 'email_not_confirmed') throw new DomainError('Verify your email to finish signing in.', 'identity.email_unverified');
    // One message for "no such account" and "wrong password" — distinguishing them tells an attacker which addresses are registered.
    throw new DomainError('That email and password do not match.', 'identity.rejected');
  }
}

export async function registerWithPassword(
  db: Db,
  input: {
    email: string;
    password: string;
    passwordConfirmation: string;
    emailRedirectTo?: string;
    givenName?: string;
    familyName?: string;
    preferredName?: string;
  },
): Promise<{ verificationRequired: boolean }> {
  const email = normaliseEmail(input.email);
  checkPassword(input.password, input.passwordConfirmation);
  const names = [input.givenName, input.familyName, input.preferredName].map((name) => (name ?? "").trim());
  if (names.some((name) => name.length > 100)) throw new DomainError("Use at most 100 characters for each name.", "identity.name_invalid");

  const { data, error } = await db.auth.signUp({
    email,
    password: input.password,
    options: { emailRedirectTo: input.emailRedirectTo, data: { given_name: names[0], family_name: names[1], preferred_name: names[2] } },
  });

  if (error) {
    throw new DomainError('Unable to create your account. Try again shortly, or log in if you already have an account.', 'identity.registration_failed');
  }
  return { verificationRequired: !data?.session };
}

/**
 * Ask for a link that lets somebody set a new password.
 *
 * **It reports success whatever happened, and that is the point.** `signInWithPassword` above
 * already refuses to distinguish *no such account* from *wrong password*, because telling the two
 * apart tells an attacker which addresses are registered. A reset form is the easier place to
 * make that mistake, since there is no password to be wrong — so this returns nothing either way
 * and the screen says the same sentence to everybody. A provider error is swallowed for the same
 * reason rather than out of carelessness.
 *
 * `redirectTo` is decided by the caller and never by the person filling the form. It is a fixed
 * literal at the one call site. A destination that travels with a request has to be checked
 * against a closed set on the way in and on the way out (`lib/route/return-path.ts` does that for
 * sign-in), and recovery needs none.
 */
export async function requestPasswordReset(
  db: Db,
  input: { email: string; redirectTo: string },
): Promise<void> {
  const email = normaliseEmail(input.email);

  await db.auth.resetPasswordForEmail(email, { redirectTo: input.redirectTo });
}

/**
 * Set a new password, for somebody who arrived holding a recovery link.
 *
 * Requires a fresh, signed Auth recovery/email-code claim bound to the acting user.
 * A normal authenticated session cannot use recovery to bypass current-password verification.
 * Registration and recovery share length and confirmation validation.
 */
export async function setNewPassword(
  db: Db,
  input: { password: string; passwordConfirmation: string },
): Promise<void> {
  checkPassword(input.password, input.passwordConfirmation);
  await requirePasswordRecovery(db);

  const { error } = await db.auth.updateUser({ password: input.password });

  if (error) {
    throw new DomainError(
      // The one case worth its own sentence: an expired or already-used link is the ordinary
      // failure here, and "something went wrong" would send somebody back to the same dead link.
      'That link has expired or has already been used. Ask for a new one.',
      'identity.recovery_invalid',
    );
  }
}

/** A normal password/OAuth session is not recovery authority, even if it is signed in. */
export async function requirePasswordRecovery(db: Db): Promise<void> {
  const actor = await requireActor(db);
  const { data, error } = await db.auth.getClaims();
  const now = Math.floor(Date.now() / 1000);
  const methods = data?.claims.amr;
  const freshProof = Array.isArray(methods) && methods.some((entry) =>
    typeof entry === 'object' && entry !== null &&
    (entry.method === 'recovery' || entry.method === 'otp') &&
    typeof entry.timestamp === 'number' && entry.timestamp <= now && now - entry.timestamp < 3600,
  );
  if (error || data?.claims.sub !== actor.id || !freshProof) {
    throw new DomainError('Follow a fresh password recovery link to set a new password.', 'identity.recovery_invalid');
  }
}

/**
 * Change password for somebody already signed in.
 *
 * Verify the current password in an isolated client and bind that proof to the acting user.
 * Also supply current_password to the authoritative update, independent of session age.
 */
export async function changePassword(
  db: Db,
  input: { currentPassword: string; password: string; passwordConfirmation: string; nonce?: string },
  verifier: Db,
): Promise<void> {
  checkPassword(input.password, input.passwordConfirmation);

  if (!input.currentPassword) {
    throw new DomainError('Enter your current password.', 'identity.current_password_required');
  }
  const actor = await requireActor(db);
  const { data } = await db.auth.getUser();
  if (!data.user?.email) throw new DomainError('Sign in to continue.', 'auth.required');
  const proof = await verifier.auth.signInWithPassword({ email: data.user.email, password: input.currentPassword });
  try {
    if (proof.error || !proof.data.session || proof.data.user?.id !== actor.id) {
      throw new DomainError('Your current password is incorrect.', 'identity.current_password_rejected');
    }
    const { error } = await db.auth.updateUser({
      current_password: input.currentPassword,
      password: input.password,
      ...(input.nonce ? { nonce: input.nonce } : {}),
    });
    if (error?.code === 'reauthentication_needed') throw new DomainError('You signed in a while ago. Enter a code sent to your email to continue.', 'identity.password_code_required');
    if (error) throw new DomainError('Unable to change your password. Check your verification code and try again.', 'identity.password_change_failed');
  } finally {
    if (proof.data.session) await verifier.auth.signOut({ scope: 'local' });
  }
}

/**
 * Start Google sign-in. Supabase brokers the whole OAuth exchange — this repository holds no
 * Google client secret, only the URL to send the browser to and the address it wants back
 * (docs/environment-setup.md, Google OAuth: the client id and secret live in Supabase's own
 * provider configuration, never in this codebase or in Vercel).
 *
 * Returns a URL rather than redirecting itself, because there is no browser Supabase client in
 * this codebase (every other flow here is a server action) — the caller redirects to it.
 * `redirectTo` is a fixed literal built by the caller from its own request, for the same reason
 * `requestPasswordReset` above takes one: a destination that travelled with the request would
 * have to be checked against a closed set on the way in and on the way out.
 */
export async function signInWithGoogle(db: Db, input: { redirectTo: string }): Promise<string> {
  const { data, error } = await db.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: input.redirectTo, skipBrowserRedirect: true },
  });

  if (error || !data.url) {
    throw new DomainError('Google sign-in is not available right now.', 'identity.oauth_unavailable');
  }

  return data.url;
}

export async function signOut(db: Db): Promise<void> {
  const { error } = await db.auth.signOut();

  if (error) {
    throw new DomainError('Unable to sign out. Try again.', 'identity.sign_out_failed');
  }
}
