'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { boxOf, mend, restingPieces, type Box, type MendedPiece, type Pt } from './mended-geometry';
import { CLOCK_LIMIT, createMendedRenderer, MOVING_LIMIT, type MendedLook, type MendedPose, type MendedRenderer } from './mended-renderer';

/** How much taller than the window the drawing is, on each side, as a share of the window. */
const OVERSCAN = 0.25;
/** A composition's clock when it is whole; the gold beside its last pieces is laid after that, in time. */
const CLOCK_END = 2.5;
const LAYING = 1.2;
const LIGHT: [number, number] = [-0.32, -0.36];
/** Frames a second while nothing moves but the light along the gold. */
const RESTING_FPS = 30;

/** Obsidian and graphite joined with gold: the surface, four stones and the hollow, then the metal from dark to bright. */
const STONES = ['#131314', '#1e1e1f', '#121314', '#272523', '#1a1b1d', '#09090a'];
const METAL = ['#2b1808', '#8f5e25', '#d4a154', '#ffe6b3'];

type Colour = [number, number, number];
const colour = (hex: string): Colour => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as Colour;

/** The stone, and gold in the website's own shade where it chose one. */
export function mendedLook(gold?: string): MendedLook {
  const shade = (by: number, lift: number) => colour(gold!).map((value) => Math.min(1, value * by + lift));
  const metal = gold && /^#[0-9a-f]{6}$/.test(gold) ? [...shade(0.22, 0), ...shade(0.68, 0), ...shade(1, 0), ...shade(0.55, 0.45)] : METAL.flatMap(colour);
  return { stone: new Float32Array(STONES.flatMap(colour)), metal: new Float32Array(metal) };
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
    const stop = lay(view, page, canvas, renderer, mendedLook(gold));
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
    for (const surface of group.querySelectorAll<HTMLElement>('.fg-surface')) {
      if (surface.dataset.material === 'ground') continue;
      const style = view.getComputedStyle(surface);
      const outline = readOutline(style.clipPath, left, top, width, height);
      if (!outline) continue;
      const mover = surface.closest<HTMLElement>('[data-vc-fragment]');
      const [px, py] = style.transformOrigin.split(' ').map(parseFloat) as [number, number];
      const piece: MendedPiece = { outline, material: 1 + ((pieces.length * 3 + stages.length) % 4), arrives: null, pivot: [left + (px || width / 2), top + (py || height / 2)] };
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
  for (const words of page.querySelectorAll<HTMLElement>(`:is(main, footer) :is(${WORDS})`)) {
    const cell = words.closest('.fg-cell');
    if (cell && !cell.querySelector(":scope > .fg-surface[data-material='ground']")) continue;
    const range = page.ownerDocument.createRange();
    range.selectNodeContents(words);
    const box = within(words.matches('img, form, table') ? words.getBoundingClientRect() : range.getBoundingClientRect());
    if (box[2] - box[0] > 1 && box[3] - box[1] > 1) quiet.push([box[0] - 26, box[1] - 18, box[2] + 26, box[3] + 20]);
  }
  return { width: Math.round(origin.width), height: Math.round(origin.height), pieces, quiet: merged(quiet), stages, arrivals };
}

/** A computed `polygon()` as points on the page, its outer corners struck off so no piece is a plain rectangle. */
function readOutline(clip: string, left: number, top: number, width: number, height: number): Pt[] | null {
  const shares = [...clip.matchAll(/(-?[\d.]+)% (-?[\d.]+)%/g)].map((match): Pt => [Number(match[1]), Number(match[2])]);
  if (shares.length < 3) return null;
  const points = shares.map(([x, y]): Pt => [left + (x * width) / 100, top + (y * height) / 100]);
  const [x0, y0, x1, y1] = boxOf(points);
  const cut = Math.min(54, (x1 - x0) * 0.2, (y1 - y0) * 0.2);
  return points.flatMap((point, index) => {
    const [x, y] = shares[index]!;
    if ((x > 0.01 && x < 99.99) || (y > 0.01 && y < 99.99)) return [point];
    const toward = (other: Pt): Pt => { const length = Math.hypot(other[0] - point[0], other[1] - point[1]) || 1; const by = Math.min(cut, length * 0.6); return [point[0] + ((other[0] - point[0]) / length) * by, point[1] + ((other[1] - point[1]) / length) * by]; };
    return [toward(points.at(index - 1)!), toward(points[(index + 1) % points.length]!)];
  });
}

/** Boxes that sit inside another add nothing. */
function merged(boxes: Box[]): Box[] {
  const kept: Box[] = [];
  for (const box of boxes.sort((a, b) => (b[2] - b[0]) * (b[3] - b[1]) - (a[2] - a[0]) * (a[3] - a[1]))) {
    if (!kept.some((other) => box[0] >= other[0] && box[1] >= other[1] && box[2] <= other[2] && box[3] <= other[3])) kept.push(box);
  }
  return kept;
}

function lay(view: Window & typeof globalThis, page: HTMLElement, canvas: HTMLCanvasElement, renderer: MendedRenderer, look: MendedLook): () => void {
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

  const measure = () => {
    if (gone) return;
    // A piece on its way is measured where it belongs: outlines come from the group, never the piece.
    laid = survey(page, reducedMotion.matches);
    poses.clear();
    clocks.fill(99);
    if (laid.width < 2 || laid.height < 2) return;
    const resting = restingPieces({ seed: page.ownerDocument.title, width: laid.width, height: laid.height, quiet: laid.quiet, pieces: laid.pieces });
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
    const calm = reducedMotion.matches;
    if (restless || moving || steering || (!calm && now - drawnAt > 1000 / RESTING_FPS)) {
      restless = false;
      drawnAt = now;
      for (const axis of [0, 1] as const) light[axis] += (aim[axis] - light[axis]) * (1 - Math.exp(-elapsed / 310));
      const top = page.getBoundingClientRect().top;
      const height = Math.min(laid.height, Math.ceil(view.innerHeight * (1 + 2 * OVERSCAN)));
      const from = Math.round(Math.min(Math.max(0, laid.height - height), Math.max(0, -top - view.innerHeight * OVERSCAN)));
      // In a preview as tall as its content the window is the whole page: keep the drawing within reason.
      const scale = Math.min(view.devicePixelRatio || 1, 1.5, 8000 / height, Math.sqrt(12e6 / (laid.width * height)));
      canvas.style.width = `${laid.width}px`;
      canvas.style.height = `${height}px`;
      canvas.style.transform = `translate3d(0, ${from}px, 0)`;
      renderer.resize(Math.round(laid.width * scale), Math.round(height * scale));
      renderer.draw({
        centre: [laid.width / 2, from + height / 2], scale, light, clocks,
        window: [laid.width / 2, -top + view.innerHeight / 2, view.innerHeight],
        seconds: now / 1000, shimmer: calm ? 0 : 1,
      }, look, poses);
      page.setAttribute('data-surface-live', '');
    }
    if (!calm || moving) request();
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

  measure();
  const sizes = new view.ResizeObserver(later);
  sizes.observe(page);
  for (const child of page.children) sizes.observe(child);
  // Moving, reshaping or rewriting a piece changes no size; the motion controller's own writes are not a change.
  const changes = new view.MutationObserver((records) => {
    if (records.some(({ type, target }) => type === 'childList' ? !canvas.parentElement?.contains(target) : (target as Element).matches('.fg-surface, .fg-cell'))) later();
    else request();
  });
  changes.observe(page, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] });
  view.addEventListener('scroll', onScroll, { passive: true });
  view.addEventListener('resize', later, { passive: true });
  view.addEventListener('pointermove', onPointer, { passive: true });
  view.addEventListener('visibilitychange', request);
  reducedMotion.addEventListener('change', measure);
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
    canvas.removeEventListener('webglcontextlost', onLost);
    page.removeAttribute('data-surface-live');
    renderer.dispose();
  };
}
