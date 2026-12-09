import { workspaceConfigCrumbs } from '@/lib/navigation/settings';
import { PageHeader } from '@/components/headers/page-header';
import { ConfigurationEditor } from '@/components/patterns/configuration-editor';
import { SettingsPageFrame } from '@/features/settings/settings-page-frame';
import { OpportunityStageSheet } from '@/features/crm/opportunities/stage-controls';
import { listOpportunityStages } from '@/lib/domain/opportunities/opportunities';
import { requireConfigurationTarget } from '@/lib/route/workspace-configuration';
import { Card } from '@/components/surfaces/card';

export const dynamic = 'force-dynamic';
export default async function OpportunityStagesPage({ params }: { params: Promise<{ organizationId: string }> }) {
  const { organizationId } = await params;
  const { db, organization, gate } = await requireConfigurationTarget(organizationId, 'opportunity-stages');
  const stages = await listOpportunityStages(db, { organizationId });
  const mayConfigure = organization.capabilities.includes('field.manage');
  return <SettingsPageFrame><PageHeader title="Opportunity stages" crumbs={[...workspaceConfigCrumbs(organizationId, 'opportunity-stages', gate),]} actions={mayConfigure ? <OpportunityStageSheet organizationId={organizationId} nextPosition={Math.max(-1, ...stages.map((stage) => stage.position)) + 1} /> : undefined} />
    <ConfigurationEditor label="Opportunity stages" items={stages.map((stage) => ({ id: stage.id, label: stage.name, meta: <span className="capitalize">{stage.kind} · position {stage.position}</span>, actions: mayConfigure ? <OpportunityStageSheet organizationId={organizationId} stage={stage} /> : undefined }))}
      empty="No opportunity stages yet. Opportunities can stay unstaged." />
    {!mayConfigure ? <Card><p className="text-sm text-muted">Your role cannot change opportunity stages.</p></Card> : null}
  </SettingsPageFrame>;
}
