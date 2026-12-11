import type { ComponentType } from 'react';
import type { ShellSection } from '@/lib/navigation/shell';

/**
 * The two arrangements of the organization sidebar, and how one person's choice between them is
 * resolved. Both draw the same authorized projection (`projectShell`), with the same addresses,
 * labels and selected state; neither changes what anybody may open.
 *
 * - `contextual`: focus on one workspace. Entering a workspace shows its pages, and its heading
 *   switches to another workspace's Dashboard.
 * - `unified`: keep workspaces visible. The operating workspaces, then Automations and AI, are
 *   groups in one sidebar, the current one expanded; Studio is entered for its own editors (ADR-056,
 *   ADR-063 point 8).
 */
export const NAVIGATION_LAYOUTS = ['contextual', 'unified'] as const;
export type NavigationLayout = (typeof NAVIGATION_LAYOUTS)[number];

/** What an account with no choice of its own sees: the established layout, with direct workspace switching. */
export const DEFAULT_NAVIGATION_LAYOUT: NavigationLayout = 'contextual';

export const NAVIGATION_LAYOUT_LABELS: Record<NavigationLayout, string> = {
  contextual: 'Focus on one workspace',
  unified: 'Keep workspaces visible',
};

export function isNavigationLayout(value: unknown): value is NavigationLayout {
  return typeof value === 'string' && (NAVIGATION_LAYOUTS as readonly string[]).includes(value);
}

/**
 * One person's navigation, resolved in order: this account's override in the current browser, then
 * this account's saved default, then the application default. Anything unrecognised (a stale or
 * tampered cookie, an unknown stored value) is treated as absent, never as an error.
 */
export type NavigationPreference = {
  /** The layout drawn. */
  layout: NavigationLayout;
  /** The account's saved default, or null where it has none. */
  accountDefault: NavigationLayout | null;
  /** This browser's override for this account, or null where it follows the default. */
  browserOverride: NavigationLayout | null;
};

export function resolveNavigationLayout(browserOverride: unknown, accountDefault: unknown): NavigationPreference {
  const override = isNavigationLayout(browserOverride) ? browserOverride : null;
  const saved = isNavigationLayout(accountDefault) ? accountDefault : null;
  return { layout: override ?? saved ?? DEFAULT_NAVIGATION_LAYOUT, accountDefault: saved, browserOverride: override };
}

/** Where nothing personal is known (a locked business, an account-only page): the application default. */
export const DEFAULT_NAVIGATION_PREFERENCE: NavigationPreference = { layout: DEFAULT_NAVIGATION_LAYOUT, accountDefault: null, browserOverride: null };

/** Browser overrides live one per account, so two people sharing a browser never read each other's. */
export const NAVIGATION_OVERRIDE_COOKIE_PREFIX = 'gildops_navigation_';
export const NAVIGATION_OVERRIDE_MAX_AGE = 60 * 60 * 24 * 365;

/** The shell's own sidebar renderer (`OrgNav`), handed to a feature that draws a sample, so no feature owns a second sidebar. */
export type SidebarRenderer = ComponentType<{ sections: ShellSection[]; organizationId: string; layout: NavigationLayout; pathname: string; label: string }>;
