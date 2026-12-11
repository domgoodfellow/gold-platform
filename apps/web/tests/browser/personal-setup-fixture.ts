import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * A browser fixture account is a new account, so the first-run personal setup (ADR-063) would open
 * over every page a suite drives. Suites that are not about that setup settle it as skipped right
 * after creating the account; `personal-setup.spec.ts` leaves it due on purpose.
 */
export async function settlePersonalSetup(admin: SupabaseClient, userId: string | undefined): Promise<void> {
  if (!userId) return;
  const { error } = await admin.from('account_profiles').update({ personal_setup: 'skipped' }).eq('user_id', userId);
  if (error) throw error;
}
