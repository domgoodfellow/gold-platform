/**
 * The sidebar's browser-held preferences, readable on the server so the first render matches
 * what the browser will show. None holds anything about the account: two are layout choices, the
 * other the device's viewport class.
 */

/** The desktop preference: "true" (docked, expanded) or "false" (icon rail). Written only by an explicit desktop choice. */
export const SIDEBAR_COOKIE_NAME = "sidebar_state"
/** What a closed sidebar leaves on screen: "icons" (the icon rail), or nothing when absent. Chosen in Settings › Display. */
export const SIDEBAR_CLOSED_COOKIE_NAME = "sidebar_closed"
/** The viewport class last seen in this browser. */
export const SIDEBAR_VIEWPORT_COOKIE_NAME = "sidebar_viewport"

/**
 * Phone (below 768px) uses the menu sheet. Tablet (768–1279px) shows the icon rail and expands only
 * as a temporary overlay that keeps the page its width. Desktop (1280px and above) docks the
 * sidebar, expanded or collapsed as the person last chose.
 */
export type SidebarViewport = "phone" | "tablet" | "desktop"

/** `hidden`, the default, tucks the sidebar under the page, and the header's control brings it back; `icons` keeps the icon rail. */
export type SidebarClosed = "icons" | "hidden"

export type SidebarPreferences = { open: boolean; viewport: SidebarViewport; closed?: SidebarClosed }

export const TABLET_MIN_WIDTH = 768
export const DESKTOP_MIN_WIDTH = 1280
/** How long both preferences are kept: a year. */
export const SIDEBAR_COOKIE_MAX_AGE = 60 * 60 * 24 * 365

/** The viewport class for a window width, by the breakpoints above. */
export function viewportForWidth(width: number): SidebarViewport {
  if (width < TABLET_MIN_WIDTH) return "phone"
  return width < DESKTOP_MIN_WIDTH ? "tablet" : "desktop"
}

/** Records this browser's viewport class for the server's next render of a shell. Browser only. */
export function recordViewportClass(viewport: SidebarViewport = viewportForWidth(window.innerWidth)) {
  document.cookie = `${SIDEBAR_VIEWPORT_COOKIE_NAME}=${viewport}; path=/; max-age=${SIDEBAR_COOKIE_MAX_AGE}; samesite=lax`
}

/** Reads raw cookie values; anything missing or unrecognised falls back to an expanded desktop. */
export function sidebarPreferences(open: string | undefined, viewport: string | undefined, closed?: string): SidebarPreferences {
  return {
    open: open !== "false",
    viewport: viewport === "phone" || viewport === "tablet" ? viewport : "desktop",
    closed: closed === "icons" ? "icons" : "hidden",
  }
}
