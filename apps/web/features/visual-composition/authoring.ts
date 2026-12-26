import {
  VISUAL_DOCUMENT_FORMAT, VISUAL_DOCUMENT_VERSION, VisualDocumentSchema,
  type VisualDocument, type VisualFragment, type VisualLayout, type VisualMaterial, type Paint,
} from '@/lib/domain/public-site/visual-document';
import { BREAKPOINTS, type Breakpoint, type Composition } from './composition';
import { chainLength, deriveGeometry, type GridArea } from './geometry';
import { planMotion, seamWindow, type MotionLayouts } from './motion';

/**
 * Authoring tools for visual documents. They draw geometry from a grid arrangement, write animation
 * tracks from a named behaviour, and make the structural edits Studio offers (split a piece, merge
 * one into a neighbour, move a shared edge, reorder layers). Each takes a document and returns a new
 * one, or the reason it cannot; none of them is needed to draw a document, only to change one.
 */

export type Edited = { document: VisualDocument } | { error: string };

// ---------------------------------------------------------------------------------------------
// Starting values: GildOps' own materials and gold, as plain colours
// ---------------------------------------------------------------------------------------------

const paint = (top: string, bottom: string, sheen: string, ink: string, muted: string, reflectivity: number): Paint => ({ top, bottom, sheen, ink, muted, reflectivity });

/** GildOps' material set, light and dark, as starting points for a document's own materials. */
export const MATERIAL_PRESETS: Record<string, VisualMaterial> = {
  ground: { id: 'ground', label: 'Page', ground: true },
  porcelain: { id: 'porcelain', label: 'Porcelain', ground: false, light: paint('#ffffff', '#e3e8ef', '#fffffff2', '#15191f', '#505b6b', 0.75), dark: paint('#2b3547', '#192030', '#c4d2ec38', '#f5f7fa', '#b3bdcb', 0.75) },
  mist: { id: 'mist', label: 'Mist', ground: false, light: paint('#eef2f7', '#d3dbe7', '#ffffffd9', '#15191f', '#4c5768', 0.65), dark: paint('#222b3a', '#151b26', '#c4d2ec2e', '#f5f7fa', '#b3bdcb', 0.65) },
  quiet: { id: 'quiet', label: 'Quiet', ground: false, light: paint('#f3f5f8', '#e8ecf1', '#ffffffb3', '#15191f', '#505b6b', 0.4), dark: paint('#1c2330', '#161c27', '#c4d2ec24', '#f5f7fa', '#b3bdcb', 0.4) },
  cobalt: { id: 'cobalt', label: 'Cobalt', ground: false, light: paint('#2d52a3', '#122655', '#b0c8ff80', '#f5f7fa', '#d6dff2', 0.8), dark: paint('#27478f', '#0f2048', '#b0c8ff80', '#f5f7fa', '#d6dff2', 0.8) },
  charcoal: { id: 'charcoal', label: 'Charcoal', ground: false, light: paint('#232b38', '#0e1218', '#ffe4a029', '#f5f7fa', '#f5f7fabd', 0.9), dark: paint('#1f2735', '#080b10', '#ffe4a029', '#f5f7fa', '#f5f7fabd', 0.9) },
  graphite: { id: 'graphite', label: 'Graphite', ground: false, light: paint('#333d4d', '#1a212c', '#dce4f538', '#f5f7fa', '#f5f7fabd', 0.8), dark: paint('#333d4d', '#1a212c', '#dce4f538', '#f5f7fa', '#f5f7fabd', 0.8) },
};

/** Gold finishes, as starting points for a document's own gold. */
export const GOLD_PRESETS: Record<string, { label: string; light: VisualDocument['gold']['light']; dark: VisualDocument['gold']['dark'] }> = {
  classic: { label: 'Classic', light: { shadow: '#87601d', metal: '#d6ac43', reflection: '#ffe6a0', groove: '#43301138' }, dark: { shadow: '#87601d', metal: '#d6ac43', reflection: '#ffe6a0', groove: '#00000080' } },
  pale: { label: 'Pale', light: { shadow: '#a0864a', metal: '#e6cf8a', reflection: '#fff6d6', groove: '#43301138' }, dark: { shadow: '#a0864a', metal: '#e6cf8a', reflection: '#fff6d6', groove: '#00000080' } },
  rose: { label: 'Rose', light: { shadow: '#8a5a3c', metal: '#d49a6e', reflection: '#ffe0c8', groove: '#43301138' }, dark: { shadow: '#8a5a3c', metal: '#d49a6e', reflection: '#ffe0c8', groove: '#00000080' } },
  antique: { label: 'Antique', light: { shadow: '#5e4515', metal: '#a9812f', reflection: '#e8c873', groove: '#43301138' }, dark: { shadow: '#5e4515', metal: '#a9812f', reflection: '#e8c873', groove: '#00000080' } },
};

// ---------------------------------------------------------------------------------------------
// Geometry and motion, drawn into the document
// ---------------------------------------------------------------------------------------------

/** The key a join between two pieces is known by, whichever way round they are named. */
export const joinKey = (pair: readonly [string, string]) => [...pair].sort().join('|');

/**
 * How a redraw keeps each join's style (gold or crack). A seam is drawn again wherever the same two
 * pieces still meet, so its style is kept by the pair: `styles` are the layout's styles before the
 * redraw, `alias` names, for a piece made by a split, the piece it was split from (its joins take
 * that piece's styles), and a join that is new is gold, unless both pieces are the page (`ground`),
 * where it is a crack.
 */
export interface SeamKeeping {
  styles: ReadonlyMap<string, 'crack' | undefined>;
  ground: ReadonlySet<string>;
  alias?: ReadonlyMap<string, string>;
}

/** Each join's style in a layout, by `joinKey`. */
export function seamStyles(layout: Pick<VisualLayout, 'seams'>): Map<string, 'crack' | undefined> {
  return new Map(layout.seams.map((seam) => [joinKey(seam.between), seam.style]));
}

/** The pieces drawn as the page itself: no surface. */
export function groundPieces(document: VisualDocument): Set<string> {
  const ground = new Set(document.materials.filter((material) => material.ground).map((material) => material.id));
  return new Set(document.fragments.filter((fragment) => ground.has(fragment.material)).map((fragment) => fragment.id));
}

function keptStyle(pair: readonly [string, string], keep: SeamKeeping | undefined): 'crack' | undefined {
  if (!keep) return undefined;
  const key = joinKey(pair);
  if (keep.styles.has(key)) return keep.styles.get(key);
  const named = pair.map((id) => keep.alias?.get(id) ?? id) as [string, string];
  if (named[0] !== named[1] && keep.styles.has(joinKey(named))) return keep.styles.get(joinKey(named));
  return pair.every((id) => keep.ground.has(id)) ? 'crack' : undefined;
}

/**
 * A layout's geometry drawn from its grid, areas and roughness. Seam timing is filled in by
 * `retimeSeams`; with `keep`, every join keeps its style. Glints go to the longest gold seams.
 */
export function drawLayout(layout: Pick<VisualLayout, 'columns' | 'rows' | 'areas' | 'roughness'>, shimmerCount: number, keep?: SeamKeeping): VisualLayout {
  const geometry = deriveGeometry({ columns: layout.columns, rows: layout.rows, areas: layout.areas, irregularity: layout.roughness });
  const seams = geometry.seams.map((points, index) => {
    const between = [...geometry.seamPairs[index]!] as [string, string];
    const style = keptStyle(between, keep);
    return {
      between,
      points: points.map(([x, y]) => [x, y] as [number, number]),
      fill: { start: -1, end: 0 },
      ...(style ? { style } : {}),
    };
  });
  const shimmer = geometry.seams
    .map((seam, index) => ({ index, length: chainLength(seam) }))
    .filter(({ index }) => !seams[index]!.style)
    .sort((a, b) => b.length - a.length)
    .slice(0, shimmerCount)
    .map(({ index }) => index);
  return {
    columns: layout.columns,
    rows: layout.rows,
    roughness: { ...layout.roughness },
    areas: Object.fromEntries(Object.entries(layout.areas).map(([key, value]) => [key, [...value] as [number, number, number, number]])),
    outlines: Object.fromEntries(Object.entries(geometry.outlines).map(([key, points]) => [key, points.map(([x, y]) => [x, y] as [number, number])])),
    edges: Object.fromEntries(Object.entries(geometry.edges).map(([key, runs]) => [key, runs.map((run) => run.map(([x, y]) => [x, y] as [number, number]))])),
    seams,
    shimmer,
  };
}

function motionLayouts(document: VisualDocument): MotionLayouts {
  return {
    seed: document.motion.behavior.seed,
    layouts: Object.fromEntries(BREAKPOINTS.map((breakpoint) => {
      const layout = document.layouts[breakpoint];
      return [breakpoint, {
        columns: layout.columns,
        rows: layout.rows,
        areas: layout.areas as Record<string, GridArea>,
        seamPairs: layout.seams.map((seam) => seam.between),
        seams: layout.seams.map((seam) => seam.points),
        cracks: layout.seams.flatMap((seam, index) => (seam.style === 'crack' ? [index] : [])),
      }];
    })) as unknown as MotionLayouts['layouts'],
  };
}

/** Which fragments a behaviour moves: every surfaced piece in assembly, the missing one in repair, none in a connection. */
export function movingFragments(document: VisualDocument): string[] {
  const { behavior } = document.motion;
  if (behavior.mode === 'connect') return [];
  if (behavior.mode === 'repair') return behavior.missing ? [behavior.missing] : [];
  const ground = new Set(document.materials.filter((material) => material.ground).map((material) => material.id));
  return document.fragments.filter((fragment) => !ground.has(fragment.material)).map((fragment) => fragment.id);
}

/** Rewrites the animation tracks, socket and seam timing from the named behaviour. */
export function rebuildMotion(document: VisualDocument): VisualDocument {
  const { behavior } = document.motion;
  const moving = movingFragments(document);
  const plan = planMotion(motionLayouts(document), { ...behavior, easing: document.motion.easing, compact: document.canvas.compact }, moving);
  const next = structuredClone(document);
  next.motion.socket = plan.socket;
  next.motion.tracks = document.fragments.filter((fragment) => plan.fragments[fragment.id]).map((fragment) => {
    const motion = plan.fragments[fragment.id]!;
    return {
      fragment: fragment.id,
      start: motion.start,
      end: motion.end,
      from: Object.fromEntries(BREAKPOINTS.map((breakpoint) => {
        const { dx, dy, rot } = motion.offsets[breakpoint];
        return [breakpoint, { dx, dy, rot }];
      })) as VisualDocument['motion']['tracks'][number]['from'],
    };
  });
  for (const breakpoint of BREAKPOINTS) {
    next.layouts[breakpoint].seams.forEach((seam, index) => { seam.fill = seam.style === 'crack' ? { start: -1, end: 0 } : plan.seams[breakpoint][index]!; });
  }
  return next;
}

/**
 * Seam timing from the tracks as they stand, after a track or the geometry was changed by hand. A
 * connection has no tracks: its timing comes from the geometry, so it is planned again.
 */
export function retimeSeams(document: VisualDocument): VisualDocument {
  if (document.motion.behavior.mode === 'connect') return rebuildMotion(document);
  const next = structuredClone(document);
  const arrivals = new Map(next.motion.tracks.map((track) => [track.fragment, track.end]));
  for (const breakpoint of BREAKPOINTS) {
    for (const seam of next.layouts[breakpoint].seams) seam.fill = seam.style === 'crack' ? { start: -1, end: 0 } : seamWindow(seam.between, arrivals, next.motion.behavior.seamFill);
  }
  return next;
}

/** Redraws one width (or all) from its arrangement, keeping the tracks, and checks the result. */
export function redraw(document: VisualDocument, breakpoints: readonly Breakpoint[] = BREAKPOINTS): Edited {
  const next = structuredClone(document);
  const ground = groundPieces(next);
  for (const breakpoint of breakpoints) {
    const layout = next.layouts[breakpoint];
    next.layouts[breakpoint] = drawLayout(layout, layout.shimmer.length, { styles: seamStyles(layout), ground });
  }
  return checked(retimeSeams(next));
}

/**
 * Makes the join between two pieces gold or a crack at one width (every seam they share there),
 * then times the gold again. A crack carries no glint.
 */
export function setSeamStyle(document: VisualDocument, breakpoint: Breakpoint, pair: readonly [string, string], style: 'gold' | 'crack'): Edited {
  const next = structuredClone(document);
  const layout = next.layouts[breakpoint];
  const key = joinKey(pair);
  const indexes = layout.seams.flatMap((seam, index) => (joinKey(seam.between) === key ? [index] : []));
  if (!indexes.length) return { error: 'Those two pieces do not meet at this width.' };
  for (const index of indexes) {
    const seam = layout.seams[index]!;
    if (style === 'crack') seam.style = 'crack';
    else delete seam.style;
  }
  if (style === 'crack') layout.shimmer = layout.shimmer.filter((index) => !indexes.includes(index));
  return checked(retimeSeams(next));
}

function checked(document: VisualDocument): Edited {
  const parsed = VisualDocumentSchema.safeParse(document);
  return parsed.success ? { document: parsed.data } : { error: parsed.error.issues[0]?.message ?? 'That change would make the composition invalid.' };
}

// ---------------------------------------------------------------------------------------------
// A document from a code composition: how the existing compositions became documents
// ---------------------------------------------------------------------------------------------

export function documentFromComposition(composition: Composition, input: {
  name: string;
  materials: VisualMaterial[];
  fragments: VisualFragment[];
  canvas: VisualDocument['canvas'];
  gold: VisualDocument['gold'];
  lighting: VisualDocument['lighting'];
  motion: Omit<VisualDocument['motion'], 'socket' | 'tracks'>;
}): VisualDocument {
  const layouts = Object.fromEntries(BREAKPOINTS.map((breakpoint) => {
    const layout = composition.layouts[breakpoint];
    const roughness = layout.irregularity ?? { x: 0.12, y: 0.08, seed: `${composition.name}-${breakpoint}` };
    return [breakpoint, drawLayout({ columns: layout.columns, rows: layout.rows, areas: layout.areas as VisualLayout['areas'], roughness }, composition.shimmer ?? 1)];
  })) as VisualDocument['layouts'];
  const document: VisualDocument = {
    format: VISUAL_DOCUMENT_FORMAT,
    version: VISUAL_DOCUMENT_VERSION,
    name: input.name,
    canvas: input.canvas,
    materials: input.materials,
    fragments: input.fragments,
    layouts,
    gold: input.gold,
    lighting: input.lighting,
    motion: { ...input.motion, socket: null, tracks: [] },
  };
  const result = checked(rebuildMotion(document));
  if ('error' in result) throw new Error(result.error);
  return result.document;
}

// ---------------------------------------------------------------------------------------------
// Structural edits
// ---------------------------------------------------------------------------------------------

export type Side = 'left' | 'right' | 'up' | 'down';

function freshId(document: VisualDocument, base: string): string {
  const taken = new Set(document.fragments.map((fragment) => fragment.id));
  const stem = base.slice(0, 28);
  for (let index = 2; ; index += 1) {
    const candidate = `${stem}-${index}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * Splits a piece in two at every width, along its longer side, and gives the second half to a new
 * piece placed just above it in the layers. A piece one cell in size at some width cannot be split.
 */
export function splitFragment(document: VisualDocument, fragmentId: string): Edited {
  const fragment = document.fragments.find((entry) => entry.id === fragmentId);
  if (!fragment) return { error: 'That piece does not exist.' };
  const created = freshId(document, fragmentId);
  const next = structuredClone(document);
  for (const breakpoint of BREAKPOINTS) {
    const layout = next.layouts[breakpoint];
    const [column, row, columns, rows] = layout.areas[fragmentId]!;
    if (columns < 2 && rows < 2) return { error: `“${fragment.label}” is one cell at ${breakpoint === 'compact' ? 'narrow' : breakpoint} width and cannot be split.` };
    if (columns >= rows) {
      const half = Math.ceil(columns / 2);
      layout.areas[fragmentId] = [column, row, half, rows];
      layout.areas[created] = [column + half, row, columns - half, rows];
    } else {
      const half = Math.ceil(rows / 2);
      layout.areas[fragmentId] = [column, row, columns, half];
      layout.areas[created] = [column, row + half, columns, rows - half];
    }
  }
  const surfaced = next.materials.find((material) => material.id === fragment.material && !material.ground)
    ?? next.materials.find((material) => !material.ground);
  const index = next.fragments.findIndex((entry) => entry.id === fragmentId);
  next.fragments.splice(index + 1, 0, { id: created, label: `${fragment.label} (2)`.slice(0, 60), material: surfaced?.id ?? fragment.material, content: null });
  return structural(next, document, new Map([[created, fragmentId]]));
}

/** Two areas whose union is a rectangle, as that rectangle; otherwise null. */
function union(a: GridArea, b: GridArea): [number, number, number, number] | null {
  const [ac, ar, aw, ah] = a;
  const [bc, br, bw, bh] = b;
  if (ar === br && ah === bh && (ac + aw === bc || bc + bw === ac)) return [Math.min(ac, bc), ar, aw + bw, ah];
  if (ac === bc && aw === bw && (ar + ah === br || br + bh === ar)) return [ac, Math.min(ar, br), aw, ah + bh];
  return null;
}

/**
 * Removes a piece; at every width a neighbour sharing a whole side with it takes its place. Where no
 * neighbour can, at any width, the piece cannot be removed.
 */
export function removeFragment(document: VisualDocument, fragmentId: string): Edited {
  const fragment = document.fragments.find((entry) => entry.id === fragmentId);
  if (!fragment) return { error: 'That piece does not exist.' };
  if (document.fragments.length <= 2) return { error: 'A composition keeps at least two pieces.' };
  if (document.motion.behavior.missing === fragmentId) return { error: `“${fragment.label}” is the missing piece. Choose another one first.` };
  const next = structuredClone(document);
  for (const breakpoint of BREAKPOINTS) {
    const layout = next.layouts[breakpoint];
    const own = layout.areas[fragmentId]!;
    const taker = next.fragments.map((entry) => entry.id).find((other) => other !== fragmentId && union(own, layout.areas[other]!));
    if (!taker) return { error: `At ${breakpoint === 'compact' ? 'narrow' : breakpoint} width no neighbour shares a whole side with “${fragment.label}”, so it cannot be removed.` };
    layout.areas[taker] = union(own, layout.areas[taker]!)!;
    delete layout.areas[fragmentId];
  }
  next.fragments = next.fragments.filter((entry) => entry.id !== fragmentId);
  return structural(next, document);
}

/**
 * Moves one side of a piece by a grid line at one width, taking the whole line it lies on: every
 * piece that meets the line on either side moves with it, so a side can move where several pieces
 * stand against it. Refused at the composition's own edge, where a piece crosses the line, and
 * where a piece giving way is one line thin.
 */
export function moveBorder(document: VisualDocument, breakpoint: Breakpoint, fragmentId: string, side: Side, outward: boolean): Edited {
  const next = structuredClone(document);
  const layout = next.layouts[breakpoint];
  const own = layout.areas[fragmentId];
  if (!own) return { error: 'That piece does not exist.' };
  // Everything below reads areas as [along the line, across it, length, depth].
  const across = side === 'left' || side === 'right';
  const turned = ([c, r, w, h]: readonly number[]) => (across ? [r!, c!, h!, w!] : [c!, r!, w!, h!]) as [number, number, number, number];
  const pieces = Object.entries(layout.areas).map(([id, value]) => ({ id, at: turned(value) }));
  const [start, near, length, depth] = turned(own);
  const far = side === 'right' || side === 'down';
  const line = far ? near + depth : near;
  if (line === 0 || line === (across ? layout.columns : layout.rows)) return { error: 'That side is the edge of the composition.' };
  let [from, to] = [start, start + length];
  const before = new Set<string>();
  const after = new Set<string>();
  for (let grew = true; grew;) {
    grew = false;
    for (const { id, at: [p, q, l, d] } of pieces) {
      if (p >= to || p + l <= from || before.has(id) || after.has(id)) continue;
      if (q + d === line) before.add(id);
      else if (q === line) after.add(id);
      else if (q < line && q + d > line) return { error: `“${document.fragments.find((entry) => entry.id === id)?.label ?? id}” crosses that line, so it cannot move.` };
      else continue;
      [from, to] = [Math.min(from, p), Math.max(to, p + l)];
      grew = true;
    }
  }
  const step = far === outward ? 1 : -1;
  const thin = pieces.find(({ id, at }) => (step > 0 ? after : before).has(id) && at[3] < 2);
  if (thin) return { error: `“${document.fragments.find((entry) => entry.id === thin.id)?.label ?? thin.id}” is too thin to give up a line.` };
  for (const { id, at: [p, q, l, d] } of pieces) {
    if (before.has(id)) layout.areas[id] = turned([p, q, l, d + step]);
    else if (after.has(id)) layout.areas[id] = turned([p, q + step, l, d - step]);
  }
  return redraw(next, [breakpoint]);
}

/**
 * Two pieces change places, with everything they hold, at one width or at all of them. Where two
 * sizes differ each takes the other's, so the arrangement always still fits together.
 */
export function swapPieces(document: VisualDocument, one: string, other: string, breakpoints: readonly Breakpoint[] = BREAKPOINTS): Edited {
  if (one === other || ![one, other].every((id) => document.fragments.some((fragment) => fragment.id === id))) return { error: 'Choose two different pieces.' };
  const next = structuredClone(document);
  const ground = groundPieces(next);
  for (const breakpoint of breakpoints) {
    const layout = next.layouts[breakpoint];
    const styles = seamStyles(layout);
    [layout.areas[one], layout.areas[other]] = [layout.areas[other]!, layout.areas[one]!];
    next.layouts[breakpoint] = drawLayout(layout, layout.shimmer.length, { styles, ground });
  }
  return checked(rebuildMotion(next));
}

/** The piece beside another in a direction, nearest its middle; null at the edge of the composition. */
export function neighbourOf(document: VisualDocument, breakpoint: Breakpoint, id: string, side: Side): string | null {
  const { areas } = document.layouts[breakpoint];
  const [c, r, w, h] = areas[id]!;
  const across = side === 'left' || side === 'right';
  const touching = Object.entries(areas).filter(([other, [oc, or, ow, oh]]) => {
    if (other === id) return false;
    if (across) return (side === 'right' ? oc === c + w : oc + ow === c) && or < r + h && or + oh > r;
    return (side === 'down' ? or === r + h : or + oh === r) && oc < c + w && oc + ow > c;
  });
  const off = ([, [oc, or, ow, oh]]: (typeof touching)[number]) => (across ? Math.abs(or + oh / 2 - r - h / 2) : Math.abs(oc + ow / 2 - c - w / 2));
  return touching.sort((a, b) => off(a) - off(b))[0]?.[0] ?? null;
}

/** Moves a piece one place up or down the layers (and the reading order of content). */
export function moveLayer(document: VisualDocument, fragmentId: string, direction: -1 | 1): VisualDocument {
  const next = structuredClone(document);
  const index = next.fragments.findIndex((entry) => entry.id === fragmentId);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= next.fragments.length) return document;
  [next.fragments[index], next.fragments[target]] = [next.fragments[target]!, next.fragments[index]!];
  return next;
}

/**
 * After pieces were added or removed: redraw every width, keeping each join's style as it was in
 * `before` (a split piece's joins take its parent's), rebuild the motion, then check.
 */
function structural(document: VisualDocument, before: VisualDocument, alias?: ReadonlyMap<string, string>): Edited {
  const drawn = structuredClone(document);
  const ground = groundPieces(drawn);
  for (const breakpoint of BREAKPOINTS) {
    const styles = seamStyles(before.layouts[breakpoint]);
    drawn.layouts[breakpoint] = drawLayout(drawn.layouts[breakpoint], drawn.layouts[breakpoint].shimmer.length || 1, { styles, ground, alias });
  }
  drawn.motion.tracks = drawn.motion.tracks.filter((track) => drawn.fragments.some((fragment) => fragment.id === track.fragment));
  if (drawn.motion.socket && !drawn.motion.tracks.some((track) => track.fragment === drawn.motion.socket)) drawn.motion.socket = null;
  return checked(rebuildMotion(drawn));
}

/** Re-applies the behaviour after a change that alters which pieces move (a material switched to or from the page). */
export function rebuilt(document: VisualDocument): Edited {
  try { return checked(rebuildMotion(document)); }
  catch (error) { return { error: error instanceof Error ? error.message : 'The motion could not be rebuilt.' }; }
}

/** When a piece sets off and lands, changed by hand; the gold beside it is timed again to match. */
export function retimePiece(document: VisualDocument, piece: string, change: { start?: number; end?: number }): Edited {
  const next = structuredClone(document);
  const track = next.motion.tracks.find((entry) => entry.fragment === piece);
  if (!track) return { error: 'That piece does not move.' };
  Object.assign(track, change);
  return checked(retimeSeams(next));
}

/**
 * One line of a piece's words, by the field the page marks it with (`data-words`: `piece:heading`,
 * `piece:items.0.text`). Refused, with the reason, when the words cannot stand there.
 */
export function writeWords(document: VisualDocument, field: string, words: string): Edited {
  const [piece, path = ''] = field.split(':');
  const next = structuredClone(document);
  let holder: unknown = next.fragments.find((fragment) => fragment.id === piece)?.content;
  const keys = path.split('.');
  const last = keys.pop()!;
  for (const key of keys) holder = (holder as Record<string, unknown> | undefined)?.[key];
  if (!holder || typeof (holder as Record<string, unknown>)[last] !== 'string') return { error: 'Those words are no longer on the page.' };
  (holder as Record<string, unknown>)[last] = words.replace(/\s+/g, ' ').trim();
  return checked(next);
}
