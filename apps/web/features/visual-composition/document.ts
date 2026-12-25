import type { CSSProperties } from 'react';
import type { Paint, VisualDocument } from '@/lib/domain/public-site/visual-document';
import { BREAKPOINTS, type Breakpoint, type Composition } from './composition';
import type { FragmentGeometry, FragmentLayout } from './geometry';
import { pivot, type MotionPlan } from './motion';

/**
 * How the renderer reads a visual document: its stored geometry as a composition (nothing is
 * derived), its tracks as a motion plan, and its materials and gold as custom properties. Pure and
 * memoized per document object, so a document draws identically on the server, in every browser and
 * in Studio.
 */

const compositions = new WeakMap<VisualDocument, Composition>();
const plans = new WeakMap<VisualDocument, MotionPlan>();

export function documentComposition(document: VisualDocument): Composition {
  const cached = compositions.get(document);
  if (cached) return cached;
  const layouts = {} as Record<Breakpoint, FragmentLayout>;
  const drawn = {} as NonNullable<Composition['drawn']>;
  for (const breakpoint of BREAKPOINTS) {
    const layout = document.layouts[breakpoint];
    // Everything keyed by piece is read in layer order, never in the stored key order: PostgreSQL's
    // jsonb sorts object keys, so a document read back from the database must draw the same.
    const ids = document.fragments.map((fragment) => fragment.id);
    const areas = Object.fromEntries(ids.map((id) => [id, layout.areas[id]!]));
    layouts[breakpoint] = { columns: layout.columns, rows: layout.rows, areas, irregularity: layout.roughness };
    const geometry: FragmentGeometry = {
      columns: layout.columns,
      rows: layout.rows,
      outlines: Object.fromEntries(ids.map((id) => [id, layout.outlines[id]!])),
      seams: layout.seams.map((seam) => seam.points),
      seamPairs: layout.seams.map((seam) => seam.between),
      edges: Object.fromEntries(ids.filter((id) => layout.edges[id]).map((id) => [id, layout.edges[id]!])),
    };
    const cracks = layout.seams.flatMap((seam, index) => (seam.style === 'crack' ? [index] : []));
    drawn[breakpoint] = { geometry, shimmer: layout.shimmer, cracks };
  }
  // The behaviour's seed names the arrangement, as a code composition's name does.
  const composition: Composition = { name: document.motion.behavior.seed, layouts, drawn };
  compositions.set(document, composition);
  return composition;
}

export function documentMotion(document: VisualDocument): MotionPlan {
  const cached = plans.get(document);
  if (cached) return cached;
  const plan: MotionPlan = {
    mode: document.motion.behavior.mode,
    easing: document.motion.easing,
    fragments: Object.fromEntries(document.motion.tracks.map((track) => [track.fragment, {
      start: track.start,
      end: track.end,
      offsets: Object.fromEntries(BREAKPOINTS.map((breakpoint) => [
        breakpoint, { ...track.from[breakpoint], ...pivot(document.layouts[breakpoint], track.fragment) },
      ])) as MotionPlan['fragments'][string]['offsets'],
    }])),
    seams: Object.fromEntries(BREAKPOINTS.map((breakpoint) => [breakpoint, document.layouts[breakpoint].seams.map((seam) => seam.fill)])) as MotionPlan['seams'],
    socket: document.motion.socket,
  };
  plans.set(document, plan);
  return plan;
}

const paintVars = (paint: Paint, prefix: string) => ({
  [`--${prefix}top`]: paint.top,
  [`--${prefix}bottom`]: paint.bottom,
  [`--${prefix}sheen`]: paint.sheen,
  [`--${prefix}ink`]: paint.ink,
  [`--${prefix}muted`]: paint.muted,
  [`--${prefix}reflectivity`]: String(paint.reflectivity),
});

/** Each fragment's material name for the mechanism (`ground` or `painted`) and its colours. */
export function documentMaterials(document: VisualDocument): { materials: Record<string, string>; paints: Record<string, CSSProperties> } {
  const byId = new Map(document.materials.map((material) => [material.id, material]));
  const materials: Record<string, string> = {};
  const paints: Record<string, CSSProperties> = {};
  for (const fragment of document.fragments) {
    const material = byId.get(fragment.material)!;
    if (material.ground) {
      materials[fragment.id] = 'ground';
    } else {
      materials[fragment.id] = 'painted';
      paints[fragment.id] = { ...paintVars(material.light, 'paint-'), ...paintVars(material.dark, 'paint-dark-') } as CSSProperties;
    }
  }
  return { materials, paints };
}

/** The stage's own custom properties: its width limit, row minimum, gold and light. */
export function documentStageStyle(document: VisualDocument): CSSProperties {
  const { gold, lighting, canvas, motion } = document;
  return {
    '--stage-max': `${canvas.maxWidth}px`,
    '--row-min': `${canvas.rowMin}rem`,
    '--seam-width': `${gold.width}px`,
    '--gold-glow': String(gold.glow),
    '--kg-lift': String(Math.round(motion.lift * 0.06 * 1000) / 1000),
    '--light-scale': String(lighting.intensity),
    '--light-angle': `${lighting.angle}deg`,
    '--gold-shadow': gold.light.shadow,
    '--gold-metal': gold.light.metal,
    '--gold-reflection': gold.light.reflection,
    '--gold-groove': gold.light.groove,
    '--gold-dark-shadow': gold.dark.shadow,
    '--gold-dark-metal': gold.dark.metal,
    '--gold-dark-reflection': gold.dark.reflection,
    '--gold-dark-groove': gold.dark.groove,
  } as CSSProperties;
}
