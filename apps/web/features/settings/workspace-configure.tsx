import { ConfigureMenu } from '@/components/controls/configure-menu';
import type { ButtonSize } from '@/components/controls/button';
import { activeModuleKeys, availableFeatureKeys, organizationResolvedFeatureStates } from '@/lib/domain/catalogue/organization-plans';
import { workspaceHasWorkflows } from '@/lib/domain/automation/registry';
import { hasSchedulableWork } from '@/lib/domain/work-items/types';
import { workspaceConfigureItems, type ConfigureItem, type WorkspaceKey } from '@/lib/navigation/workspaces';
import { requireOrganization } from '@/lib/route/organization';

/**
 * The configuration doors this member may open for a workspace, resolved from the configuration
 * registry with the same entitlement + permission gate the Settings directory uses. A page that
 * points at one concern (the Dialer's "Set up numbers") reads it here rather than holding a path.
 * Last comes the workspace's built-in workflows: the one Workflows page, filtered to this workspace, for
 * members of a business that has no Automations as much as for those of one that has (ADR-080).
 */
export async function workspaceConfigureDoors(organizationId: string, workspace: WorkspaceKey): Promise<ConfigureItem[]> {
  const { db, organization } = await requireOrganization(organizationId);
  const [states, schedulableWork] = await Promise.all([
    organizationResolvedFeatureStates(db, { organizationId }),
    hasSchedulableWork(db, { organizationId }),
  ]);
  const capabilities = new Set(organization.capabilities);
  const doors = workspaceConfigureItems(organizationId, workspace, {
    enabledModules: new Set(activeModuleKeys(states)),
    featureAvailability: new Set(availableFeatureKeys(states)),
    capabilities,
    schedulableWork,
  });
  const own = doors.filter((door) => !door.owner);
  const shared = doors.filter((door) => door.owner);
  return workspaceHasWorkflows(workspace, { features: states, capabilities })
    ? [...own, { key: 'workflows', label: 'Workflows', href: `/organizations/${organizationId}/automations/workflows?workspace=${workspace}` }, ...shared]
    : doors;
}

/**
 * The Configure control for a workspace Home, so a hub can never offer a door Settings would
 * hide: nothing, one link named for its page, or a menu of direct links (`ConfigureMenu`). It never
 * opens a page that lists the doors again. Passed to a hub as a node; the hub only places it.
 */
export async function WorkspaceConfigure({ organizationId, workspace, size, compact }: { organizationId: string; workspace: WorkspaceKey; size?: ButtonSize; compact?: boolean }) {
  return <ConfigureMenu size={size} compact={compact} items={await workspaceConfigureDoors(organizationId, workspace)} />;
}
