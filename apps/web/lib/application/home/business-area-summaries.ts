import type { NavItem, ShellSection } from '@/lib/navigation/shell';
import type { HomeData, HomeSource } from './contracts';

/**
 * One summary per workspace the person has, for the organization Dashboard's business-area cards.
 * Presentation only: every figure, exception and status is one Home's source reads already produced
 * under their own authorization (`loadHome`), and every link is one the sidebar's authorized
 * projection already offers. Nothing is counted, fetched or granted here.
 */

/** Which Home source reads each workspace. A workspace with no source here has links but no figures. */
const SOURCE: Record<string, HomeSource> = {
  'workspace-crm': 'CRM',
  'workspace-communications': 'Communications',
  'workspace-marketing': 'Marketing',
  'workspace-support': 'Support',
  'workspace-field': 'Work',
  'workspace-finance': 'Finance',
  'workspace-automations': 'Automations',
  'workspace-ai': 'AI',
  'workspace-studio': 'Studio',
};

/** Figures that read "now" whatever the reporting period, so a card never changes with Business performance's period. */
const currentPerformance = (key: string) => key === 'customers' || key.startsWith('Outstanding invoices');

export type AreaFigure = { key: string; label: string; value: number | string; href: string; definition: string };
export type AreaException = { key: string; label: string; total: number; href: string };
export type AreaStatus = { key: string; label: string; detail: string; href: string; warning: boolean };

export type BusinessAreaSummary = {
  /** The workspace row's key (`workspace-crm`), also its icon. */
  key: string;
  /** The workspace's name, in the business's own words. */
  label: string;
  /** The workspace's existing Dashboard: its detailed overview. Null for a member who may only configure it. */
  overviewHref: string | null;
  /**
   * `ready`: the source loaded. `unavailable`: it failed, so its figures are unknown, never zero.
   * `none`: Home reads nothing here for this person, so the card offers its links alone.
   */
  state: 'ready' | 'unavailable' | 'none';
  figures: AreaFigure[];
  exceptions: AreaException[];
  status: AreaStatus | null;
  shortcuts: NavItem[];
};

export const AREA_FIGURE_LIMIT = 4;
export const AREA_EXCEPTION_LIMIT = 2;
export const AREA_SHORTCUT_LIMIT = 3;

function workspaceRows(sections: readonly ShellSection[]): NavItem[] {
  return sections.find((section) => section.key === 'workspaces')?.items.filter((item) => !item.contextOnly) ?? [];
}

export function businessAreaSummaries(data: Pick<HomeData, 'results'>, sections: readonly ShellSection[]): BusinessAreaSummary[] {
  return workspaceRows(sections).map((row) => {
    const pages = row.destinations ?? [];
    const dashboard = pages.find((page) => page.key === 'workspace-dashboard');
    const shortcuts = pages.filter((page) => page.key !== 'workspace-dashboard').slice(0, AREA_SHORTCUT_LIMIT);
    const base = { key: row.key, label: row.label, overviewHref: dashboard?.href ?? null, shortcuts };
    const result = SOURCE[row.key] ? data.results.find((candidate) => candidate.source === SOURCE[row.key]) : undefined;
    if (!result) return { ...base, state: 'none', figures: [], exceptions: [], status: null };
    if (result.state === 'unavailable') return { ...base, state: 'unavailable', figures: [], exceptions: [], status: null };

    const source = result.data;
    const figures: AreaFigure[] = [...source.metrics, ...source.performance.filter((metric) => currentPerformance(metric.key))]
      .slice(0, AREA_FIGURE_LIMIT)
      .map(({ key, label, value, href, definition }) => ({ key, label, value, href, definition }));
    // An exception repeats no figure: Overdue invoices is a figure and an attention category at once.
    const shown = new Set(figures.map((figure) => figure.label));
    const exceptions = source.categories
      .filter((category) => category.total > 0 && !shown.has(category.label))
      .sort((a, b) => b.total - a.total)
      .slice(0, AREA_EXCEPTION_LIMIT);
    const health = [...source.health].sort((a, b) => Number(b.warning) - Number(a.warning))[0];
    return {
      ...base,
      state: 'ready',
      figures,
      exceptions,
      status: health ? { key: health.key, label: health.state, detail: health.detail, href: health.href, warning: health.warning } : null,
    };
  });
}
