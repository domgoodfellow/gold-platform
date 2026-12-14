import { Badge } from '@/components/display/data';
import type { IntegrationConnection } from '@/lib/domain/integrations/connections';
import { CONNECTION_STATUS } from './connection-presentation';

/**
 * A connection's status, read the same way wherever it appears. The tone is a fact GildOps
 * observed about the sign-in, never a word a business wrote.
 */
export function ConnectionStatusBadge({ status }: { status: IntegrationConnection['status'] }) {
  const shown = CONNECTION_STATUS[status] ?? { label: status, tone: 'neutral' as const };
  return <Badge tone={shown.tone}>{shown.label}</Badge>;
}
