import { describe, expect, it } from 'vitest';
import { BREAKPOINTS, type Composition } from '@/features/visual-composition/composition';
import { away, pieceAt, planMotion, seamAt, SETTLED, type MotionPlan } from '@/features/visual-composition/motion';
import { flowOffset, flowPosition, scrollProgress } from '@/features/visual-composition/motion-controller';
import { documentMotion } from '@/features/visual-composition/document';
import { documentFromComposition, rebuildMotion } from '@/features/visual-composition/authoring';
import { HERO } from '@/features/marketing-site/compositions';
import { COMPOSITION_EASINGS, type VisualDocument } from '@/lib/domain/public-site/visual-document';
import { STARTING_DOCUMENTS, startingDocument } from '@/lib/domain/public-site/visual-documents';

const STEPS = Array.from({ length: 41 }, (_, index) => index / 40);

/**
 * The repair drawing the development lab first drew in code, kept here as the conversion's input:
 * the stored document must be exactly what the authoring tools make from it.
 */
const PRODUCT_REPAIR: Composition = {
  name: 'product-repair',
  shimmer: 2,
  layouts: {
    wide: { columns: 12, rows: 4, irregularity: { x: 0.24, y: 0.17, seed: 'repair-wide' }, areas: { copy: [0, 0, 6, 4], p1: [6, 0, 2, 2], p2: [8, 0, 4, 1], piece: [8, 1, 2, 2], p3: [10, 1, 2, 2], p4: [6, 2, 2, 2], p5: [8, 3, 4, 1] } },
    medium: { columns: 6, rows: 3, irregularity: { x: 0.18, y: 0.14, seed: 'repair-medium' }, areas: { copy: [0, 0, 4, 2], p1: [4, 0, 2, 1], p2: [4, 1, 1, 1], piece: [5, 1, 1, 2], p3: [4, 2, 1, 1], p4: [0, 2, 2, 1], p5: [2, 2, 2, 1] } },
    compact: { columns: 3, rows: 6, irregularity: { x: 0.16, y: 0.12, seed: 'repair-compact' }, areas: { copy: [0, 0, 3, 3], p1: [0, 3, 1, 1], p2: [1, 3, 2, 1], piece: [1, 4, 1, 1], p3: [2, 4, 1, 2], p4: [0, 4, 1, 2], p5: [1, 5, 1, 1] } },
  },
};

const regenerate = (composition: Composition, stored: VisualDocument) => documentFromComposition(composition, {
  name: stored.name, materials: stored.materials, fragments: stored.fragments, canvas: stored.canvas,
  gold: stored.gold, lighting: stored.lighting,
  motion: { behavior: stored.motion.behavior, easing: stored.motion.easing, lift: stored.motion.lift, scroll: stored.motion.scroll },
});

describe('the starting documents are the code compositions, converted', () => {
  it('the homepage opening is exactly what the authoring tools make from the code hero', () => {
    expect(regenerate(HERO, STARTING_DOCUMENTS.assembly)).toEqual(STARTING_DOCUMENTS.assembly);
  });

  it('the Dialer opening is exactly what they make from the code repair drawing', () => {
    expect(regenerate(PRODUCT_REPAIR, STARTING_DOCUMENTS.repair)).toEqual(STARTING_DOCUMENTS.repair);
  });

  it('every seam records the two different pieces it lies between', () => {
    for (const document of Object.values(STARTING_DOCUMENTS)) {
      const ids = document.fragments.map((fragment) => fragment.id);
      for (const breakpoint of BREAKPOINTS) {
        for (const { between: [a, b] } of document.layouts[breakpoint].seams) {
          expect(a < b).toBe(true);
          expect(ids).toContain(a);
          expect(ids).toContain(b);
        }
      }
    }
  });
});

describe('assembly', () => {
  const motion = documentMotion(STARTING_DOCUMENTS.assembly);

  it('moves every piece except the ground the words sit on', () => {
    expect(Object.keys(motion.fragments).sort()).toEqual(['accent', 'base', 'first', 'second', 'third']);
    expect(motion.socket).toBeNull();
  });

  it('starts with every piece away and no gold, and ends whole: no offset, every seam full', () => {
    for (const breakpoint of BREAKPOINTS) {
      for (const id of Object.keys(motion.fragments)) {
        const start = pieceAt(motion, id, breakpoint, 0);
        expect(Math.hypot(start.dx, start.dy)).toBeGreaterThan(1);
        expect(pieceAt(motion, id, breakpoint, 1)).toEqual({ dx: 0, dy: 0, rot: 0, scale: 1 });
      }
      motion.seams[breakpoint].forEach((_, seam) => {
        expect(seamAt(motion, breakpoint, seam, 0)).toBe(0);
        expect(seamAt(motion, breakpoint, seam, 1)).toBe(1);
      });
    }
  });

  it('is a pure function of progress: pieces only close in and seams only fill as it rises', () => {
    for (const breakpoint of BREAKPOINTS) {
      for (const id of Object.keys(motion.fragments)) {
        const distances = STEPS.map((step) => { const at = pieceAt(motion, id, breakpoint, step); return Math.hypot(at.dx, at.dy); });
        distances.slice(1).forEach((distance, index) => expect(distance).toBeLessThanOrEqual(distances[index]! + 1e-9));
      }
      motion.seams[breakpoint].forEach((_, seam) => {
        const fills = STEPS.map((step) => seamAt(motion, breakpoint, seam, step));
        fills.slice(1).forEach((value, index) => expect(value).toBeGreaterThanOrEqual(fills[index]! - 1e-9));
      });
    }
  });

  it('fills a seam only once both pieces beside it have nearly arrived', () => {
    for (const breakpoint of BREAKPOINTS) {
      STARTING_DOCUMENTS.assembly.layouts[breakpoint].seams.forEach(({ between, fill }) => {
        for (const id of between) {
          const piece = motion.fragments[id];
          if (piece) expect(fill.start).toBeGreaterThanOrEqual(piece.end - 0.05);
        }
      });
    }
  });

  it('holds narrow screens still or shortens the journey, as set', () => {
    const withCompact = (compact: VisualDocument['canvas']['compact']) => {
      const document = startingDocument('assembly');
      document.canvas.compact = compact;
      return documentMotion(rebuildMotion(document));
    };
    const [still, reduced, full] = [withCompact('still'), withCompact('reduced'), withCompact('full')];
    for (const id of Object.keys(motion.fragments)) {
      expect(pieceAt(still, id, 'compact', 0)).toEqual({ dx: 0, dy: 0, rot: 0, scale: 1 });
      const short = pieceAt(reduced, id, 'compact', 0);
      const long = pieceAt(full, id, 'compact', 0);
      expect(Math.hypot(short.dx, short.dy)).toBeLessThan(Math.hypot(long.dx, long.dy));
    }
  });

  it('sends pieces further with more separation and turns them more with more rotation', () => {
    const withSeparation = (distance: number, rotation: number) => {
      const document = startingDocument('assembly');
      Object.assign(document.motion.behavior, { distance, rotation });
      return documentMotion(rebuildMotion(document));
    };
    const [near, far] = [withSeparation(0.2, 0.1), withSeparation(1, 1)];
    for (const id of Object.keys(motion.fragments)) {
      const a = pieceAt(near, id, 'wide', 0);
      const b = pieceAt(far, id, 'wide', 0);
      expect(Math.hypot(b.dx, b.dy)).toBeGreaterThan(Math.hypot(a.dx, a.dy));
      expect(Math.abs(b.rot)).toBeGreaterThanOrEqual(Math.abs(a.rot));
    }
  });

  it('rebuilding from the same behaviour writes the same tracks', () => {
    expect(rebuildMotion(startingDocument('assembly'))).toEqual(STARTING_DOCUMENTS.assembly);
  });
});

describe('repair', () => {
  const motion: MotionPlan = documentMotion(STARTING_DOCUMENTS.repair);

  it('moves only the missing piece and shows its socket', () => {
    expect(Object.keys(motion.fragments)).toEqual(['piece']);
    expect(motion.socket).toBe('piece');
  });

  it('leaves seams the piece does not touch mended from the start, and fills the rest as it arrives', () => {
    for (const breakpoint of BREAKPOINTS) {
      const seams = STARTING_DOCUMENTS.repair.layouts[breakpoint].seams;
      seams.forEach(({ between }, seam) => {
        if (between.includes('piece')) {
          expect(motion.seams[breakpoint][seam]).not.toEqual(SETTLED);
          expect(seamAt(motion, breakpoint, seam, 0)).toBe(0);
        } else {
          expect(motion.seams[breakpoint][seam]).toEqual(SETTLED);
          expect(seamAt(motion, breakpoint, seam, 0)).toBe(1);
        }
        expect(seamAt(motion, breakpoint, seam, 1)).toBe(1);
      });
      expect(seams.some(({ between }) => between.includes('piece'))).toBe(true);
      expect(pieceAt(motion, 'piece', breakpoint, 1)).toEqual({ dx: 0, dy: 0, rot: 0, scale: 1 });
    }
  });

  it('refuses a piece the drawing does not have', () => {
    const document = STARTING_DOCUMENTS.repair;
    const layouts = Object.fromEntries(BREAKPOINTS.map((breakpoint) => [breakpoint, { ...document.layouts[breakpoint], seamPairs: document.layouts[breakpoint].seams.map((seam) => seam.between) }]));
    expect(() => planMotion({ seed: 'x', layouts: layouts as never }, { ...document.motion.behavior, missing: 'elsewhere', easing: 'settle', compact: 'full' }, ['piece'])).toThrow(/no piece/);
  });
});

describe('easing', () => {
  it.each([...COMPOSITION_EASINGS])('%s runs from all the way out to home, never overshooting', (easing) => {
    expect(away(easing, 0)).toBe(1);
    expect(away(easing, 1)).toBe(0);
    for (const step of STEPS) {
      expect(away(easing, step)).toBeGreaterThanOrEqual(0);
      expect(away(easing, step)).toBeLessThanOrEqual(1);
    }
  });
});

describe('scroll position', () => {
  const viewport = 1000;

  it('measured against the window: apart below the start line, whole above the end line, linear between', () => {
    expect(scrollProgress('viewport', 0.9, 0.3, { scrollY: 0, viewport, top: 950 })).toBe(0);
    expect(scrollProgress('viewport', 0.9, 0.3, { scrollY: 0, viewport, top: 600 })).toBeCloseTo(0.5);
    expect(scrollProgress('viewport', 0.9, 0.3, { scrollY: 0, viewport, top: 100 })).toBe(1);
  });

  it('measured from the top of the page, in windows scrolled', () => {
    expect(scrollProgress('page-top', 0, 1, { scrollY: 0, viewport, top: 0 })).toBe(0);
    expect(scrollProgress('page-top', 0, 1, { scrollY: 250, viewport, top: 0 })).toBeCloseTo(0.25);
    expect(scrollProgress('page-top', 0, 1, { scrollY: 3000, viewport, top: 0 })).toBe(1);
  });

  it('returns the same value for the same position whichever way the reader came', () => {
    const at = { scrollY: 0, viewport, top: 480 };
    const down = scrollProgress('viewport', 0.9, 0.3, at);
    scrollProgress('viewport', 0.9, 0.3, { ...at, top: 120 });
    expect(scrollProgress('viewport', 0.9, 0.3, at)).toBe(down);
  });
});

describe('a page whose sections share the window', () => {
  const HANDOVER = 800;

  it('reads a tall section to its end before the next takes over', () => {
    const overflows = [0, 500, 0];
    expect(flowPosition(overflows, HANDOVER, -50)).toEqual({ index: 0, read: 0, next: 0 });
    expect(flowPosition(overflows, HANDOVER, 400)).toEqual({ index: 0, read: 0, next: 0.5 });
    expect(flowPosition(overflows, HANDOVER, 800)).toEqual({ index: 1, read: 0, next: 0 });
    expect(flowPosition(overflows, HANDOVER, 1050)).toEqual({ index: 1, read: 250, next: 0 });
    expect(flowPosition(overflows, HANDOVER, 1300)).toEqual({ index: 1, read: 500, next: 0 });
    expect(flowPosition(overflows, HANDOVER, 1700)).toEqual({ index: 1, read: 500, next: 0.5 });
    expect(flowPosition(overflows, HANDOVER, 99_999)).toEqual({ index: 2, read: 0, next: 0 });
  });

  it('reads the last section to its end too', () => {
    expect(flowPosition([0, 300], HANDOVER, 1000)).toEqual({ index: 1, read: 200, next: 0 });
    expect(flowPosition([0, 300], HANDOVER, 5000)).toEqual({ index: 1, read: 300, next: 0 });
  });

  it('puts a section at the top of the window at its own offset', () => {
    const overflows = [120, 0, 640, 0];
    overflows.forEach((_, index) => {
      expect(flowPosition(overflows, HANDOVER, flowOffset(overflows, HANDOVER, index))).toEqual({ index, read: 0, next: 0 });
    });
  });
});
