import type { Composition } from '@/features/visual-composition/composition';

/**
 * GildOps' code-owned arrangements: the homepage's opening, until a composition section takes its
 * place, and the closing band every marketing page ends with. Areas are [column, row, columns, rows];
 * every width places the same fragments, arranged for that width rather than scaled.
 *
 * Fragment names are roles, not content: the homepage binds published sections to them.
 */

/** Hero: the opening copy on open ground, beside a cluster of the three product groups. */
export const HERO: Composition = {
  name: 'hero',
  shimmer: 2,
  layouts: {
    wide: {
      columns: 12,
      rows: 4,
      irregularity: { x: 0.14, y: 0.1, seed: 'hero-wide' },
      areas: { copy: [0, 0, 6, 4], first: [6, 0, 3, 2], accent: [9, 0, 3, 1], second: [9, 1, 3, 2], third: [6, 2, 3, 2], base: [9, 3, 3, 1] },
    },
    medium: {
      columns: 6,
      rows: 3,
      irregularity: { x: 0.1, y: 0.09, seed: 'hero-medium' },
      areas: { copy: [0, 0, 5, 2], accent: [5, 0, 1, 1], base: [5, 1, 1, 1], first: [0, 2, 2, 1], second: [2, 2, 2, 1], third: [4, 2, 2, 1] },
    },
    compact: {
      columns: 3,
      rows: 6,
      irregularity: { x: 0.1, y: 0.07, seed: 'hero-compact' },
      areas: { copy: [0, 0, 3, 3], first: [0, 3, 3, 1], second: [0, 4, 2, 1], accent: [2, 4, 1, 1], third: [0, 5, 2, 1], base: [2, 5, 1, 1] },
    },
  },
};

/** Closing: one dominant region, entered by a seam that splits off two quieter pieces. */
export const CLOSING: Composition = {
  name: 'closing',
  shimmer: 2,
  layouts: {
    wide: { columns: 12, rows: 3, irregularity: { x: 0.3, y: 0.12, seed: 'closing-wide' }, areas: { main: [0, 0, 9, 3], upper: [9, 0, 3, 2], lower: [9, 2, 3, 1] } },
    medium: { columns: 8, rows: 3, irregularity: { x: 0.3, y: 0.12, seed: 'closing-medium' }, areas: { main: [0, 0, 6, 3], upper: [6, 0, 2, 2], lower: [6, 2, 2, 1] } },
    compact: { columns: 4, rows: 6, irregularity: { x: 0.25, y: 0.1, seed: 'closing-compact' }, areas: { main: [0, 0, 4, 5], upper: [0, 5, 3, 1], lower: [3, 5, 1, 1] } },
  },
};
