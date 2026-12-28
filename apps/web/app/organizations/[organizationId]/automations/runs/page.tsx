import { AppPage } from '@/components/layout/app-page';
import { PageHeader } from '@/components/headers/page-header';
import { requireOrganization } from '@/lib/route/organization';
import { getRunEvidence } from '@/lib/domain/automation/evidence';
import { listAutomationRuns } from '@/lib/domain/automation/rules';
import { listMessageDeliveries } from '@/lib/domain/automation/templates';
import { automationPeriod } from '@/lib/application/automations/dashboard';
import { workspaceAncestry } from '@/lib/navigation/workspaces';
import { ActivityView } from '@/features/automations/activity/activity-view';
import { presentAutomationRuleIds } from '@/lib/domain/automation/monitoring';
import { calendarDate, zonedDayRange } from '@/lib/domain/scheduling/window';

export const dynamic = 'force-dynamic';
export default async function AutomationRunsPage({
  params,
  searchParams,
}: PageProps<'/organizations/[organizationId]/automations/runs'>) {
  const { organizationId } = await params;
  const query = await searchParams;
  const first = (key: string) => {
    const value = query[key];
    return Array.isArray(value) ? value[0] : value;
  };
  const { db, organization } = await requireOrganization(organizationId);
  const period = automationPeriod(organization.timezone, first('when'));
  const from = calendarDate(first('from')), to = calendarDate(first('to'));
  const explicitPeriod = from && to && from < to ? { from, to } : undefined;
  const filters = {
    when: first('when') === 'all' ? 'all' : period.when,
    q: (first('q') ?? '').slice(0, 100),
    stream: first('stream') === 'deliveries' ? 'deliveries' : 'runs',
    outcome: first('outcome') ?? '',
    state: first('state') ?? '',
    rule: first('rule') ?? '',
    page: Math.min(10000, Math.max(1, Math.floor(Number(first('page')) || 1))),
    from: explicitPeriod?.from ?? '',
    to: explicitPeriod?.to ?? '',
  };
  const scope = {
    organizationId,
    ...(explicitPeriod ? { since: zonedDayRange(explicitPeriod.from, organization.timezone).startsAt, until: zonedDayRange(explicitPeriod.to, organization.timezone).startsAt } : filters.when === 'all'
      ? {}
      : { since: period.since, until: period.until }),
    offset: (filters.page - 1) * 50,
    limit: 51,
    search: filters.q,
  };
  const [runs, deliveries, evidence, selectedDeliveries] =
    await Promise.all([
      filters.stream === 'runs'
        ? listAutomationRuns(db, {
            ...scope,
            ruleId: filters.rule || undefined,
            failedOnly: filters.outcome === 'failed',
            outcome: filters.outcome,
          })
        : [],
      filters.stream === 'deliveries'
        ? listMessageDeliveries(db, { ...scope, state: filters.state })
        : [],
      first('run')
        ? getRunEvidence(db, { organizationId, runId: first('run')! })
        : null,
      first('delivery')
        ? listMessageDeliveries(db, {
            organizationId,
            id: first('delivery'),
            limit: 1,
          })
        : [],
    ]);
  const presentRuleIds = await presentAutomationRuleIds(db, {
    organizationId,
    ids: [...new Set([filters.rule, evidence?.run.ruleId].filter((id): id is string => !!id))],
  });
  return (
    <AppPage>
      <PageHeader
        title="Runs"
        crumbs={workspaceAncestry(organizationId, 'automation-activity')}
      />
      <ActivityView
        organizationId={organizationId}
        timezone={organization.timezone}
        runs={runs.slice(0, 50)}
        deliveries={deliveries.slice(0, 50)}
        evidence={evidence}
        selectedDelivery={selectedDeliveries[0]}
        filters={filters}
        presentRuleIds={presentRuleIds}
        next={runs.length > 50 || deliveries.length > 50}
      />
    </AppPage>
  );
}
