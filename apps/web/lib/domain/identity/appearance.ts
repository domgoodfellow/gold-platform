import { BACKGROUND_TREATMENTS, type PersonalAppearancePreferences } from '@/lib/design-system';
import type { Db } from '@/lib/db/types';
import { DomainError } from '@/lib/domain/errors';
import { isAccountDefaultLayout, type AccountDefaultLayout } from '@/lib/navigation/layout-preference';

export const DEFAULT_APPEARANCE: PersonalAppearancePreferences = {};
const choices = {
  appearance: ['system', 'light', 'dark'], preset: ['minimal', 'layered', 'expressive'],
  density: ['compact', 'comfortable'], shape: ['square', 'rounded', 'soft'], motion: ['system', 'reduced'],
  background: BACKGROUND_TREATMENTS,
} as const;

/** Absence is an override decision, not a fabricated preset. Closed values only. */
export function validateAppearance(input: unknown): PersonalAppearancePreferences {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new DomainError('Choose supported appearance settings.', 'identity.appearance_invalid');
  const output: Record<string, string> = {};
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(choices, key)) throw new DomainError('Choose supported appearance settings.', 'identity.appearance_invalid');
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string' || !(choices[key as keyof typeof choices] as readonly string[]).includes(value)) throw new DomainError('Choose supported appearance settings.', 'identity.appearance_invalid');
    output[key] = value;
  }
  return output;
}

const APPEARANCE_COLUMNS = 'appearance,preset,density,shape,motion,background';

async function accountId(db: Db) {
  const { data, error } = await db.auth.getUser();
  if (error || !data.user || data.user.is_anonymous) throw new DomainError('Sign in to change your appearance.', 'auth.required');
  return data.user.id;
}

export async function getAppearance(db: Db): Promise<PersonalAppearancePreferences> {
  const id = await accountId(db);
  const { data, error } = await db.from('account_appearance_preferences').select(APPEARANCE_COLUMNS).eq('user_id', id).maybeSingle();
  if (error) throw new DomainError('Unable to load your appearance. Try again.', 'identity.appearance_read_failed');
  return data ? validateAppearance(data) : DEFAULT_APPEARANCE;
}

/** The account's personal interface preferences in one read: what the shell needs before its first paint. */
export type AccountPreferences = { accountId: string; appearance: PersonalAppearancePreferences; navigationLayout: AccountDefaultLayout | null };

export async function getAccountPreferences(db: Db): Promise<AccountPreferences> {
  const id = await accountId(db);
  const { data, error } = await db.from('account_appearance_preferences').select(`${APPEARANCE_COLUMNS},navigation_layout`).eq('user_id', id).maybeSingle();
  if (error) throw new DomainError('Unable to load your appearance. Try again.', 'identity.appearance_read_failed');
  if (!data) return { accountId: id, appearance: DEFAULT_APPEARANCE, navigationLayout: null };
  const { navigation_layout: navigation, ...appearance } = data;
  return { accountId: id, appearance: validateAppearance(appearance), navigationLayout: isAccountDefaultLayout(navigation) ? navigation : null };
}

/**
 * Saves or clears the account's default navigation layout. Only that column is written: an
 * appearance the account saved is untouched, and an account with no appearance row gains one whose
 * appearance columns are the established defaults, so nothing about how it looks changes.
 */
export async function saveNavigationDefault(db: Db, input: unknown): Promise<AccountDefaultLayout | null> {
  const id = await accountId(db);
  if (input !== null && !isAccountDefaultLayout(input)) throw new DomainError('Choose a supported navigation layout.', 'identity.navigation_invalid');
  const { error } = await db.from('account_appearance_preferences').upsert({ user_id: id, navigation_layout: input, updated_at: new Date().toISOString() }).select('user_id').single();
  if (error) throw new DomainError('Unable to save your navigation. Your choice remains unsaved.', 'identity.navigation_write_failed');
  return input;
}

export async function saveAppearance(db: Db, input: unknown): Promise<PersonalAppearancePreferences> {
  const id = await accountId(db);
  const selection = validateAppearance(input);
  const { error } = await db.from('account_appearance_preferences').upsert({
    user_id: id, appearance: selection.appearance ?? 'system', preset: selection.preset ?? null,
    density: selection.density ?? null, shape: selection.shape ?? null, motion: selection.motion ?? null,
    background: selection.background ?? null, updated_at: new Date().toISOString(),
  }).select('user_id').single();
  if (error) throw new DomainError('Unable to save your appearance. Your changes remain unsaved.', 'identity.appearance_write_failed');
  return { ...selection, appearance: selection.appearance ?? 'system' };
}

/**
 * Clears the account's appearance overrides. The row goes only when it holds nothing else; a saved
 * navigation default stays, so resetting how things look never changes how the sidebar is arranged.
 */
export async function resetAppearance(db: Db): Promise<PersonalAppearancePreferences> {
  const id = await accountId(db);
  const removed = await db.from('account_appearance_preferences').delete().eq('user_id', id).is('navigation_layout', null);
  const cleared = removed.error ? removed : await db.from('account_appearance_preferences').update({
    appearance: 'system', preset: null, density: null, shape: null, motion: null, background: null, updated_at: new Date().toISOString(),
  }).eq('user_id', id);
  if (cleared.error) throw new DomainError('Unable to reset your appearance. Try again.', 'identity.appearance_reset_failed');
  return DEFAULT_APPEARANCE;
}
