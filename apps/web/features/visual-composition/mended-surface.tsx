'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { MOTION_REFRESH_EVENT } from './motion-controller';
import { cameraPlan, type CameraPlan, type Stop } from './page-camera';
import type { Stone } from '@/lib/domain/public-site/schema';
import { cutPieces, mend, type Box, type LaidCrack, type MendedPiece, type Pt } from './mended-geometry';
import { CLOCK_LIMIT, createMendedRenderer, MOVING_LIMIT, type MendedLook, type MendedPose, type MendedRenderer } from './mended-renderer';

/** The page stops for its pieces from this width; narrower, it scrolls and they land as they pass. */
const WIDE = 1000;
/** Window heights of scrolling a composition's landing takes: more when its pieces come in turn. */
const HOLD = { together: 1.05, inTurn: 1.7 };
/** How quickly the page follows the wheel, per second: enough to smooth a wheel's steps, not so little that it trails the hand. */
const FOLLOW = 16;
/** A machine that cannot keep up while the page moves (milliseconds a frame) is given a coarser drawing, in steps, down to the least. */
const SLOW = { frame: 25, frames: 24, step: 0.8, least: 0.6 };

/** How much taller than the window the drawing is, on each side, as a share of the window. */
const OVERSCAN = 0.25;
/** A composition's clock when it is whole; the gold beside its last pieces is laid after that, in time. */
const CLOCK_END = 2.5;
const LAYING = 1.2;
const LIGHT: [number, number] = [-0.32, -0.36];
/** Frames a second while nothing moves but the light along the gold. */
const RESTING_FPS = 30;

/** A window taller than this is a preview frame as tall as its page. */
const WHOLE_PAGE = 2400;

/** The view from further away (`[data-overview]`): how small the page is drawn, and where its middle stands in the window. */
const FAR = { scale: 0.52, across: 0.74, wide: 1000 };

/**
 * The stone on a light screen and on a dark one: the surface, four stones and the hollow, the metal
 * from dark to bright, and how both take the light (`MendedLook`). White stone throws less shadow,
 * and its hollows are shaded rather than black.
 */
const LOOKS = {
  light: { stone: ['#dcdfe5', '#eceef2', '#d9dfe8', '#ebe5da', '#e2e5ea', '#9aa1ad'], metal: ['#6b4210', '#b07a22', '#d9a73f', '#fff0bd'], stoneFinish: [0.3, 0.35, 0.2, 0.42], metalFinish: [1, 0.35, 0.3, 0.12] },
  dark: { stone: ['#131314', '#1e1e1f', '#121314', '#272523', '#1a1b1d', '#09090a'], metal: ['#2b1808', '#8f5e25', '#d4a154', '#ffe6b3'], stoneFinish: [1, 1, 1, 1], metalFinish: [1, 0.86, 1, 1] },
} satisfies Record<string, { stone: string[]; metal: string[]; stoneFinish: MendedLook['stoneFinish']; metalFinish: MendedLook['metalFinish'] }>;

type Colour = [number, number, number];
const colour = (hex: string): Colour => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as Colour;

/** The stone, and gold in the website's own shade where it chose one. */
export function mendedLook(scheme: keyof typeof LOOKS, gold?: string): MendedLook {
  const { stone, metal: own, stoneFinish, metalFinish } = LOOKS[scheme];
  const shade = (by: number, lift: number) => colour(gold!).map((value) => Math.min(1, value * by + lift));
  const metal = gold && /^#[0-9a-f]{6}$/.test(gold) ? [...shade(0.22, 0), ...shade(0.68, 0), ...shade(1, 0), ...shade(0.55, 0.45)] : own.flatMap(colour);
  return { stone: new Float32Array(stone.flatMap(colour)), metal: new Float32Array(metal), stoneFinish, metalFinish };
}

/** Said by the page's frame whenever its stone has been laid again; the last answer stays on the frame. */
export const CRACKS_EVENT = 'mended-surface:cracks';
export interface SurfaceCracks { width: number; height: number; cracks: LaidCrack[]; pieces: { name: string; outline: Pt[] }[] }
export type SurfacePage = HTMLElement & { surfaceCracks?: SurfaceCracks };

interface Arrival { piece: number; surface: HTMLElement; stage: Stage; path?: Path }
/** The way one piece comes: where it sets off, and the share of its stage it spends on the way. */
interface Path { x: number; y: number; turn: number; start: number; rate: number; even: boolean }
/** What is seen to move: a piece's words, a section that arrives whole, or what an open place says. */
interface Mover { element: HTMLElement; path: Path; says: 'moves' | 'whole' | 'gap'; drawn: number }
interface Stage { element: HTMLElement; clock: number; progress: number; laid: number; /** Whether its pieces land one after another. */ turns: boolean; /** How far the page's camera says it has come. */ goal: number; /** What this file moves itself, when it drives the stage. */ movers: Mover[]; /** On a narrow screen, one piece of its own: what carries it, where it belongs on the page and how long its place stays open first. */ own?: Own }
interface Own { parts: HTMLElement[]; name: string; top: number; bottom: number; start: number; span: number; /** Milliseconds its place stands open once it can be read, how long it has, and how far the piece has come since (0 to 1). */ waits: number; waited: number; came: number }

/**
 * The mended look's surface: the whole page as one slab of broken stone joined with gold, behind
 * the page's own HTML. Every composition's piece on the page is cut from the slab where the page
 * lays it out, an arriving one leaves its hollow until the scroll brings it home, and cracks run on
 * from the pieces around the words. Changing the content, the width or the look only changes what is
 * measured, so the stone always fits the page.
 *
 * It is decoration: hidden from assistive technology and never a pointer target. Until it draws,
 * without WebGL or without JavaScript, the stylesheet's stone and seams stand in, complete. The
 * drawing is part of the page rather than fixed to the window, so stone and words scroll together;
 * it stops while the page is hidden, and with reduced motion it draws only when something changes.
 */
export function MendedSurface({ gold }: { gold?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  useEffect(() => {
    const element = host.current;
    const page = element?.parentElement;
    const view = element?.ownerDocument.defaultView;
    if (!element || !page || !view) return undefined;
    const canvas = element.ownerDocument.createElement('canvas');
    const renderer = createMendedRenderer(canvas);
    if (!renderer) return undefined;
    element.append(canvas);
    const stop = lay(view, page, canvas, renderer, gold);
    return () => { stop(); canvas.remove(); };
  }, [gold, pathname]);
  return <div ref={host} className="mended-surface" aria-hidden="true" />;
}

/**
 * On a narrow screen a piece comes in its own time, not the scroll's: one swipe carries the page
 * further than a piece has to travel, and what an open place says would be gone unread. Its place
 * stands open once its middle is within `seen` of the window (shares of its height): long enough to
 * read what is missing where it says so, a moment where it does not. Then the piece comes home.
 */
const LANDS = { seen: [0.1, 0.8], read: 1700, moment: 300, after: 110, comes: 1000 };

const WORDS = 'h1,h2,h3,h4,p,li,dt,dd,summary,figure,form,img,table,a,button';

/** The page's pieces and words as they stand now, in the page's own pixels. */
function survey(page: HTMLElement, reduced: boolean, each: boolean, landed: ReadonlySet<string>) {
  const view = page.ownerDocument.defaultView!;
  const origin = page.getBoundingClientRect();
  const within = (rect: DOMRect): Box => [rect.left - origin.left, rect.top - origin.top, rect.right - origin.left, rect.bottom - origin.top];
  const pieces: MendedPiece[] = [];
  const quiet: Box[] = [];
  const stages: Stage[] = [];
  const arrivals: Arrival[] = [];
  const sheets: number[] = [];
  const tall = view.innerHeight;
  let shown = 0;
  let groups = 0;
  /**
   * On a narrow screen the pieces stand in one long column, so each comes once it is itself in view:
   * from the side, or, for those already in the first window, from where the page opens with them.
   */
  const alone = (element: HTMLElement, name: string, parts: HTMLElement[], [x0, y0, x1, y1]: Box, start: number, span: number): Stage => {
    const opening = y0 < tall * 0.94;
    const says = parts.some((part) => part.matches('.fg-gap'));
    if (!opening) {
      const right = x0 + x1 > origin.width * 1.1 || (x1 - x0 > origin.width * 0.6 && stages.length % 2 === 0);
      for (const part of parts) for (const [name, value] of [['--vc-dx', `${Math.round((right ? 1 : -1) * origin.width * 0.86)}px`], ['--vc-dy', '28px'], ['--vc-rot', right ? '6deg' : '-6deg']] as const) part.style.setProperty(name, value);
    }
    const stage: Stage = { element, clock: stages.length, progress: -1, laid: 0, turns: false, goal: 0, movers: [], own: { parts, name, top: y0, bottom: y1, start, span, waits: says ? LANDS.read : LANDS.moment + (opening ? LANDS.after * shown++ : 0), waited: 0, came: landed.has(name) ? 1 : 0 } };
    stages.push(stage);
    return stage;
  };
  for (const part of page.querySelectorAll<HTMLElement>('[data-vc-fragment], .ms-form-place > *')) for (const name of ['--vc-progress', '--vc-dx', '--vc-dy', '--vc-rot']) part.style.removeProperty(name);

  for (const group of page.querySelectorAll<HTMLElement>('.fg')) {
    const [left, top, right, bottom] = within(group.getBoundingClientRect());
    const [width, height] = [right - left, bottom - top];
    if (!width || !height) continue;
    const stageElement = group.closest<HTMLElement>('[data-motion-stage]');
    const moves = stageElement !== null && !reduced && !stageElement.hasAttribute('data-motion-still');
    let stage: Stage | null = null;
    groups += 1;
    const incoming: Incoming[] = [];
    const grid = view.getComputedStyle(group.querySelector('.fg-cells')!);
    const [columns, rows] = [grid.gridTemplateColumns, grid.gridTemplateRows].map((tracks) => tracks.split(' ').map(parseFloat)) as [number[], number[]];
    const cut = [...group.querySelectorAll<HTMLElement>('.fg-surface')].flatMap((surface) => {
      if (surface.dataset.material === 'ground') return [];
      const style = view.getComputedStyle(surface);
      const cell = areaOf(style.getPropertyValue('--area'), columns, rows, left, top);
      return cell ? [{ surface, style, cell }] : [];
    });
    const outlines = cutPieces(cut.map((entry) => entry.cell), `${group.dataset.fragmentGroup}`, origin.width < 600);
    for (const [index, { surface, cell: [x0, y0, x1, y1] }] of cut.entries()) {
      const mover = surface.closest<HTMLElement>('[data-vc-fragment]');
      const piece: MendedPiece = { name: `${group.dataset.fragmentGroup}/${surface.dataset.fragment}`, outline: outlines[index]!, material: 1 + ((pieces.length * 3 + (each ? groups : stages.length)) % 4), arrives: null, pivot: [(x0 + x1) / 2, (y0 + y1) / 2] };
      if (moves && mover && arrivals.length < MOVING_LIMIT && (stage || stages.length < CLOCK_LIMIT)) {
        const values = view.getComputedStyle(mover);
        if (each) stage = alone(stageElement, piece.name!, fragmentParts(group, mover), [x0, y0, x1, y1], Number(values.getPropertyValue('--vc-start')), 1 / Number(values.getPropertyValue('--vc-rate')));
        else if (!stage) { stage = { element: stageElement, clock: stages.length, progress: -1, laid: 0, turns: false, goal: 0, movers: [] }; stages.push(stage); }
        const end = Number(values.getPropertyValue('--vc-start')) + 1 / Number(values.getPropertyValue('--vc-rate'));
        if (Number(values.getPropertyValue('--vc-start')) > 0.2) stage.turns = true;
        piece.arrives = { clock: stage.clock, at: each ? CLOCK_END : end * CLOCK_END };
        piece.sheet = each ? sheets.push(1) - 1 : sheets.length;
        arrivals.push({ piece: pieces.length, surface, stage });
        if (!each) incoming.push({ piece, surface, mover, cell: cut[index]!.cell, start: values.getPropertyValue('--vc-start') });
      }
      pieces.push(piece);
    }
    for (const sheet of touching(incoming)) { asOne(view, group, sheet); for (const { piece } of sheet) piece.sheet = sheets.length; sheets.push(sheet.length); }
  }
  // Anything else the page sets into the stone: a panel, a list, a form. Most were always there.
  for (const slab of page.querySelectorAll<HTMLElement>('[data-slab]')) {
    const stageElement = slab.matches('[data-slab-arrives]') ? slab.closest<HTMLElement>('[data-motion-stage]') : null;
    const moves = stageElement !== null && !reduced && stages.length < CLOCK_LIMIT && !stageElement.hasAttribute('data-motion-still');
    // Measured where it belongs, wherever it is now.
    if (stageElement) slab.style.setProperty('--vc-away', '0');
    const [x0, y0, x1, y1] = within(slab.getBoundingClientRect());
    const cells = x1 - x0 < 40 || y1 - y0 < 40 ? [] : slabCells(slab, [x0, y0, x1, y1], within);
    if (stageElement) slab.style.removeProperty('--vc-away');
    let stage: Stage | null = null;
    const name = slab.dataset.slab || `slab-${pieces.length}`;
    if (moves && cells.length && each) stage = alone(stageElement, name, [...slab.parentElement!.children] as HTMLElement[], [x0, y0, x1, y1], 0, 1);
    else if (moves && cells.length) { stage = { element: stageElement, clock: stages.length, progress: -1, laid: 0, turns: false, goal: 0, movers: [] }; stages.push(stage); }
    const pivot: Pt = [(x0 + x1) / 2, (y0 + y1) / 2];
    for (const [index, outline] of cutPieces(cells, name, origin.width < 600).entries()) {
      const piece: MendedPiece = { name: `${name}/${index}`, outline, material: 1 + ((pieces.length * 3) % 4), arrives: null, pivot };
      if (stage && arrivals.length < MOVING_LIMIT) {
        piece.arrives = { clock: stage.clock, at: CLOCK_END };
        piece.sheet = sheets.length;
        arrivals.push({ piece: pieces.length, surface: slab, stage });
      }
      pieces.push(piece);
    }
    if (stage) sheets.push(sheets.length);
  }
  for (const words of page.querySelectorAll<HTMLElement>(`:is(main, footer) :is(${WORDS})`)) {
    const cell = words.closest('.fg-cell');
    if (words.closest('[data-slab]') || (cell && !cell.querySelector(":scope > .fg-surface[data-material='ground']"))) continue;
    const range = page.ownerDocument.createRange();
    range.selectNodeContents(words);
    const box = within(words.matches('img, form, table') ? words.getBoundingClientRect() : range.getBoundingClientRect());
    if (box[2] - box[0] > 1 && box[3] - box[1] > 1) quiet.push([box[0] - 26, box[1] - 18, box[2] + 26, box[3] + 20]);
  }
  return { width: Math.round(origin.width), height: Math.round(origin.height), pieces, quiet: merged(quiet), stages, arrivals, stone: stoneOf(page) };
}

interface Incoming { piece: MendedPiece; surface: HTMLElement; mover: HTMLElement; cell: Box; start: string }

/** Arriving pieces that meet and set off together. */
function touching(incoming: readonly Incoming[]): Incoming[][] {
  const left = [...incoming];
  const sheets: Incoming[][] = [];
  const meets = (a: Box, b: Box) => {
    const [across, down] = [Math.min(a[2], b[2]) - Math.max(a[0], b[0]), Math.min(a[3], b[3]) - Math.max(a[1], b[1])];
    return across > -2 && down > -2 && across + down > 4;
  };
  while (left.length) {
    const sheet = [left.shift()!];
    for (let index = 0; index < sheet.length; index += 1) {
      for (const other of left.filter((entry) => entry.start === sheet[index]!.start && meets(entry.cell, sheet[index]!.cell))) { sheet.push(other); left.splice(left.indexOf(other), 1); }
    }
    sheets.push(sheet);
  }
  return sheets;
}

/**
 * Pieces that come as one sheet keep together to the pixel. The stylesheet's own offsets are shares
 * of a grid whose rows it cannot know; here they are worked out again from where the pieces stand.
 */
function asOne(view: Window, group: HTMLElement, sheet: readonly Incoming[]) {
  if (sheet.length < 2) return;
  const away = sheet.map(({ surface, mover, piece }) => {
    for (const element of fragmentParts(group, mover)) for (const name of ['--vc-dx', '--vc-dy']) element.style.removeProperty(name);
    mover.style.setProperty('--vc-away', '1');
    const style = view.getComputedStyle(surface);
    const [x = 0, y = 0] = style.translate === 'none' ? [] : style.translate.split(' ').map(parseFloat);
    const turn = style.rotate === 'none' ? 0 : (parseFloat(style.rotate) * Math.PI) / 180;
    mover.style.removeProperty('--vc-away');
    return { x, y, turn, pivot: piece.pivot };
  });
  const middle = (value: (entry: (typeof away)[number]) => number) => away.reduce((sum, entry) => sum + value(entry), 0) / away.length;
  const [reach, drop, px, py] = [middle((entry) => entry.x), middle((entry) => entry.y), middle((entry) => entry.pivot[0]), middle((entry) => entry.pivot[1])];
  const turn = away[0]!.turn;
  const [cos, sin] = [Math.cos(turn) - 1, Math.sin(turn)];
  sheet.forEach(({ mover, piece }) => {
    const [rx, ry] = [piece.pivot[0] - px, piece.pivot[1] - py];
    for (const element of fragmentParts(group, mover)) {
      element.style.setProperty('--vc-dx', `${(reach + rx * cos - ry * sin).toFixed(2)}px`);
      element.style.setProperty('--vc-dy', `${(drop + rx * sin + ry * cos).toFixed(2)}px`);
    }
  });
}

/**
 * Reads the way each piece comes from the stylesheet, once, so that a frame of scrolling writes only
 * where the moving elements are. Progress as an inherited property would restyle everything inside
 * every piece on every frame, and reading it back would make the browser do so before it can draw.
 */
function choreograph(view: Window, stages: readonly Stage[], arrivals: readonly Arrival[]) {
  const pathOf = (element: HTMLElement, carrier: HTMLElement): Path => {
    carrier.style.setProperty('--vc-away', '1');
    const style = view.getComputedStyle(element);
    const [x = 0, y = 0] = style.translate === 'none' ? [] : style.translate.split(' ').map(parseFloat);
    const path = { x, y, turn: style.rotate === 'none' ? 0 : parseFloat(style.rotate), start: Number(style.getPropertyValue('--vc-start')) || 0, rate: Number(style.getPropertyValue('--vc-rate')) || 1, even: element.closest(".fg[data-easing='linear']") !== null };
    carrier.style.removeProperty('--vc-away');
    return path;
  };
  for (const stage of stages) stage.movers = [];
  for (const arrival of arrivals) {
    const { surface, stage } = arrival;
    const carrier = surface.closest<HTMLElement>('[data-vc-fragment]') ?? surface;
    arrival.path = pathOf(surface, carrier);
    const add = (element: HTMLElement, says: Mover['says']) => { if (!stage.movers.some((mover) => mover.element === element)) stage.movers.push({ element, path: arrival.path!, says, drawn: -1 }); };
    const group = surface.closest<HTMLElement>('.fg');
    if (carrier === surface && surface.matches('[data-slab]')) add(surface, 'whole');
    else if (group) for (const part of fragmentParts(group, carrier)) for (const words of part.querySelectorAll<HTMLElement>(':scope > .fg-content')) add(words, 'moves');
    const beside = carrier === surface && surface.matches('[data-slab]') ? surface.parentElement!.querySelectorAll<HTMLElement>(':scope > .fg-gap') : group?.querySelectorAll<HTMLElement>(`.fg-gap[data-vc-fragment="${carrier.dataset.vcFragment}"]`) ?? [];
    for (const gap of beside) add(gap, 'gap');
  }
}

/** How much of a piece's way is left: it leaves gently, comes home gently, and is still for the last of it. Mirrors the stylesheet's own rule. */
function leftOf({ start, rate, even }: Path, progress: number): number {
  const t = Math.min(1, Math.max(0, (progress - start) * rate));
  if (even) return 1 - t;
  const g = Math.min(1, t * 1.1);
  return 1 - g * g * (3 - 2 * g);
}

function move(mover: Mover, progress: number) {
  const { element: { style }, path, says } = mover;
  const left = leftOf(path, progress);
  if (left === mover.drawn) return;
  mover.drawn = left;
  if (says === 'gap') { style.opacity = Math.min(1, Math.max(0, (left - 0.74) * 5)).toFixed(3); return; }
  style.translate = left ? `${(path.x * left).toFixed(2)}px ${(path.y * left).toFixed(2)}px` : 'none';
  style.rotate = left ? `${(path.turn * left).toFixed(3)}deg` : 'none';
  if (says === 'whole') style.scale = left ? (1 + 0.02 * left).toFixed(4) : 'none';
}

/** Everything drawn for one piece: its stone and its words are separate elements. */
const fragmentParts = (group: HTMLElement, mover: HTMLElement) => [...group.querySelectorAll<HTMLElement>(`[data-vc-fragment="${mover.dataset.vcFragment}"]`)];

/**
 * The cells a slab is broken into: one for each of its parts (`data-slab-cell`), meeting halfway
 * between them, or across wherever a part begins (`data-slab-break`). Together they are the slab.
 */
function slabCells(slab: HTMLElement, [x0, y0, x1, y1]: Box, within: (rect: DOMRect) => Box): Box[] {
  const parts = [...slab.querySelectorAll<HTMLElement>('[data-slab-cell]')].map((part) => within(part.getBoundingClientRect())).filter((box) => box[2] - box[0] > 20 && box[3] - box[1] > 10);
  if (parts.length < 2) {
    const cuts = [y0, ...[...slab.querySelectorAll('[data-slab-break]')].map((part) => within(part.getBoundingClientRect())[1]).filter((y) => y > y0 + 40 && y < y1 - 40), y1];
    return cuts.slice(1).map((y, index) => [x0, cuts[index]!, x1, y]);
  }
  const rows: Box[][] = [];
  for (const part of parts.sort((a, b) => a[1] - b[1] || a[0] - b[0])) {
    const row = rows.at(-1);
    if (row && part[1] < Math.min(...row.map((other) => other[3])) - 8) row.push(part); else rows.push([part]);
  }
  const edges = [y0, ...rows.slice(1).map((row, index) => (Math.max(...rows[index]!.map((box) => box[3])) + Math.min(...row.map((box) => box[1]))) / 2), y1];
  return rows.flatMap((row, index) => {
    const across = row.sort((a, b) => a[0] - b[0]);
    const sides = [x0, ...across.slice(1).map((box, at) => (across[at]![2] + box[0]) / 2), x1];
    return across.map((_, at): Box => [sides[at]!, edges[index]!, sides[at + 1]!, edges[index + 1]!]);
  });
}

/** What the page says about its own stone (`presentation.stone`), or nothing. */
function stoneOf(page: HTMLElement): Partial<Stone> {
  const said = page.querySelector<HTMLElement>('[data-stone]')?.dataset.stone;
  if (!said) return {};
  // Written by the page from its own checked revision.
  try { return JSON.parse(said) as Stone; } catch { return {}; }
}

/** Where a grid lays an area (`row / column / span rows / span columns`), from its computed tracks. */
function areaOf(value: string, columns: number[], rows: number[], left: number, top: number): Box | null {
  const [row, column, tall, wide] = [...value.matchAll(/\d+/g)].map(Number) as [number, number, number, number];
  if (!wide || columns.length < column - 1 + wide || rows.length < row - 1 + tall) return null;
  const upTo = (tracks: number[], count: number) => tracks.slice(0, count).reduce((sum, track) => sum + track, 0);
  return [left + upTo(columns, column - 1), top + upTo(rows, row - 1), left + upTo(columns, column - 1 + wide), top + upTo(rows, row - 1 + tall)];
}

/** Boxes that sit inside another add nothing. */
function merged(boxes: Box[]): Box[] {
  const kept: Box[] = [];
  for (const box of boxes.sort((a, b) => (b[2] - b[0]) * (b[3] - b[1]) - (a[2] - a[0]) * (a[3] - a[1]))) {
    if (!kept.some((other) => box[0] >= other[0] && box[1] >= other[1] && box[2] <= other[2] && box[3] <= other[3])) kept.push(box);
  }
  return kept;
}

function lay(view: Window & typeof globalThis, page: HTMLElement, canvas: HTMLCanvasElement, renderer: MendedRenderer, gold: string | undefined): () => void {
  const darkScreen = view.matchMedia('(prefers-color-scheme: dark)');
  const schemed = () => mendedLook(darkScreen.matches ? 'dark' : 'light', gold);
  let look = schemed();
  const reducedMotion = view.matchMedia('(prefers-reduced-motion: reduce)');
  const poses = new Map<number, MendedPose>();
  const clocks = new Float32Array(CLOCK_LIMIT).fill(99);
  const light: [number, number] = [...LIGHT];
  const aim: [number, number] = [...LIGHT];
  let laid: ReturnType<typeof survey> | null = null;
  let frame = 0;
  let timer = 0;
  let last = 0;
  let drawnAt = 0;
  let fineness = 1;
  let slow = 0;
  let restless = true;
  let gone = false;
  /** The pieces that have come home on a narrow screen: they stay when the page is measured again, as a phone's own bars coming and going make it. */
  const landed = new Set<string>();

  const overview = overviewOf(view, page);
  const camera = cameraOf(view, page);

  /** Gives everything that was moved here back to the stylesheet. */
  const drop = () => {
    for (const { movers } of laid?.stages ?? []) for (const { element } of movers) for (const name of ['translate', 'rotate', 'scale', 'opacity']) element.style.removeProperty(name);
  };

  const measure = () => {
    if (gone) return;
    // Everything is measured where the page lays it out, so never through the view from further away.
    overview.rest();
    camera.release();
    drop();
    // A piece on its way is measured where it belongs: outlines come from the group, never the piece.
    const each = page.hasAttribute('data-scrolls') && !reducedMotion.matches && view.innerWidth < WIDE;
    page.toggleAttribute('data-lands', each);
    laid = survey(page, reducedMotion.matches, each, landed);
    poses.clear();
    clocks.fill(99);
    if (laid.width < 2 || laid.height < 2) return;
    // Cracks are placed on a wide page; where its pieces stand in a column, the page works its own out.
    const placed = laid.width >= WIDE;
    const stone = placed ? laid.stone : { cut: laid.stone.cut, fractures: laid.stone.cracks ? undefined : laid.stone.fractures };
    const made = mend({ seed: `${page.querySelector<HTMLElement>('[data-page]')?.dataset.page ?? ''}:${stone.cut ?? ''}`, width: laid.width, height: laid.height, pieces: laid.pieces, quiet: laid.quiet, cracks: 'cracks' in stone ? stone.cracks : undefined, fractures: stone.fractures });
    renderer.load(made);
    // Studio draws its handles over these; nobody listens on a visitor's page.
    if (placed && !page.hasAttribute('data-scrolls')) {
      const detail: SurfaceCracks = { width: laid.width, height: laid.height, cracks: made.cracks, pieces: laid.pieces.flatMap(({ name, outline }) => (name ? [{ name, outline }] : [])) };
      (page as SurfacePage).surfaceCracks = detail;
      page.dispatchEvent(new view.CustomEvent(CRACKS_EVENT, { detail, bubbles: true }));
    }
    if (!reducedMotion.matches) camera.take(laid.height, laid.stages);
    if (camera.taken() || each) choreograph(view, laid.stages, laid.arrivals);
    // What was just written on the pieces is not a change to them.
    changes.takeRecords();
    restless = true;
    request();
  };

  /** How far a piece on a narrow screen has come, in its own time from when its place could be read. */
  const land = (own: Own, top: number, elapsed: number): number => {
    if (own.came >= 1) return 1;
    const tall = view.innerHeight;
    const middle = ((own.top + own.bottom) / 2 - top) / tall;
    const active = page.ownerDocument.activeElement;
    // Gone past, drawn whole, or holding what the keyboard has reached: nothing to wait for.
    if (own.bottom < top || tall > WHOLE_PAGE || (active && active !== page.ownerDocument.body && own.parts.some((part) => part.contains(active)))) own.came = 1;
    else if (own.came > 0 || own.waited >= own.waits) own.came = Math.min(1, own.came + elapsed / LANDS.comes);
    else if ((middle > LANDS.seen[0]! && middle < LANDS.seen[1]!) || (own.top < top + tall * 0.3 && own.bottom > top + tall * 0.7) || top >= laid!.height - tall - 4) own.waited += elapsed;
    if (own.came >= 1) landed.add(own.name);
    return own.came;
  };

  /** Reads where the page has each arriving piece now; true while anything moved. */
  const follow = (elapsed: number): boolean => {
    let moving = false;
    const driven = camera.taken();
    const top = driven ? 0 : -page.getBoundingClientRect().top;
    for (const stage of laid!.stages) {
      const { own } = stage;
      const progress = own ? land(own, top, elapsed) : driven ? stage.goal : Number(view.getComputedStyle(stage.element).getPropertyValue('--vc-progress')) || 0;
      const before = stage.laid;
      stage.laid = progress >= 0.999 ? Math.min(LAYING, stage.laid + elapsed / 900) : 0;
      clocks[stage.clock] = progress * CLOCK_END + stage.laid;
      if (progress === stage.progress) { if (before !== stage.laid) moving = true; continue; }
      stage.progress = progress;
      moving = true;
      const at = own ? own.start + progress * own.span : progress;
      for (const mover of stage.movers) move(mover, at);
      for (const arrival of laid!.arrivals) {
        if (arrival.stage !== stage) continue;
        if (arrival.path) {
          const { path } = arrival;
          const left = leftOf(path, at);
          const [x, y, turn] = [path.x * left, path.y * left, (path.turn * left * Math.PI) / 180];
          poses.set(arrival.piece, { x, y, turn, lift: Math.min(1, (Math.hypot(x, y) + Math.abs(turn) * 200) / 90) });
          continue;
        }
        const style = view.getComputedStyle(arrival.surface);
        const [x = 0, y = 0] = style.translate === 'none' ? [] : style.translate.split(' ').map(parseFloat);
        const turn = style.rotate === 'none' ? 0 : (parseFloat(style.rotate) * Math.PI) / 180;
        poses.set(arrival.piece, { x, y, turn, lift: Math.min(1, (Math.hypot(x, y) + Math.abs(turn) * 200) / 90) });
      }
    }
    // What was just written is not a change to the page.
    if (moving) changes.takeRecords();
    return moving;
  };

  const draw = (now: number) => {
    frame = 0;
    if (!laid || gone) return;
    const elapsed = Math.min(64, now - last);
    last = now;
    const travelling = camera.follow(elapsed);
    const moving = follow(elapsed) || travelling;
    // Only a page that is moving is timed, and only against itself: at rest it is drawn less often on purpose.
    slow = moving ? Math.max(0, slow + (elapsed > SLOW.frame ? 1 : -1)) : 0;
    if (slow > SLOW.frames && fineness > SLOW.least) { fineness = Math.max(SLOW.least, fineness * SLOW.step); slow = 0; }
    const steering = Math.abs(aim[0] - light[0]) + Math.abs(aim[1] - light[1]) > 0.002;
    // In an editor's canvas the window is the whole page: it is drawn when it changes, not for the light alone.
    const calm = reducedMotion.matches || view.innerHeight > WHOLE_PAGE;
    if (restless || moving || steering || (!calm && now - drawnAt > 1000 / RESTING_FPS)) {
      restless = false;
      drawnAt = now;
      for (const axis of [0, 1] as const) light[axis] += (aim[axis] - light[axis]) * (1 - Math.exp(-elapsed / 310));
      const top = camera.top() ?? page.getBoundingClientRect().top;
      const away = calm ? null : overview.at(top, laid.width);
      const height = away || camera.taken() ? view.innerHeight : Math.min(laid.height, Math.ceil(view.innerHeight * (1 + 2 * OVERSCAN)));
      const from = away || camera.taken() ? -top : Math.round(Math.min(Math.max(0, laid.height - height), Math.max(0, -top - view.innerHeight * OVERSCAN)));
      // In a preview as tall as its content the window is the whole page: keep the drawing within reason.
      // A page shown as a picture of itself is drawn near the size it is seen at, or its fine gold breaks into dots.
      const shown = view.frameElement ? view.frameElement.getBoundingClientRect().width / view.innerWidth : 1;
      const scale = Math.min(view.devicePixelRatio || 1, 1.5, shown < 0.3 ? shown * 2 * (view.devicePixelRatio || 1) : 8, 8000 / height, Math.sqrt(9e6 / (laid.width * height))) * fineness;
      canvas.style.width = `${laid.width}px`;
      canvas.style.height = `${height}px`;
      // With the page driven, the drawing is the window's own and never moves in it.
      canvas.style.transform = camera.taken() ? '' : `translate3d(0, ${from}px, 0)`;
      renderer.resize(Math.round(laid.width * scale), Math.round(height * scale));
      renderer.draw({
        centre: away ? away.centre : [laid.width / 2, from + height / 2], scale: scale * (away?.scale ?? 1), light, clocks,
        window: away ? [...away.centre, view.innerHeight / away.scale] : [laid.width / 2, -top + view.innerHeight / 2, view.innerHeight],
        seconds: now / 1000, shimmer: calm ? 0 : 1,
      }, look, poses);
      if (!page.hasAttribute('data-surface-live')) page.setAttribute('data-surface-live', '');
    }
    if (!calm || moving || steering) request();
  };
  const request = () => { if (!frame && !gone && !page.ownerDocument.hidden) frame = view.requestAnimationFrame(draw); };
  // The motion controller writes each piece's place in its own frame, asked for on the same scroll:
  // asking again here puts this frame after it, so stone and words never part.
  const onScroll = () => { view.cancelAnimationFrame(frame); frame = 0; restless = true; request(); };
  const onPointer = (event: PointerEvent) => {
    if (event.pointerType === 'touch') return;
    aim[0] = LIGHT[0] + (event.clientX / view.innerWidth - 0.5) * 0.7;
    aim[1] = LIGHT[1] + (event.clientY / view.innerHeight - 0.5) * 0.5;
    request();
  };
  const later = () => { view.clearTimeout(timer); timer = view.setTimeout(measure, 120); };
  const onLost = (event: Event) => { event.preventDefault(); overview.rest(); camera.end(); drop(); page.removeAttribute('data-surface-live'); gone = true; };

  const sizes = new view.ResizeObserver(later);
  if (!page.hasAttribute('data-scrolls')) sizes.observe(page);
  for (const child of page.children) sizes.observe(child);
  // Moving, reshaping or rewriting a piece changes no size; the motion controller's own writes are not a change.
  const changes = new view.MutationObserver((records) => {
    if (records.some(({ type, target, attributeName }) => type === 'childList' ? !canvas.parentElement?.contains(target) : (target as Element).matches('.fg-surface, .fg-cell') || attributeName === 'data-motion-still' || attributeName === 'data-stone')) later();
    else request();
  });
  changes.observe(page, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'data-motion-still', 'data-stone'] });
  // A page opened part of the way down is measured before anything is drawn from further away.
  measure();
  const onScheme = () => { look = schemed(); restless = true; request(); };
  view.addEventListener('scroll', onScroll, { passive: true });
  view.addEventListener('resize', later, { passive: true });
  view.addEventListener('pointermove', onPointer, { passive: true });
  view.addEventListener('visibilitychange', request);
  reducedMotion.addEventListener('change', measure);
  darkScreen.addEventListener('change', onScheme);
  canvas.addEventListener('webglcontextlost', onLost);
  return () => {
    gone = true;
    sizes.disconnect();
    changes.disconnect();
    view.clearTimeout(timer);
    view.cancelAnimationFrame(frame);
    view.removeEventListener('scroll', onScroll);
    view.removeEventListener('resize', later);
    view.removeEventListener('pointermove', onPointer);
    view.removeEventListener('visibilitychange', request);
    reducedMotion.removeEventListener('change', measure);
    darkScreen.removeEventListener('change', onScheme);
    canvas.removeEventListener('webglcontextlost', onLost);
    overview.rest();
    camera.end();
    drop();
    page.removeAttribute('data-surface-live');
    renderer.dispose();
  };
}

/**
 * Drives the page through its stops (`page-camera.ts`). The window's own scrollbar still says how far
 * along the visitor is; the page and its stone are both placed from it here, in one frame, following
 * it softly, so nothing slides past while a piece is still on its way. `main` and `footer` leave the
 * scrolling flow while this holds them (`data-camera`), and everything that would have scrolled to
 * them, a link, a found word or the keyboard, is answered with the place on the way that shows them.
 */
function cameraOf(view: Window & typeof globalThis, page: HTMLElement) {
  const parts = () => [...page.children].filter((child): child is HTMLElement => child.matches('main, footer'));
  let plan: CameraPlan | null = null;
  let stages: Stage[] = [];
  let places: { element: HTMLElement; top: number }[] = [];
  let drawn = 0;
  let known = -1;
  const words = page.querySelector<HTMLElement>('[data-overview] > *');

  const place = () => {
    const y = plan!.at(drawn);
    for (const { element, top } of places) element.style.translate = `0 ${(top - y).toFixed(2)}px`;
    stages.forEach((stage, index) => { stage.goal = plan!.progress(index, drawn); });
    if (words) {
      const box = words.parentElement!.getBoundingClientRect();
      words.style.translate = `0 ${Math.min(Math.max(0, -box.top), Math.max(0, box.height - words.offsetHeight)).toFixed(2)}px`;
    }
  };
  /** Goes straight to where `target` is in view, a little below the header. */
  const show = (target: Element) => {
    if (!plan) return;
    const box = target.getBoundingClientRect();
    const within = plan.at(drawn) + box.top;
    const stage = stages.findIndex((entry) => entry.element.contains(target));
    const seen = box.top >= 72 && box.bottom <= view.innerHeight - 24;
    if (seen && (stage < 0 || plan.progress(stage, drawn) >= 1)) return;
    const scrolled = plan.scrollFor(within - Math.max(96, Math.min(view.innerHeight * 0.3, (view.innerHeight - box.height) / 2)));
    view.scrollTo({ top: scrolled, behavior: 'instant' });
    drawn = view.scrollY;
    known = -1;
  };
  const onFocus = (event: FocusEvent) => {
    const target = event.target instanceof view.Element ? event.target : null;
    if (target?.matches(':focus-visible') && target.closest('main, footer')) show(target);
  };
  const fromHash = () => {
    const name = decodeURIComponent(view.location.hash.slice(1));
    const target = name ? page.ownerDocument.getElementById(name) : null;
    if (!target || !plan) return;
    view.scrollTo({ top: plan.scrollFor(plan.at(drawn) + target.getBoundingClientRect().top - 96), behavior: 'instant' });
    drawn = view.scrollY;
    known = -1;
  };
  // The router announces no change of anchor, so wait for the address it was asked for.
  const onClick = (event: MouseEvent) => {
    const link = event.target instanceof view.Element ? event.target.closest<HTMLAnchorElement>('a[href*="#"]') : null;
    if (!link || link.pathname !== view.location.pathname || !link.hash) return;
    let frames = 60;
    const settle = () => {
      frames -= 1;
      if (view.location.hash === link.hash) view.requestAnimationFrame(() => view.requestAnimationFrame(fromHash));
      else if (frames > 0) view.requestAnimationFrame(settle);
    };
    view.requestAnimationFrame(settle);
  };
  const listen = (on: boolean) => {
    const change = on ? 'addEventListener' : 'removeEventListener';
    page.ownerDocument[change]('focusin', onFocus as EventListener);
    page.ownerDocument[change]('click', onClick as EventListener);
    view[change]('hashchange', fromHash);
  };

  let kept: number | null = null;
  const release = () => {
    if (!plan) return;
    kept = view.scrollY;
    plan = null;
    page.removeAttribute('data-camera');
    page.style.removeProperty('height');
    for (const { element } of places) element.style.removeProperty('translate');
    words?.style.removeProperty('translate');
    listen(false);
  };
  return {
    taken: () => plan !== null,
    /** The page's own top in the window, or null while the page scrolls itself. */
    top: () => (plan ? -plan.at(drawn) : null),
    /** Lets the page lay itself out again, to be measured. */
    release,
    take(height: number, measured: Stage[]) {
      const before = kept;
      kept = null;
      // A page whose sections follow one another in a way of their own, or that fits, is left to scroll.
      if (!page.hasAttribute('data-scrolls') || view.innerWidth < WIDE || page.querySelector('[data-flow-live]') || !measured.length) return;
      const origin = page.getBoundingClientRect().top;
      const header = page.querySelector<HTMLElement>(':scope > header');
      stages = [...measured].map((stage) => ({ stage, box: stage.element.getBoundingClientRect() })).sort((a, b) => a.box.top - b.box.top).map(({ stage }) => stage);
      const stops = stages.map(({ element, turns }): Stop => {
        const box = element.getBoundingClientRect();
        return { top: box.top - origin, height: box.height, hold: Number(element.dataset.scrollHold) || (turns ? HOLD.inTurn : HOLD.together), inTurn: turns };
      });
      places = parts().map((element) => ({ element, top: element.getBoundingClientRect().top - origin }));
      plan = cameraPlan({ height, window: view.innerHeight, header: header?.offsetHeight ?? 0, stops });
      page.style.height = `${plan.length + view.innerHeight}px`;
      page.setAttribute('data-camera', '');
      // Its pieces are moved here from now on (`choreograph`); the stylesheet holds the finished composition.
      for (const { element } of stages) { element.setAttribute('data-motion-live', ''); element.style.setProperty('--vc-progress', '1'); }
      if (before !== null && Math.abs(view.scrollY - before) > 1) view.scrollTo({ top: before, behavior: 'instant' });
      drawn = view.scrollY;
      known = -1;
      listen(true);
      place();
      if (before === null && view.location.hash) fromHash();
    },
    /** One frame nearer to where the scrollbar is; true while the page is still on its way. */
    follow(elapsed: number): boolean {
      if (!plan) return false;
      const goal = Math.min(view.scrollY, plan.length);
      const next = drawn + (goal - drawn) * (1 - Math.exp((-elapsed / 1000) * FOLLOW));
      drawn = Math.abs(goal - next) < 0.3 ? goal : next;
      if (drawn === known) return false;
      known = drawn;
      place();
      view.dispatchEvent(new view.Event(MOTION_REFRESH_EVENT));
      return true;
    },
    end: release,
  };
}

/**
 * Draws the page back while the visitor scrolls through its overview, then in again on whatever
 * follows. The page's own HTML and the surface are given the same camera, so words, pieces and gold
 * keep their places; the overview's own words and the header stay in the window. Compositions are
 * whole throughout (`data-held`, read by `CompositionMotion`).
 */
function overviewOf(view: Window, page: HTMLElement) {
  const element = page.hasAttribute('data-scrolls') ? page.querySelector<HTMLElement>('[data-overview]') : null;
  /** Everything but the overview, the header and the surface: what the camera moves over. */
  const world: HTMLElement[] = [];
  for (let node = element; node && node !== page; node = node.parentElement) {
    for (const other of node.parentElement!.children) if (other !== node && !other.matches('header, .mended-surface, style, script')) world.push(other as HTMLElement);
  }
  let origins: [number, number][] | null = null;
  const rest = () => {
    if (!origins) return;
    origins = null;
    page.removeAttribute('data-held');
    for (const name of ['--far', '--edge']) element?.style.removeProperty(name);
    for (const other of world) { other.style.removeProperty('transform'); other.style.removeProperty('transform-origin'); }
  };
  const ease = (from: number, to: number, value: number) => { const t = Math.min(1, Math.max(0, (value - from) / (to - from))); return t * t * (3 - 2 * t); };
  return {
    rest,
    /** The camera for a page whose top is at `top` in the window; null while it is seen from where it is read. */
    at(top: number, width: number): { centre: [number, number]; scale: number } | null {
      if (!element || width < FAR.wide) { rest(); return null; }
      const tall = view.innerHeight;
      const box = element.getBoundingClientRect();
      const start = box.top - top;
      const read = -top + tall / 2;
      // Read through once whatever follows it has nearly reached the top; that starts inside the overview's own foot.
      const through = (tall - box.top) / (box.height - tall * 0.37);
      const far = ease(0.02, 0.36, through) * (1 - ease(0.66, 0.98, through));
      if (far <= 0.0005) { rest(); return null; }
      if (!origins) {
        origins = world.map((other) => { const at = other.getBoundingClientRect(); return [at.left, at.top - top]; });
        page.setAttribute('data-held', '');
        world.forEach((other, index) => { other.style.transformOrigin = `${-origins![index]![0]}px ${-origins![index]![1]}px`; });
      }
      const scale = Math.pow(FAR.scale, far);
      // The foot of what came before stands at the foot of the window, drifting on a little as it is seen.
      const aim: [number, number] = [width / 2 - ((FAR.across - 0.5) * width) / FAR.scale, start - (tall * (0.5 + 0.12 * (1 - through))) / FAR.scale];
      const centre: [number, number] = [width / 2 + (aim[0] - width / 2) * far, read + (aim[1] - read) * far];
      const move = `translate3d(${width / 2 - centre[0] * scale}px, ${-top + tall / 2 - centre[1] * scale}px, 0) scale(${scale})`;
      for (const other of world) other.style.transform = move;
      element.style.setProperty('--far', far.toFixed(3));
      element.style.setProperty('--edge', `${Math.max(0, width / 2 - centre[0] * scale).toFixed(1)}px`);
      return { centre, scale };
    },
  };
}
