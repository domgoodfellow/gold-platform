/**
 * The mended surface's geometry: one broken and repaired slab for a whole page.
 *
 * It is given the pieces already on the page (a composition's outlines, in page pixels) and where
 * words stand, and works out the rest: the cracks that run on from each piece's corners until they
 * meet something, every cell they enclose, the wander of each line, and when the gold beside an
 * arriving piece is laid. Everything follows from the input and a seed, so the same page at the
 * same width always breaks the same way. Pure: no DOM and no drawing (`mended-renderer.ts`).
 */

import type { Crack, CrackWeight, Fractures } from '@/lib/domain/public-site/schema';

export type Pt = [number, number];
export type Box = [x0: number, y0: number, x1: number, y1: number];

/** One piece: its outline, and, when it arrives with the scroll, its composition and landing time. */
export interface MendedPiece {
  /** What a crack that is attached to it calls it. */
  name?: string;
  outline: Pt[];
  /** Which stone it is cut from, 1 to 4. */
  material: number;
  /** The clock it follows (one per composition) and when it is home on it; null for a piece already in place. */
  arrives: { clock: number; at: number } | null;
  /** What it turns about. */
  pivot: Pt;
  /** Pieces with the same number arrive as one sheet. */
  sheet?: number;
}

export interface MendedInput {
  seed: string;
  width: number;
  height: number;
  pieces: MendedPiece[];
  /** Where words stand on the bare surface: no crack crosses these. */
  quiet: Box[];
  /** The cracks somebody drew, in place of the ones worked out here; each runs from piece to piece. */
  cracks?: readonly Crack[];
  /** How many small breaks leave the cracks. */
  fractures?: Fractures;
}

/** One crack as it was laid, for Studio to show and change: where it runs and what holds its ends. */
export interface LaidCrack extends Crack { points: Pt[] }

export interface MendedPart {
  box: Box;
  pivot: Pt;
  arrives: MendedPiece['arrives'];
  sheet: number;
  /** Ranges of vertices in the three buffers: its faces, its own cracks, its shadow. */
  faces: [number, number];
  seams: [number, number];
  shadow: [number, number];
}

export interface MendedGeometry {
  /** x, y, local x, local y, tilt x, tilt y, tone, material, piece. */
  faces: Float32Array;
  /** x, y, normal x, normal y, side, gold half-width, crack, laid at, unused, along, piece, clock. */
  seams: Float32Array;
  /** x, y, normal x, normal y, spread, kind, piece. */
  shadows: Float32Array;
  parts: MendedPart[];
  cracks: LaidCrack[];
  ground: [number, number];
  network: [number, number];
}

export const FACE_FLOATS = 9;
export const SEAM_FLOATS = 12;
export const SHADOW_FLOATS = 7;

const TILT: [number, number, number] = [0.18, -0.3, 0.5];
const HOLLOW: [number, number, number] = [0, 0, 0.5];
/** How many cracks run on from one cluster of pieces, and how far one may run before it is only a line across the page. */
const CRACKS = { most: 3, large: 4 };
const FURTHEST = 640;
/** Cracks keep this far from one another where they start, and where they run the same way. */
const APART = 150;
/** Pixels of gold laid per unit of a composition's clock. */
const FLOW = 1500;

export function seeded(text: string): () => number {
  let state = 2166136261;
  for (const char of text) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function boxOf(points: readonly Pt[]): Box {
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

export function area(points: readonly Pt[]): number {
  let sum = 0;
  points.forEach(([x, y], index) => { const [px, py] = points.at(index - 1)!; sum += px * y - x * py; });
  return sum / 2;
}

export function contains(points: readonly Pt[], x: number, y: number): boolean {
  let inside = false;
  points.forEach(([xi, yi], index) => {
    const [xj, yj] = points.at(index - 1)!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  });
  return inside;
}

const distance = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** Where two segments' lines meet, as shares along each; null when they are parallel. */
function meet(a: Pt, b: Pt, c: Pt, d: Pt): [number, number] | null {
  const rx = b[0] - a[0];
  const ry = b[1] - a[1];
  const sx = d[0] - c[0];
  const sy = d[1] - c[1];
  const k = rx * sy - ry * sx;
  if (Math.abs(k) < 1e-9) return null;
  return [((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / k, ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / k];
}

/** Ear clipping, for a simple outline that runs clockwise on screen; indexes into `points`. */
export function triangulate(points: readonly Pt[]): number[] {
  const left = points.map((_, index) => index);
  const out: number[] = [];
  const turn = (a: Pt, b: Pt, c: Pt) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const same = (a: Pt, b: Pt) => a[0] === b[0] && a[1] === b[1];
  let misses = 0;
  let at = 0;
  while (left.length > 3 && misses < left.length * 2) {
    const n = left.length;
    const [a, b, c] = [left[(at + n - 1) % n]!, left[at % n]!, left[(at + 1) % n]!];
    const [A, B, C] = [points[a]!, points[b]!, points[c]!];
    const ear = turn(A, B, C) > 1e-6 && !left.some((k) => {
      const P = points[k]!;
      if (k === a || k === b || k === c || same(P, A) || same(P, B) || same(P, C)) return false;
      return turn(A, B, P) >= 0 && turn(B, C, P) >= 0 && turn(C, A, P) >= 0;
    });
    if (ear) { out.push(a, b, c); left.splice(at % n, 1); misses = 0; at = (at + 1) % left.length; } else { at = (at + 1) % n; misses += 1; }
  }
  if (left.length === 3) out.push(...left);
  return out;
}

/** How far a composition's outer joints may lean out from where the page lays them, and how much a corner loses. */
const LEAN = 26;
const STRUCK: [number, number] = [34, 92];

/**
 * A composition's pieces as they are broken: each cell the page lays out (`cells`, in page pixels)
 * becomes an outline of straight joints. Neighbours keep one line between them, outer corners are
 * struck off, and outer joints lean out into the bare surface as far as the nearest other piece
 * leaves room, so a cluster is a shard and not a table. Words inside never lose room.
 */
export function cutPieces(cells: readonly Box[], seed: string, narrow = false): Pt[][] {
  const random = seeded(`${seed}:cut`);
  const at = (x: number, y: number) => cells.findIndex((cell) => x > cell[0] && x < cell[2] && y > cell[1] && y < cell[3]);
  const joints: { x: number; y: number }[] = [];
  const jointAt = (x: number, y: number) => {
    const found = joints.find((joint) => Math.abs(joint.x - x) < 1.6 && Math.abs(joint.y - y) < 1.6);
    if (found) return found;
    const joint = { x, y };
    joints.push(joint);
    return joint;
  };
  for (const [x0, y0, x1, y1] of cells) for (const [x, y] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as const) jointAt(x, y);
  // The bare surface between two pieces is shared: each may lean and chip into less than half of it.
  let room = Infinity;
  cells.forEach((a, index) => cells.slice(index + 1).forEach((b) => {
    const [gx, gy] = [Math.max(a[0], b[0]) - Math.min(a[2], b[2]), Math.max(a[1], b[1]) - Math.min(a[3], b[3])];
    const gap = Math.max(gx, gy);
    if (gap > 2 && Math.min(gx, gy) < 0) room = Math.min(room, gap);
  }));
  const lean = Math.max(0, Math.min(narrow ? 5 : LEAN, (room - 56) / 2));

  /** Where each joint ends up: one point, or two where a corner is struck off (the one met first going clockwise). */
  const broken = new Map(joints.map((joint): [typeof joint, Pt[]] => {
    const { x, y } = joint;
    const [nw, ne, se, sw] = [[-3, -3], [3, -3], [3, 3], [-3, 3]].map(([dx, dy]) => at(x + dx!, y + dy!));
    const filled = [nw, ne, se, sw].filter((cell) => cell! >= 0);
    // Outward: away from the pieces that meet here.
    const ox = (nw! < 0 ? -1 : 0) + (sw! < 0 ? -1 : 0) + (ne! < 0 ? 1 : 0) + (se! < 0 ? 1 : 0);
    const oy = (nw! < 0 ? -1 : 0) + (ne! < 0 ? -1 : 0) + (sw! < 0 ? 1 : 0) + (se! < 0 ? 1 : 0);
    const out = (axis: number) => Math.sign(axis) * random() * lean;
    if (filled.length === 1) {
      const [x0, y0, x1, y1] = cells[filled[0]!]!;
      const [wide, tall] = [x1 - x0, y1 - y0];
      const much = random() < 0.24 ? 0.4 : 1;
      // Never past the next joint on that side, where another piece's line begins.
      const next = (along: 0 | 1) => Math.min(along ? tall : wide, ...joints.filter((other) => other !== joint && Math.abs(along ? other.x - x : other.y - y) < 1.6).map((other) => Math.abs(along ? other.y - y : other.x - x)));
      const cut = (along: 0 | 1) => Math.min((STRUCK[0] + random() * (STRUCK[1] - STRUCK[0])) * much * (narrow ? 0.35 : 1), next(along) * 0.38);
      const [cx, cy] = [cut(0), cut(1)];
      const across: Pt = [x - Math.sign(ox) * cx, y + out(oy)];
      const down: Pt = [x + out(ox), y - Math.sign(oy) * cy];
      // Clockwise on screen: the top left and bottom right corners are entered along their upright side.
      return [joint, ox * oy > 0 ? [down, across] : [across, down]];
    }
    const slip = () => (random() - 0.5) * (narrow ? 4 : 14);
    const inner = filled.length === 4 || (!ox && !oy);
    return [joint, [[x + (inner || !ox ? slip() : out(ox)), y + (inner || !oy ? slip() : out(oy))]]];
  }));

  return cells.map(([x0, y0, x1, y1]) => {
    const along = (from: Pt, to: Pt) => joints
      .filter((joint) => Math.abs((joint.x - from[0]) * (to[1] - from[1]) - (joint.y - from[1]) * (to[0] - from[0])) < 1.6 * (distance(from, to) || 1))
      .map((joint) => ({ joint, share: ((joint.x - from[0]) * (to[0] - from[0]) + (joint.y - from[1]) * (to[1] - from[1])) / distance(from, to) ** 2 }))
      .filter(({ share }) => share > -0.001 && share < 0.999)
      .sort((a, b) => a.share - b.share);
    const corners: Pt[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    const outline = corners.flatMap((corner, index) => along(corner, corners[(index + 1) % 4]!).flatMap(({ joint }) => broken.get(joint)!));
    // A long side onto the bare surface is not one line: it breaks again, a little further out each time.
    return outline.flatMap((point, index): Pt[] => {
      const next = outline[(index + 1) % outline.length]!;
      const length = distance(point, next);
      const [ux, uy] = [(next[0] - point[0]) / (length || 1), (next[1] - point[1]) / (length || 1)];
      const [mx, my] = [(point[0] + next[0]) / 2, (point[1] + next[1]) / 2];
      // Clockwise on screen, so outside is to the left of the way round. Only a side with nothing across it.
      if (length < (narrow ? 210 : 170) || Math.min(Math.abs(ux), Math.abs(uy)) > 0.4 || at(mx + uy * (lean + 6), my - ux * (lean + 6)) >= 0) return [point];
      const breaks = length > 420 ? 2 : 1;
      return [point, ...Array.from({ length: breaks }, (_, step): Pt => {
        const share = (step + 0.5 + (random() - 0.5) * 0.5) / breaks;
        const out = random() * Math.max(narrow ? 4 : 8, lean * 0.8);
        return [point[0] + ux * length * share + uy * out, point[1] + uy * length * share - ux * out];
      })];
    });
  });
}

/** `border`: a piece's side. `crack`: a line that runs on through the surface. `frame`: the page's own edge. */
type LineKind = 'border' | 'crack' | 'frame';
interface Line { a: number; b: number; kind: LineKind; gold: number; /** The crack it is a stretch of. */ crack?: string }
interface Edge extends Line { points: Pt[]; along: number[]; length: number; left: number; right: number; laid: boolean; after: number; clock: number }
interface Face { loop: number[]; outline: Pt[]; box: Box; piece: number; material: number; rim: boolean; tilt: [number, number, number] }

export function mend(input: MendedInput): MendedGeometry {
  const random = seeded(input.seed);
  const { width, height } = input;
  const narrow = width < 600;
  const reach = narrow ? 9 : 20;

  // --- the straight network -------------------------------------------------------------------
  const nodes: Pt[] = [];
  const lines: Line[] = [];
  const node = (x: number, y: number): number => {
    const found = nodes.findIndex((point) => Math.abs(point[0] - x) < 1.6 && Math.abs(point[1] - y) < 1.6);
    return found >= 0 ? found : nodes.push([x, y]) - 1;
  };
  // A piece leans into the stone, never past the page's own edge: its lines would cross the frame's.
  const inset = narrow ? 5 : 24;
  const inside = (value: number, most: number) => Math.min(most - inset, Math.max(inset, value));
  const outlines = input.pieces.map((piece) => piece.outline.map(([x, y]): Pt => [inside(x, width), inside(y, height)]));
  const boxes = outlines.map(boxOf);
  const inPiece = (x: number, y: number) => outlines.some((outline, index) => {
    const box = boxes[index]!;
    return x > box[0] && x < box[2] && y > box[1] && y < box[3] && contains(outline, x, y);
  });

  let automatic = 0;
  const corners: { node: number; piece: number; angle: number; chance: number }[] = [];
  outlines.forEach((outline, piece) => {
    const box = boxes[piece]!;
    const middle: Pt = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
    outline.forEach((point, index) => {
      const next = outline[(index + 1) % outline.length]!;
      const from = node(...point);
      const to = node(...next);
      if (from !== to) lines.push({ a: from, b: to, kind: 'border', gold: 0 });
      // Which way a crack would leave this corner: between its two sides, away from the piece.
      const before = outline.at(index - 1)!;
      const [u, v] = [distance(point, before) || 1, distance(point, next) || 1];
      let dx = (point[0] - before[0]) / u + (point[0] - next[0]) / v;
      let dy = (point[1] - before[1]) / u + (point[1] - next[1]) / v;
      if (Math.hypot(dx, dy) < 0.35) return; // Nearly straight: a point along a side, not a corner.
      if (dx * (point[0] - middle[0]) + dy * (point[1] - middle[1]) < 0) { dx = -dx; dy = -dy; }
      corners.push({ node: from, piece, angle: Math.atan2(dy, dx), chance: random() });
    });
  });
  const frame = ([[0, 0], [width, 0], [width, height], [0, height]] as Pt[]).map((point) => node(...point));
  frame.forEach((from, index) => lines.push({ a: from, b: frame[(index + 1) % 4]!, kind: 'frame', gold: 0 }));

  const loose: { id: string; from: Pt; to: Pt; gold: number }[] = [];
  const crossesWords = (a: Pt, b: Pt) => input.quiet.some(([x0, y0, x1, y1]) => {
    if (Math.max(a[0], b[0]) < x0 || Math.min(a[0], b[0]) > x1 || Math.max(a[1], b[1]) < y0 || Math.min(a[1], b[1]) > y1) return false;
    if (a[0] > x0 && a[0] < x1 && a[1] > y0 && a[1] < y1) return true;
    const sides: Pt[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    return sides.some((side, index) => { const x = meet(a, b, side, sides[(index + 1) % 4]!); return x !== null && x[0] > 0 && x[0] < 1 && x[1] > 0 && x[1] < 1; });
  });
  /** Whether two joints can be joined without crossing a line or a piece. */
  const open = (from: number, to: number) => {
    const [a, b] = [nodes[from]!, nodes[to]!];
    if (lines.some((line) => {
      if (line.a === from || line.b === from || line.a === to || line.b === to) return false;
      const x = meet(a, b, nodes[line.a]!, nodes[line.b]!);
      return x !== null && x[0] > -0.001 && x[0] < 1.001 && x[1] > -0.001 && x[1] < 1.001;
    })) return false;
    return ![0.12, 0.5, 0.88].some((t) => inPiece(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t));
  };
  /** Runs a crack from a joint until it meets something; false when it would cross words or a piece. */
  const crack = (from: number, angle: number, gold: number, furthest = Infinity): boolean => {
    const a = nodes[from]!;
    const far: Pt = [a[0] + Math.cos(angle) * 9000, a[1] + Math.sin(angle) * 9000];
    let hit: { share: number; line: Line } | null = null;
    for (const line of lines) {
      if (line.a === from || line.b === from) continue;
      const x = meet(a, far, nodes[line.a]!, nodes[line.b]!);
      if (x && x[0] > 1e-6 && x[1] >= 0 && x[1] <= 1 && (!hit || x[0] < hit.share)) hit = { share: x[0], line };
    }
    if (!hit) return false;
    const length = hit.share * 9000;
    if (length < reach || length > furthest) return false;
    const end: Pt = [a[0] + Math.cos(angle) * length, a[1] + Math.sin(angle) * length];
    const near = [hit.line.a, hit.line.b].find((index) => distance(nodes[index]!, end) < reach);
    const target = near === undefined ? end : nodes[near]!;
    if ([0.25, 0.5].some((t) => inPiece(a[0] + (target[0] - a[0]) * t, a[1] + (target[1] - a[1]) * t)) || crossesWords(a, target)) return false;
    let to = near;
    if (to !== undefined) {
      if (frame.includes(to) || !open(from, to) || lines.some((line) => (line.a === from && line.b === to) || (line.b === from && line.a === to))) return false;
    } else {
      to = node(...end);
      const { line } = hit;
      if (to !== line.a && to !== line.b) { lines.push({ ...line, a: to }); line.b = to; }
    }
    lines.push({ a: from, b: to, kind: 'crack', gold, crack: `auto-${(automatic += 1)}` });
    return true;
  };

  if (input.cracks) drawn(input.cracks); else automaticCracks();

  function automaticCracks() {
  // The main seam enters from the side and passes from piece to piece in the order they stand.
  const cornersOf = (piece: number) => corners.filter((corner) => corner.piece === piece);
  for (const corner of cornersOf(0).filter((entry) => Math.cos(entry.angle) < 0.3).sort((a, b) => nodes[b.node]![1] - nodes[a.node]![1])) {
    if ([0.93, 0.97, 0.88, 1, 1.04, 0.8].some((turn) => crack(corner.node, Math.PI * turn, 4.8))) break;
  }
  for (let piece = 1; piece < outlines.length; piece += 1) {
    const [before, after] = [cornersOf(piece - 1), cornersOf(piece)];
    if (before.some((a) => after.some((b) => a.node === b.node))) continue;
    const pairs = before.flatMap((a) => after.map((b) => ({ a: a.node, b: b.node, length: distance(nodes[a.node]!, nodes[b.node]!) }))).sort((p, q) => p.length - q.length);
    const link = pairs.slice(0, 14).find((pair) => pair.length > reach && open(pair.a, pair.b) && !crossesWords(nodes[pair.a]!, nodes[pair.b]!));
    if (link) lines.push({ a: link.a, b: link.b, kind: 'crack', gold: 4.4, crack: `auto-${(automatic += 1)}` });
  }
  // A few finer ones run on from each cluster, well apart: a break has a direction, not a halo.
  const clusters = outlines.map((_, index) => index);
  const clusterOf = (piece: number): number => { let at = piece; while (clusters[at] !== at) at = clusters[at]!; return at; };
  const owner = new Map<number, number>();
  for (const corner of corners) { const known = owner.get(corner.node); if (known === undefined) owner.set(corner.node, corner.piece); else clusters[clusterOf(corner.piece)] = clusterOf(known); }
  const spent = new Map<number, number>();
  const run: { from: Pt; middle: Pt; angle: number }[] = lines.filter((line) => line.kind === 'crack').map((line) => runOf(nodes[line.a]!, nodes[line.b]!));
  corners.sort((a, b) => a.chance - b.chance);
  for (const corner of corners) {
    const cluster = clusterOf(corner.piece);
    const size = clusters.filter((_, piece) => clusterOf(piece) === cluster).length;
    const from = nodes[corner.node]!;
    if ((spent.get(cluster) ?? 0) >= (size > 3 ? CRACKS.large : CRACKS.most) || run.some((other) => distance(other.from, from) < (narrow ? 70 : APART))) continue;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const angle = corner.angle + (random() - 0.5) * (0.4 + attempt * 0.3);
      const middle: Pt = [from[0] + Math.cos(angle) * 160, from[1] + Math.sin(angle) * 160];
      if (run.some((other) => distance(other.middle, middle) < APART && Math.abs(Math.cos(other.angle - angle)) > 0.82)) continue;
      const count = lines.length;
      if (!crack(corner.node, angle, 2, FURTHEST)) continue;
      const line = lines[lines.length - 1]!;
      if (lines.length > count) run.push(runOf(nodes[line.a]!, nodes[line.b]!));
      spent.set(cluster, (spent.get(cluster) ?? 0) + 1);
      break;
    }
  }
  }

  /** The cracks somebody drew: from a place on a piece to another, or out into the stone until it meets something. */
  function drawn(cracks: readonly Crack[]) {
    const named = new Map(input.pieces.flatMap((piece, index) => (piece.name ? [[piece.name, index] as const] : [])));
    /** A joint at a point on a line that is already there, splitting it. */
    const jointOn = (point: Pt): number => {
      const near = nodes.findIndex((other) => distance(other, point) < (narrow ? 5 : 9));
      if (near >= 0) return near;
      const joint = node(...point);
      const line = lines.find((entry) => { const [a, b] = [nodes[entry.a]!, nodes[entry.b]!]; return joint !== entry.a && joint !== entry.b && Math.abs(distance(a, point) + distance(point, b) - distance(a, b)) < 0.05; });
      if (line) { lines.push({ ...line, a: joint }); line.b = joint; }
      return joint;
    };
    for (const entry of cracks) {
      if ('crack' in entry.from) continue; // It leaves another crack, so it is drawn once that one is.
      const start = named.get(entry.from.piece);
      if (start === undefined) continue; // Its piece is gone: nothing holds it.
      let a = pointAlong(outlines[start]!, entry.from.at);
      const end = 'piece' in entry.to ? named.get(entry.to.piece) : undefined;
      if ('piece' in entry.to && end === undefined) continue;
      const b: Pt = 'away' in entry.to ? [a[0] + (entry.to.away[0] * width) / 100, a[1] + (entry.to.away[1] * width) / 100] : pointAlong(outlines[end!]!, entry.to.at);
      // One aimed across its own piece leaves from the far side: a piece is never cut by what it holds.
      const own = outlines[start]!;
      const leaves = Math.max(0, ...own.flatMap((point, index) => { const x = meet(a, b, point, own[(index + 1) % own.length]!); return x && x[1] >= 0 && x[1] <= 1 && x[0] < 1 ? [x[0]] : []; }));
      if (leaves > 0.001) a = [a[0] + (b[0] - a[0]) * leaves, a[1] + (b[1] - a[1]) * leaves];
      const from = jointOn(a);
      const to = end === undefined ? null : jointOn(b);
      const origin = nodes[from]!;
      let hit: number | null = null;
      for (const line of lines) {
        if (line.a === from || line.b === from || (to !== null && (line.a === to || line.b === to))) continue;
        const x = meet(origin, to === null ? b : nodes[to]!, nodes[line.a]!, nodes[line.b]!);
        if (x && x[0] > 0.004 && x[0] < 0.999 && x[1] > -0.0005 && x[1] < 1.0005 && (hit === null || x[0] < hit)) hit = x[0];
      }
      const aim = to === null ? b : nodes[to]!;
      const gold = WEIGHTS[entry.weight];
      const target = hit !== null ? jointOn([origin[0] + (aim[0] - origin[0]) * hit, origin[1] + (aim[1] - origin[1]) * hit]) : to;
      if (target === from) continue;
      if (target !== null) lines.push({ a: from, b: target, kind: 'crack', gold, crack: entry.id });
      else loose.push({ id: entry.id, from: origin, to: b, gold }); // It ends in the stone: drawn, and dividing nothing.
    }
  }
  // Every piece must belong to one network, or its surroundings cannot be told from its inside.
  joinNetwork(nodes, lines, frame[0]!, open);

  // --- edges, each a wandering line ----------------------------------------------------------
  const edges = splitAtJoints(nodes, lines);

  // --- faces ---------------------------------------------------------------------------------
  const halves = edges.flatMap((edge, index) => {
    const [a, b] = [nodes[edge.a]!, nodes[edge.b]!];
    return [
      { edge: index, from: edge.a, to: edge.b, angle: Math.atan2(b[1] - a[1], b[0] - a[0]) },
      { edge: index, from: edge.b, to: edge.a, angle: Math.atan2(a[1] - b[1], a[0] - b[0]) },
    ];
  });
  const around = new Map<number, number[]>();
  halves.forEach((half, index) => around.set(half.from, [...(around.get(half.from) ?? []), index]));
  for (const list of around.values()) list.sort((p, q) => halves[p]!.angle - halves[q]!.angle);
  const following = (index: number) => {
    const list = around.get(halves[index]!.to)!;
    return list[(list.indexOf(index ^ 1) + list.length - 1) % list.length]!;
  };
  const trace = (loop: number[]): Pt[] => loop.flatMap((index) => {
    const { points } = edges[halves[index]!.edge]!;
    return (index & 1 ? [...points].reverse() : points).slice(0, -1);
  });
  const faces: Face[] = [];
  const walked = new Set<number>();
  halves.forEach((_, start) => {
    if (walked.has(start)) return;
    const loop: number[] = [];
    let index = start;
    do { walked.add(index); loop.push(index); index = following(index); } while (index !== start && loop.length < 8000);
    const outline = trace(loop);
    if (area(outline) <= 1) return;
    for (const half of loop) { const edge = edges[halves[half]!.edge]!; if (half & 1) edge.right = faces.length; else edge.left = faces.length; }
    faces.push({ loop, outline, box: boxOf(outline), piece: -1, material: 0, rim: loop.some((half) => edges[halves[half]!.edge]!.kind === 'frame'), tilt: TILT });
  });
  input.pieces.forEach((piece, index) => {
    const outline = area(outlines[index]!) > 0 ? outlines[index]! : [...outlines[index]!].reverse();
    const inner = middleOf(outline);
    const face = inner && faces.find((entry) => entry.piece < 0 && inner[0] > entry.box[0] && inner[0] < entry.box[2] && inner[1] > entry.box[1] && inner[1] < entry.box[3] && contains(entry.outline, inner[0], inner[1]));
    if (face) { face.piece = index; face.material = piece.material; }
  });
  const pieceAt = (face: number) => (face < 0 ? -1 : faces[face]!.piece);
  const arriving = (face: number) => { const piece = pieceAt(face); return piece >= 0 && input.pieces[piece]!.arrives ? piece : -1; };

  for (const edge of edges) {
    const [a, b] = [pieceAt(edge.left), pieceAt(edge.right)];
    const border = a !== b;
    if (arriving(edge.left) !== arriving(edge.right)) edge.gold = Math.max(edge.gold, 4.2);
    else if (border) edge.gold = Math.max(edge.gold, 2.7);
    if (edge.kind === 'frame' && !border) edge.gold = 0;
    // Each crack wanders in a way of its own, so changing one leaves the others as they are.
    if (edge.gold) wander(edge, nodes, edge.crack ? seeded(`${input.seed}:${edge.crack}`) : random, narrow, border && (a < 0 || b < 0) ? faces[a >= 0 ? edge.left : edge.right]!.outline : null);
  }
  for (const face of faces) { face.outline = trace(face.loop); face.box = boxOf(face.outline); if (!face.rim) face.tilt = [random() * 2 - 1, random() * 2 - 1, random()]; }

  // --- when the gold is laid -----------------------------------------------------------------
  // What is already there is already mended. Around an arriving piece, gold runs in from the lines
  // that are, once the piece is home.
  const reached = new Map<number, number>();
  const beside = new Map<number, Edge[]>();
  const waiting: [number, number][] = [];
  const touch = (at: number, time: number) => { if (time < (reached.get(at) ?? Infinity)) { reached.set(at, time); waiting.push([time, at]); } };
  for (const edge of edges) {
    if (!edge.gold) continue;
    const near = [arriving(edge.left), arriving(edge.right)].filter((piece) => piece >= 0).map((piece) => input.pieces[piece]!.arrives!);
    edge.laid = near.length === 0;
    if (edge.laid) { touch(edge.a, -1); touch(edge.b, -1); continue; }
    edge.after = Math.max(...near.map((entry) => entry.at));
    // Between two that arrive apart, once the later one is home.
    edge.clock = Math.max(...near.map((entry) => entry.clock));
    for (const end of [edge.a, edge.b]) beside.set(end, [...(beside.get(end) ?? []), edge]);
  }
  while (waiting.length) {
    waiting.sort((p, q) => q[0] - p[0]);
    const [time, at] = waiting.pop()!;
    if (time > reached.get(at)!) continue;
    for (const edge of beside.get(at) ?? []) touch(edge.a === at ? edge.b : edge.a, Math.max(time, edge.after) + edge.length / FLOW);
  }
  const laidAt = (edge: Edge, along: number) => {
    if (edge.laid) return -1;
    const [a, b] = [reached.get(edge.a) ?? Infinity, reached.get(edge.b) ?? Infinity];
    return Math.min(Math.max(a, edge.after) + along / FLOW, Math.max(b, edge.after) + (edge.length - along) / FLOW, edge.after + 0.5);
  };

  // --- buffers --------------------------------------------------------------------------------
  const F: number[] = [];
  const G: number[] = [];
  const S: number[] = [];
  const fill = (face: Face, piece: number, material: number) => {
    const [x0, y0, x1, y1] = face.box;
    const [cx, cy, radius] = [(x0 + x1) / 2, (y0 + y1) / 2, Math.max(x1 - x0, y1 - y0) / 2];
    const k = material && material !== 9 ? 1 : 0;
    // One hollow, however many pieces are missing from it.
    const tilt = material === 9 ? HOLLOW : face.tilt;
    for (const index of triangulate(face.outline)) {
      const [x, y] = face.outline[index]!;
      F.push(x, y, (k * (x - cx)) / radius, (k * (y - cy)) / radius, ...tilt, material, piece);
    }
  };
  // The surface, with a dark hollow wherever a piece has yet to arrive.
  for (const face of faces) fill(face, -1, face.piece >= 0 && input.pieces[face.piece]!.arrives ? 9 : face.material);
  const ground: [number, number] = [0, F.length / FACE_FLOATS];

  const draw = (edge: Edge, piece: number, dark: number, gold: number) => {
    const phase = random() * 90;
    const fine: (Pt | [number, number, number])[] = [];
    for (let index = 1; index < edge.points.length; index += 1) {
      const [a, b] = [edge.points[index - 1]!, edge.points[index]!];
      const [from, to] = [edge.along[index - 1]!, edge.along[index]!];
      const steps = Math.max(1, Math.ceil((to - from) / 26));
      for (let step = 0; step < steps; step += 1) { const t = step / steps; fine.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, from + (to - from) * t]); }
    }
    fine.push([...edge.points.at(-1)!, edge.length]);
    ribbon(fine as [number, number, number][], (x, y, nx, ny, along, side) => {
      // Gold pools where lines meet and thins between, as poured metal does.
      const pool = 1 + 0.7 * Math.exp(-Math.min(along, edge.length - along) / 11);
      const swell = edge.kind === 'crack' ? 0.84 + 0.2 * Math.sin(along * 0.031 + phase) + 0.12 * Math.sin(along * 0.087 + phase * 3) : 1 + 0.08 * Math.sin(along * 0.05 + phase);
      G.push(x, y, nx, ny, side, (gold * swell * pool) / 2, dark, gold ? laidAt(edge, along) : 1e9, 0, phase + along * 0.01, piece, edge.laid ? -1 : edge.clock);
    });
  };
  // Two pieces missing at once leave one hollow: nothing is drawn between them until gold is.
  for (const edge of edges) if (edge.gold) draw(edge, -1, arriving(edge.left) >= 0 && arriving(edge.right) >= 0 ? 0 : 1, edge.gold);
  // Offshoots of the main lines follow one rule at every size: leave at the golden section, turn the
  // same angle, shrink by the same ratio, and stop short of words and pieces.
  const free = (x: number, y: number) => x > 6 && x < width - 6 && y > 6 && y < height - 6 && !inPiece(x, y) && !input.quiet.some((box) => x > box[0] && x < box[2] && y > box[1] && y < box[3]);
  /** The small breaks as they were drawn: which crack each left, and where it went. */
  const offshoots: { id: string; of: string; weight: CrackWeight; points: Pt[] }[] = [];
  const shoot = (of: string, from: Pt, angle: number, length: number, gold: number, side: number, depth: number) => {
    const points: [number, number, number][] = [[...from, 0]];
    for (const [index, bend] of [0, 0.3, -0.18, 0.24, -0.1, 0.12].entries()) {
      const [x, y] = points.at(-1)!;
      const turned = angle + side * bend;
      const [nx, ny] = [x + (Math.cos(turned) * length) / 6, y + (Math.sin(turned) * length) / 6];
      if (!free(nx, ny)) break;
      points.push([nx, ny, index + 1]);
    }
    if (points.length < 4) return;
    const last = points.length - 1;
    const phase = random() * 9;
    ribbon(points, (x, y, nx, ny, step, hand) => { const share = (1 - step / last) ** 0.7; G.push(x, y, nx, ny, hand, (gold * share) / 2, share, -1, 0, phase + step * 0.1, -1, -1); });
    const id = `${of}-${offshoots.filter((entry) => entry.of === of).length + 1}`;
    offshoots.push({ id, of, weight: weightOf(gold), points: points.map(([x, y]) => [x, y]) });
    if (depth) shoot(id, [points[2]![0], points[2]![1]], angle - side * 0.9, length * 0.52, gold * 0.7, -side, depth - 1);
  };
  let hand = 1;
  const breaks = FRACTURE[input.fractures ?? 'few'];
  for (const edge of edges) {
    if (edge.kind !== 'crack' || edge.gold < 0.8 || edge.length < (edge.gold > 4 ? breaks.from : breaks.long)) continue;
    for (const share of [0.382, 0.7, 0.2].slice(0, breaks.each)) {
    const at = edge.along.findIndex((value) => value >= edge.length * share);
    const [a, b] = [nodes[edge.a]!, nodes[edge.b]!];
    hand = -hand;
    shoot(edge.crack ?? '', edge.points[at]!, Math.atan2(b[1] - a[1], b[0] - a[0]) + hand * 0.82, Math.min(edge.length * 0.28, narrow ? 60 : 130), Math.max(1, edge.gold * 0.6), hand, breaks.depth);
    }
  }
  const cracks: LaidCrack[] = [];
  const holds = (point: Pt): { piece: string; at: number } | null => {
    for (const [index, piece] of input.pieces.entries()) {
      if (!piece.name) continue;
      const { at, away } = placeAlong(outlines[index]!, point);
      if (away < 3) return { piece: piece.name, at: Math.round(at * 10000) / 10000 };
    }
    return null;
  };
  const away = (from: Pt, to: Pt): [number, number] => [Math.round(((to[0] - from[0]) / width) * 10000) / 100, Math.round(((to[1] - from[1]) / width) * 10000) / 100];
  for (const { id, from, to, gold } of loose) {
    const edge = { a: node(...from), b: node(...to), kind: 'crack', gold, points: [], along: [], length: 0, left: -1, right: -1, laid: true, after: 0, clock: 0 } as Edge;
    wander(edge, nodes, seeded(`${input.seed}:${id}`), narrow, null);
    const last = edge.length || 1;
    ribbon(edge.points.map((point, index) => [...point, edge.along[index]!] as [number, number, number]), (x, y, nx, ny, along, side) => { const share = Math.max(0.12, 1 - along / last) ** 0.6; G.push(x, y, nx, ny, side, (gold * share) / 2, Math.min(1, share + 0.2), -1, 0, along * 0.01, -1, -1); });
    if (breaks.each) shoot(id, edge.points[Math.floor(edge.points.length * 0.45)]!, Math.atan2(to[1] - from[1], to[0] - from[0]) + 0.8, Math.min(edge.length * 0.3, 110), Math.max(1, gold * 0.6), 1, breaks.depth);
    const source = input.cracks!.find((entry) => entry.id === id)!;
    cracks.push({ ...source, points: edge.points });
  }
  // A crack that others cut is several edges; it is shown and held as the one it is.
  for (const id of new Set(edges.flatMap((edge) => (edge.crack ? [edge.crack] : [])))) {
    const run = chain(edges.filter((edge) => edge.crack === id));
    const source = input.cracks?.find((entry) => entry.id === id);
    if (source) {
      const start = 'piece' in source.from ? input.pieces.findIndex((piece) => 'piece' in source.from && piece.name === source.from.piece) : -1;
      // Read from where it starts, so what leaves it stays where it was put.
      if (start >= 0 && placeAlong(outlines[start]!, run[0]!).away > placeAlong(outlines[start]!, run.at(-1)!).away) run.reverse();
      cracks.push({ ...source, points: run });
      continue;
    }
    const ends: [Pt, Pt] = [run[0]!, run.at(-1)!];
    if (!holds(ends[0]) && holds(ends[1])) { run.reverse(); ends.reverse(); }
    const from = holds(ends[0]);
    if (!from) continue;
    // One that stops at another crack is aimed a little past it, so it meets it again wherever that moves.
    const beyond: Pt = [ends[0][0] + (ends[1][0] - ends[0][0]) * 1.04, ends[0][1] + (ends[1][1] - ends[0][1]) * 1.04];
    cracks.push({ id, from, to: holds(ends[1]) ?? { away: away(ends[0], beyond) }, weight: weightOf(edges.find((edge) => edge.crack === id)!.gold), points: run });
  }
  for (const { id, of, weight, points } of offshoots) {
    const parent = cracks.find((entry) => entry.id === of);
    if (!parent) continue;
    const from = { crack: of, at: Math.round(placeAlong(parent.points, points[0]!, false).at * 10000) / 10000 };
    cracks.push({ id, from, to: { away: away(points[0]!, points.at(-1)!) }, weight, points });
  }
  // The breaks somebody placed, each from its own place on the crack it leaves; one whose crack is gone goes with it.
  for (const entry of input.cracks ?? []) {
    if (!('crack' in entry.from) || !('away' in entry.to)) continue;
    const { crack, at } = entry.from;
    const parent = cracks.find((other) => other.id === crack);
    if (!parent) continue;
    const start = pointAlong(parent.points, at, false);
    const aim: Pt = [start[0] + (entry.to.away[0] * width) / 100, start[1] + (entry.to.away[1] * width) / 100];
    const length = distance(start, aim);
    if (length < 2) continue;
    const bend = seeded(`${input.seed}:${entry.id}`);
    const lean = (bend() < 0.5 ? -1 : 1) * Math.min(14, length * 0.1);
    const [nx, ny] = [-(aim[1] - start[1]) / length, (aim[0] - start[0]) / length];
    const steps = Math.max(3, Math.min(9, Math.round(length / 24)));
    const points = Array.from({ length: steps + 1 }, (_, step): Pt => {
      const share = step / steps;
      const out = step === 0 || step === steps ? 0 : lean * (Math.sin(share * Math.PI) + (bend() - 0.5) * 1.1);
      return [start[0] + (aim[0] - start[0]) * share + nx * out, start[1] + (aim[1] - start[1]) * share + ny * out];
    });
    const gold = WEIGHTS[entry.weight];
    ribbon(points.map(([x, y], step): [number, number, number] => [x, y, step]), (x, y, px, py, step, side) => { const share = (1 - step / steps) ** 0.7; G.push(x, y, px, py, side, (gold * share) / 2, share, -1, 0, step * 0.1, -1, -1); });
    cracks.push({ ...entry, points });
  }
  const network: [number, number] = [0, G.length / SEAM_FLOATS];

  const parts = input.pieces.map((piece, index): MendedPart => {
    const part: MendedPart = { box: boxes[index]!, pivot: piece.pivot, arrives: piece.arrives, sheet: piece.sheet ?? -1 - index, faces: [F.length / FACE_FLOATS, 0], seams: [G.length / SEAM_FLOATS, 0], shadow: [S.length / SHADOW_FLOATS, 0] };
    const face = piece.arrives ? faces.find((entry) => entry.piece === index) : undefined;
    if (face) {
      fill(face, index, face.material);
      for (const half of face.loop) draw(edges[halves[half]!.edge]!, index, 1, 0);
      // Only the hollow's own rim shades it: nothing is drawn where one missing piece meets another.
      shade(S, face.loop.map((half) => nodes[halves[half]!.from]!), index, face.loop.map((half) => { const { left, right } = edges[halves[half]!.edge]!; return arriving(left) >= 0 && arriving(right) >= 0; }));
    }
    part.faces[1] = F.length / FACE_FLOATS - part.faces[0];
    part.seams[1] = G.length / SEAM_FLOATS - part.seams[0];
    part.shadow[1] = S.length / SHADOW_FLOATS - part.shadow[0];
    return part;
  });
  return { faces: new Float32Array(F), seams: new Float32Array(G), shadows: new Float32Array(S), parts, cracks, ground, network };
}

/** What a crack is drawn with, and which one a width is. */
const WEIGHTS: Record<CrackWeight, number> = { seam: 4.8, fine: 2, hairline: 0.9 };
const weightOf = (gold: number): CrackWeight => (gold > 3 ? 'seam' : gold > 1.2 ? 'fine' : 'hairline');
const FRACTURE: Record<Fractures, { from: number; long: number; depth: number; each: number }> = {
  none: { from: Infinity, long: Infinity, depth: 0, each: 0 },
  few: { from: 170, long: 320, depth: 1, each: 1 },
  many: { from: 90, long: 120, depth: 2, each: 3 },
};

/** The point a share of the way round an outline, clockwise from its first corner, or along an open line. */
export function pointAlong(outline: readonly Pt[], share: number, closed = true): Pt {
  const lengths = outline.map((point, index) => (closed || index + 1 < outline.length ? distance(point, outline[(index + 1) % outline.length]!) : 0));
  let left = lengths.reduce((sum, length) => sum + length, 0) * Math.min(1, Math.max(0, share));
  for (const [index, length] of lengths.entries()) {
    if (left <= length) { const [a, b] = [outline[index]!, outline[(index + 1) % outline.length]!]; const t = length ? left / length : 0; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }
    left -= length;
  }
  return closed ? outline[0]! : outline.at(-1)!;
}

/** The nearest place on an outline to a point: how far round it is, and how far away. */
export function placeAlong(outline: readonly Pt[], [x, y]: Pt, closed = true): { at: number; away: number } {
  let [walked, best] = [0, { at: 0, away: Infinity }];
  const total = outline.reduce((sum, point, index) => sum + (closed || index + 1 < outline.length ? distance(point, outline[(index + 1) % outline.length]!) : 0), 0) || 1;
  outline.forEach((a, index) => {
    if (!closed && index + 1 === outline.length) return;
    const b = outline[(index + 1) % outline.length]!;
    const length = distance(a, b);
    const t = length ? Math.min(1, Math.max(0, ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / length / length)) : 0;
    const away = Math.hypot(a[0] + (b[0] - a[0]) * t - x, a[1] + (b[1] - a[1]) * t - y);
    if (away < best.away) best = { at: Math.min(1, (walked + length * t) / total), away };
    walked += length;
  });
  return best;
}

const runOf = (a: Pt, b: Pt) => ({ from: a, middle: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as Pt, angle: Math.atan2(b[1] - a[1], b[0] - a[0]) });

/** A crack's stretches, end to end. */
function chain(stretches: readonly Edge[]): Pt[] {
  const left = [...stretches];
  const run = [...left.shift()!.points];
  const same = (a: Pt, b: Pt) => distance(a, b) < 0.01;
  for (let guard = left.length * left.length + 1; left.length && guard; guard -= 1) {
    const next = left.shift()!;
    const [a, b] = [next.points[0]!, next.points.at(-1)!];
    if (same(a, run.at(-1)!)) run.push(...next.points.slice(1));
    else if (same(b, run.at(-1)!)) run.push(...[...next.points].reverse().slice(1));
    else if (same(b, run[0]!)) run.unshift(...next.points.slice(0, -1));
    else if (same(a, run[0]!)) run.unshift(...[...next.points].reverse().slice(0, -1));
    else left.push(next);
  }
  return run;
}

/** A point well inside an outline: the middle of its largest triangle. */
function middleOf(outline: Pt[]): Pt | null {
  const triangles = triangulate(outline);
  let best: Pt | null = null;
  let largest = 0;
  for (let index = 0; index < triangles.length; index += 3) {
    const [a, b, c] = [outline[triangles[index]!]!, outline[triangles[index + 1]!]!, outline[triangles[index + 2]!]!];
    const size = Math.abs(area([a, b, c]));
    if (size > largest) { largest = size; best = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3]; }
  }
  return best;
}

/** Joins every separate group of lines to the page's frame by the shortest line that crosses nothing. */
function joinNetwork(nodes: Pt[], lines: Line[], root: number, open: (a: number, b: number) => boolean) {
  for (let guard = 0; guard < 80; guard += 1) {
    const parent = nodes.map((_, index) => index);
    const find = (index: number): number => { let at = index; while (parent[at] !== at) at = parent[at]!; return at; };
    for (const line of lines) parent[find(line.a)] = find(line.b);
    const used = [...new Set(lines.flatMap((line) => [line.a, line.b]))];
    const home = find(root);
    const stray = used.find((index) => find(index) !== home);
    if (stray === undefined) return;
    const group = find(stray);
    const inside = used.filter((index) => find(index) === group);
    const outside = used.filter((index) => find(index) !== group);
    const pairs = inside.flatMap((a) => outside.map((b) => ({ a, b, length: distance(nodes[a]!, nodes[b]!) }))).sort((p, q) => p.length - q.length);
    const link = pairs.slice(0, 400).find((pair) => pair.length > 2 && open(pair.a, pair.b));
    if (link) { lines.push({ a: link.a, b: link.b, kind: 'crack', gold: 2 }); continue; }
    // Nothing clear: straight out to the frame's nearest side is always an answer worth drawing.
    const edge = lines.find((line) => line.kind === 'frame' && find(line.a) === home);
    if (!edge) return;
    lines.push({ a: stray, b: edge.a, kind: 'crack', gold: 2 });
  }
}

/** Breaks every line where another joint lies on it, and keeps one edge for each pair of joints. */
function splitAtJoints(nodes: Pt[], lines: Line[]): Edge[] {
  const used = [...new Set(lines.flatMap((line) => [line.a, line.b]))];
  const edges = new Map<string, Edge>();
  for (const line of lines) {
    const [a, b] = [nodes[line.a]!, nodes[line.b]!];
    const length = distance(a, b);
    if (length < 0.5) continue;
    const between = used.flatMap((index) => {
      if (index === line.a || index === line.b) return [];
      const point = nodes[index]!;
      const share = ((point[0] - a[0]) * (b[0] - a[0]) + (point[1] - a[1]) * (b[1] - a[1])) / length / length;
      const off = Math.abs((point[0] - a[0]) * (b[1] - a[1]) - (point[1] - a[1]) * (b[0] - a[0])) / length;
      return off < 1.6 && share > 0.0005 && share < 0.9995 ? [{ share, index }] : [];
    }).sort((p, q) => p.share - q.share);
    const chain = [line.a, ...between.map((entry) => entry.index), line.b];
    for (let index = 1; index < chain.length; index += 1) {
      const [from, to] = [chain[index - 1]!, chain[index]!];
      const key = from < to ? `${from}|${to}` : `${to}|${from}`;
      const known = edges.get(key);
      if (known) { if (line.kind === 'border') known.kind = 'border'; known.gold = Math.max(known.gold, line.gold); continue; }
      const edge: Edge = { a: from, b: to, kind: line.kind, gold: line.gold, crack: line.crack, points: [nodes[from]!, nodes[to]!], along: [], length: 0, left: -1, right: -1, laid: true, after: 0, clock: 0 };
      measure(edge);
      edges.set(key, edge);
    }
  }
  return [...edges.values()];
}

function measure(edge: Edge) {
  edge.along = [0];
  for (let index = 1; index < edge.points.length; index += 1) edge.along.push(edge.along[index - 1]! + distance(edge.points[index - 1]!, edge.points[index]!));
  edge.length = edge.along.at(-1)!;
}

/** Gives a straight edge its broken line: a long wandering fracture, or the chipped side of a piece. */
function wander(edge: Edge, nodes: Pt[], random: () => number, narrow: boolean, outerOf: Pt[] | null) {
  const [a, b] = [nodes[edge.a]!, nodes[edge.b]!];
  const length = distance(a, b);
  const [ux, uy] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  if (edge.kind === 'crack') {
    let points: Pt[] = [a, b];
    let reach = Math.min(length * 0.095, 44);
    while (distance(points[0]!, points[1]!) > 24 && points.length < 260) {
      points = points.flatMap((point, index) => {
        const next = points[index + 1];
        if (!next) return [point];
        const span = distance(point, next) || 1;
        const push = (random() - 0.5) * 2 * reach;
        return [point, [(point[0] + next[0]) / 2 - ((next[1] - point[1]) / span) * push, (point[1] + next[1]) / 2 + ((next[0] - point[0]) / span) * push] as Pt];
      });
      reach *= 0.54;
    }
    edge.points = points;
  } else {
    let [nx, ny] = [-uy, ux];
    // A piece chips outward into the surface, never into its own content.
    if (outerOf && contains(outerOf, (a[0] + b[0]) / 2 + nx * 2, (a[1] + b[1]) / 2 + ny * 2)) { nx = -nx; ny = -ny; }
    const points: Pt[] = [a];
    const [phase, wave] = [random() * 6, 90 + random() * 90];
    let side = random() < 0.5 ? 1 : -1;
    let at = 0;
    for (;;) {
      at += random() < 0.13 ? 8 + random() * 9 : 25 + random() * 70;
      if (at > length - 11) break;
      const ease = Math.min(1, at / 26, (length - at) / 26);
      const swell = Math.sin((at / wave) * 3 + phase);
      const push = (outerOf ? Math.max(-4, 7 + 7 * swell + side * (2.5 + random() * 9)) : 3 * swell + side * (2 + random() * 6)) * ease * (narrow ? 0.6 : 1);
      points.push([a[0] + ux * at + nx * push, a[1] + uy * at + ny * push]);
      if (random() < 0.8) side = -side;
    }
    points.push(b);
    edge.points = points;
  }
  measure(edge);
}

/** A strip of triangles along a line, mitred at its bends. */
function ribbon(points: readonly [number, number, number][], emit: (x: number, y: number, nx: number, ny: number, along: number, side: number) => void) {
  const joints = points.map((point, index) => {
    const before = points[index - 1] ?? point;
    const after = points[index + 1] ?? point;
    const [l1, l2] = [Math.hypot(point[0] - before[0], point[1] - before[1]), Math.hypot(after[0] - point[0], after[1] - point[1])];
    const d1 = l1 ? [(point[0] - before[0]) / l1, (point[1] - before[1]) / l1] as const : [0, 0] as const;
    const d2 = l2 ? [(after[0] - point[0]) / l2, (after[1] - point[1]) / l2] as const : [0, 0] as const;
    const length = Math.hypot(d1[0] + d2[0], d1[1] + d2[1]) || 1;
    const [tx, ty] = [(d1[0] + d2[0]) / length, (d1[1] + d2[1]) / length];
    const mitre = l1 && l2 ? Math.max(0.62, tx * d2[0] + ty * d2[1]) : 1;
    return { point, nx: -ty / mitre, ny: tx / mitre };
  });
  for (let index = 1; index < joints.length; index += 1) {
    const [a, b] = [joints[index - 1]!, joints[index]!];
    for (const [joint, side] of [[a, -1], [a, 1], [b, 1], [a, -1], [b, 1], [b, -1]] as const) emit(joint.point[0], joint.point[1], joint.nx, joint.ny, joint.point[2], side);
  }
}

/** The shadow a lifted piece throws, and the one its hollow holds. */
function shade(out: number[], loop: Pt[], piece: number, inner: readonly boolean[]) {
  const turned = area(loop) < 0;
  const outline = turned ? [...loop].reverse() : loop;
  // The side from each point to the next, whichever way round the outline is read.
  const hidden = (index: number) => inner[turned ? (loop.length * 2 - 2 - index) % loop.length : index];
  const normals = outline.map((point, index): Pt => {
    const before = outline.at(index - 1)!;
    const after = outline[(index + 1) % outline.length]!;
    const [u, v] = [distance(point, before) || 1, distance(after, point) || 1];
    const n1: Pt = [(point[1] - before[1]) / u, -(point[0] - before[0]) / u];
    const n2: Pt = [(after[1] - point[1]) / v, -(after[0] - point[0]) / v];
    const d = Math.max(0.35, 1 + n1[0] * n2[0] + n1[1] * n2[1]);
    return [(n1[0] + n2[0]) / d, (n1[1] + n2[1]) / d];
  });
  for (const kind of [0, 1]) {
    const sign = kind ? -1 : 1;
    outline.forEach((_, index) => {
      if (kind && hidden(index)) return;
      const next = (index + 1) % outline.length;
      for (const [at, spread] of [[index, 0], [index, 1], [next, 1], [index, 0], [next, 1], [next, 0]] as const) {
        out.push(...outline[at]!, normals[at]![0] * sign, normals[at]![1] * sign, spread, kind, kind ? -1 : piece);
      }
    });
  }
}
