import type { Db } from '@/lib/db/types';
import { DomainError } from '@/lib/domain/errors';

/**
 * The short first-run personal setup (navigation layout and appearance). Its state lives on the
 * account's own profile and is set explicitly: `due` only for an account created after the setup
 * existed, null for every account that predates it. Nothing is inferred from a missing appearance
 * row, so an existing account is never sent through it.
 */
export type PersonalSetupState = 'due' | 'completed' | 'skipped' | null;
export type PersonalSetupOutcome = 'completed' | 'skipped';

const STATES = ['due', 'completed', 'skipped'] as const;

async function accountId(db: Db) {
  const { data, error } = await db.auth.getUser();
  if (error || !data.user || data.user.is_anonymous) throw new DomainError('Sign in to continue.', 'auth.required');
  return data.user.id;
}

/** Whether the setup is due for this account. A failed read is treated as not due: it never blocks anybody. */
export async function readPersonalSetup(db: Db): Promise<PersonalSetupState> {
  const id = await accountId(db);
  const { data, error } = await db.from('account_profiles').select('personal_setup').eq('user_id', id).maybeSingle();
  if (error || !data) return null;
  return (STATES as readonly string[]).includes(data.personal_setup ?? '') ? data.personal_setup as PersonalSetupState : null;
}

/** Records that the person finished or skipped the setup, so it is not offered again in any session or browser. */
export async function recordPersonalSetup(db: Db, outcome: PersonalSetupOutcome): Promise<void> {
  const id = await accountId(db);
  if (outcome !== 'completed' && outcome !== 'skipped') throw new DomainError('Choose a supported outcome.', 'identity.personal_setup_invalid');
  const { error } = await db.from('account_profiles').update({ personal_setup: outcome, personal_setup_at: new Date().toISOString() }).eq('user_id', id).select('user_id').single();
  if (error) throw new DomainError('Unable to save your setup. Try again.', 'identity.personal_setup_write_failed');
}
