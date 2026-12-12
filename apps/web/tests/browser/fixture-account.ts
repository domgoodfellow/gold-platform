import type { SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';

type AccountAttributes = Parameters<SupabaseClient['auth']['admin']['createUser']>[0];

/**
 * Creates a confirmed account for a browser suite, exactly as `auth.admin.createUser` does and with
 * the same result. A new account is due the first-run personal setup (ADR-063), which would open
 * over every page a suite drives; a suite that is not about that setup is not about it either, so
 * the account starts with it settled as skipped. `personal-setup.spec.ts` creates its own accounts
 * with it still due.
 *
 * The profile is written through the local database connection (`SUPABASE_DB_URL`): no API role,
 * the service role included, may write another account's profile. Before writing, it proves that
 * connection is the database behind the API the account was just created through, so a run whose
 * database address points at another stack (`tests/support/test-stack.ts`) stops with nothing
 * written there.
 */
export async function createFixtureAccount(admin: SupabaseClient, attributes: AccountAttributes) {
  const created = await admin.auth.admin.createUser({ email_confirm: true, ...attributes });
  if (created.error || !created.data.user) return created;
  const connection = process.env.SUPABASE_DB_URL;
  if (!connection || !['localhost', '127.0.0.1'].includes(new URL(connection).hostname)) throw new Error('Fixture accounts are local-only: SUPABASE_DB_URL must be on this machine.');
  const pg = new Client(connection);
  await pg.connect();
  try {
    const behind = await pg.query('select 1 from auth.users where id = $1', [created.data.user.id]);
    if (behind.rowCount !== 1) throw new Error('SUPABASE_DB_URL is not the database behind SUPABASE_URL: the account just created through the API is not in it. Nothing was written.');
    const settled = await pg.query("update public.account_profiles set personal_setup = 'skipped', personal_setup_at = now() where user_id = $1", [created.data.user.id]);
    if (settled.rowCount !== 1) throw new Error(`No profile for fixture account ${created.data.user.id}.`);
  } finally {
    await pg.end();
  }
  return created;
}
