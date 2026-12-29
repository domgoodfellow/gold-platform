import { describe, expect, it, vi } from 'vitest';
import type { Db } from '@/lib/db/types';
import { getAccountPreferences, getAppearance, saveAppearance, saveNavigationDefault, validateAppearance } from '@/lib/domain/identity/appearance';

function database(result: { data?: unknown; error?: unknown } = {}, anonymous = false) {
  const chain = { select: vi.fn(), eq: vi.fn(), is: vi.fn(), maybeSingle: vi.fn(async () => result), upsert: vi.fn(), update: vi.fn(), single: vi.fn(async () => result), delete: vi.fn() };
  for (const key of ['select', 'upsert', 'delete', 'update'] as const) chain[key].mockReturnValue(chain);
  const settled = { ...chain, then: (resolve: (value: unknown) => unknown) => resolve(result) };
  chain.eq.mockReturnValue(settled);
  chain.is.mockReturnValue(settled);
  return { auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'account-a', is_anonymous: anonymous } }, error: null })) }, from: vi.fn(() => chain), chain };
}

describe('account appearance domain', () => {
  it('accepts only closed personal choices; absence remains default', () => {
    expect(validateAppearance({})).toEqual({});
    expect(validateAppearance({ appearance: 'dark', density: 'compact', motion: null })).toEqual({ appearance: 'dark', density: 'compact' });
    for (const input of [null, [], { preset: 'layered' }, { density: 'huge' }, { shape: 'soft' }, { background: 'grid' }, { motion: 'full' }, { user_id: 'other' }, { css: 'color:red' }]) expect(() => validateAppearance(input)).toThrow();
  });
  it('returns defaults only for a successfully read missing row', async () => {
    const db = database({ data: null, error: null });
    expect(await getAppearance(db as unknown as Db)).toEqual({});
    expect(db.chain.eq).toHaveBeenCalledWith('user_id', 'account-a');
    await expect(getAppearance(database({ error: { message: 'offline' } }) as unknown as Db)).rejects.toMatchObject({ code: 'identity.appearance_read_failed' });
  });
  it('derives the writer from the verified session and preserves nullable defaults', async () => {
    const db = database({ data: { user_id: 'account-a' }, error: null });
    expect(await saveAppearance(db as unknown as Db, { density: 'compact' })).toEqual({ appearance: 'system', density: 'compact' });
    expect(db.chain.upsert).toHaveBeenCalledWith(expect.objectContaining({ user_id: 'account-a', appearance: 'system', density: 'compact', motion: null }));
    // The business's look is never written from a person's settings (ADR-081).
    for (const key of ['preset', 'shape', 'background', 'navigation_layout']) expect(db.chain.upsert.mock.calls[0][0]).not.toHaveProperty(key);
  });
  it('surfaces refused writes', async () => {
    const db = database({ error: { message: 'refused' } }) as unknown as Db;
    await expect(saveAppearance(db, {})).rejects.toMatchObject({ code: 'identity.appearance_write_failed' });
  });
  it('saves the navigation default alone, never an appearance column', async () => {
    const db = database({ data: { user_id: 'account-a' }, error: null });
    expect(await saveNavigationDefault(db as unknown as Db, 'unified')).toBe('unified');
    const written = db.chain.upsert.mock.calls[0][0];
    expect(written).toMatchObject({ user_id: 'account-a', navigation_layout: 'unified' });
    for (const key of ['appearance', 'preset', 'density', 'shape', 'motion', 'background']) expect(written).not.toHaveProperty(key);
    expect(await saveNavigationDefault(db as unknown as Db, null)).toBeNull();
    await expect(saveNavigationDefault(db as unknown as Db, 'sideways')).rejects.toMatchObject({ code: 'identity.navigation_invalid' });
    // The preview's continuous layout is a per-browser choice; the account default column refuses it.
    await expect(saveNavigationDefault(db as unknown as Db, 'continuous')).rejects.toMatchObject({ code: 'identity.navigation_invalid' });
  });
  it('reads appearance and the navigation default together, ignoring an unknown layout', async () => {
    const saved = database({ data: { appearance: 'dark', density: 'compact', motion: null, navigation_layout: 'unified' }, error: null });
    expect(await getAccountPreferences(saved as unknown as Db)).toEqual({ accountId: 'account-a', appearance: { appearance: 'dark', density: 'compact' }, navigationLayout: 'unified' });
    const stale = database({ data: { appearance: 'system', navigation_layout: 'sideways' }, error: null });
    expect((await getAccountPreferences(stale as unknown as Db)).navigationLayout).toBeNull();
    expect(await getAccountPreferences(database({ data: null, error: null }) as unknown as Db)).toEqual({ accountId: 'account-a', appearance: {}, navigationLayout: null });
  });
  it('refuses anonymous sessions before any table access', async () => {
    const db = database({}, true);
    for (const operation of [() => getAppearance(db as unknown as Db), () => saveAppearance(db as unknown as Db, {})]) await expect(operation()).rejects.toMatchObject({ code: 'auth.required' });
    expect(db.from).not.toHaveBeenCalled();
  });
});
