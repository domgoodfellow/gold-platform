import type { Db } from '@/lib/db/types';
import type { Capability } from '@/lib/domain/tenancy/capabilities';
import { activeModuleKeys, availableFeatureKeys, organizationResolvedFeatureStates } from '@/lib/domain/catalogue/organization-plans';
import { hasSchedulableWork } from '@/lib/domain/work-items/types';
import { WORKSPACES, areaHref, type WorkspaceKey } from '@/lib/navigation/workspaces';
import type { ShellSection } from '@/lib/navigation/shell';
import { projectBusinessNavigation } from '@/lib/application/shell/business-navigation';

/**
 * Dashboard detail views (ADR-064). A business area's detail view is its existing landing page
 * (`/crm`, `/finance`…), so its filters, date ranges and actions keep working and nothing renders
 * two headers. `/home?view=crm` names one explicitly: it opens that page when the person's own
 * shell offers it, and otherwise is just the Dashboard. Only a workspace key, or the name Work for
 * the field workspace, is understood; anything else is ignored rather than guessed at.
 */
const VIEW_ALIASES: Readonly<Record<string, WorkspaceKey>> = { work: 'field' };

export function dashboardViewWorkspace(view: unknown): WorkspaceKey | null {
  if (typeof view !== 'string') return null;
  const key = VIEW_ALIASES[view] ?? view;
  return WORKSPACES.some((workspace) => workspace.key === key) ? key as WorkspaceKey : null;
}

/**
 * The detail view's address in this person's authorized projection, or null when it offers none.
 * A member who may only configure a workspace has a row that opens its settings, not its landing:
 * that is no Dashboard view, so they stay on the Dashboard.
 */
export function dashboardViewHref(organizationId: string, sections: readonly ShellSection[], view: unknown): string | null {
  const workspace = dashboardViewWorkspace(view);
  if (!workspace) return null;
  const row = sections.flatMap((section) => section.items).find((item) => item.key === `workspace-${workspace}`);
  if (!row) return null;
  const landing = areaHref(organizationId, WORKSPACES.find((candidate) => candidate.key === workspace)!.home);
  return row.href.split(/[?#]/)[0] === landing ? landing : null;
}

/** Projects the same authorized navigation the shell draws, then answers `dashboardViewHref`. */
export async function resolveDashboardView(db: Db, input: { organizationId: string; capabilities: readonly Capability[]; view: unknown }): Promise<string | null> {
  if (!dashboardViewWorkspace(input.view)) return null;
  const { organizationId } = input;
  const [featureStates, schedulableWork] = await Promise.all([
    organizationResolvedFeatureStates(db, { organizationId }),
    hasSchedulableWork(db, { organizationId }),
  ]);
  const sections = projectBusinessNavigation({
    organizationId,
    enabledModules: activeModuleKeys(featureStates),
    featureAvailability: availableFeatureKeys(featureStates),
    capabilities: new Set(input.capabilities),
    schedulableWork,
  }, null);
  return dashboardViewHref(organizationId, sections, input.view);
}
