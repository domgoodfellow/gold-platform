import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/lib/db/types';
import { administrationDashboard } from '@/lib/application/administration/platform-overview';
const operations = vi.hoisted(()=>({overview:vi.fn().mockResolvedValue({accounts:[],findingsTotal:0,verifiedAccounts:0,failedBindings:0}),history:vi.fn().mockResolvedValue([])}));
vi.mock('@/lib/domain/providers/operation-history',()=>({providerOperationalOverview:operations.overview,providerOperationHistory:operations.history}));
beforeEach(() => vi.clearAllMocks());

describe('Administration Dashboard access', () => {
  it('gives a provider operator their destinations without reading health or other areas', async () => {
    const rpc = vi.fn();
    const result = await administrationDashboard({ rpc } as unknown as Db, new Set(['platform.providers']), 'operating-org');
    expect(result.summary).toBeNull();
    expect(result.destinations.map((item) => item.path)).toEqual(['providers', 'ai-runtime']);
    expect(rpc).not.toHaveBeenCalled();
    expect(operations.overview).toHaveBeenCalledWith(expect.anything(), 'operating-org');
  });
  it('reads the bounded summary only for health authority and preserves an unavailable source as failure', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: { organizations: { total: 3 } }, error: null });
    const db = { rpc } as unknown as Db;
    expect((await administrationDashboard(db, new Set(['platform.health']), 'operating-org')).summary).toEqual({ organizations: { total: 3 } });
    expect(operations.overview).not.toHaveBeenCalled();
    expect(operations.history).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith('platform_health_summary', { p_recent_limit: 8 });
    rpc.mockResolvedValue({ data: null, error: { code: '08000', message: 'unavailable' } });
    await expect(administrationDashboard(db, new Set(['platform.health']), 'operating-org')).rejects.toThrow();
  });
});
