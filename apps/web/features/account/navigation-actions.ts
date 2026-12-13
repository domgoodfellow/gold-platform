'use server';

import { revalidatePath } from 'next/cache';
import { getDb } from '@/lib/db/server';
import { DomainError } from '@/lib/domain/errors';
import { getAccountPreferences, saveAppearance, saveNavigationDefault } from '@/lib/domain/identity/appearance';
import { recordPersonalSetup, type PersonalSetupOutcome } from '@/lib/domain/identity/personal-setup';
import { isNavigationLayout, resolveNavigationLayout, type AccountDefaultLayout, type NavigationLayout, type NavigationPreference } from '@/lib/navigation/layout-preference';
import { readNavigationPreference, writeNavigationOverride } from '@/lib/route/navigation-layout';

export type NavigationSettingsResult = { ok: true; preference: NavigationPreference } | { ok: false; error: string };

/**
 * Saves the signed-in account's navigation: its default (every browser, every organization) and/or
 * this browser's override for this account. Each is written only when named, so changing one never
 * touches the other, and neither touches appearance. Null clears: the default falls back to the
 * application's, the override to the account's default.
 */
export async function saveNavigationAction(input: { accountDefault?: AccountDefaultLayout | null; browserOverride?: NavigationLayout | null }): Promise<NavigationSettingsResult> {
  try {
    const db = await getDb();
    const current = await getAccountPreferences(db);
    let accountDefault = current.navigationLayout;
    if (input.accountDefault !== undefined) accountDefault = await saveNavigationDefault(db, input.accountDefault);
    if (input.browserOverride !== undefined) {
      if (input.browserOverride !== null && !isNavigationLayout(input.browserOverride)) return { ok: false, error: 'Choose a supported navigation layout.' };
      await writeNavigationOverride(current.accountId, input.browserOverride);
    }
    const preference = input.browserOverride !== undefined
      ? resolveNavigationLayout(input.browserOverride, accountDefault)
      : await readNavigationPreference(current.accountId, accountDefault);
    revalidatePath('/', 'layout');
    return { ok: true, preference };
  } catch (error) {
    if (error instanceof DomainError) return { ok: false, error: error.message };
    throw error;
  }
}

/**
 * Ends the first-run personal setup. The choices are saved first, and only what the person chose:
 * no appearance means the saved (or established) look is kept exactly, and no navigation means the
 * account keeps following the application default. The setup is recorded as done only after every
 * choice saved, so a failure leaves it offered and the person's selections in place for a retry.
 */
export async function finishPersonalSetupAction(input: { outcome: PersonalSetupOutcome; navigation?: AccountDefaultLayout; appearance?: unknown }): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const db = await getDb();
    if (input.appearance !== undefined) await saveAppearance(db, input.appearance);
    if (input.navigation !== undefined) await saveNavigationDefault(db, input.navigation);
    await recordPersonalSetup(db, input.outcome);
    revalidatePath('/', 'layout');
    return { ok: true };
  } catch (error) {
    if (error instanceof DomainError) return { ok: false, error: error.message };
    throw error;
  }
}
