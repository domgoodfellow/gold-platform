'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { cutPieces, mend, restingPieces, type Box, type MendedPiece } from './mended-geometry';
import { CLOCK_LIMIT, createMendedRenderer, MOVING_LIMIT, type MendedLook, type MendedPose, type MendedRenderer } from './mended-renderer';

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
  light: { stone: ['#dcdfe5', '#eceef2', '#d9dfe8', '#ebe5da', '#e2e5ea', '#9aa1ad'], metal: ['#6b4210', '#b07a22', '#d9a73f', '#fff0bd'], stoneFinish: [0.5, 0.35, 0.2, 0.42], metalFinish: [1, 0.35, 0.3, 0.12] },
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

interface Arrival { piece: number; surface: HTMLElement; stage: Stage; drawn: string }
interface Stage { element: HTMLElement; clock: number; progress: number; laid: number }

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

const WORDS = 'h1,h2,h3,h4,p,li,dt,dd,summary,figure,form,img,table,a,button';

/** The page's pieces and words as they stand now, in the page's own pixels. */
function survey(page: HTMLElement, reduced: boolean) {
  const view = page.ownerDocument.defaultView!;
  const origin = page.getBoundingClientRect();
  const within = (rect: DOMRect): Box => [rect.left - origin.left, rect.top - origin.top, rect.right - origin.left, rect.bottom - origin.top];
  const pieces: MendedPiece[] = [];
  const quiet: Box[] = [];
  const stages: Stage[] = [];
  const arrivals: Arrival[] = [];

  for (const group of page.querySelectorAll<HTMLElement>('.fg')) {
    const [left, top, right, bottom] = within(group.getBoundingClientRect());
    const [width, height] = [right - left, bottom - top];
    if (!width || !height) continue;
    const stageElement = group.closest<HTMLElement>('[data-motion-stage]');
    const moves = stageElement !== null && !reduced && !stageElement.hasAttribute('data-motion-still');
    let stage: Stage | null = null;
    const grid = view.getComputedStyle(group.querySelector('.fg-cells')!);
    const [columns, rows] = [grid.gridTemplateColumns, grid.gridTemplateRows].map((tracks) => tracks.split(' ').map(parseFloat)) as [number[], number[]];
    const cut = [...group.querySelectorAll<HTMLElement>('.fg-surface')].flatMap((surface) => {
      if (surface.dataset.material === 'ground') return [];
      const style = view.getComputedStyle(surface);
      const cell = areaOf(style.getPropertyValue('--area'), columns, rows, left, top);
      return cell ? [{ surface, style, cell }] : [];
    });
    const outlines = cutPieces(cut.map((entry) => entry.cell), `${group.dataset.fragmentGroup}`, origin.width < 600);
    for (const [index, { surface, style }] of cut.entries()) {
      const mover = surface.closest<HTMLElement>('[data-vc-fragment]');
      const [px, py] = style.transformOrigin.split(' ').map(parseFloat) as [number, number];
      const piece: MendedPiece = { outline: outlines[index]!, material: 1 + ((pieces.length * 3 + stages.length) % 4), arrives: null, pivot: [left + (px || width / 2), top + (py || height / 2)] };
      if (moves && mover && arrivals.length < MOVING_LIMIT && (stage || stages.length < CLOCK_LIMIT)) {
        if (!stage) { stage = { element: stageElement, clock: stages.length, progress: -1, laid: 0 }; stages.push(stage); }
        const values = view.getComputedStyle(mover);
        const end = Number(values.getPropertyValue('--vc-start')) + 1 / Number(values.getPropertyValue('--vc-rate'));
        piece.arrives = { clock: stage.clock, at: end * CLOCK_END };
        arrivals.push({ piece: pieces.length, surface, stage, drawn: '' });
      }
      pieces.push(piece);
    }
  }
  // Anything else the page sets into the stone: a form, a panel. It was always there.
  for (const slab of page.querySelectorAll<HTMLElement>('[data-slab]')) {
    const [x0, y0, x1, y1] = within(slab.getBoundingClientRect());
    if (x1 - x0 < 40 || y1 - y0 < 40) continue;
    // Broken across wherever one of its parts begins (`data-slab-break`).
    const cuts = [y0, ...[...slab.querySelectorAll('[data-slab-break]')].map((part) => within(part.getBoundingClientRect())[1]).filter((y) => y > y0 + 40 && y < y1 - 40), y1];
    for (const outline of cutPieces(cuts.slice(1).map((y, index) => [x0, cuts[index]!, x1, y]), `slab-${pieces.length}`, origin.width < 600)) pieces.push({ outline, material: 1 + ((pieces.length * 3) % 4), arrives: null, pivot: [x0, y0] });
  }
  for (const words of page.querySelectorAll<HTMLElement>(`:is(main, footer) :is(${WORDS})`)) {
    const cell = words.closest('.fg-cell');
    if (words.closest('[data-slab]') || (cell && !cell.querySelector(":scope > .fg-surface[data-material='ground']"))) continue;
    const range = page.ownerDocument.createRange();
    range.selectNodeContents(words);
    const box = within(words.matches('img, form, table') ? words.getBoundingClientRect() : range.getBoundingClientRect());
    if (box[2] - box[0] > 1 && box[3] - box[1] > 1) quiet.push([box[0] - 26, box[1] - 18, box[2] + 26, box[3] + 20]);
  }
  return { width: Math.round(origin.width), height: Math.round(origin.height), pieces, quiet: merged(quiet), stages, arrivals };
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
  let restless = true;
  let gone = false;

  const overview = overviewOf(view, page);

  const measure = () => {
    if (gone) return;
    // Everything is measured where the page lays it out, so never through the view from further away.
    overview.rest();
    // A piece on its way is measured where it belongs: outlines come from the group, never the piece.
    laid = survey(page, reducedMotion.matches);
    poses.clear();
    clocks.fill(99);
    if (laid.width < 2 || laid.height < 2) return;
    // Beside compositions the stone is broken enough; a page of words gets small repairs of its own.
    const resting = laid.pieces.length > 3 ? [] : restingPieces({ seed: page.ownerDocument.title, width: laid.width, height: laid.height, quiet: laid.quiet, pieces: laid.pieces });
    renderer.load(mend({ seed: page.ownerDocument.title, width: laid.width, height: laid.height, pieces: [...laid.pieces, ...resting], quiet: laid.quiet }));
    restless = true;
    request();
  };

  /** Reads where the page has each arriving piece now; true while anything moved. */
  const follow = (elapsed: number): boolean => {
    let moving = false;
    for (const stage of laid!.stages) {
      const progress = Number(view.getComputedStyle(stage.element).getPropertyValue('--vc-progress')) || 0;
      const before = stage.laid;
      stage.laid = progress >= 0.999 ? Math.min(LAYING, stage.laid + elapsed / 900) : 0;
      clocks[stage.clock] = progress * CLOCK_END + stage.laid;
      if (progress === stage.progress) { if (before !== stage.laid) moving = true; continue; }
      stage.progress = progress;
      moving = true;
      for (const arrival of laid!.arrivals) {
        if (arrival.stage !== stage) continue;
        const style = view.getComputedStyle(arrival.surface);
        const [x = 0, y = 0] = style.translate === 'none' ? [] : style.translate.split(' ').map(parseFloat);
        const turn = style.rotate === 'none' ? 0 : (parseFloat(style.rotate) * Math.PI) / 180;
        poses.set(arrival.piece, { x, y, turn, lift: Math.min(1, (Math.hypot(x, y) + Math.abs(turn) * 200) / 90) });
      }
    }
    return moving;
  };

  const draw = (now: number) => {
    frame = 0;
    if (!laid || gone) return;
    const elapsed = Math.min(64, now - last);
    last = now;
    const moving = follow(elapsed);
    const steering = Math.abs(aim[0] - light[0]) + Math.abs(aim[1] - light[1]) > 0.002;
    // In an editor's canvas the window is the whole page: it is drawn when it changes, not for the light alone.
    const calm = reducedMotion.matches || view.innerHeight > WHOLE_PAGE;
    if (restless || moving || steering || (!calm && now - drawnAt > 1000 / RESTING_FPS)) {
      restless = false;
      drawnAt = now;
      for (const axis of [0, 1] as const) light[axis] += (aim[axis] - light[axis]) * (1 - Math.exp(-elapsed / 310));
      const top = page.getBoundingClientRect().top;
      const away = calm ? null : overview.at(top, laid.width);
      const height = away ? view.innerHeight : Math.min(laid.height, Math.ceil(view.innerHeight * (1 + 2 * OVERSCAN)));
      const from = away ? -top : Math.round(Math.min(Math.max(0, laid.height - height), Math.max(0, -top - view.innerHeight * OVERSCAN)));
      // In a preview as tall as its content the window is the whole page: keep the drawing within reason.
      // A page shown as a picture of itself is drawn near the size it is seen at, or its fine gold breaks into dots.
      const shown = view.frameElement ? view.frameElement.getBoundingClientRect().width / view.innerWidth : 1;
      const scale = Math.min(view.devicePixelRatio || 1, 1.5, shown < 0.3 ? shown * 2 * (view.devicePixelRatio || 1) : 8, 8000 / height, Math.sqrt(9e6 / (laid.width * height)));
      canvas.style.width = `${laid.width}px`;
      canvas.style.height = `${height}px`;
      canvas.style.transform = `translate3d(0, ${from}px, 0)`;
      renderer.resize(Math.round(laid.width * scale), Math.round(height * scale));
      renderer.draw({
        centre: away ? away.centre : [laid.width / 2, from + height / 2], scale: scale * (away?.scale ?? 1), light, clocks,
        window: away ? [...away.centre, view.innerHeight / away.scale] : [laid.width / 2, -top + view.innerHeight / 2, view.innerHeight],
        seconds: now / 1000, shimmer: calm ? 0 : 1,
      }, look, poses);
      page.setAttribute('data-surface-live', '');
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
  const onLost = (event: Event) => { event.preventDefault(); page.removeAttribute('data-surface-live'); gone = true; };

  // A page opened part of the way down is measured before anything is drawn from further away.
  measure();
  const sizes = new view.ResizeObserver(later);
  sizes.observe(page);
  for (const child of page.children) sizes.observe(child);
  // Moving, reshaping or rewriting a piece changes no size; the motion controller's own writes are not a change.
  const changes = new view.MutationObserver((records) => {
    if (records.some(({ type, target, attributeName }) => type === 'childList' ? !canvas.parentElement?.contains(target) : (target as Element).matches('.fg-surface, .fg-cell') || attributeName === 'data-motion-still')) later();
    else request();
  });
  changes.observe(page, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'data-motion-still'] });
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
    page.removeAttribute('data-surface-live');
    renderer.dispose();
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
