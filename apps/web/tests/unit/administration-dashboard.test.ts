import { describe, expect, it, vi } from 'vitest';
import type { Db } from '@/lib/db/types';
import { administrationDashboard } from '@/lib/application/platform/platform-overview';

describe('Administration Dashboard access', () => {
  it('gives a provider operator their destinations without reading health or other areas', async () => {
    const rpc = vi.fn();
    const result = await administrationDashboard({ rpc } as unknown as Db, new Set(['platform.providers']));
    expect(result.summary).toBeNull();
    expect(result.destinations.map((item) => item.path)).toEqual(['providers', 'ai-runtime']);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('reads the bounded summary only for health authority and preserves an unavailable source as failure', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: { organizations: { total: 3 } }, error: null });
    const db = { rpc } as unknown as Db;
    expect((await administrationDashboard(db, new Set(['platform.health']))).summary).toEqual({ organizations: { total: 3 } });
    expect(rpc).toHaveBeenCalledWith('platform_health_summary', { p_recent_limit: 8 });
    rpc.mockResolvedValue({ data: null, error: { code: '08000', message: 'unavailable' } });
    await expect(administrationDashboard(db, new Set(['platform.health']))).rejects.toThrow();
  });
});
