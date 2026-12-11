import { describe, expect, it, vi } from 'vitest';
import type { Db } from '@/lib/db/types';
import { readPersonalSetup, recordPersonalSetup } from '@/lib/domain/identity/personal-setup';

function database(result: { data?: unknown; error?: unknown } = {}, anonymous = false) {
  const chain = { select: vi.fn(), eq: vi.fn(), update: vi.fn(), maybeSingle: vi.fn(async () => result), single: vi.fn(async () => result) };
  for (const key of ['select', 'eq', 'update'] as const) chain[key].mockReturnValue(chain);
  return { auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'account-a', is_anonymous: anonymous } }, error: null })) }, from: vi.fn(() => chain), chain };
}

/** The first-run setup is due only when the account's profile says so; nothing is inferred. */
describe('personal setup state', () => {
  it('is due only on an explicit due state', async () => {
    expect(await readPersonalSetup(database({ data: { personal_setup: 'due' }, error: null }) as unknown as Db)).toBe('due');
    expect(await readPersonalSetup(database({ data: { personal_setup: 'skipped' }, error: null }) as unknown as Db)).toBe('skipped');
    // An account that predates the setup (null), a missing profile and a failed read are never due.
    expect(await readPersonalSetup(database({ data: { personal_setup: null }, error: null }) as unknown as Db)).toBeNull();
    expect(await readPersonalSetup(database({ data: null, error: null }) as unknown as Db)).toBeNull();
    expect(await readPersonalSetup(database({ error: { message: 'offline' } }) as unknown as Db)).toBeNull();
  });

  it('records completion or skip on the verified account only', async () => {
    const db = database({ data: { user_id: 'account-a' }, error: null });
    await recordPersonalSetup(db as unknown as Db, 'skipped');
    expect(db.from).toHaveBeenCalledWith('account_profiles');
    expect(db.chain.update).toHaveBeenCalledWith(expect.objectContaining({ personal_setup: 'skipped' }));
    expect(db.chain.eq).toHaveBeenCalledWith('user_id', 'account-a');
    await expect(recordPersonalSetup(db as unknown as Db, 'due' as never)).rejects.toMatchObject({ code: 'identity.personal_setup_invalid' });
    await expect(recordPersonalSetup(database({ error: { message: 'refused' } }) as unknown as Db, 'completed')).rejects.toMatchObject({ code: 'identity.personal_setup_write_failed' });
  });

  it('refuses an anonymous session before any table access', async () => {
    const db = database({}, true);
    await expect(readPersonalSetup(db as unknown as Db)).rejects.toMatchObject({ code: 'auth.required' });
    await expect(recordPersonalSetup(db as unknown as Db, 'completed')).rejects.toMatchObject({ code: 'auth.required' });
    expect(db.from).not.toHaveBeenCalled();
  });
});
