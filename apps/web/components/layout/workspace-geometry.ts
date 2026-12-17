import type { CSSProperties } from 'react';

/**
 * The workspace's vertical rhythm, written once. Workspace-global tools (Agent) align to the
 * workspace header band; page-local tools (Configure and every page drawer) start beneath it. No route or panel writes a margin to get there — each reads these.
 *
 * Class strings are whole literals so Tailwind can see them.
 */

/** The workspace header's height — the top band Agent's own header shares. */
export const HEADER_HEIGHT = '3.5rem';
export const SIDEBAR_HEADER_HEIGHT = 'h-(--header-height)';
export const HEADER_HEIGHT_STYLE = { '--header-height': HEADER_HEIGHT } as CSSProperties;

/** Bounded Appearance sample; uses the real header band and canvas scrolling geometry. */
export const APPLICATION_PREVIEW_FRAME = 'flex h-[32rem] overflow-hidden rounded-[inherit] [--application-canvas-height:calc(32rem-var(--header-height))]';

/** The canvas inset every page sits in. */
export const PAGE_PADDING = 'p-4 sm:p-6 lg:p-8';

/** The space after a page's last element: the canvas inset's bottom edge, as a real child so it scrolls with the page. */
export const PAGE_BOTTOM_CLEARANCE = 'h-4 sm:h-6 lg:h-8';

/** Phone only: also clears the persistent navigation bar, which sits over the bottom of the scroller. */
export const PAGE_BOTTOM_CLEARANCE_WITH_NAV = 'max-md:h-[calc(var(--mobile-nav-height,0px)+1.5rem)]';

/**
 * A drawer's own geometry (`PageDrawer`): one compact 48px header band, deliberately thinner than the
 * workspace header, so the form beneath it gets the height; 16px gutters shared by header, body and
 * footer; a 12px footer band. Every drawer and Configure rail reads these and nothing else. Header
 * icon controls (Back, Expand, Close) are `DRAWER_ICON_BUTTON` and sit in the band's row, so the
 * right gutter is half the left: the Close glyph lines up with the body's edge. The body ends with a
 * little more room than it starts with, so its last line never sits tight to the footer's divider. The footer's bottom
 * padding adds a phone's home-indicator inset where no phone bar already stands beneath it.
 */
export const DRAWER_HEADER = 'min-h-12 py-2 pl-4 pr-2';
export const DRAWER_BODY = 'px-4 pt-4 pb-6';
export const DRAWER_FOOTER = 'px-4 pt-3 pb-[calc(0.75rem_+_max(0px,_env(safe-area-inset-bottom)_-_var(--mobile-nav-height,_0px)))]';
export const DRAWER_ICON_BUTTON = 'size-8';

/**
 * The persistent phone navigation bar's full height, safe-area inset included. Exposed as
 * `--mobile-nav-height` by a shell that has such a bar (`WorkspaceShell`); every consumer — the page's
 * bottom inset, the bar itself, the phone Agent panel — reads the variable, never a copy of the number.
 * A shell with no bar leaves it unset, and consumers fall back to `0px`.
 */
export const MOBILE_NAV_HEIGHT = 'calc(3.5rem + env(safe-area-inset-bottom))';
export const MOBILE_NAV_HEIGHT_STYLE = { '--mobile-nav-height': MOBILE_NAV_HEIGHT } as CSSProperties;
