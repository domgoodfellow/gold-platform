import { describe, expect, it } from 'vitest';
import { anchorPoint, breakpointFor, networkPieces, resolveNetwork, segmentData, type Measurement, type Segment } from '@/features/visual-composition/connected-geometry';
import { startingConnectedDocument } from '@/lib/domain/public-site/visual-documents';
import type { ConnectedDocument } from '@/lib/domain/public-site/connected-sections';

/**
 * The network is drawn from where the components are, never from stored coordinates: these
 * measurements stand in for a laid-out page at wide width (the starting document's components).
 */
const WIDE: Measurement = {
  width: 1400,
  height: 900,
  components: {
    customer: { box: { x: 100, y: 100, width: 400, height: 200 }, divider: 150, items: [200, 260] },
    activity: { box: { x: 600, y: 100, width: 500, height: 220 }, divider: 150, items: [190, 230, 270] },
    workflow: { box: { x: 50, y: 500, width: 450, height: 220 }, divider: 550, items: [590, 630, 670] },
    schedule: { box: { x: 700, y: 500, width: 400, height: 220 }, divider: 550, items: [590, 630, 670] },
  },
  bands: { 'customer-band': { top: 0, bottom: 420 }, 'work-band': { top: 420, bottom: 900 } },
};

const point = (segment: Segment, end: 'from' | 'to') => [segment.from, segment.to][end === 'from' ? 0 : 1];
const at = (segments: Segment[], x: number, y: number) => segments.find((segment) => segment.from.x === x && segment.from.y === y)!;

describe('anchors', () => {
  it('names the corners, sides, divider and item rows of a component wherever it is', () => {
    const anchor = (point: Parameters<typeof anchorPoint>[0]['point']) => anchorPoint({ component: 'activity', point }, WIDE);
    expect(anchor('top-left')).toEqual({ x: 600, y: 100 });
    expect(anchor('top')).toEqual({ x: 850, y: 100 });
    expect(anchor('right')).toEqual({ x: 1100, y: 210 });
    expect(anchor('bottom-left')).toEqual({ x: 600, y: 320 });
    expect(anchor('divider-start')).toEqual({ x: 600, y: 150 });
    expect(anchor('divider-end')).toEqual({ x: 1100, y: 150 });
    expect(anchor('item-2')).toEqual({ x: 600, y: 230 });
    // What is not drawn has no place: an item past the last, a divider a component does not have.
    expect(anchor('item-4')).toBeNull();
    expect(anchorPoint({ component: 'activity', point: 'divider-start' }, { ...WIDE, components: { activity: { ...WIDE.components.activity!, divider: null } } })).toBeNull();
    expect(anchorPoint({ component: 'nobody', point: 'top' }, WIDE)).toBeNull();
  });

  it('moves with the component: the same document draws its lines where the layout put it', () => {
    const moved: Measurement = { ...WIDE, components: { ...WIDE.components, customer: { box: { x: 140, y: 130, width: 380, height: 200 }, divider: 181, items: [230, 290] } } };
    const before = networkPieces(startingConnectedDocument(), WIDE, 'wide').filter((piece) => piece.path === 'through');
    const after = networkPieces(startingConnectedDocument(), moved, 'wide').filter((piece) => piece.path === 'through');
    expect(before[0]).toMatchObject({ a: { x: 0, y: 150 }, b: { x: 100, y: 150 } });
    expect(after[0]).toMatchObject({ a: { x: 0, y: 181 }, b: { x: 140, y: 181 } });
  });

  it('chooses the width from the composition, as the layout does', () => {
    expect(breakpointFor(639)).toBe('compact');
    expect(breakpointFor(640)).toBe('medium');
    expect(breakpointFor(1023)).toBe('medium');
    expect(breakpointFor(1024)).toBe('wide');
    expect(breakpointFor(1024, 20)).toBe('medium');
  });
});

describe('the network', () => {
  it('runs from the page edge through both dividers, down a side, diagonally into the next section, and branches to a row', () => {
    const pieces = networkPieces(startingConnectedDocument(), WIDE, 'wide');
    const route = (path: string) => pieces.filter((piece) => piece.path === path).map((piece) => [piece.a.x, piece.a.y, piece.b.x, piece.b.y]);
    expect(route('through')).toEqual([[0, 150, 100, 150], [100, 150, 500, 150], [500, 150, 600, 150], [600, 150, 1100, 150], [1100, 150, 1400, 150]]);
    // Down the activity's left side, across the boundary between the sections at an angle, down the workflow's side and out along its divider.
    expect(route('down')).toEqual([[600, 150, 600, 320], [600, 320, 500, 500], [500, 500, 500, 550], [500, 550, 50, 550], [50, 550, 0, 550]]);
    expect(WIDE.bands['work-band']!.top).toBeGreaterThan(320);
    expect(WIDE.bands['work-band']!.top).toBeLessThan(500);
    // A branch from the workflow's divider: across to the schedule, then down its side to the booking's row.
    expect(route('branch')).toEqual([[500, 550, 700, 550], [700, 550, 700, 630]]);
    expect(route('ground')).toEqual([[1100, 550, 1400, 550]]);
    // The narrow lines are not drawn at this width.
    expect(route('down-narrow')).toEqual([]);
  });

  it('draws only the narrow lines on a narrow screen, so a route can change with the width', () => {
    const narrow = networkPieces(startingConnectedDocument(), WIDE, 'compact');
    expect(new Set(narrow.map((piece) => piece.path))).toEqual(new Set(['through-narrow', 'down-narrow', 'branch-narrow']));
  });

  it('turns once on a route across or down, and goes straight otherwise', () => {
    const document = startingConnectedDocument();
    const across = networkPieces(document, WIDE, 'wide').filter((piece) => piece.path === 'branch');
    expect(across).toHaveLength(2);
    const down = structuredClone(document);
    down.network.paths.find((path) => path.id === 'branch')!.points[1]!.via = 'down';
    expect(networkPieces(down, WIDE, 'wide').filter((piece) => piece.path === 'branch').map((piece) => [piece.b.x, piece.b.y])).toEqual([[500, 630], [700, 630]]);
    const straight = structuredClone(document);
    straight.network.paths.find((path) => path.id === 'branch')!.points[1]!.via = 'straight';
    expect(networkPieces(straight, WIDE, 'wide').filter((piece) => piece.path === 'branch')).toHaveLength(1);
  });

  it('takes a page edge or a section boundary from the neighbouring point', () => {
    const document: ConnectedDocument = structuredClone(startingConnectedDocument());
    document.network.paths.push({ id: 'to-boundary', label: 'To the boundary', style: 'crack', widths: ['wide'], points: [{ at: { component: 'customer', point: 'bottom' } }, { band: 'customer-band', side: 'bottom' }] });
    const piece = networkPieces(document, WIDE, 'wide').find((entry) => entry.path === 'to-boundary')!;
    expect([piece.a, piece.b]).toEqual([{ x: 300, y: 300 }, { x: 300, y: 420 }]);
  });
});

describe('the gold travelling', () => {
  const { segments } = resolveNetwork(startingConnectedDocument(), WIDE, 'wide');
  const gold = segments.filter((segment) => segment.style === 'gold');
  const end = (segment: Segment) => segment.start + 1 / segment.rate;

  it('sets out from the origin in both directions, each piece drawn from the end the gold reaches first', () => {
    const left = gold.find((segment) => segment.path === 'through' && point(segment, 'to').x === 0)!;
    const right = gold.find((segment) => segment.path === 'through' && point(segment, 'from').x === 100 && point(segment, 'to').x === 500)!;
    expect(left.start).toBe(0);
    expect(left.from).toEqual({ x: 100, y: 150 });
    expect(right.start).toBe(0);
  });

  it('runs on at one speed: a piece starts as the one before it ends, and a branch when the gold reaches it', () => {
    const divider = at(gold, 500, 150);
    const gap = gold.find((segment) => segment.from.x === 100 && segment.to.x === 500)!;
    expect(divider.start).toBeCloseTo(end(gap), 3);
    const workflowSide = at(gold, 500, 500);
    const branch = gold.find((segment) => segment.path === 'branch' && segment.from.x === 500)!;
    expect(branch.start).toBeCloseTo(end(workflowSide), 3);
    const along = gold.find((segment) => segment.path === 'down' && segment.from.x === 500 && segment.from.y === 550)!;
    expect(along.start).toBeCloseTo(branch.start, 6);
  });

  it('arrives everywhere by the end of the scroll, and the last piece arrives exactly then', () => {
    expect(Math.max(...gold.map(end))).toBeCloseTo(1, 3);
    for (const segment of gold) {
      expect(segment.start).toBeGreaterThanOrEqual(0);
      expect(end(segment)).toBeLessThanOrEqual(1.0005);
    }
  });

  it('never times a crack, and starts a gold line it is not joined to as if it had crossed the gap', () => {
    const crack = segments.find((segment) => segment.path === 'ground')!;
    expect(crack).toMatchObject({ style: 'crack', start: 0, rate: 1 });
    const document = structuredClone(startingConnectedDocument());
    document.network.paths.find((path) => path.id === 'ground')!.style = 'gold';
    const resolved = resolveNetwork(document, WIDE, 'wide').segments;
    const apart = resolved.find((segment) => segment.path === 'ground')!;
    // The piece to the left edge is 100px long: its rate is the whole journey over 100px.
    const journey = resolved.find((segment) => segment.path === 'through' && segment.to.x === 0)!.rate * 100;
    expect(apart.start * journey).toBeCloseTo(Math.hypot(1000, 400), 0);
  });

  it('writes each piece as path data in hundredths of a pixel', () => {
    expect(segmentData({ from: { x: 1.23456, y: 2 }, to: { x: 3, y: 4.005 } })).toBe('M1.23 2L3 4.01');
  });
});
