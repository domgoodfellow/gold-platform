import type { CSSProperties } from 'react';
import type { GridArea, Point } from './geometry';
import { wobble } from './geometry';
import { BREAKPOINTS, type Breakpoint } from './composition';
import type {
  AssemblyOrder, CompactMotion, CompositionEasing, CompositionMode,
} from '@/lib/domain/public-site/visual-document';

/**
 * Motion for a composition: where each moving piece starts and when it travels, and when the gold
 * fills each seam, as a function of one progress from 0 (apart) to 1 (whole).
 *
 * A plan is what a visual document's animation tracks hold (`motion.tracks`, and each seam's
 * `fill`). `planMotion` is the authoring tool that writes them from a named behaviour; the renderer
 * never runs it, it reads the tracks. The browser draws a plan from one custom property,
 * `--vc-progress`, with the formulas in `visual-composition.css`; `pieceAt` and `seamAt` below are
 * the same formulas in TypeScript. Because the drawing is a pure function of progress, scrolling
 * back draws exactly the earlier state, and at progress 1 every piece is exactly at home.
 */

/** A piece's starting displacement at one width: translation in `cqi`, turn in degrees, pivot in % of the group. */
export interface PieceOffset {
  dx: number;
  dy: number;
  rot: number;
  ox: number;
  oy: number;
}

/** When something travels, as two keyframe times on the progress scale: `t = (progress - start) / (end - start)`, clamped. */
export interface MotionWindow {
  start: number;
  end: number;
}

export interface FragmentMotion extends MotionWindow {
  offsets: Record<Breakpoint, PieceOffset>;
}

export interface MotionPlan {
  mode: CompositionMode;
  easing: CompositionEasing;
  /** Only the pieces that move. A fragment not listed is always home. */
  fragments: Record<string, FragmentMotion>;
  /** Parallel to each width's seams: when the gold fills that seam. */
  seams: Record<Breakpoint, MotionWindow[]>;
  /** Repair: the fragment whose socket shows while it is away. */
  socket: string | null;
}

/** The layout facts a plan is made from: each width's grid, areas, and which two fragments every seam lies between. */
export interface MotionLayouts {
  /** Fixes the seeded variation, so two compositions do not move alike and one always moves the same way. */
  seed: string;
  layouts: Record<Breakpoint, {
    columns: number;
    rows: number;
    areas: Readonly<Record<string, GridArea>>;
    seamPairs: readonly (readonly [string, string])[];
    /** Each seam's points, parallel to `seamPairs`. A connection times its gold by them. */
    seams?: readonly (readonly Point[])[];
    /** Indexes of the seams that are cracks, which no gold fills. */
    cracks?: readonly number[];
  }>;
}

/** The named behaviour a plan is generated from. */
export interface MotionBehavior {
  mode: CompositionMode;
  /** Repair: the piece that comes home. */
  missing: string | null;
  /** Connect: the piece the gold runs out from. */
  origin?: string | null;
  order: AssemblyOrder;
  /** 0 to 1: how far pieces start from home. */
  distance: number;
  /** 0 to 1: how far they start turned. */
  rotation: number;
  /** 0 to 1: how much later each piece sets off than the one before. */
  stagger: number;
  /** Share of progress a seam takes to fill. */
  seamFill: number;
  easing: CompositionEasing;
  compact: CompactMotion;
  /** `side`: pieces come in as sheets from the nearer side; `below`: they rise from under the composition; absent, from around their places. */
  from?: 'side' | 'below';
}

/** A seam that is already gold at every progress. */
export const SETTLED: MotionWindow = { start: -1, end: 0 };

/** How far apart a piece starts at `distance` 1, in `cqi` (a share of the composition's width). */
const REACH_CQI = 26;
/** The largest starting turn, in degrees, at `rotation` 1. */
const MAX_TURN = 12;
/** How early a seam starts to fill before its later piece is fully home. */
const SEAM_LEAD = 0.03;
/** At narrow widths with `compact: reduced`, movement is scaled down by these. */
const REDUCED = { reach: 0.5, turn: 0.6 };

const round = (value: number, places = 3) => Math.round(value * 10 ** places) / 10 ** places;
// A rate is rounded up, so a window drawn from a rounded rate still closes by its end.
const up = (value: number, places = 4) => Math.ceil(value * 10 ** places - 1e-9) / 10 ** places;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function windowProgress(window: MotionWindow, progress: number): number {
  return clamp((progress - window.start) / (window.end - window.start), 0, 1);
}

/** The rate the stylesheet multiplies by: `1 / (end - start)`, rounded up. */
export function windowRate(window: MotionWindow): number {
  return up(1 / (window.end - window.start));
}

/** How much of the journey is left at `t`: 1 at the start, 0 at home. Mirrors `--vc-away`. */
export function away(easing: CompositionEasing, t: number): number {
  const u = 1 - t;
  switch (easing) {
    case 'settle': return u * u * u;
    case 'firm': return u * u * u * u * u;
    case 'smooth': return 1 - t * t * (3 - 2 * t);
    case 'linear': return u;
  }
}

/** How much of a seam is gold at `t`. Mirrors `--vc-fill`. */
export function fill(t: number): number {
  return 1 - (1 - t) * (1 - t);
}

/** A piece's pivot: the centre of its area, in % of the group. */
export function pivot(layout: { columns: number; rows: number; areas: Readonly<Record<string, GridArea>> }, id: string): { ox: number; oy: number } {
  const [cx, cy] = centre(layout, id);
  return { ox: round(cx * 100, 2), oy: round(cy * 100, 2) };
}

/**
 * The plan for `moving` pieces (assembly: every surfaced fragment; repair: the missing one) under a
 * behaviour. Deterministic: the same layouts and behaviour always give the same plan.
 */
export function planMotion(source: MotionLayouts, behavior: MotionBehavior, moving: readonly string[]): MotionPlan {
  if (behavior.mode === 'connect') return planConnection(source, behavior);
  if (behavior.mode === 'repair' && (moving.length !== 1 || moving[0] !== behavior.missing)) {
    throw new Error(`There is no piece "${behavior.missing}" to repair.`);
  }
  // Pieces travel within [0, last]; the last seam then fills by progress 1.
  const last = 1 - behavior.seamFill + SEAM_LEAD;
  const order = arrivalOrder(source, moving, behavior.order);
  // Pieces from the sides come as sheets: every piece of one keeps its time.
  const sheets = behavior.from ? sheetsOf(source, order) : order.map((id) => [id]);
  const length = last / (1 + behavior.stagger * (sheets.length - 1));
  const windows = new Map(order.map((id) => {
    const start = round(sheets.findIndex((sheet) => sheet.includes(id)) * behavior.stagger * length, 4);
    return [id, { start, end: Math.min(round(start + length, 4), round(last, 4)) }];
  }));

  const fragments = Object.fromEntries(moving.map((id) => [id, {
    ...windows.get(id)!,
    offsets: Object.fromEntries(BREAKPOINTS.map((breakpoint) => [breakpoint, offsetFor(source, breakpoint, id, moving, behavior)])) as Record<Breakpoint, PieceOffset>,
  }]));

  const arrivals = new Map([...windows].map(([id, window]) => [id, window.end]));
  const seams = Object.fromEntries(BREAKPOINTS.map((breakpoint) => [
    breakpoint, source.layouts[breakpoint].seamPairs.map((pair) => seamWindow(pair, arrivals, behavior.seamFill)),
  ])) as Record<Breakpoint, MotionWindow[]>;

  return { mode: behavior.mode, easing: behavior.easing, fragments, seams, socket: behavior.mode === 'repair' ? moving[0]! : null };
}

/**
 * When a seam's gold fills: once the later of the two pieces beside it has nearly arrived, over
 * `seamFill` of the progress. A seam between pieces that never move (repair: one the missing piece
 * does not touch) was mended long ago and is always gold.
 */
export function seamWindow(pair: readonly [string, string], arrivals: ReadonlyMap<string, number>, seamFill: number): MotionWindow {
  const ends = pair.map((id) => arrivals.get(id)).filter((value): value is number => value !== undefined);
  if (!ends.length) return SETTLED;
  const start = Math.min(round(Math.max(0, Math.max(...ends) - SEAM_LEAD), 4), round(1 - seamFill, 4));
  return { start, end: Math.min(1, round(start + seamFill, 4)) };
}

/**
 * A connection: nothing moves, and the gold runs out from the origin piece. Each width's gold seams
 * fill in order of how near they come to the origin's area (a seam along its edge first), so the
 * gold travels outward along the network the seams make, one step after another, and the last one
 * is whole by progress 1. Seams at the same distance fill together; cracks are never filled.
 */
function planConnection(source: MotionLayouts, behavior: MotionBehavior): MotionPlan {
  const origin = behavior.origin;
  const seams = Object.fromEntries(BREAKPOINTS.map((breakpoint) => {
    const layout = source.layouts[breakpoint];
    const cracked = new Set(layout.cracks ?? []);
    const area = origin ? layout.areas[origin] : undefined;
    const reach = layout.seamPairs.map((pair, index) => {
      if (cracked.has(index)) return null;
      const points = layout.seams?.[index];
      if (!area || !points?.length) return pair.includes(origin ?? '') ? 0 : 1;
      return round(Math.min(...points.map((point) => distanceToArea(point, area))), 2);
    });
    const steps = [...new Set(reach.filter((value): value is number => value !== null))].sort((a, b) => a - b);
    const span = 1 - behavior.seamFill;
    const windows = reach.map((value) => {
      if (value === null) return SETTLED;
      const start = steps.length > 1 ? round((steps.indexOf(value) / (steps.length - 1)) * span, 4) : 0;
      return { start, end: Math.min(1, round(start + behavior.seamFill, 4)) };
    });
    return [breakpoint, windows];
  })) as Record<Breakpoint, MotionWindow[]>;
  return { mode: 'connect', easing: behavior.easing, fragments: {}, seams, socket: null };
}

/** How far a point lies outside a grid area, in grid units; 0 on its edge or inside it. */
function distanceToArea([x, y]: Point, [column, row, columns, rows]: GridArea): number {
  const dx = Math.max(column - x, 0, x - (column + columns));
  const dy = Math.max(row - y, 0, y - (row + rows));
  return Math.hypot(dx, dy);
}

/** Each area's centre as a share of the grid (0 to 1 on both axes). */
function centre(layout: { columns: number; rows: number; areas: Readonly<Record<string, GridArea>> }, id: string): [number, number] {
  const [column, row, columns, rows] = layout.areas[id]!;
  return [(column + columns / 2) / layout.columns, (row + rows / 2) / layout.rows];
}

function arrivalOrder(source: MotionLayouts, moving: readonly string[], order: AssemblyOrder): string[] {
  const centres = new Map(moving.map((id) => [id, centre(source.layouts.wide, id)]));
  const [mx, my] = mean([...centres.values()]);
  const reach = (id: string) => Math.hypot(centres.get(id)![0] - mx, centres.get(id)![1] - my);
  const reading = (a: string, b: string) => centres.get(a)![1] - centres.get(b)![1] || centres.get(a)![0] - centres.get(b)![0];
  const sorted = [...moving];
  if (order === 'reading') return sorted.sort(reading);
  return sorted.sort((a, b) => (order === 'outside-in' ? reach(b) - reach(a) : reach(a) - reach(b)) || reading(a, b));
}

function mean(points: [number, number][]): [number, number] {
  return [points.reduce((sum, [x]) => sum + x, 0) / points.length, points.reduce((sum, [, y]) => sum + y, 0) / points.length];
}

/**
 * Where a piece starts. Assembly: out from the middle of the moving pieces, each a little off the
 * straight line, so the group reads as one object that has come apart. Repair: from above and
 * beyond the nearer side, so the piece drops into its socket rather than sliding over the words.
 */
function offsetFor(source: MotionLayouts, breakpoint: Breakpoint, id: string, moving: readonly string[], behavior: MotionBehavior): PieceOffset {
  const layout = source.layouts[breakpoint];
  const [cx, cy] = centre(layout, id);
  const seed = `${source.seed}-${breakpoint}-${id}`;
  const narrow = breakpoint === 'compact';
  const still = narrow && behavior.compact === 'still';
  const reachScale = narrow && behavior.compact === 'reduced' ? REDUCED.reach : 1;
  const turnScale = narrow && behavior.compact === 'reduced' ? REDUCED.turn : 1;

  if (behavior.from) {
    const { dx, dy, rot } = sideOffset(source, breakpoint, id, moving, behavior);
    return { dx: round(still ? 0 : dx) + 0, dy: round(still ? 0 : dy) + 0, rot: round(still ? 0 : rot * turnScale, 2) + 0, ...pivot(layout, id) };
  }

  let direction: [number, number];
  if (behavior.mode === 'repair') {
    direction = [cx >= 0.5 ? 0.85 : -0.85, -0.55];
  } else {
    const [mx, my] = mean(moving.map((other) => centre(layout, other)));
    const [vx, vy] = [cx - mx, cy - my];
    const base = Math.hypot(vx, vy) > 1e-6 ? Math.atan2(vy, vx) : wobble(seed, 'angle') * Math.PI;
    const angle = base + wobble(seed, 'veer') * (Math.PI / 9);
    direction = [Math.cos(angle), Math.sin(angle)];
  }
  const norm = Math.hypot(...direction) || 1;
  const reach = still ? 0 : behavior.distance * REACH_CQI * reachScale * (0.8 + 0.2 * Math.abs(wobble(seed, 'reach')));
  const turnSign = wobble(seed, 'turn') >= 0 ? 1 : -1;
  const turn = still ? 0 : turnSign * behavior.rotation * MAX_TURN * turnScale * (0.55 + 0.45 * Math.abs(wobble(seed, 'turn-size')));
  return {
    // Adding zero turns a negative zero into plain zero, so the same plan always serializes the same.
    dx: round((direction[0] / norm) * reach) + 0,
    dy: round((direction[1] / norm) * reach) + 0,
    rot: round(turn, 2) + 0,
    ...pivot(layout, id),
  };
}

/** The furthest a piece may start from home, in `cqi`: the format's own limit, and what a sheet keeps of it so that it can also turn. */
const FURTHEST = 60;
const SHEET_REACH = 52;
/** How tall a composition is taken to be, as a share of its width, when a sheet is turned about its middle. */
const SHEET_HEIGHT = 0.6;
/** A sheet wider than this share of the composition rises from below; from a side it would never leave its hollow. */
const TOO_WIDE = 0.75;

/** The groups of pieces that touch, at the width the composition is drawn for, in the order the first of each arrives. */
function sheetsOf(source: MotionLayouts, moving: readonly string[]): string[][] {
  const { areas } = source.layouts.wide;
  const touch = (a: string, b: string) => {
    const [ax, ay, aw, ah] = areas[a]!;
    const [bx, by, bw, bh] = areas[b]!;
    const [across, down] = [Math.min(ax + aw, bx + bw) - Math.max(ax, bx), Math.min(ay + ah, by + bh) - Math.max(ay, by)];
    return across >= 0 && down >= 0 && across + down > 0;
  };
  const left = [...moving];
  const sheets: string[][] = [];
  while (left.length) {
    const sheet = [left.shift()!];
    for (let index = 0; index < sheet.length; index += 1) {
      for (const other of left.filter((id) => touch(sheet[index]!, id))) { sheet.push(other); left.splice(left.indexOf(other), 1); }
    }
    sheets.push(sheet);
  }
  return sheets;
}

/**
 * Pieces that touch, as one sheet: the same distance from the nearer side of the page, far enough
 * at `distance` 1 to leave the hollow open, and one turn about the sheet's own middle.
 */
function sideOffset(source: MotionLayouts, breakpoint: Breakpoint, id: string, moving: readonly string[], behavior: MotionBehavior): { dx: number; dy: number; rot: number } {
  const layout = source.layouts[breakpoint];
  const sheet = sheetsOf(source, moving).find((pieces) => pieces.includes(id))!;
  const extent = (breakpointAreas: Readonly<Record<string, GridArea>>, columns: number): [number, number] => [
    Math.min(...sheet.map((piece) => breakpointAreas[piece]![0])) / columns,
    Math.max(...sheet.map((piece) => breakpointAreas[piece]![0] + breakpointAreas[piece]![2])) / columns,
  ];
  const { wide } = source.layouts;
  const [from, to] = extent(wide.areas, wide.columns);
  const onLeft = from + to < 1;
  const rises = behavior.from === 'below' || to - from > TOO_WIDE;
  const [near, far] = extent(layout.areas, layout.columns);
  const clear = Math.min(SHEET_REACH, ((onLeft ? far : 1 - near) * 100 + 8) * behavior.distance);
  const [reach, drop] = rises ? [(behavior.from === 'below' ? 0.06 : -0.22) * SHEET_REACH * behavior.distance, SHEET_REACH * behavior.distance] : [onLeft ? -clear : clear, clear * 0.08];
  const turn = (onLeft || rises ? -1 : 1) * behavior.rotation * MAX_TURN;
  const [mx, my] = mean(sheet.map((piece) => centre(layout, piece)));
  const [cx, cy] = centre(layout, id);
  const [rx, ry] = [(cx - mx) * 100, (cy - my) * 100 * SHEET_HEIGHT];
  const [cos, sin] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
  const within = (value: number) => clamp(value, -FURTHEST, FURTHEST);
  return { dx: within(reach + rx * (cos - 1) - ry * sin), dy: within(drop + rx * sin + ry * (cos - 1)), rot: turn };
}

/** A piece's displacement at `progress`, as the browser draws it. Identity at home. */
export function pieceAt(plan: MotionPlan, fragment: string, breakpoint: Breakpoint, progress: number, lift = 0): { dx: number; dy: number; rot: number; scale: number } {
  const motion = plan.fragments[fragment];
  if (!motion) return { dx: 0, dy: 0, rot: 0, scale: 1 };
  const left = away(plan.easing, windowProgress(motion, progress));
  const offset = motion.offsets[breakpoint];
  return { dx: offset.dx * left + 0, dy: offset.dy * left + 0, rot: offset.rot * left + 0, scale: 1 + lift * left };
}

/** How much of a seam is gold at `progress`. */
export function seamAt(plan: MotionPlan, breakpoint: Breakpoint, seam: number, progress: number): number {
  return fill(windowProgress(plan.seams[breakpoint][seam]!, progress));
}

/** A moving piece's custom properties, for the element that carries it (a cell, a surface or a socket). */
export function fragmentMotionStyle(motion: FragmentMotion): CSSProperties {
  return {
    '--vc-start': String(motion.start),
    '--vc-rate': String(windowRate(motion)),
    ...Object.fromEntries(BREAKPOINTS.flatMap((breakpoint) => {
      const { dx, dy, rot, ox, oy } = motion.offsets[breakpoint];
      return [
        [`--vc-dx-${breakpoint}`, `${dx}cqi`],
        [`--vc-dy-${breakpoint}`, `${dy}cqi`],
        [`--vc-rot-${breakpoint}`, `${rot}deg`],
        [`--vc-ox-${breakpoint}`, `${ox}%`],
        [`--vc-oy-${breakpoint}`, `${oy}%`],
      ];
    })),
  } as CSSProperties;
}

export function seamMotionStyle(window: MotionWindow): CSSProperties {
  return { '--vc-seam-start': String(window.start), '--vc-seam-rate': String(windowRate(window)) } as CSSProperties;
}
