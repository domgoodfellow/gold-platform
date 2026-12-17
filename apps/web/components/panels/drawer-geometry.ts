/**
 * How wide a page drawer is, decided in one place. The drawer asks (`size`, a width the person
 * dragged to, Expand); the rail host answers with what the content area can give it. Pure, so the
 * same rules are unit-tested and read by `PagePanel`.
 *
 * - **Docked** beside the page. At its own size a drawer aims to leave the page `PREFERRED_PAGE_WIDTH`,
 *   narrowing to `DRAWER_DOCK_MIN_WIDTH` to do it; a width the person chose is kept while the page
 *   still has `MIN_PAGE_WIDTH`. Before narrowing, the rail may collapse an expanded sidebar for as
 *   long as drawers are open (`shouldCollapseSidebar`).
 * - **Overlay** over the page, from the right edge of the content area, when docking would leave the
 *   page narrower than `MIN_PAGE_WIDTH`, and always between 768 and 1279 px.
 * - **Expanded** over the whole content area (the sidebar and Agent stay where they are).
 * - **Sheet** from the bottom on a phone, or **fullscreen** between the header and the phone bar
 *   for a drawer that asks for it.
 */

/** The preferred widths a drawer may ask for. Standard is every existing drawer's width. */
export const DRAWER_SIZES = { compact: 360, standard: 448, wide: 640, expanded: 800 } as const;
export type DrawerSize = keyof typeof DRAWER_SIZES;

/** Narrower than this a drawer's forms stop working; it is also the smallest a person can drag it to. */
export const DRAWER_MIN_WIDTH = 320;
/** The widest a docked or overlaid drawer can be dragged; Expand covers the content area instead. */
export const DRAWER_MAX_WIDTH = 960;
/** A docked drawer never leaves the working page narrower than this; it overlays instead. */
export const MIN_PAGE_WIDTH = 480;
/**
 * What a drawer at its own size aims to leave the page: enough for an ordinary collection to keep
 * its rows and a one-line toolbar. A target the geometry works toward, not a minimum every page gets.
 */
export const PREFERRED_PAGE_WIDTH = 640;
/** The narrowest a drawer docks at. Below it the page would be squeezed, so the drawer overlays. */
export const DRAWER_DOCK_MIN_WIDTH = 360;
/** One arrow-key step on a resize handle, shared with Agent. */
export const RESIZE_STEP = 24;

export type RailLayout = 'wide' | 'docked' | 'overlay' | 'phone';
export type DrawerPresentation = 'docked' | 'overlay' | 'expanded' | 'sheet' | 'fullscreen';
export type DrawerPhonePresentation = 'sheet' | 'fullscreen';

export type DrawerGeometryInput = {
  layout: RailLayout;
  /** The content area's width: the viewport less the sidebar and a docked Agent. */
  available: number;
  size: DrawerSize;
  /** The width the person dragged to while this drawer is open, if any. */
  width: number | null;
  expanded: boolean;
  phone: DrawerPhonePresentation;
};

export type DrawerGeometry = {
  presentation: DrawerPresentation;
  /** The drawer's width in pixels; null where the presentation fills the width (phone). */
  width: number | null;
  /** Resize bounds for this presentation; null where the drawer cannot be resized. */
  bounds: { min: number; max: number } | null;
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function preferredDrawerWidth(size: DrawerSize) {
  return DRAWER_SIZES[size] ?? DRAWER_SIZES.standard;
}

/** A remembered or dragged width the drawer can use, or null when it is missing, unreadable or out of range. */
export function supportedDrawerWidth(value: unknown): number | null {
  const width = typeof value === 'string' && value.trim() !== '' ? Number(value) : typeof value === 'number' ? value : NaN;
  return Number.isFinite(width) && width >= DRAWER_MIN_WIDTH && width <= DRAWER_MAX_WIDTH ? Math.round(width) : null;
}

export function resolveDrawerGeometry({ layout, available, size, width, expanded, phone }: DrawerGeometryInput): DrawerGeometry {
  if (layout === 'phone') return { presentation: phone === 'fullscreen' || expanded ? 'fullscreen' : 'sheet', width: null, bounds: null };
  const room = Math.max(0, Math.floor(available));
  if (expanded) return { presentation: 'expanded', width: Number.isFinite(room) ? room : null, bounds: null };
  const wanted = clamp(width ?? preferredDrawerWidth(size), DRAWER_MIN_WIDTH, DRAWER_MAX_WIDTH);
  if (layout === 'wide' || layout === 'docked') {
    // Its own size gives way to the page's preferred width; a width the person chose holds to the page's minimum.
    const page = width === null ? PREFERRED_PAGE_WIDTH : MIN_PAGE_WIDTH;
    const narrowest = Math.min(wanted, DRAWER_DOCK_MIN_WIDTH);
    const docked = Math.min(wanted, Math.max(narrowest, room - page));
    if (room - docked >= MIN_PAGE_WIDTH) {
      const max = Math.max(docked, Math.min(DRAWER_MAX_WIDTH, room - MIN_PAGE_WIDTH));
      return { presentation: 'docked', width: docked, bounds: { min: Math.min(DRAWER_MIN_WIDTH, docked), max } };
    }
  }
  const overlayMax = Math.min(DRAWER_MAX_WIDTH, room);
  const min = Math.min(DRAWER_MIN_WIDTH, overlayMax);
  return { presentation: 'overlay', width: clamp(wanted, min, overlayMax), bounds: overlayMax > min ? { min, max: overlayMax } : null };
}

/**
 * Whether collapsing an expanded desktop sidebar (giving the content area `gain` pixels) is what
 * lets this drawer dock without squeezing the page: only when the drawer does not already fit at
 * its width beside a page of the preferred width, and only when collapsing docks it wider, or
 * docks it at all, or leaves the page more room. The rail asks while no collapse is held and keeps
 * one until every drawer has closed, so a collapse never feeds back into a second decision.
 */
export function shouldCollapseSidebar(input: DrawerGeometryInput & { gain: number }): boolean {
  const { gain, ...drawer } = input;
  if (gain <= 0 || drawer.expanded || (drawer.layout !== 'wide' && drawer.layout !== 'docked')) return false;
  const room = Math.max(0, Math.floor(drawer.available));
  const wanted = clamp(drawer.width ?? preferredDrawerWidth(drawer.size), DRAWER_MIN_WIDTH, DRAWER_MAX_WIDTH);
  const page = drawer.width === null ? PREFERRED_PAGE_WIDTH : MIN_PAGE_WIDTH;
  if (room - wanted >= page) return false;
  const collapsed = resolveDrawerGeometry({ ...drawer, available: room + gain });
  return collapsed.presentation === 'docked';
}

/** The phone keyboard's height over the layout viewport, from the visual viewport; 0 when closed. */
export function keyboardInset(layoutHeight: number, visualHeight: number, visualTop: number) {
  return Math.max(0, Math.round(layoutHeight - visualHeight - visualTop));
}
