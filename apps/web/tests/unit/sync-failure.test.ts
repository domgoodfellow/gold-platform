import { beforeEach, describe, expect, it, vi } from 'vitest';
import { syncFailure } from '@/lib/domain/integrations/resources';
import { SYNC_FAILURE } from '@/features/integrations/resources/resource-presentation';
import { syncLibraryResource } from '@/features/integrations/connections/library-actions';

const calls = vi.hoisted(() => ({ context: vi.fn(), command: vi.fn(), token: vi.fn(), revalidate: vi.fn() }));
vi.mock('@/lib/route/organization', () => ({ requireOrganization: calls.context }));
vi.mock('@/lib/api/client', () => ({ callDomainCommand: calls.command, requireAccessToken: calls.token }));
vi.mock('next/cache', () => ({ revalidatePath: calls.revalidate }));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));

// What the synchronization runtime stores and answers, in the shapes its adapters produce
// (apps/api/app/services/integrations/synchronization.py, app/connectors/*). Synthetic values only.
const STORED = {
  reconnect: [
    'Reconnect this account.',
    'The provider refused the sign-in: {"error":"invalid_grant","error_description":"Token has been expired or revoked."}',
    'GitHub did not say which installation to use. Connect again from GildOps.',
  ],
  unreachable: ['google_workspace could not be reached: ConnectTimeout', 'cloudflare could not be reached: ReadError'],
  refused: [
    'The provider refused the request: {"error":{"code":403,"message":"The caller does not have permission","status":"PERMISSION_DENIED","details":[{"spreadsheetId":"1AbC-synthetic"}]}}',
    'Cloudflare refused the request: zone 0123456789abcdef is not accessible (code 9109)',
  ],
  unavailable: ['The OAuth application is not configured.'],
  not_applied: ['Calendar changes could not be applied. They will be read again.'],
  failed: ['KeyError: \'values\' at row 17 for owner person@example.com'],
} as const;

describe('a failed synchronization reaches a person as a category, never the provider’s words', () => {
  it('classifies every stored shape, and nothing at all as no failure', () => {
    for (const [category, texts] of Object.entries(STORED)) {
      for (const text of texts) expect(syncFailure(text), text).toBe(category);
    }
    expect(syncFailure(null)).toBeNull();
    expect(syncFailure('   ')).toBeNull();
  });

  it('words each category without any part of what was stored', () => {
    const stored = Object.values(STORED).flat();
    for (const { message } of Object.values(SYNC_FAILURE)) {
      for (const text of stored) {
        if (text === 'Calendar changes could not be applied. They will be read again.') continue; // GildOps' own sentence
        expect(message).not.toContain(text);
      }
      expect(message).not.toMatch(/google_workspace|cloudflare could|ConnectTimeout|PERMISSION_DENIED|invalid_grant|spreadsheetId|KeyError|@example\.com|\{/);
    }
    expect(SYNC_FAILURE.reconnect.recovery).toBe('reconnect');
    expect(SYNC_FAILURE.unavailable.recovery).toBe('none');
    expect(SYNC_FAILURE.refused.recovery).toBe('retry');
  });
});

describe('Synchronize now answers with the category', () => {
  const form = () => {
    const data = new FormData();
    data.set('organizationId', 'tenant');
    data.set('resourceId', 'sheet');
    return data;
  };
  beforeEach(() => {
    vi.clearAllMocks();
    calls.context.mockResolvedValue({ db: {} });
    calls.token.mockResolvedValue('session');
  });

  it('returns the category’s sentence, not the runtime’s raw error', async () => {
    calls.command.mockResolvedValue({ started: true, complete: false, error: STORED.refused[0] });
    const result = await syncLibraryResource({ error: null, message: null }, form());
    expect(result).toEqual({ error: SYNC_FAILURE.refused.message, message: null });
    expect(JSON.stringify(result)).not.toMatch(/PERMISSION_DENIED|spreadsheetId|1AbC/);
  });

  it('keeps GildOps’ own success and scheduling messages', async () => {
    calls.command.mockResolvedValue({ started: true, complete: true, records: 3 });
    expect(await syncLibraryResource({ error: null, message: null }, form())).toEqual({ error: null, message: 'Synchronization completed.' });
    calls.command.mockResolvedValue({ started: false, message: 'Synchronization is disabled or already running.' });
    expect(await syncLibraryResource({ error: null, message: null }, form())).toEqual({ error: null, message: 'Synchronization is disabled or already running.' });
  });
});
