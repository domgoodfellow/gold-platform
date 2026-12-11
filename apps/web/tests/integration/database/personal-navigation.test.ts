import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { getAccountPreferences, getAppearance, resetAppearance, saveAppearance, saveNavigationDefault } from '@/lib/domain/identity/appearance';
import { readPersonalSetup, recordPersonalSetup } from '@/lib/domain/identity/personal-setup';
import type { Db } from '@/lib/db/types';

/** ADR-063 under real RLS: the navigation default and the first-run setup state are the account's own. */
const url = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const client = () => createClient(url, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
const owner = client(), other = client();
const password = `navigation-${randomUUID()}`;
const email = `navigation-${randomUUID()}@example.test`;
const ids: string[] = [];
let admin: ReturnType<typeof createClient>;
beforeAll(async () => {
  if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) throw new Error('Navigation fixtures are local-only.');
  admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  for (const [db, address] of [[owner, email], [other, `other-${email}`]] as const) {
    const result = await admin.auth.admin.createUser({ email: address, password, email_confirm: true });
    if (result.error) throw result.error; ids.push(result.data.user.id);
    const signed = await db.auth.signInWithPassword({ email: address, password }); if (signed.error) throw signed.error;
  }
});
afterAll(async () => { for (const id of ids) await admin.auth.admin.deleteUser(id); });

it('saves the navigation default without changing the look, and follows the account to a new session', async () => {
  expect((await getAccountPreferences(owner as Db)).navigationLayout).toBeNull();
  await saveNavigationDefault(owner as Db, 'unified');
  // The row it creates holds only established appearance defaults: nothing that switches on a preset.
  const [row] = (await owner.from('account_appearance_preferences').select('appearance,preset,density,shape,motion,background,navigation_layout')).data ?? [];
  expect(row).toEqual({ appearance: 'system', preset: null, density: null, shape: null, motion: null, background: null, navigation_layout: 'unified' });
  const fresh = client(); await fresh.auth.signInWithPassword({ email, password });
  expect((await getAccountPreferences(fresh as Db)).navigationLayout).toBe('unified');
});

it('keeps the navigation default through appearance saves and resets, and refuses an unknown layout', async () => {
  await saveAppearance(owner as Db, { density: 'compact' });
  expect((await getAccountPreferences(owner as Db)).navigationLayout).toBe('unified');
  await resetAppearance(owner as Db);
  expect(await getAppearance(owner as Db)).toEqual({ appearance: 'system' });
  expect((await getAccountPreferences(owner as Db)).navigationLayout).toBe('unified');
  expect((await owner.from('account_appearance_preferences').update({ navigation_layout: 'sideways' }).eq('user_id', ids[0])).error).not.toBeNull();
  // With no navigation default left, a reset leaves no row at all, as before.
  await saveNavigationDefault(owner as Db, null);
  await resetAppearance(owner as Db);
  expect((await owner.from('account_appearance_preferences').select()).data).toEqual([]);
});

it('never lets another account read or change it', async () => {
  await saveNavigationDefault(owner as Db, 'unified');
  expect((await other.from('account_appearance_preferences').select('navigation_layout').eq('user_id', ids[0])).data).toEqual([]);
  expect((await other.from('account_appearance_preferences').update({ navigation_layout: 'contextual' }).eq('user_id', ids[0]).select()).data).toEqual([]);
  expect((await getAccountPreferences(owner as Db)).navigationLayout).toBe('unified');
  expect((await getAccountPreferences(other as Db)).navigationLayout).toBeNull();
});

it('starts a new account\'s personal setup as due, records skip or completion, and keeps it the account\'s own', async () => {
  expect(await readPersonalSetup(owner as Db)).toBe('due');
  expect((await other.from('account_profiles').update({ personal_setup: 'completed' }).eq('user_id', ids[0]).select()).data).toEqual([]);
  expect(await readPersonalSetup(owner as Db)).toBe('due');
  await recordPersonalSetup(owner as Db, 'skipped');
  expect(await readPersonalSetup(owner as Db)).toBe('skipped');
  const [profile] = (await owner.from('account_profiles').select('personal_setup_at')).data ?? [];
  expect(profile.personal_setup_at).not.toBeNull();
  expect((await owner.from('account_profiles').update({ personal_setup: 'invented' }).eq('user_id', ids[0])).error).not.toBeNull();
  // The other account's own state is untouched by the owner's choice.
  expect(await readPersonalSetup(other as Db)).toBe('due');
});
