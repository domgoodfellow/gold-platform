import { Badge } from '@/components/display/data';
import type { TenantHealth } from '@/lib/domain/providers/reconciliation';
import type { ProviderReadiness } from '@/lib/domain/providers/status';
import { HEALTH_LABEL } from './labels';

/**
 * These are the platform's own states about its own infrastructure, so unlike a tenant's status
 * word they may carry meaning. A problem is marked in text and colour; the label always says it.
 */
const PROBLEM: ReadonlySet<TenantHealth> = new Set(['failed', 'remote_missing', 'remote_changed']);

export function TenantHealthBadge({ health }: { health: TenantHealth }) {
  return (
    <Badge tone={health === 'in_sync' ? 'success' : PROBLEM.has(health) ? 'danger' : 'neutral'}>
      {HEALTH_LABEL[health]}
    </Badge>
  );
}

export function ReadinessBadge({ state }: { state: ProviderReadiness['state'] }) {
  return (
    <Badge tone={state === 'operational' ? 'success' : state === 'attention' ? 'danger' : 'neutral'}>
      {state === 'operational' ? 'Operational' : state === 'attention' ? 'Needs attention' : 'Not set up'}
    </Badge>
  );
}
