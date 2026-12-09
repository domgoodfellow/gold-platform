import type { Db } from '@/lib/db/types';
import { DomainError, fromDatabaseError } from '@/lib/domain/errors';
import type { Tenant } from '@/lib/domain/platform/tenants';
import type { PlatformCapability } from '@/lib/domain/platform/permissions';
import { platformDestinationsFor } from '@/lib/navigation/administration';
import { providerOperationalOverview, providerOperationHistory } from '@/lib/domain/providers/operation-history';

export type PlatformOverview = {
  organizations: {
    total: number;
    live: number;
    settingUp: number;
    /** Newest first, capped — the console's own table, not a claim about how many exist. */
    recent: Tenant[];
  };
  failures: {
    operational: number;
    providerReconciliation: number;
  };
  catalogue: {
    products: number;
    meters: number;
  };
  /** Still returned by the health summary; not shown, since rates are Finance's (ADR-057). */
  rates: {
    retail: number;
    provider: number;
  };
};

export async function platformOverview(
  db: Db,
  options: { recentLimit?: number } = {},
): Promise<PlatformOverview> {
  const { data, error } = await db.rpc('platform_health_summary', {
    p_recent_limit: options.recentLimit ?? 8,
  });
  if (error || !data) {
    throw error ? fromDatabaseError(error, 'platform.overview_forbidden') : new DomainError('Platform summary unavailable.', 'platform.overview_forbidden');
  }
  return data as unknown as PlatformOverview;
}

/** The landing page grants no health read or destination access beyond the caller's permissions. */
export async function administrationDashboard(db: Db, permissions: ReadonlySet<PlatformCapability>, organizationId: string) {
  const [summary, providers, operations] = await Promise.all([
    permissions.has('platform.health') ? platformOverview(db) : null,
    permissions.has('platform.providers') ? providerOperationalOverview(db, organizationId) : null,
    permissions.has('platform.providers') ? providerOperationHistory(db, organizationId) : [],
  ]);
  return {
    destinations: platformDestinationsFor(permissions).filter((destination) => destination.path !== ''),
    summary,
    operations,
    providers,
  };
}

export type AdministrationDashboard = Awaited<ReturnType<typeof administrationDashboard>>;
