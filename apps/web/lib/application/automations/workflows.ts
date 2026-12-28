import type { Db } from '@/lib/db/types';
import { managedWorkflowsFor } from '@/lib/domain/automation/registry';
import type { ManagedWorkflow } from '@/lib/domain/automation/registry/view';
import { listCatalogFeatures } from '@/lib/domain/catalogue/catalogue';
import { activeModuleKeys, availableFeatureKeys, organizationResolvedFeatureStates } from '@/lib/domain/catalogue/organization-plans';
import { emailSendingStatus } from '@/lib/domain/email/sender';
import type { Organization } from '@/lib/domain/tenancy/organizations';
import { hasSchedulableWork } from '@/lib/domain/work-items/types';
import { areaAvailable } from '@/lib/navigation/workspaces';

/**
 * The built-in workflows this member may see, from the one feature resolver, plus whether the business
 * can write its own. Somebody whose business has no Automations still gets the built-in ones: they come
 * with whatever feature performs them (ADR-080).
 */
export async function loadManagedWorkflows(db: Db, organization: Pick<Organization, 'id' | 'capabilities' | 'slug'>): Promise<{ workflows: ManagedWorkflow[]; ownWorkflows: boolean }> {
  const organizationId = organization.id;
  const [features, catalogue, schedulableWork, sender] = await Promise.all([
    organizationResolvedFeatureStates(db, { organizationId }),
    listCatalogFeatures(db),
    hasSchedulableWork(db, { organizationId }),
    emailSendingStatus(db, organizationId),
  ]);
  const gate = {
    enabledModules: new Set<string>(activeModuleKeys(features)),
    featureAvailability: availableFeatureKeys(features),
    capabilities: new Set(organization.capabilities),
    schedulableWork,
  };
  return {
    workflows: managedWorkflowsFor({
      organizationId, features, gate,
      featureNames: new Map(catalogue.map((feature) => [feature.key, feature.label])),
      publicAddress: !!organization.slug,
      senderProblem: sender.state === 'ready' ? null : (sender.detail ?? 'The sender address is not ready.'),
    }),
    ownWorkflows: areaAvailable('automation-rules', { enabled: gate.enabledModules, ...gate }),
  };
}
