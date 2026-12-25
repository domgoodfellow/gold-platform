import { z } from 'zod';
import { VISUAL_BREAKPOINTS, VisualContentSchema, type VisualBreakpoint } from '@/lib/domain/public-site/visual-document';

/**
 * Connected sections: two or three adjacent page sections (bands) of ordinary content components,
 * laid out by the page's normal flow, and one network of lines that joins them.
 *
 * Three responsibilities, kept apart:
 * - layout: each band holds components in a twelve-column grid inside the readable content width,
 *   which is its own limit (at most 1440px), never a share of the composition's width. A band is as
 *   tall as its content. Components stack on narrow screens;
 * - geometry: paths through waypoints. A waypoint is a named anchor on a component (its corners,
 *   the middle of each side, the ends of its divider, an item's row), the composition's left or
 *   right side, a band's top or bottom, or a point of another path (a branch). Anchors are resolved
 *   from where the components actually are, so the lines follow them as they move; a path can be
 *   drawn at some widths only, so narrow screens can take another route;
 * - animation: the gold travels along the network from one anchor, at one speed, as the reader
 *   scrolls, so a line is gold up to the point the gold has reached and no further.
 *
 * Everything is named by stable ids. There is no selector, markup, style, script or address in a
 * document: anchors are a closed vocabulary, content is the registered components'. The rules are
 * repeated in PostgreSQL by `app.connected_document_problem`.
 */

export const CONNECTED_FORMAT = 'gildops.connected-sections';
export const CONNECTED_VERSION = 1;

/** The anchors every component has: its corners and the middle of each side. */
export const BOX_ANCHORS = ['top-left', 'top', 'top-right', 'right', 'bottom-right', 'bottom', 'bottom-left', 'left'] as const;
/** A panel's divider, between its title and its body: where it meets the panel's left and right sides. */
export const DIVIDER_ANCHORS = ['divider-start', 'divider-end'] as const;
/** A demonstration's item rows, by position: the start of the row, at its middle. */
export const ITEM_ANCHORS = ['item-1', 'item-2', 'item-3', 'item-4', 'item-5', 'item-6'] as const;
export const ANCHOR_POINTS = [...BOX_ANCHORS, ...DIVIDER_ANCHORS, ...ITEM_ANCHORS] as const;
export type AnchorPoint = (typeof ANCHOR_POINTS)[number];

/** How a path reaches a waypoint from the one before: directly (at any angle), across then up or down, or up or down then across. */
export const ROUTES = ['straight', 'across', 'down'] as const;
export type Route = (typeof ROUTES)[number];
export const PATH_STYLES = ['gold', 'crack'] as const;
/** A component drawn as a panel (a surface with a title, a divider and a body), or plain on the page. */
export const SURFACES = ['panel', 'plain'] as const;

export const CONNECTED_LIMITS = {
  bytes: 65_536,
  bands: 3,
  components: 4,
  paths: 24,
  points: 12,
  columns: 12,
  maxWidth: { min: 960, max: 1920 },
  contentWidth: { min: 640, max: 1440 },
} as const;

const ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
const HEX_PATTERN = /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/;
const id = z.string().regex(ID_PATTERN, 'Use lowercase letters, numbers and hyphens, starting with a letter.');
const hex = z.string().regex(HEX_PATTERN, 'A colour is a hex value such as #d6ac43.');
const text = (min: number, max: number) => z.string().trim().min(min).max(max);
const column = z.number().int().min(1).max(CONNECTED_LIMITS.columns);

const AnchorSchema = z.object({ component: id, point: z.enum(ANCHOR_POINTS) }).strict();
export type Anchor = z.infer<typeof AnchorSchema>;

const route = z.enum(ROUTES).optional();
/** One waypoint, and how the path reaches it from the previous one (`via`; ignored on the first). */
const WaypointSchema = z.union([
  z.object({ at: AnchorSchema, via: route }).strict(),
  /** The composition's side, level with the neighbouring waypoint. */
  z.object({ edge: z.enum(['left', 'right']), via: route }).strict(),
  /** A band's top or bottom, in line with the neighbouring waypoint. */
  z.object({ band: id, side: z.enum(['top', 'bottom']), via: route }).strict(),
  /** A waypoint of another path, by its position from 1: where a branch leaves it. */
  z.object({ join: z.object({ path: id, point: z.number().int().min(1).max(CONNECTED_LIMITS.points) }).strict(), via: route }).strict(),
]);
export type Waypoint = z.infer<typeof WaypointSchema>;

const PathSchema = z.object({
  id,
  label: text(1, 60),
  style: z.enum(PATH_STYLES),
  /** The widths the path is drawn at. */
  widths: z.array(z.enum(VISUAL_BREAKPOINTS)).min(1).max(3),
  points: z.array(WaypointSchema).min(2).max(CONNECTED_LIMITS.points),
}).strict();
export type NetworkPath = z.infer<typeof PathSchema>;

const ComponentSchema = z.object({
  id,
  label: text(1, 60),
  surface: z.enum(SURFACES),
  /** Columns of twelve at medium and wide widths, and optionally the column it starts at. Narrow screens stack. */
  span: z.object({ medium: column, wide: column }).strict(),
  start: z.object({ medium: column.optional(), wide: column.optional() }).strict().optional(),
  content: VisualContentSchema,
}).strict();
export type ConnectedComponent = z.infer<typeof ComponentSchema>;

/** A section's background: the page's own, or a faint tint of the page's ink that sets it apart. */
export const BAND_TONES = ['page', 'tint'] as const;

const BandSchema = z.object({
  id,
  label: text(1, 60),
  tone: z.enum(BAND_TONES),
  components: z.array(ComponentSchema).min(1).max(CONNECTED_LIMITS.components),
}).strict();
export type ConnectedBand = z.infer<typeof BandSchema>;

const ToneSchema = z.object({ shadow: hex, metal: hex, reflection: hex, groove: hex }).strict();

export const ConnectedDocumentShapeSchema = z.object({
  format: z.literal(CONNECTED_FORMAT),
  version: z.literal(CONNECTED_VERSION),
  name: text(1, 80),
  canvas: z.object({
    /** The widest the network is drawn, in CSS pixels; the background always fills the window. */
    maxWidth: z.number().int().min(CONNECTED_LIMITS.maxWidth.min).max(CONNECTED_LIMITS.maxWidth.max),
    /** The widest the readable content grows, in CSS pixels, whatever the composition's width. */
    contentWidth: z.number().int().min(CONNECTED_LIMITS.contentWidth.min).max(CONNECTED_LIMITS.contentWidth.max),
  }).strict(),
  bands: z.array(BandSchema).min(1).max(CONNECTED_LIMITS.bands),
  network: z.object({ paths: z.array(PathSchema).max(CONNECTED_LIMITS.paths) }).strict(),
  gold: z.object({ light: ToneSchema, dark: ToneSchema, width: z.number().finite().min(1).max(4) }).strict(),
  motion: z.object({
    /** Where the gold sets out from. */
    origin: AnchorSchema,
    scroll: z.object({
      anchor: z.enum(['viewport', 'page-top']),
      /** Where the stage's top is, in windows from the top, as the gold sets out and when it has arrived; below 0 is above the window, since connected sections are often taller than it. */
      start: z.number().finite().min(-2).max(2),
      end: z.number().finite().min(-2).max(2),
      smoothing: z.number().finite().min(0).max(1),
    }).strict(),
  }).strict(),
}).strict();

export type ConnectedDocument = z.infer<typeof ConnectedDocumentShapeSchema>;

/** A waypoint that takes its place from its neighbour: a side of the composition, or a section's top or bottom. */
export const isFree = (waypoint: Waypoint) => 'edge' in waypoint || 'band' in waypoint;

/** Which anchors a component has: its box always; a divider when it is a panel with a title; an anchor per demonstration item. */
export function anchorsOf(component: ConnectedComponent): AnchorPoint[] {
  const titled = component.content.component !== 'intro';
  const items = component.content.component === 'demo' ? component.content.items.length : 0;
  return [
    ...BOX_ANCHORS,
    ...(component.surface === 'panel' && titled ? DIVIDER_ANCHORS : []),
    ...ITEM_ANCHORS.slice(0, items),
  ];
}

/** Why a well-formed document cannot be drawn, in words a person can act on; null when it can. */
export function connectedDocumentProblem(document: ConnectedDocument): string | null {
  if (JSON.stringify(document).length > CONNECTED_LIMITS.bytes) return 'These connected sections are too large to save.';
  const components = new Map(document.bands.flatMap((band) => band.components).map((component) => [component.id, component]));
  const componentCount = document.bands.reduce((count, band) => count + band.components.length, 0);
  if (components.size !== componentCount) return 'Two components share an id.';
  const bands = new Set(document.bands.map((band) => band.id));
  if (bands.size !== document.bands.length) return 'Two sections share an id.';
  const paths = new Map(document.network.paths.map((path) => [path.id, path]));
  if (paths.size !== document.network.paths.length) return 'Two lines share an id.';
  for (const component of components.values()) {
    if (component.content.component === 'intro' && component.content.level === 1) return `“${component.label}” cannot hold the page's main heading here; use a second-level heading.`;
    for (const breakpoint of ['medium', 'wide'] as const) {
      const start = component.start?.[breakpoint];
      if (start !== undefined && start + component.span[breakpoint] - 1 > CONNECTED_LIMITS.columns) return `“${component.label}” reaches past the twelfth column at ${breakpoint} width.`;
    }
  }
  const anchorProblem = (anchor: Anchor, where: string) => {
    const component = components.get(anchor.component);
    if (!component) return `${where} names a component that does not exist.`;
    if (!anchorsOf(component).includes(anchor.point)) return `${where} names “${anchor.point}” on “${component.label}”, which has no such point.`;
    return null;
  };
  for (const path of document.network.paths) {
    if (new Set(path.widths).size !== path.widths.length) return `“${path.label}” names a width twice.`;
    for (const [index, waypoint] of path.points.entries()) {
      const where = `Point ${index + 1} of “${path.label}”`;
      if ('at' in waypoint) {
        const problem = anchorProblem(waypoint.at, where);
        if (problem) return problem;
      }
      if ('band' in waypoint && !bands.has(waypoint.band)) return `${where} names a section that does not exist.`;
      if ('join' in waypoint) {
        const other = paths.get(waypoint.join.path);
        if (!other || other.id === path.id) return `${where} joins a line that does not exist.`;
        if (waypoint.join.point > other.points.length) return `${where} joins “${other.label}” at a point it does not have.`;
        if (!path.widths.every((width) => other.widths.includes(width))) return `“${path.label}” branches from “${other.label}” at a width where that line is not drawn.`;
        if ('join' in other.points[waypoint.join.point - 1]!) return `${where} joins a point that is itself a branch.`;
      }
      if (index > 0 && isFree(waypoint) && isFree(path.points[index - 1]!)) {
        return `${where} and the point before it both take their place from a neighbour; put a component's point between them.`;
      }
    }
  }
  const origin = anchorProblem(document.motion.origin, 'Where the gold starts');
  if (origin) return origin;
  const { scroll } = document.motion;
  const forwards = scroll.anchor === 'page-top' ? scroll.end > scroll.start : scroll.end < scroll.start;
  if (!forwards) return scroll.anchor === 'page-top' ? 'The gold must finish after it starts.' : 'The line where the gold finishes must sit above the line where it starts.';
  if (Math.abs(scroll.end - scroll.start) < 0.1) return 'Leave at least a tenth of a window between start and finish.';
  return null;
}

export const ConnectedDocumentSchema = ConnectedDocumentShapeSchema.superRefine((document, context) => {
  const problem = connectedDocumentProblem(document);
  if (problem) context.addIssue({ code: 'custom', message: problem });
});

/** A document at a trust boundary: valid, or null. */
export function readConnectedDocument(value: unknown): ConnectedDocument | null {
  const parsed = ConnectedDocumentSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** An imported file's text, as a document or the reason it is refused. */
export function importConnectedDocument(source: string): { document: ConnectedDocument } | { error: string } {
  if (source.length > CONNECTED_LIMITS.bytes * 2) return { error: 'This file is too large to be connected sections.' };
  let value: unknown;
  try { value = JSON.parse(source); } catch { return { error: 'This file is not valid JSON.' }; }
  if (typeof value !== 'object' || value === null || (value as { format?: unknown }).format !== CONNECTED_FORMAT) return { error: 'This file is not a GildOps connected sections file.' };
  if ((value as { version?: unknown }).version !== CONNECTED_VERSION) return { error: 'This file was made for a different version and cannot be opened.' };
  const parsed = ConnectedDocumentSchema.safeParse(value);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'This file cannot be opened.' };
  return { document: parsed.data };
}

export function exportConnectedDocument(document: ConnectedDocument): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}

/** Whether a path is drawn at a width. */
export const drawnAt = (path: NetworkPath, breakpoint: VisualBreakpoint) => path.widths.includes(breakpoint);
