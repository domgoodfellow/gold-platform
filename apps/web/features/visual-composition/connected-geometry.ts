import type { VisualBreakpoint } from '@/lib/domain/public-site/visual-document';
import type { Anchor, ConnectedDocument, NetworkPath, Route, Waypoint } from '@/lib/domain/public-site/connected-sections';
import { drawnAt } from '@/lib/domain/public-site/connected-sections';

/**
 * Connected sections' geometry: from where the components actually are on the page (measured by
 * the renderer) to the lines drawn between them, and when the gold reaches each one. Nothing here
 * reads the page; it takes measurements in CSS pixels relative to the composition's top left and
 * returns lines in the same units, so it runs the same in a test as in a browser.
 */

export type Point = { x: number; y: number };
export type Box = { x: number; y: number; width: number; height: number };

/** One component as drawn: its box, its divider's height (where it has one), and the middle of each item row. */
export type MeasuredComponent = { box: Box; divider: number | null; items: number[] };

export type Measurement = {
  width: number;
  height: number;
  components: Record<string, MeasuredComponent>;
  bands: Record<string, { top: number; bottom: number }>;
};

/** A straight piece of a line, drawn from the end the gold reaches first. */
export type Segment = {
  path: string;
  style: NetworkPath['style'];
  from: Point;
  to: Point;
  length: number;
  /** When the gold sets out along it, as a share of the whole journey (0 to 1). */
  start: number;
  /** How quickly it fills once started: the whole journey over this piece's share of it. */
  rate: number;
};

export type Network = { segments: Segment[]; breakpoint: VisualBreakpoint; origin: Point | null };

/** The width names a composition's width falls in, as the layout's container queries draw them. */
export function breakpointFor(width: number, rem = 16): VisualBreakpoint {
  if (width >= 64 * rem) return 'wide';
  if (width >= 40 * rem) return 'medium';
  return 'compact';
}

/** Where a named anchor is, or null when that component or point is not drawn. */
export function anchorPoint(anchor: Anchor, measurement: Measurement): Point | null {
  const component = measurement.components[anchor.component];
  if (!component) return null;
  const { x, y, width, height } = component.box;
  const right = x + width;
  const bottom = y + height;
  switch (anchor.point) {
    case 'top-left': return { x, y };
    case 'top': return { x: x + width / 2, y };
    case 'top-right': return { x: right, y };
    case 'right': return { x: right, y: y + height / 2 };
    case 'bottom-right': return { x: right, y: bottom };
    case 'bottom': return { x: x + width / 2, y: bottom };
    case 'bottom-left': return { x, y: bottom };
    case 'left': return { x, y: y + height / 2 };
    case 'divider-start': return component.divider === null ? null : { x, y: component.divider };
    case 'divider-end': return component.divider === null ? null : { x: right, y: component.divider };
    default: {
      const row = component.items[Number(anchor.point.slice(5)) - 1];
      return row === undefined ? null : { x, y: row };
    }
  }
}

const isFree = (waypoint: Waypoint) => 'edge' in waypoint || 'band' in waypoint;

/** Every waypoint of one path placed, or null where it cannot be (a missing anchor or band). */
function placePath(path: NetworkPath, measurement: Measurement, placed: Map<string, (Point | null)[]>): (Point | null)[] {
  const fixed = path.points.map((waypoint): Point | null => {
    if ('at' in waypoint) return anchorPoint(waypoint.at, measurement);
    if ('join' in waypoint) return placed.get(waypoint.join.path)?.[waypoint.join.point - 1] ?? null;
    return null;
  });
  return path.points.map((waypoint, index) => {
    if (!isFree(waypoint)) return fixed[index]!;
    // A free point takes the line from its neighbour: the one before it, or for the first point the one after.
    const neighbour = index > 0 ? fixed[index - 1] : fixed[index + 1];
    if (!neighbour) return null;
    if ('edge' in waypoint) return { x: waypoint.edge === 'left' ? 0 : measurement.width, y: neighbour.y };
    const band = measurement.bands[waypoint.band];
    if (!band) return null;
    return { x: neighbour.x, y: waypoint.side === 'top' ? band.top : band.bottom };
  });
}

/** The corner a route turns at between two points, if it turns. */
function corner(from: Point, to: Point, via: Route | undefined): Point | null {
  if (via === 'across' && from.x !== to.x && from.y !== to.y) return { x: to.x, y: from.y };
  if (via === 'down' && from.x !== to.x && from.y !== to.y) return { x: from.x, y: to.y };
  return null;
}

type Piece = { path: string; style: NetworkPath['style']; a: Point; b: Point };

/** Every straight piece of every line drawn at this width, in document order. */
export function networkPieces(document: ConnectedDocument, measurement: Measurement, breakpoint: VisualBreakpoint): Piece[] {
  const paths = document.network.paths.filter((path) => drawnAt(path, breakpoint));
  const placed = new Map<string, (Point | null)[]>();
  // Lines that branch from others are placed after them.
  const ordered = [...paths.filter((path) => !path.points.some((waypoint) => 'join' in waypoint)), ...paths.filter((path) => path.points.some((waypoint) => 'join' in waypoint))];
  for (const path of ordered) placed.set(path.id, placePath(path, measurement, placed));
  const pieces: Piece[] = [];
  for (const path of paths) {
    const points = placed.get(path.id)!;
    for (let index = 1; index < points.length; index += 1) {
      const a = points[index - 1];
      const b = points[index];
      if (!a || !b) continue;
      const turn = corner(a, b, path.points[index]!.via);
      for (const [from, to] of turn ? [[a, turn], [turn, b]] as const : [[a, b]] as const) {
        if (Math.hypot(to.x - from.x, to.y - from.y) >= 0.5) pieces.push({ path: path.id, style: path.style, a: from, b: to });
      }
    }
  }
  return pieces;
}

const keyOf = (point: Point) => `${Math.round(point.x * 2) / 2},${Math.round(point.y * 2) / 2}`;
const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

/**
 * The network at this width, timed: the gold sets out from the origin at one speed along every gold
 * line it is joined to, through every branch at the moment it reaches it. A gold line the origin is
 * not joined to starts as if the gold had crossed the gap to its nearest end. Cracks are never timed.
 */
export function resolveNetwork(document: ConnectedDocument, measurement: Measurement, breakpoint = breakpointFor(measurement.width)): Network {
  const pieces = networkPieces(document, measurement, breakpoint);
  const origin = anchorPoint(document.motion.origin, measurement);
  const gold = pieces.filter((piece) => piece.style === 'gold');

  // The gold lines as a graph: every end a node, joined where two ends meet.
  const nodes = new Map<string, Point>();
  const edges = new Map<string, { to: string; length: number }[]>();
  for (const piece of gold) {
    const [a, b] = [keyOf(piece.a), keyOf(piece.b)];
    nodes.set(a, piece.a);
    nodes.set(b, piece.b);
    const length = distance(piece.a, piece.b);
    edges.set(a, [...(edges.get(a) ?? []), { to: b, length }]);
    edges.set(b, [...(edges.get(b) ?? []), { to: a, length }]);
  }
  const reached = new Map<string, number>();
  const seed = (key: string, at: number) => {
    // A small network: the plain search is fast enough and easy to follow.
    const queue: [string, number][] = [[key, at]];
    while (queue.length) {
      queue.sort((left, right) => left[1] - right[1]);
      const [node, travelled] = queue.shift()!;
      if (reached.has(node) && reached.get(node)! <= travelled) continue;
      reached.set(node, travelled);
      for (const edge of edges.get(node) ?? []) {
        if (!reached.has(edge.to) || reached.get(edge.to)! > travelled + edge.length) queue.push([edge.to, travelled + edge.length]);
      }
    }
  };
  const from = origin ?? { x: 0, y: 0 };
  while (reached.size < nodes.size) {
    let nearest: string | null = null;
    for (const [key, point] of nodes) {
      if (reached.has(key)) continue;
      if (nearest === null || distance(from, point) < distance(from, nodes.get(nearest)!)) nearest = key;
    }
    // The first seed is where the gold starts; later ones are lines it has to cross a gap to reach.
    seed(nearest!, distance(from, nodes.get(nearest!)!));
  }

  const timed = gold.map((piece) => {
    const [ta, tb] = [reached.get(keyOf(piece.a))!, reached.get(keyOf(piece.b))!];
    const forwards = ta <= tb;
    return { piece, start: Math.min(ta, tb), from: forwards ? piece.a : piece.b, to: forwards ? piece.b : piece.a, length: distance(piece.a, piece.b) };
  });
  const journey = Math.max(1, ...timed.map((entry) => entry.start + entry.length));
  const segments: Segment[] = [
    ...pieces.filter((piece) => piece.style === 'crack').map((piece): Segment => ({
      path: piece.path, style: piece.style, from: piece.a, to: piece.b, length: distance(piece.a, piece.b), start: 0, rate: 1,
    })),
    ...timed.map(({ piece, start, from: a, to: b, length }): Segment => ({
      path: piece.path, style: piece.style, from: a, to: b, length,
      start: round(start / journey), rate: round(journey / Math.max(length, 0.5)),
    })),
  ];
  return { segments, breakpoint, origin };
}

const round = (value: number) => Math.round(value * 10000) / 10000;

/** A segment's SVG path data, in whole hundredths of a pixel. */
export function segmentData(segment: Pick<Segment, 'from' | 'to'>): string {
  const fix = (value: number) => String(Math.round(value * 100) / 100);
  return `M${fix(segment.from.x)} ${fix(segment.from.y)}L${fix(segment.to.x)} ${fix(segment.to.y)}`;
}
