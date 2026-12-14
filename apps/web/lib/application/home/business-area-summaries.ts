import type { NavItem, ShellSection } from '@/lib/navigation/shell';
import type { HomeData, HomeHealth, HomeSource } from './contracts';

/**
 * One summary per workspace the person has, for the organization Dashboard's business-area cards.
 * Presentation only: every figure, exception, status and action is one Home's source reads already
 * produced under their own authorization (`loadHome`), and every link is one the sidebar's
 * authorized projection already offers. Nothing is counted, fetched or granted here.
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

/**
 * Attention categories that count exactly what a figure already counts, by stable key: the card
 * shows the figure and not the category again. A category that is part of a figure (one queue of
 * Cases) is not equivalent and stays.
 */
const SAME_AS_FIGURE: Readonly<Record<string, string>> = { invoice: 'overdue-invoices', inquiry: 'inquiries', run: 'failed-runs' };

/** Health entries that say the area is not set up yet, rather than that something in it went wrong. */
const isSetup = (key: string) => key.startsWith('feature:') || key === 'website' || key === 'agents-empty' || key === 'deployments-empty';

/**
 * The one next step a card offers, chosen by the stable key of what a read reported. The link is
 * the read's own, so the action exists only where that read was authorized and the application
 * supports it. Anything else offers no action.
 */
const ACTIONS: readonly { kind: 'category' | 'health'; matches: (key: string) => boolean; label: string }[] = [
  { kind: 'category', matches: (key) => key === 'call-wrap-up', label: 'Complete call wrap-up' },
  { kind: 'health', matches: (key) => key === 'agents-empty', label: 'Create agent' },
  { kind: 'health', matches: (key) => key === 'deployments-empty', label: 'Switch on an agent' },
  { kind: 'health', matches: (key) => key.startsWith('feature:'), label: 'Finish setup' },
  { kind: 'health', matches: (key) => key === 'website', label: 'Publish website' },
];

export type AreaFigure = { key: string; label: string; value: number | string; href: string; definition: string };
export type AreaException = { key: string; label: string; total: number; href: string };
export type AreaStatus = { key: string; label: string; detail: string; href: string; warning: boolean };
export type AreaAction = { key: string; label: string; href: string };

/**
 * What the card can say about its business area, distinguished rather than collapsed into nothing:
 * - `attention`: something in it needs a person (a nonzero exception or a warning);
 * - `setup`: it is not set up yet (a feature needing setup, nothing published, no agent);
 * - `unavailable`: its read failed, so its figures are unknown, never zero;
 * - `restricted`: this person reads no summary here; the card links to what they may open;
 * - `empty`: its read loaded and there is nothing in it yet;
 * - `healthy`: its read loaded and nothing needs anyone.
 */
export type AreaCondition = 'attention' | 'setup' | 'unavailable' | 'restricted' | 'empty' | 'healthy';

export type BusinessAreaSummary = {
  /** The workspace row's key (`workspace-crm`), also its icon. */
  key: string;
  /** The workspace's name, in the business's own words. */
  label: string;
  /** The workspace's existing Dashboard: its detail view. Null for a member who may only configure it. */
  overviewHref: string | null;
  /** Where the card's title goes: the detail view, or for a member who may only configure it, that configuration. */
  href: string;
  /**
   * `ready`: the source loaded. `unavailable`: it failed, so its figures are unknown, never zero.
   * `none`: Home reads nothing here for this person, so the card offers its links alone.
   */
  state: 'ready' | 'unavailable' | 'none';
  condition: AreaCondition;
  figures: AreaFigure[];
  exceptions: AreaException[];
  /** Every warning, each once; a healthy status is said only when nothing else is. */
  statuses: AreaStatus[];
  action: AreaAction | null;
  /** The workspace's pages, offered only where the card has nothing more useful to show. */
  shortcuts: NavItem[];
};

export const AREA_FIGURE_LIMIT = 4;
export const AREA_EXCEPTION_LIMIT = 2;
export const AREA_STATUS_LIMIT = 2;
export const AREA_SHORTCUT_LIMIT = 3;

function workspaceRows(sections: readonly ShellSection[]): NavItem[] {
  return sections.find((section) => section.key === 'workspaces')?.items.filter((item) => !item.contextOnly) ?? [];
}

const statusOf = (health: HomeHealth): AreaStatus => ({ key: health.key, label: health.state, detail: health.detail, href: health.href, warning: health.warning });

export function businessAreaSummaries(data: Pick<HomeData, 'results'>, sections: readonly ShellSection[]): BusinessAreaSummary[] {
  return workspaceRows(sections).map((row): BusinessAreaSummary => {
    const pages = (row.destinations ?? []).filter((page) => page.key !== 'workspace-dashboard').slice(0, AREA_SHORTCUT_LIMIT);
    const overviewHref = (row.destinations ?? []).find((page) => page.key === 'workspace-dashboard')?.href ?? null;
    const base = { key: row.key, label: row.label, overviewHref, href: overviewHref ?? row.href };
    const nothing = { figures: [], exceptions: [], statuses: [], action: null, shortcuts: pages };
    const result = SOURCE[row.key] ? data.results.find((candidate) => candidate.source === SOURCE[row.key]) : undefined;
    if (!result) return { ...base, ...nothing, state: 'none', condition: 'restricted' };
    if (result.state === 'unavailable') return { ...base, ...nothing, state: 'unavailable', condition: 'unavailable' };

    const source = result.data;
    const figures: AreaFigure[] = [...source.metrics, ...source.performance.filter((metric) => currentPerformance(metric.key))]
      .slice(0, AREA_FIGURE_LIMIT)
      .map(({ key, label, value, href, definition }) => ({ key, label, value, href, definition }));
    // An exception repeats no figure: Overdue invoices is a figure and an attention category at once.
    const shown = new Set(figures.map((figure) => figure.key));
    const raised = source.categories.filter((category) => category.total > 0);
    const exceptions = raised
      .filter((category) => !shown.has(SAME_AS_FIGURE[category.key] ?? category.key))
      .sort((a, b) => b.total - a.total)
      .slice(0, AREA_EXCEPTION_LIMIT);
    // Each health entry once, by its read's key. A warning is its own fact: an exception never hides it.
    const health = [...new Map(source.health.map((entry) => [entry.key, entry])).values()];
    const warnings = health.filter((entry) => entry.warning);
    const statuses = (warnings.length ? warnings : exceptions.length ? [] : health.slice(0, 1)).slice(0, AREA_STATUS_LIMIT).map(statusOf);

    const rule = (kind: 'category' | 'health', key: string) => ACTIONS.find((candidate) => candidate.kind === kind && candidate.matches(key));
    const category = raised.find((entry) => rule('category', entry.key));
    const step = health.find((entry) => (entry.warning || entry.key.endsWith('-empty')) && rule('health', entry.key));
    const action: AreaAction | null = category ? { key: category.key, label: rule('category', category.key)!.label, href: category.href }
      : step ? { key: step.key, label: rule('health', step.key)!.label, href: step.href }
      : null;

    const condition: AreaCondition = exceptions.length || warnings.some((entry) => !isSetup(entry.key)) ? 'attention'
      : health.some((entry) => isSetup(entry.key) && (entry.warning || entry.key.endsWith('-empty'))) ? 'setup'
      : !health.length && figures.every((figure) => figure.value === 0) ? 'empty'
      : 'healthy';
    // Pages are the card's content only when it has nothing more useful: no figure and no next step.
    return { ...base, state: 'ready', condition, figures, exceptions, statuses, action, shortcuts: figures.length || action ? [] : pages };
  });
}
