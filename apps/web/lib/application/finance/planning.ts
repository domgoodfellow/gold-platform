import { AREAS, openAccessPaths } from '@/lib/navigation/workspaces';
import type { Capability } from '@/lib/domain/tenancy/capabilities';
export type PlanningView = 'pricing' | 'offerings' | 'packages' | 'forecast';
export const PLANNING_VIEW_LABEL: Record<PlanningView, string> = { pricing: 'Product pricing', offerings: 'Offerings', packages: 'Package simulator', forecast: 'Forecast' };

/**
 * The Planning views this member is offered, under the Features and permissions each view's work
 * belongs to. Product pricing estimates a selling price: it follows the Features that set and quote
 * prices (the price book, Quoting) and is for those who manage prices, read financial reports or read
 * costs. Offerings compose several products and services into one simulated offering and follow
 * the same rule as Product pricing (ADR-074). The Package simulator reads supplier rates and margin targets, which only the operator
 * Product (`package_economics`, GildOps' own plan) holds, and takes `cost.read`; the rows it reads are
 * guarded by the same permission in the database (`app.platform_seller_has('cost.read')`). Forecast (ADR-077) follows
 * the simulator's rule: GildOps first, before it is offered to every business.
 */
export function planningViews(gate: { featureAvailability: ReadonlySet<string>; capabilities: ReadonlySet<string> }): PlanningView[] {
  // The Planning area's access paths, the same ones the sidebar and Help's Open action read.
  return openAccessPaths(PLANNING_AREA, gate.capabilities as ReadonlySet<Capability>, gate.featureAvailability).map((path) => path.key as PlanningView);
}

const PLANNING_AREA = AREAS.find((area) => area.segment === 'finance-planning')!;

/** The view the address asks for when it is offered, otherwise the first offered. */
export function planningView(requested: string | undefined, offered: readonly PlanningView[]): PlanningView | null {
  return offered.find((view) => view === requested) ?? offered[0] ?? null;
}
