import { VISUAL_BREAKPOINTS, type VisualBreakpoint } from '@/lib/domain/public-site/visual-document';
import { chainLength, deriveGeometry, type FragmentGeometry, type FragmentLayout } from './geometry';

/**
 * The widths a composition is arranged for, measured on the composition itself (a container
 * query), not the viewport: the same composition can sit full-width or beside other content.
 * Each width gets its own arrangement; nothing is a scaled copy of the desktop layout.
 */
export const BREAKPOINTS = VISUAL_BREAKPOINTS;
export type Breakpoint = VisualBreakpoint;

/** Where `medium` and `wide` begin. visual-composition.css repeats these in its container queries. */
export const BREAKPOINT_MIN_REM: Record<Breakpoint, number> = { compact: 0, medium: 40, wide: 64 };

/**
 * A named arrangement of fragments. Every width places the same fragments; content is bound to
 * a fragment by name, so the arrangement can change without the content knowing.
 */
export interface Composition {
  name: string;
  layouts: Record<Breakpoint, FragmentLayout>;
  /** How many of the longest seams catch a moving reflection when the composition is in focus. */
  shimmer?: number;
  /**
   * Geometry already drawn, as a visual document stores it. When present it is used as it is and
   * nothing is derived: a stored composition draws exactly what was authored.
   */
  drawn?: Record<Breakpoint, { geometry: FragmentGeometry; shimmer: number[]; cracks?: number[] }>;
}

export interface ResolvedLayout {
  layout: FragmentLayout;
  geometry: FragmentGeometry;
  /** Indexes into `geometry.seams` of the seams that shimmer. */
  shimmer: number[];
  /** Indexes into `geometry.seams` drawn as faint cracks rather than gold. */
  cracks?: number[];
}

const straightened = new WeakMap<Composition, Map<string, Composition>>();

/**
 * The same arrangement with nothing broken: only the pieces that hold something, each grown into the
 * room the empty ones leave, on straight lines. What surrounds a mended piece is part of the picture;
 * beside a plain panel it is a hole, so a plain page never draws one.
 */
export function straight(composition: Composition, holding: readonly string[]): Composition {
  const key = holding.join(' ');
  const known = straightened.get(composition) ?? new Map<string, Composition>();
  straightened.set(composition, known);
  const cached = known.get(key);
  if (cached) return cached;
  const layouts = Object.fromEntries(BREAKPOINTS.map((breakpoint) => {
    const { areas } = composition.layouts[breakpoint];
    // A line no piece stands on was only stone between two of them: it closes up.
    const kept = Object.fromEntries(holding.map((id) => [id, [...areas[id]!] as [number, number, number, number]]));
    const [columns, rows] = [closeUp(Object.values(kept), 0), closeUp(Object.values(kept), 1)];
    const grown = grow(kept, columns, rows);
    return [breakpoint, { columns, rows, areas: grown, irregularity: { x: 0, y: 0, seed: 'straight' } }];
  })) as unknown as Composition['layouts'];
  // Panels are their own outlines. Whatever room no panel could grow into is simply left open.
  const drawn = Object.fromEntries(BREAKPOINTS.map((breakpoint) => {
    const { columns, rows, areas } = layouts[breakpoint];
    const outlines = Object.fromEntries(Object.entries(areas).map(([id, [c, r, w, h]]) => [id, [[c, r], [c + w, r], [c + w, r + h], [c, r + h]]]));
    return [breakpoint, { geometry: { columns, rows, outlines, seams: [], seamPairs: [], edges: {} }, shimmer: [], cracks: [] }];
  })) as unknown as NonNullable<Composition['drawn']>;
  const result: Composition = { name: composition.name, layouts, drawn, shimmer: 0 };
  known.set(key, result);
  return result;
}

/** Takes out the columns (0) or rows (1) that no piece stands on, moving the pieces up; how many are left. */
function closeUp(areas: [number, number, number, number][], axis: 0 | 1): number {
  const end = Math.max(...areas.map((area) => area[axis] + area[axis === 0 ? 2 : 3]));
  const empty = Array.from({ length: end }, (_, line) => line).filter((line) => !areas.some((area) => line >= area[axis] && line < area[axis] + area[axis === 0 ? 2 : 3]));
  for (const area of areas) area[axis] -= empty.filter((line) => line < area[axis]).length;
  return end - empty.length;
}

/** Grows pieces a line at a time into the free cells beside them, the smallest first, until none can. */
function grow(areas: Record<string, [number, number, number, number]>, columns: number, rows: number) {
  const taken = (except: string, x: number, y: number) => Object.entries(areas).some(([id, [c, r, w, h]]) => id !== except && x >= c && x < c + w && y >= r && y < r + h);
  const clear = (id: string, x0: number, y0: number, x1: number, y1: number) => {
    if (x0 < 0 || y0 < 0 || x1 > columns || y1 > rows) return false;
    for (let x = x0; x < x1; x += 1) for (let y = y0; y < y1; y += 1) if (taken(id, x, y)) return false;
    return true;
  };
  for (let changed = true; changed;) {
    changed = false;
    for (const [id, [c, r, w, h]] of Object.entries(areas).sort(([, a], [, b]) => a[2] * a[3] - b[2] * b[3])) {
      const next = clear(id, c, r + h, c + w, r + h + 1) ? [c, r, w, h + 1]
        : clear(id, c, r - 1, c + w, r) ? [c, r - 1, w, h + 1]
          : clear(id, c + w, r, c + w + 1, r + h) ? [c, r, w + 1, h]
            : clear(id, c - 1, r, c, r + h) ? [c - 1, r, w + 1, h] : null;
      if (next) { areas[id] = next as [number, number, number, number]; changed = true; break; }
    }
  }
  return areas;
}

export function fragmentIds(composition: Composition): string[] {
  return Object.keys(composition.layouts.wide.areas);
}

const resolved = new Map<Composition, Record<Breakpoint, ResolvedLayout>>();

/** Geometry for every width. Derived once per composition object and reused. */
export function resolveComposition(composition: Composition): Record<Breakpoint, ResolvedLayout> {
  const cached = resolved.get(composition);
  if (cached) return cached;
  const ids = fragmentIds(composition).sort().join(',');
  const result = Object.fromEntries(BREAKPOINTS.map((breakpoint) => {
    const layout = composition.layouts[breakpoint];
    if (Object.keys(layout.areas).sort().join(',') !== ids) {
      throw new Error(`Composition "${composition.name}" places different fragments at ${breakpoint} width.`);
    }
    if (composition.drawn) return [breakpoint, { layout, ...composition.drawn[breakpoint] }];
    const geometry = deriveGeometry({ ...layout, irregularity: layout.irregularity ?? { x: 0.12, y: 0.08, seed: `${composition.name}-${breakpoint}` } });
    const shimmer = geometry.seams
      .map((seam, index) => ({ index, length: chainLength(seam) }))
      .sort((a, b) => b.length - a.length)
      .slice(0, composition.shimmer ?? 1)
      .map(({ index }) => index);
    return [breakpoint, { layout, geometry, shimmer }];
  })) as Record<Breakpoint, ResolvedLayout>;
  resolved.set(composition, result);
  return result;
}
