import { cameraPlan } from '@/features/visual-composition/page-camera';
import { mendedLook } from '@/features/visual-composition/mended-surface';
import { cutPieces, FACE_FLOATS, mend, placeAlong, pointAlong, SEAM_FLOATS, type MendedInput, type Pt } from '@/features/visual-composition/mended-geometry';
import { straight } from '@/features/visual-composition/composition';
import { documentComposition } from '@/features/visual-composition/document';
import { startingDocument } from '@/lib/domain/public-site/visual-documents';
import { describe, expect, it } from 'vitest';
import { deriveGeometry, outlineArea, ownership, clipPath, type FragmentLayout, type Point } from '@/features/visual-composition/geometry';
import { BREAKPOINTS, resolveComposition, type Composition } from '@/features/visual-composition/composition';
import { CLOSING, HERO } from '@/features/marketing-site/compositions';

const COMPOSITIONS: Composition[] = [HERO, CLOSING];
const key = ([x, y]: Point) => `${x},${y}`;

/** Every directed edge of every outline, so shared boundaries can be compared from both sides. */
function directedEdges(outlines: Record<string, Point[]>): Map<string, string[]> {
  const edges = new Map<string, string[]>();
  for (const [id, outline] of Object.entries(outlines)) {
    outline.forEach((point, index) => {
      const next = outline[(index + 1) % outline.length]!;
      const edge = `${key(point)}>${key(next)}`;
      edges.set(edge, [...(edges.get(edge) ?? []), id]);
    });
  }
  return edges;
}

describe('fragment geometry is one assembly, not separate cards', () => {
  for (const composition of COMPOSITIONS) {
    for (const breakpoint of BREAKPOINTS) {
      const { layout, geometry, shimmer } = resolveComposition(composition)[breakpoint];

      it(`${composition.name} at ${breakpoint} width tiles its grid with no gap or overlap`, () => {
        const areas = Object.values(geometry.outlines).map(outlineArea);
        for (const area of areas) expect(area).toBeGreaterThan(0);
        expect(areas.reduce((sum, area) => sum + area, 0)).toBeCloseTo(layout.columns * layout.rows, 6);
      });

      it(`${composition.name} at ${breakpoint} width draws seams only where two fragments meet, each seen from both sides`, () => {
        const edges = directedEdges(geometry.outlines);
        expect(geometry.seams.length).toBeGreaterThan(0);
        for (const seam of geometry.seams) {
          for (let index = 1; index < seam.length; index += 1) {
            const forward = edges.get(`${key(seam[index - 1]!)}>${key(seam[index]!)}`) ?? [];
            const backward = edges.get(`${key(seam[index]!)}>${key(seam[index - 1]!)}`) ?? [];
            expect(forward).toHaveLength(1);
            expect(backward).toHaveLength(1);
            expect(forward[0]).not.toBe(backward[0]);
          }
        }
        // And every edge two fragments share is on a seam: nothing is joined without one.
        const seamEdges = new Set(geometry.seams.flatMap((seam) => seam.slice(1).map((point, index) => [key(seam[index]!), key(point)].sort().join('|'))));
        for (const edge of edges.keys()) {
          const [from, to] = edge.split('>') as [string, string];
          if (edges.has(`${to}>${from}`)) expect(seamEdges.has([from, to].sort().join('|')), edge).toBe(true);
        }
      });

      it(`${composition.name} at ${breakpoint} width keeps every joint near its grid line`, () => {
        const { x, y } = layout.irregularity!;
        for (const outline of Object.values(geometry.outlines)) {
          for (const [px, py] of outline) {
            expect(px).toBeGreaterThanOrEqual(0);
            expect(px).toBeLessThanOrEqual(layout.columns);
            expect(py).toBeGreaterThanOrEqual(0);
            expect(py).toBeLessThanOrEqual(layout.rows);
            const offGridX = Math.abs(px - Math.round(px));
            const offGridY = Math.abs(py - Math.round(py));
            // A kink lies part-way along an edge, so only one of its axes is near a line.
            expect(Math.min(offGridX - x * 2.4, offGridY - y * 2.4)).toBeLessThanOrEqual(1e-9);
          }
        }
        for (const index of shimmer) expect(geometry.seams[index]).toBeDefined();
      });
    }
  }

  it('derives the same geometry every time, on any machine', () => {
    const layout: FragmentLayout = { columns: 3, rows: 2, irregularity: { x: 0.1, y: 0.1, seed: 'same' }, areas: { a: [0, 0, 2, 1], b: [2, 0, 1, 2], c: [0, 1, 2, 1] } };
    expect(deriveGeometry(layout)).toEqual(deriveGeometry(structuredClone(layout)));
    expect(clipPath(deriveGeometry(layout), 'a')).toMatch(/^polygon\((-?[\d.]+% -?[\d.]+%, )+-?[\d.]+% -?[\d.]+%\)$/);
  });

  it('refuses layouts that overlap, leave holes or fall outside the grid', () => {
    const base = { columns: 2, rows: 1 } as const;
    expect(() => deriveGeometry({ ...base, areas: { a: [0, 0, 2, 1], b: [1, 0, 1, 1] } })).toThrow(/overlap/);
    expect(() => deriveGeometry({ ...base, areas: { a: [0, 0, 1, 1] } })).toThrow(/No fragment covers/);
    expect(() => deriveGeometry({ ...base, areas: { a: [0, 0, 3, 1] } })).toThrow(/outside/);
  });

  it('refuses a composition that places different fragments at different widths', () => {
    const broken: Composition = {
      name: 'broken',
      layouts: {
        wide: { columns: 2, rows: 1, areas: { a: [0, 0, 1, 1], b: [1, 0, 1, 1] } },
        medium: { columns: 2, rows: 1, areas: { a: [0, 0, 1, 1], b: [1, 0, 1, 1] } },
        compact: { columns: 1, rows: 1, areas: { a: [0, 0, 1, 1] } },
      },
    };
    expect(() => resolveComposition(broken)).toThrow(/different fragments/);
  });
});

describe('an arrangement with nothing broken', () => {
  it('keeps only the pieces that hold something, grown to fill what the empty ones leave, on straight lines', () => {
    for (const mode of ['assembly', 'repair'] as const) {
      const document = startingDocument(mode);
      const holding = document.fragments.filter((fragment) => fragment.content).map((fragment) => fragment.id);
      const plain = straight(documentComposition(document), holding);
      for (const width of ['compact', 'medium', 'wide'] as const) {
        const { layout, geometry } = resolveComposition(plain)[width];
        expect(Object.keys(layout.areas)).toEqual(holding);
        // Whole cells, none shared and none left over: `ownership` throws otherwise.
        expect(ownership(layout).flat()).toHaveLength(layout.columns * layout.rows);
        for (const outline of Object.values(geometry.outlines)) for (const [x, y] of outline) expect(Number.isInteger(x) || Number.isInteger(y)).toBe(true);
      }
    }
  });
});

describe('an arrangement with a bare line across it', () => {
  it('closes the line up, so the pieces under it keep one top edge', () => {
    const layout: FragmentLayout = { columns: 2, rows: 4, areas: { a: [0, 0, 2, 1], bare: [0, 1, 2, 1], b: [0, 2, 1, 2], c: [1, 2, 1, 2] } };
    const { layout: closed } = resolveComposition(straight({ name: 'line', layouts: { compact: layout, medium: layout, wide: layout } }, ['a', 'b', 'c'])).wide;
    expect(closed).toMatchObject({ columns: 2, rows: 3, areas: { a: [0, 0, 2, 1], b: [0, 1, 1, 2], c: [1, 1, 1, 2] } });
  });
});

describe('an arrangement plain panels cannot fill', () => {
  it('leaves the room open rather than failing to draw the page', () => {
    // Four panels turning about a middle cell none of them can grow into.
    const layout: FragmentLayout = { columns: 3, rows: 3, areas: { a: [0, 0, 2, 1], b: [2, 0, 1, 2], c: [1, 2, 2, 1], d: [0, 1, 1, 2], hole: [1, 1, 1, 1] } };
    const wheel: Composition = { name: 'wheel', layouts: { compact: layout, medium: layout, wide: layout } };
    const { geometry } = resolveComposition(straight(wheel, ['a', 'b', 'c', 'd'])).wide;
    expect(geometry.outlines).toEqual({ a: [[0, 0], [2, 0], [2, 1], [0, 1]], b: [[2, 0], [3, 0], [3, 2], [2, 2]], c: [[1, 2], [3, 2], [3, 3], [1, 3]], d: [[0, 1], [1, 1], [1, 3], [0, 3]] });
    expect(geometry.seams).toEqual([]);
  });
});

describe('pieces cut from the cells a page lays out', () => {
  // Two over one on the left, a cluster of its own on the right, a narrow gutter between.
  const cells = [[100, 0, 400, 200], [400, 0, 700, 260], [100, 200, 400, 500], [820, 0, 1100, 500]] as const;
  const cut = cutPieces(cells.map((cell) => [...cell] as [number, number, number, number]), 'cells');

  it('gives neighbours the same line, and never lets a struck corner pass the next joint', () => {
    const at = (piece: number) => new Set(cut[piece]!.map(([x, y]) => `${x},${y}`));
    const shared = (a: number, b: number) => [...at(a)].filter((point) => at(b).has(point)).length;
    expect(shared(0, 1)).toBeGreaterThanOrEqual(2);
    expect(shared(0, 2)).toBeGreaterThanOrEqual(2);
    expect(shared(1, 3)).toBe(0);
    for (const outline of cut) expect(outlineArea(outline as Point[])).toBeGreaterThan(0);
    // The first piece's upper left corner is struck off well before the joint below it.
    for (const [x, y] of cut[0]!.filter(([x]) => x < 130)) expect(y < 200 * 0.38 + 1 || y > 180, `${x},${y}`).toBe(true);
  });

  it('leans into the bare surface without reaching the next cluster, the same way each time', () => {
    expect(Math.max(...cut[1]!.map(([x]) => x))).toBeLessThan(700 + (820 - 700) / 2);
    expect(Math.min(...cut[3]!.map(([x]) => x))).toBeGreaterThan(820 - (820 - 700) / 2);
    expect(cutPieces(cells.map((cell) => [...cell] as [number, number, number, number]), 'cells')).toEqual(cut);
  });
});

describe('what the mended surface is made of', () => {
  it('is white stone on a light screen and black on a dark one, in the gold the website chose', () => {
    const [light, dark] = [mendedLook('light'), mendedLook('dark')];
    expect(Math.min(...light.stone.slice(0, 15))).toBeGreaterThan(0.8);
    expect(Math.max(...dark.stone)).toBeLessThan(0.2);
    for (const look of [light, dark]) expect([look.stone.length, look.metal.length]).toEqual([18, 12]);
    expect(mendedLook('light', '#336699').metal).toEqual(mendedLook('dark', '#336699').metal);
  });
});

describe('the mended surface', () => {
  const square = (x: number, y: number, size: number): Pt[] => [[x, y], [x + size, y], [x + size, y + size], [x, y + size]];
  const input = (): MendedInput => ({
    seed: 'page', width: 1200, height: 1800,
    pieces: [
      { outline: square(600, 200, 220), material: 1, arrives: { clock: 0, at: 1 }, pivot: [710, 310] },
      { outline: square(820, 200, 220), material: 2, arrives: null, pivot: [930, 310] },
      { outline: square(200, 1100, 260), material: 3, arrives: { clock: 1, at: 2 }, pivot: [330, 1230] },
    ],
    quiet: [[80, 200, 480, 420], [560, 1100, 1100, 1300]],
  });

  it('breaks the same page the same way, with every number drawable', () => {
    const first = mend(input());
    expect(mend(input())).toEqual(first);
    for (const values of [first.faces, first.seams, first.shadows]) expect(values.every(Number.isFinite)).toBe(true);
    expect(mend({ ...input(), seed: 'another' }).seams).not.toEqual(first.seams);
  });

  it('covers the whole page once, and cuts out each arriving piece to be drawn on its own', () => {
    const { faces, parts, ground } = mend(input());
    const area = ([from, count]: readonly [number, number]) => {
      let sum = 0;
      for (let at = from; at < from + count; at += 3) {
        const [ax, ay, bx, by, cx, cy] = [0, 1, 2].flatMap((k) => [faces[(at + k) * FACE_FLOATS]!, faces[(at + k) * FACE_FLOATS + 1]!]) as [number, number, number, number, number, number];
        sum += Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / 2;
      }
      return sum;
    };
    expect(area(ground) / (1200 * 1800)).toBeCloseTo(1, 1);
    expect(parts.map((part) => part.faces[1] > 0)).toEqual([true, false, true]);
    // A piece keeps its size to within its chipped edges.
    expect(area(parts[0]!.faces) / (220 * 220)).toBeCloseTo(1, 0);
  });

  it('runs no crack through words, and lays gold beside a piece only once it is home', () => {
    const { seams, network } = mend(input());
    const [x0, y0, x1, y1] = [110, 230, 450, 390];
    for (let at = network[0]; at < network[0] + network[1]; at += 1) {
      const row = seams.subarray(at * SEAM_FLOATS, (at + 1) * SEAM_FLOATS);
      const inside = row[0]! > x0 && row[0]! < x1 && row[1]! > y0 && row[1]! < y1;
      expect(inside).toBe(false);
      if (row[11]! === 0) expect(row[7]!).toBeGreaterThanOrEqual(1);
      if (row[11]! === 1) expect(row[7]!).toBeGreaterThanOrEqual(2);
      if (row[11]! === -1) expect(row[7]!).toBe(-1);
    }
  });

  it('tells which piece each crack holds, and lays the same cracks again from that alone', () => {
    const named = (): MendedInput => { const made = input(); made.pieces = made.pieces.map((piece, index) => ({ ...piece, name: `p${index}` })); return made; };
    const first = mend(named());
    expect(first.cracks.length).toBeGreaterThan(3);
    const kept = first.cracks.map(({ id, from, to, weight }) => ({ id, from, to, weight }));
    const again = mend({ ...named(), cracks: kept, fractures: 'none' });
    expect(again.cracks.map((crack) => crack.id).sort()).toEqual(kept.map((crack) => crack.id).sort());

    // A crack follows the piece it starts from, and goes with it; so do the small breaks that leave it.
    const crack = { id: 'mine', from: { piece: 'p2', at: 0 }, to: { away: [-5, 8] as [number, number] }, weight: 'fine' as const };
    const fracture = { id: 'mine-1', from: { crack: 'mine', at: 0.5 }, to: { away: [4, 3] as [number, number] }, weight: 'hairline' as const };
    const laid = (move: number) => {
      const moved = named();
      moved.pieces[2]!.outline = square(200 + move, 1100, 260);
      return mend({ ...moved, cracks: [crack, fracture], fractures: 'none' }).cracks;
    };
    const [here, there] = [laid(0), laid(60)];
    for (const index of [0, 1]) expect(there[index]!.points[0]![0] - here[index]!.points[0]![0]).toBeCloseTo(60, -1);
    expect(mend({ ...named(), pieces: named().pieces.slice(0, 2), cracks: [crack, fracture], fractures: 'none' }).cracks).toEqual([]);
  });

  it('breaks into as many small fractures as it is asked for', () => {
    const named = (): MendedInput => { const made = input(); made.pieces = made.pieces.map((piece, index) => ({ ...piece, name: `p${index}` })); return made; };
    const count = (fractures: 'none' | 'few' | 'many') => mend({ ...named(), fractures }).cracks.filter((crack) => 'crack' in crack.from).length;
    expect(count('none')).toBe(0);
    expect(count('many')).toBeGreaterThan(count('few'));
  });

  it('keeps every piece whole where one leans past the edge of a narrow page', () => {
    const edge: MendedInput = { seed: 'edge', width: 820, height: 900, quiet: [], pieces: [square(-14, 200, 420), square(406, 200, 430)].map((outline, index) => ({ name: `p${index}`, outline, material: 1, arrives: { clock: index, at: 1 }, pivot: [400, 400] as Pt })) };
    for (const seed of ['a', 'b', 'c']) expect(mend({ ...edge, seed }).parts.every((part) => part.faces[1] > 0)).toBe(true);
  });

  it('finds the same place along a line and back', () => {
    const line: Pt[] = [[0, 0], [100, 0], [100, 50]];
    expect(pointAlong(line, 0.5, false)).toEqual([75, 0]);
    expect(placeAlong(line, [75, 4], false)).toEqual({ at: 0.5, away: 4 });
    expect(placeAlong(square(0, 0, 100), [50, -3])).toEqual({ at: 0.125, away: 3 });
  });
});

describe('where the page stops for its pieces', () => {
  const plan = cameraPlan({ height: 4000, window: 800, header: 80, stops: [{ top: 80, height: 700, hold: 1, inTurn: false }, { top: 1500, height: 700, hold: 1.5, inTurn: false }] });

  it('brings a composition home before it travels on, and arrives where it was scrolled to', () => {
    expect(plan.length).toBeGreaterThan(4000 - 800 + 2.4 * 800);
    const home = Array.from({ length: 400 }, (_, step) => step * 10).find((scrolled) => plan.progress(0, scrolled) === 1)!;
    // Hardly moved while its pieces landed; well on its way a window later.
    expect(plan.at(home)).toBeLessThan(40);
    expect(plan.at(home + 800)).toBeGreaterThan(400);
    expect(plan.progress(1, home)).toBe(0);
    expect(plan.at(plan.length)).toBe(3200);
    for (const position of [0, 900, 2500, 3200]) expect(plan.at(plan.scrollFor(position))).toBeCloseTo(position, 0);
  });
});
