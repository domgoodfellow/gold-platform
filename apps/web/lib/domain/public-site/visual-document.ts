import { z } from 'zod';
import { InternalHrefSchema, PublicLinkSchema } from '@/lib/domain/public-site/links';

/**
 * A visual document: one authored composition, as data. The renderer is code and interprets a
 * validated document; nothing in a document is code. It is stored as JSON (a website revision's
 * `composition` section, or a template version) and can be exported and imported as a file.
 *
 * Everything a composition looks and moves like is here, explicitly:
 * - the canvas: how wide it may grow, how short a row may be, how it behaves on narrow screens;
 * - materials: reusable surface definitions with light and dark colours;
 * - fragments: stable ids in layer order, each with a material and, optionally, content bound to a
 *   registered component (`intro`, `link`, `text`, `demo`);
 * - layouts, one per width: the grid, each fragment's area, and the geometry drawn from it — every
 *   fragment's outline, its outer edges, and every seam with the two fragments it lies between and
 *   when its gold fills, or that it is a crack no gold fills. Geometry is stored, not recomputed, so
 *   a published composition is drawn the same way however the authoring tools change;
 * - gold and lighting;
 * - motion: a named behaviour (the authoring tool's inputs), and the animation tracks it produced —
 *   each moving fragment's two keyframes (where it starts at every width, and home) and its timing;
 *   in a connection nothing moves and only the seams' gold is timed.
 *
 * The vocabulary is closed. Colours are hex values, text is text, links stay inside the website,
 * numbers are bounded. There is no HTML, CSS, script, component name outside the registry, or URL
 * to another site. `app.visual_document_problem` repeats these rules in PostgreSQL, which is
 * authoritative for every writer.
 */

export const VISUAL_DOCUMENT_FORMAT = 'gildops.visual-document';
export const VISUAL_DOCUMENT_VERSION = 1;

/** The widths a composition is arranged for, measured on the composition itself. */
export const VISUAL_BREAKPOINTS = ['compact', 'medium', 'wide'] as const;
export type VisualBreakpoint = (typeof VISUAL_BREAKPOINTS)[number];

/**
 * Assembly: separated pieces come together. Repair: one piece returns to its place. Connect: nothing
 * moves; the gold runs out along the seams from one piece, nearest seams first.
 */
export const COMPOSITION_MODES = ['assembly', 'repair', 'connect'] as const;
export type CompositionMode = (typeof COMPOSITION_MODES)[number];
export const ASSEMBLY_ORDERS = ['outside-in', 'inside-out', 'reading'] as const;
export type AssemblyOrder = (typeof ASSEMBLY_ORDERS)[number];
export const COMPOSITION_EASINGS = ['settle', 'firm', 'smooth', 'linear'] as const;
export type CompositionEasing = (typeof COMPOSITION_EASINGS)[number];
/** Where scroll progress is measured from: the window (the stage rising through it) or the top of the page. */
export const SCROLL_ANCHORS = ['viewport', 'page-top'] as const;
/** Narrow screens: the full movement, a shorter one, or none (shown whole). */
export const COMPACT_MOTION = ['full', 'reduced', 'still'] as const;
export type CompactMotion = (typeof COMPACT_MOTION)[number];
export const CONTENT_COMPONENTS = ['intro', 'link', 'text', 'demo'] as const;
export type ContentComponent = (typeof CONTENT_COMPONENTS)[number];
/**
 * How a demonstration is arranged: a call in progress, a board of cards in columns, the steps of a
 * rule, a day's agenda, a conversation, a list of facts, a voice on the line, or a chart whose bars
 * are the numbers in the items' details. Each is drawn by the engine from the items' words alone.
 */
export const DEMO_VIEWS = ['call', 'board', 'steps', 'agenda', 'talk', 'facts', 'wave', 'chart', 'keypad'] as const;
export type DemoView = (typeof DEMO_VIEWS)[number];
/** The closed set of small symbols a demonstration item may carry. */
export const DEMO_ICONS = ['phone', 'message', 'person', 'mail', 'bolt', 'job', 'calendar', 'invoice', 'check', 'clock', 'list'] as const;
export type DemoIcon = (typeof DEMO_ICONS)[number];
/**
 * How a seam is drawn: `gold`, the repair, or `crack`, a faint hairline in the surface that no
 * gold has filled, which never moves and is the same at every progress.
 */
export const SEAM_STYLES = ['gold', 'crack'] as const;
export type SeamStyle = (typeof SEAM_STYLES)[number];

/** Resource limits for one document. `app.visual_document_problem` repeats them. */
export const VISUAL_LIMITS = {
  /** Serialized size, in characters of JSON. */
  bytes: 131_072,
  fragments: 24,
  materials: 12,
  grid: 24,
  outlinePoints: 240,
  edgeRuns: 12,
  seams: 160,
  seamPoints: 240,
  shimmer: 6,
  demoItems: 6,
  /** The widest a composition may grow, in CSS pixels. */
  maxWidth: { min: 960, max: 1920 },
  /** The shortest a grid row may be, in rem. */
  rowMin: 16,
  /** A starting offset, in `cqi`, and turn, in degrees. */
  offset: 60,
  turn: 45,
} as const;

const ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
const HEX_PATTERN = /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/;

const id = z.string().regex(ID_PATTERN, 'Use lowercase letters, numbers and hyphens, starting with a letter.');
const hex = z.string().regex(HEX_PATTERN, 'A colour is a hex value such as #d6ac43.');
const share = z.number().finite().min(0).max(1);
const coordinate = z.number().finite();
const point = z.tuple([coordinate, coordinate]);
const area = z.tuple([z.number().int().min(0), z.number().int().min(0), z.number().int().min(1), z.number().int().min(1)]);
const text = (min: number, max: number) => z.string().trim().min(min).max(max);

/** One colour set for a surface material. `sheen` is the reflection's colour, usually translucent. */
const PaintSchema = z.object({
  top: hex, bottom: hex, sheen: hex, ink: hex, muted: hex,
  /** How strongly the surface takes the page light. */
  reflectivity: share,
}).strict();
export type Paint = z.infer<typeof PaintSchema>;

/** A reusable material. `ground` is the page itself: no surface, no outer edge, the page's own text colours. */
const MaterialSchema = z.discriminatedUnion('ground', [
  z.object({ id, label: text(1, 40), ground: z.literal(true) }).strict(),
  z.object({ id, label: text(1, 40), ground: z.literal(false), light: PaintSchema, dark: PaintSchema }).strict(),
]);
export type VisualMaterial = z.infer<typeof MaterialSchema>;

/** Content bound to a fragment, through one of the registered components. */
const ContentSchema = z.discriminatedUnion('component', [
  z.object({
    component: z.literal('intro'),
    /** A short name above the heading, such as a product's name. Empty for none. */
    label: z.string().trim().max(40),
    heading: text(1, 160),
    /** 1: the page's main heading. A document has at most one. */
    level: z.union([z.literal(1), z.literal(2)]),
    body: z.string().trim().max(600),
    actions: z.array(PublicLinkSchema).max(2),
    /**
     * Where the hosting page has actions of its own (a product page's, which its catalogue decides),
     * they are drawn here first and the authored actions become plain links after them. A document
     * never writes those actions; on a page without any, this changes nothing.
     */
    pageActions: z.boolean().optional(),
  }).strict(),
  z.object({ component: z.literal('link'), title: text(1, 120), body: z.string().trim().max(300), href: InternalHrefSchema }).strict(),
  z.object({ component: z.literal('text'), title: text(1, 120), body: z.string().trim().max(400) }).strict(),
  /**
   * A demonstration of a product: a short title and up to six items, each a line of words with an
   * optional symbol and a quieter detail. `marked` picks out the item the composition follows from
   * piece to piece (one customer, say). It is an illustration made of text, never a picture of a screen.
   */
  z.object({
    component: z.literal('demo'),
    view: z.enum(DEMO_VIEWS),
    title: text(1, 60),
    items: z.array(z.object({
      icon: z.enum(DEMO_ICONS).optional(),
      text: text(1, 60),
      meta: z.string().trim().max(40),
      marked: z.boolean().optional(),
    }).strict()).min(1).max(VISUAL_LIMITS.demoItems),
  }).strict(),
]);
export type VisualContent = z.infer<typeof ContentSchema>;
/** The registered content components, for other documents that place the same content (`connected-sections.ts`). */
export const VisualContentSchema = ContentSchema;

/** Where content stands in its piece. Absent: in the middle, as every piece's did before this could be chosen. */
export const PLACES_ACROSS = ['start', 'center', 'end', 'fill'] as const;
export const PLACES_DOWN = ['start', 'center', 'end'] as const;
const PlaceSchema = z.object({ x: z.enum(PLACES_ACROSS), y: z.enum(PLACES_DOWN) }).strict();
export type VisualPlace = z.infer<typeof PlaceSchema>;

/** What is missing while a piece is away: words in the hollow it leaves, gone once it sets off. */
const GapSchema = z.object({ title: text(1, 60), body: z.string().trim().max(120) }).strict();

const FragmentSchema = z.object({
  id,
  label: text(1, 60),
  material: id,
  content: ContentSchema.nullable(),
  place: PlaceSchema.optional(),
  gap: GapSchema.optional(),
}).strict();
export type VisualFragment = z.infer<typeof FragmentSchema>;

const WindowSchema = z.object({ start: z.number().finite().min(-1).max(1), end: share }).strict();

const SeamSchema = z.object({
  /** The two fragments this seam lies between. */
  between: z.tuple([id, id]),
  points: z.array(point).min(2).max(VISUAL_LIMITS.seamPoints),
  /** When the gold fills it, on the progress scale. `{ start: -1, end: 0 }`: always gold. */
  fill: WindowSchema,
  /** Absent: gold. `crack`: a faint hairline, always shown, that motion never fills. */
  style: z.literal('crack').optional(),
}).strict();
export type VisualSeam = z.infer<typeof SeamSchema>;

const LayoutSchema = z.object({
  columns: z.number().int().min(1).max(VISUAL_LIMITS.grid),
  rows: z.number().int().min(1).max(VISUAL_LIMITS.grid),
  /** How far joints wander from the grid lines, and the seed that fixes where. The authoring tool's input. */
  roughness: z.object({ x: z.number().finite().min(0).max(0.3), y: z.number().finite().min(0).max(0.3), seed: text(1, 40) }).strict(),
  /** Column, row (from 0), column span, row span. Together the areas tile the grid exactly. */
  areas: z.record(id, area),
  /** Each fragment's clockwise outline, in grid units. */
  outlines: z.record(id, z.array(point).min(3).max(VISUAL_LIMITS.outlinePoints)),
  /** Each fragment's runs along the composition's outer boundary. */
  edges: z.record(id, z.array(z.array(point).min(2).max(VISUAL_LIMITS.outlinePoints)).max(VISUAL_LIMITS.edgeRuns)),
  seams: z.array(SeamSchema).max(VISUAL_LIMITS.seams),
  /** Indexes of the seams that catch a travelling glint once the composition settles. */
  shimmer: z.array(z.number().int().min(0)).max(VISUAL_LIMITS.shimmer),
}).strict();
export type VisualLayout = z.infer<typeof LayoutSchema>;

const OffsetSchema = z.object({
  dx: z.number().finite().min(-VISUAL_LIMITS.offset).max(VISUAL_LIMITS.offset),
  dy: z.number().finite().min(-VISUAL_LIMITS.offset).max(VISUAL_LIMITS.offset),
  rot: z.number().finite().min(-VISUAL_LIMITS.turn).max(VISUAL_LIMITS.turn),
}).strict();
export type VisualOffset = z.infer<typeof OffsetSchema>;

/** One moving fragment: where it starts at each width (the first keyframe), home (the last), and when it travels. */
const TrackSchema = z.object({
  fragment: id,
  start: share,
  end: share,
  from: z.object({ compact: OffsetSchema, medium: OffsetSchema, wide: OffsetSchema }).strict(),
}).strict();
export type VisualTrack = z.infer<typeof TrackSchema>;

const GoldSchema = z.object({
  light: z.object({ shadow: hex, metal: hex, reflection: hex, groove: hex }).strict(),
  dark: z.object({ shadow: hex, metal: hex, reflection: hex, groove: hex }).strict(),
  /** Seam width, in screen pixels. */
  width: z.number().finite().min(1).max(6),
  glow: share,
  /** A travelling glint along the shimmer seams once settled. */
  shimmer: z.boolean(),
}).strict();

const MotionSchema = z.object({
  /** The named behaviour the tracks were made from. Studio rebuilds the tracks from it. */
  behavior: z.object({
    mode: z.enum(COMPOSITION_MODES),
    /** Fixes the small variations in direction, reach and turn, so the same behaviour always moves the same way. */
    seed: text(1, 40),
    missing: id.nullable(),
    /** Connect: the piece the gold runs out from. Absent or null in the other behaviours. */
    origin: id.nullable().optional(),
    order: z.enum(ASSEMBLY_ORDERS),
    distance: share,
    rotation: share,
    stagger: share,
    seamFill: z.number().finite().min(0.05).max(0.5),
    /** Assembly: `side`, pieces slide in together from the nearer side of the page. Absent: from around where they belong. */
    from: z.enum(['side', 'below']).optional(),
  }).strict(),
  easing: z.enum(COMPOSITION_EASINGS),
  /** How much a piece grows while it moves, as if lifted. */
  lift: share,
  scroll: z.object({
    anchor: z.enum(SCROLL_ANCHORS),
    /** Viewport: lines as a share of the window height (1 is its bottom). Page top: windows scrolled. */
    start: z.number().finite().min(0).max(2),
    end: z.number().finite().min(0).max(2),
    /** How softly progress follows the scroll position: 0 exactly, 1 about a quarter second behind. */
    smoothing: share,
    /** Window heights of scrolling the page stops for while the pieces land, on a page that stops. Absent: as many as they need. */
    hold: z.number().finite().min(0).max(4).optional(),
  }).strict(),
  /** The fragment whose recessed socket shows while it is away, if any. */
  socket: id.nullable(),
  tracks: z.array(TrackSchema).max(VISUAL_LIMITS.fragments),
}).strict();

export const VisualDocumentShapeSchema = z.object({
  format: z.literal(VISUAL_DOCUMENT_FORMAT),
  version: z.literal(VISUAL_DOCUMENT_VERSION),
  name: text(1, 80),
  canvas: z.object({
    maxWidth: z.number().int().min(VISUAL_LIMITS.maxWidth.min).max(VISUAL_LIMITS.maxWidth.max),
    rowMin: z.number().finite().min(0).max(VISUAL_LIMITS.rowMin),
    compact: z.enum(COMPACT_MOTION),
  }).strict(),
  materials: z.array(MaterialSchema).min(1).max(VISUAL_LIMITS.materials),
  fragments: z.array(FragmentSchema).min(2).max(VISUAL_LIMITS.fragments),
  layouts: z.object({ compact: LayoutSchema, medium: LayoutSchema, wide: LayoutSchema }).strict(),
  gold: GoldSchema,
  lighting: z.object({ intensity: share, angle: z.number().finite().min(-45).max(45), follow: z.boolean() }).strict(),
  motion: MotionSchema,
}).strict();

export type VisualDocument = z.infer<typeof VisualDocumentShapeSchema>;

/**
 * Why a well-formed document cannot be drawn, in words a person can act on; null when it can.
 * Every reference must resolve and every width must tile its grid exactly.
 */
export function visualDocumentProblem(document: VisualDocument): string | null {
  if (JSON.stringify(document).length > VISUAL_LIMITS.bytes) return 'This composition is too large to save.';
  const materials = new Map(document.materials.map((material) => [material.id, material]));
  if (materials.size !== document.materials.length) return 'Two materials share an id.';
  const fragments = document.fragments.map((fragment) => fragment.id);
  const fragmentSet = new Set(fragments);
  if (fragmentSet.size !== fragments.length) return 'Two pieces share an id.';
  for (const fragment of document.fragments) {
    if (!materials.has(fragment.material)) return `“${fragment.label}” uses a material that does not exist.`;
  }
  if (document.fragments.filter((fragment) => fragment.content?.component === 'intro' && fragment.content.level === 1).length > 1) {
    return 'A composition has at most one main heading.';
  }
  const sameSet = (keys: string[]) => keys.length === fragmentSet.size && keys.every((key) => fragmentSet.has(key));

  for (const breakpoint of VISUAL_BREAKPOINTS) {
    const layout = document.layouts[breakpoint];
    const name = breakpoint === 'compact' ? 'narrow' : breakpoint;
    if (!sameSet(Object.keys(layout.areas))) return `The ${name} layout must place every piece once.`;
    const covered = new Set<string>();
    for (const [column, row, columns, rows] of Object.values(layout.areas)) {
      if (column + columns > layout.columns || row + rows > layout.rows) return `A piece reaches outside the ${name} grid.`;
      for (let x = column; x < column + columns; x += 1) {
        for (let y = row; y < row + rows; y += 1) {
          const cell = `${x},${y}`;
          if (covered.has(cell)) return `Two pieces overlap in the ${name} layout.`;
          covered.add(cell);
        }
      }
    }
    if (covered.size !== layout.columns * layout.rows) return `The ${name} layout leaves part of the grid empty.`;
    if (!sameSet(Object.keys(layout.outlines))) return `The ${name} layout needs an outline for every piece.`;
    if (Object.keys(layout.edges).some((key) => !fragmentSet.has(key))) return `The ${name} layout has an edge for a piece that does not exist.`;
    const inside = ([x, y]: readonly [number, number]) => x >= 0 && y >= 0 && x <= layout.columns && y <= layout.rows;
    const points = [
      ...Object.values(layout.outlines).flat(),
      ...Object.values(layout.edges).flat(2),
      ...layout.seams.flatMap((seam) => seam.points),
    ];
    if (!points.every(inside)) return `A point lies outside the ${name} grid.`;
    for (const seam of layout.seams) {
      const [a, b] = seam.between;
      if (a === b || !fragmentSet.has(a) || !fragmentSet.has(b)) return `A seam in the ${name} layout must lie between two different pieces.`;
      if (seam.fill.end <= seam.fill.start) return 'A seam’s gold must finish after it starts.';
    }
    if (layout.shimmer.some((index) => index >= layout.seams.length)) return `A glint in the ${name} layout names a seam that does not exist.`;
    if (layout.shimmer.some((index) => layout.seams[index]?.style === 'crack')) return `A glint in the ${name} layout runs along a crack; only gold seams catch the light.`;
  }

  const { motion } = document;
  const tracked = new Set<string>();
  for (const track of motion.tracks) {
    if (!fragmentSet.has(track.fragment)) return 'An animation names a piece that does not exist.';
    if (tracked.has(track.fragment)) return 'A piece has two animations.';
    if (track.end <= track.start) return 'A piece must arrive after it sets off.';
    tracked.add(track.fragment);
  }
  if (motion.socket !== null && !tracked.has(motion.socket)) return 'Only a moving piece can leave a socket.';
  if (motion.behavior.missing !== null && !fragmentSet.has(motion.behavior.missing)) return 'The missing piece does not exist.';
  if (motion.behavior.mode === 'repair' && motion.behavior.missing === null) return 'Choose the missing piece to repair.';
  if (motion.behavior.origin != null && !fragmentSet.has(motion.behavior.origin)) return 'The piece the gold runs out from does not exist.';
  if (motion.behavior.mode === 'connect' && motion.behavior.origin == null) return 'Choose the piece the gold runs out from.';
  if (motion.behavior.mode === 'connect' && motion.tracks.length) return 'In a connection nothing moves; it has no animated pieces.';
  const forwards = motion.scroll.anchor === 'page-top' ? motion.scroll.end > motion.scroll.start : motion.scroll.end < motion.scroll.start;
  if (!forwards) return motion.scroll.anchor === 'page-top' ? 'The composition must be whole after it starts.' : 'The line where it is whole must sit above the line where it starts.';
  if (Math.abs(motion.scroll.end - motion.scroll.start) < 0.1) return 'Leave at least a tenth of a window between start and whole.';
  return null;
}

export const VisualDocumentSchema = VisualDocumentShapeSchema.superRefine((document, context) => {
  const problem = visualDocumentProblem(document);
  if (problem) context.addIssue({ code: 'custom', message: problem });
});

/** A document at a trust boundary (an import, a stored value): valid, or null. Never partly applied. */
export function readVisualDocument(value: unknown): VisualDocument | null {
  const parsed = VisualDocumentSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Imported files are read only up to this many characters. */
export const VISUAL_IMPORT_LIMIT = VISUAL_LIMITS.bytes * 2;

/** An imported file's text, as a document or the reason it is refused. */
export function importVisualDocument(source: string): { document: VisualDocument } | { error: string } {
  if (source.length > VISUAL_IMPORT_LIMIT) return { error: 'This file is too large to be a composition.' };
  let value: unknown;
  try { value = JSON.parse(source); } catch { return { error: 'This file is not a composition: it is not valid JSON.' }; }
  if (typeof value !== 'object' || value === null || (value as { format?: unknown }).format !== VISUAL_DOCUMENT_FORMAT) {
    return { error: 'This file is not a GildOps composition.' };
  }
  if ((value as { version?: unknown }).version !== VISUAL_DOCUMENT_VERSION) return { error: 'This composition was made for a different version and cannot be opened.' };
  const parsed = VisualDocumentSchema.safeParse(value);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'This composition cannot be opened.' };
  return { document: parsed.data };
}

/** The file a document is exported as: the document alone, with no business, template or revision identity. */
export function exportVisualDocument(document: VisualDocument): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}

// ---------------------------------------------------------------------------------------------
// Templates and instances
// ---------------------------------------------------------------------------------------------

/**
 * The parts of a document an instance can override, each as a whole. `content` is the words and
 * links bound to fragments, matched by fragment id; `fragments` is the rest of each fragment (its
 * id, order, label and material).
 */
export const OVERRIDE_UNITS = ['name', 'canvas', 'materials', 'fragments', 'content', 'layouts', 'gold', 'lighting', 'motion'] as const;
export type OverrideUnit = (typeof OVERRIDE_UNITS)[number];

/** The pinned template version an instance was made from. */
export const TemplateSourceSchema = z.object({ templateId: z.string().uuid(), version: z.number().int().min(1) }).strict();
export type TemplateSource = z.infer<typeof TemplateSourceSchema>;

/** Whether a document holds its page's main heading: such a composition opens the page. */
export function opensPage(document: VisualDocument): boolean {
  return document.fragments.some((fragment) => fragment.content?.component === 'intro' && fragment.content.level === 1);
}

/** Which units of `document` differ from `base`. */
export function changedUnits(base: VisualDocument, document: VisualDocument): OverrideUnit[] {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const structure = (doc: VisualDocument) => doc.fragments.map((fragment) => ({ ...fragment, content: undefined }));
  const contents = (doc: VisualDocument) => Object.fromEntries(doc.fragments.map((fragment) => [fragment.id, fragment.content]));
  return OVERRIDE_UNITS.filter((unit) => {
    switch (unit) {
      case 'fragments': return !same(structure(base), structure(document));
      case 'content': return !same(contents(base), contents(document));
      default: return !same(base[unit], document[unit]);
    }
  });
}

/**
 * A template version with an instance's overrides laid over it: each overridden unit is taken from
 * the instance, everything else from the template. `base` is the version the instance was made
 * from: with it, words are taken from the instance only for the pieces whose words were changed
 * there, so the new version's other words come through. The result is checked; a version that no
 * longer fits the instance's own changes (it removes a piece whose words were changed here, say)
 * is reported, never half-applied, so nothing authored is lost without being asked.
 */
export function applyOverrides(template: VisualDocument, instance: VisualDocument, overrides: readonly OverrideUnit[], base?: VisualDocument): { document: VisualDocument } | { error: string } {
  const next: VisualDocument = structuredClone(template);
  const kept = new Set(template.fragments.map((fragment) => fragment.id));
  const before = base ? new Map(base.fragments.map((fragment) => [fragment.id, JSON.stringify(fragment.content)])) : null;
  // The pieces whose words this instance wrote: all of them when the base is not known.
  const written = instance.fragments.filter((fragment) => fragment.content && (!before || before.get(fragment.id) !== JSON.stringify(fragment.content)));
  if (overrides.includes('content')) {
    const lost = written.filter((fragment) => !kept.has(fragment.id) && !(overrides.includes('fragments')));
    if (lost.length) {
      return { error: `This template version removes ${lost.map((fragment) => `“${fragment.label}”`).join(', ')}, whose words were changed here. Detach to keep them.` };
    }
  }
  // In a fixed order, so `fragments` never undoes `content`, whatever order they were recorded in.
  for (const unit of OVERRIDE_UNITS.filter((entry) => overrides.includes(entry))) {
    if (unit === 'content') {
      const contents = new Map(written.map((fragment) => [fragment.id, fragment.content]));
      next.fragments = next.fragments.map((fragment) => (contents.has(fragment.id) ? { ...fragment, content: structuredClone(contents.get(fragment.id)!) } : fragment));
    } else if (unit === 'fragments') {
      const contents = new Map(next.fragments.map((fragment) => [fragment.id, fragment.content]));
      next.fragments = instance.fragments.map((fragment) => ({ ...structuredClone(fragment), content: contents.has(fragment.id) ? contents.get(fragment.id)! : structuredClone(fragment.content) }));
    } else {
      (next as unknown as Record<Exclude<OverrideUnit, 'content' | 'fragments'>, unknown>)[unit] = structuredClone(instance[unit]);
    }
  }
  const parsed = VisualDocumentSchema.safeParse(next);
  if (!parsed.success) return { error: `This template version no longer fits this composition’s own changes: ${parsed.error.issues[0]?.message ?? 'they conflict'}` };
  return { document: parsed.data };
}

/** The section a website page holds a composition in. `source` and `overrides` record where it came from; `document` is what is drawn. */
export const CompositionSectionFields = {
  document: VisualDocumentSchema,
  source: TemplateSourceSchema.nullable(),
  overrides: z.array(z.enum(OVERRIDE_UNITS)).max(OVERRIDE_UNITS.length),
};
