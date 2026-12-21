import type { ComponentType } from 'react';
import type { ShellSection } from '@/lib/navigation/shell';

/**
 * The arrangements of the organization sidebar, and how one person's choice between them is
 * resolved. All draw the same authorized projection (`projectShell`), with the same addresses,
 * labels and selected state; none changes what anybody may open.
 *
 * - `contextual`: focus on one workspace. Entering a workspace shows its pages, and its heading
 *   switches to another workspace's Dashboard.
 * - `unified`: keep workspaces visible. The operating workspaces, then Automations and AI, are
 *   groups in one sidebar, the current one expanded; Studio is entered for its own editors (ADR-056,
 *   ADR-063 point 8).
 * - `continuous` (preview branch only): every workspace's pages sit permanently under a plain
 *   heading, with no workspace to enter or leave; the organization Dashboard gathers the workspaces'
 *   summaries (`lib/navigation/continuous-layout.ts`).
 */
export const NAVIGATION_LAYOUTS = ['contextual', 'unified', 'continuous'] as const;
export type NavigationLayout = (typeof NAVIGATION_LAYOUTS)[number];

/**
 * The layouts an account may save as its default. The database accepts only these
 * (`account_appearance_preferences.navigation_layout`); the preview's `continuous` layout is chosen
 * per browser and is this branch's application default, so trying it never writes an account row.
 */
export const ACCOUNT_DEFAULT_LAYOUTS = ['contextual', 'unified'] as const satisfies readonly NavigationLayout[];
export type AccountDefaultLayout = (typeof ACCOUNT_DEFAULT_LAYOUTS)[number];

/** What an account with no choice of its own sees. The preview branch draws the continuous layout. */
export const DEFAULT_NAVIGATION_LAYOUT: NavigationLayout = 'continuous';

/** What each layout is called wherever a person chooses or compares them. Stored values never change with these. */
export const NAVIGATION_LAYOUT_LABELS: Record<NavigationLayout, string> = {
  contextual: 'One workspace at a time',
  unified: 'Keep workspaces visible',
  continuous: 'All destinations',
};

/**
 * The layouts Settings offers as the account's default: those an account may save, and the
 * application default even where it cannot be saved (the preview's `continuous`), because an account
 * with no saved default already draws it. Choosing that one saves no layout (`accountDefaultToSave`),
 * so no stored value is needed for it and none changes.
 */
export const DEFAULT_CHOICE_LAYOUTS: readonly NavigationLayout[] = NAVIGATION_LAYOUTS.filter((layout) => isAccountDefaultLayout(layout) || layout === DEFAULT_NAVIGATION_LAYOUT);

/** The layout an account's saved default draws: its own, or the application default where it has none. */
export function defaultChoice(accountDefault: AccountDefaultLayout | null): NavigationLayout {
  return accountDefault ?? DEFAULT_NAVIGATION_LAYOUT;
}

/** What saving `layout` as the default stores: the layout where an account may save it, otherwise nothing (the application default). */
export function accountDefaultToSave(layout: NavigationLayout): AccountDefaultLayout | null {
  return isAccountDefaultLayout(layout) ? layout : null;
}

export function isNavigationLayout(value: unknown): value is NavigationLayout {
  return typeof value === 'string' && (NAVIGATION_LAYOUTS as readonly string[]).includes(value);
}

export function isAccountDefaultLayout(value: unknown): value is AccountDefaultLayout {
  return typeof value === 'string' && (ACCOUNT_DEFAULT_LAYOUTS as readonly string[]).includes(value);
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
  accountDefault: AccountDefaultLayout | null;
  /** This browser's override for this account, or null where it follows the default. */
  browserOverride: NavigationLayout | null;
};

export function resolveNavigationLayout(browserOverride: unknown, accountDefault: unknown): NavigationPreference {
  const override = isNavigationLayout(browserOverride) ? browserOverride : null;
  const saved = isAccountDefaultLayout(accountDefault) ? accountDefault : null;
  return { layout: override ?? saved ?? DEFAULT_NAVIGATION_LAYOUT, accountDefault: saved, browserOverride: override };
}

/** Where nothing personal is known (a locked business, an account-only page): the application default. */
export const DEFAULT_NAVIGATION_PREFERENCE: NavigationPreference = { layout: DEFAULT_NAVIGATION_LAYOUT, accountDefault: null, browserOverride: null };

/** Browser overrides live one per account, so two people sharing a browser never read each other's. */
export const NAVIGATION_OVERRIDE_COOKIE_PREFIX = 'gildops_navigation_';
export const NAVIGATION_OVERRIDE_MAX_AGE = 60 * 60 * 24 * 365;

/** The shell's own sidebar renderer (`OrgNav`), handed to a feature that draws a sample, so no feature owns a second sidebar. */
export type SidebarRenderer = ComponentType<{ sections: ShellSection[]; organizationId: string; layout: NavigationLayout; pathname: string; label: string }>;
