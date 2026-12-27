'use client';

import { createContext, useContext, useEffect } from 'react';
import { usePathname } from 'next/navigation';

/** Asking the controller to measure again without a scroll (a stage was added or changed). */
export const MOTION_REFRESH_EVENT = 'composition-motion:refresh';

/** The window whose scroll is followed: this page's own, or a preview frame's, which Studio plays a draft in. */
export const MotionWindow = createContext<(Window & typeof globalThis) | null>(null);

/** Longest follow delay, in milliseconds, at `smoothing` 1. */
const MAX_LAG_MS = 250;

/**
 * One driver for everything on a page that follows the scroll: every motion stage
 * (`[data-motion-stage]`, from `DocumentStage`), and an ordinary page's own flow and arrivals
 * (`.site-flow` and `[data-arrives]`, from `SectionFlow` and `SectionPlace`; see `sectionMotion`).
 * It reads the scroll position and writes each stage's `--vc-progress`; nothing re-renders, and the
 * page scrolls natively: no scroll is captured, slowed or snapped. A flow holds a section in the
 * window with sticky positioning while the page scrolls on underneath, and nothing else does. Progress follows the
 * scroll with a short, critically damped lag (`smoothing`), so a flick still lands exactly where the
 * scroll position says, and scrolling back returns the same states in reverse.
 *
 * A stage with a manual progress (`data-motion-manual`) is left alone. With reduced motion every
 * stage is set whole and nothing is followed.
 */
export function CompositionMotion() {
  const pathname = usePathname();
  const framed = useContext(MotionWindow);
  useEffect(() => {
    const view = framed ?? window;
    const reduced = view.matchMedia('(prefers-reduced-motion: reduce)');
    let stop = () => {};
    const start = () => {
      stop();
      stop = drive(view, reduced.matches);
    };
    start();
    reduced.addEventListener('change', start);
    return () => {
      reduced.removeEventListener('change', start);
      stop();
    };
  }, [pathname, framed]);
  return null;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Where the scroll position puts a stage, from 0 to 1. */
export function scrollProgress(
  anchor: string | undefined,
  start: number,
  end: number,
  measure: { scrollY: number; viewport: number; top: number },
): number {
  if (end === start) return 1;
  if (anchor === 'page-top') return clamp((measure.scrollY / measure.viewport - start) / (end - start), 0, 1);
  return clamp((start - measure.top / measure.viewport) / (start - end), 0, 1);
}

function drive(view: Window & typeof globalThis, reduced: boolean): () => void {
  const shown = new WeakMap<HTMLElement, number>();
  const sections = sectionMotion(view, reduced);
  let frame = 0;
  let last = 0;

  const tick = (now: number) => {
    frame = 0;
    const elapsed = last ? Math.min(64, now - last) : 16;
    last = now;
    let following = false;
    for (const stage of view.document.querySelectorAll<HTMLElement>('[data-motion-stage]')) {
      // A page that stops for its pieces (`data-camera`) says itself how far each has come.
      if (stage.hasAttribute('data-motion-manual') || stage.closest('[data-camera]')) {
        shown.delete(stage);
        continue;
      }
      const { scrollAnchor, scrollStart, scrollEnd, scrollSmoothing } = stage.dataset;
      // A page seen from further away (`data-held`) is whole: nothing is where the window would say.
      const goal = reduced || stage.closest('[data-held]') ? 1 : scrollProgress(scrollAnchor, Number(scrollStart), Number(scrollEnd), {
        scrollY: view.scrollY,
        viewport: view.innerHeight,
        top: stage.getBoundingClientRect().top,
      });
      const lag = reduced ? 0 : Number(scrollSmoothing ?? 0) * MAX_LAG_MS;
      const previous = shown.get(stage);
      let next = previous === undefined || lag === 0 ? goal : previous + (goal - previous) * (1 - Math.exp(-elapsed / lag));
      if (Math.abs(goal - next) < 0.0005) next = goal;
      else following = true;
      shown.set(stage, next);
      stage.style.setProperty('--vc-progress', next.toFixed(4));
      stage.setAttribute('data-motion-live', '');
    }
    if (sections.update(elapsed)) following = true;
    if (following) request();
    else last = 0;
  };

  const request = () => {
    if (!frame) frame = view.requestAnimationFrame(tick);
  };

  sections.start(request);
  request();
  view.addEventListener('scroll', request, { passive: true });
  view.addEventListener('resize', request, { passive: true });
  view.addEventListener(MOTION_REFRESH_EVENT, request);
  return () => {
    view.removeEventListener('scroll', request);
    view.removeEventListener('resize', request);
    view.removeEventListener(MOTION_REFRESH_EVENT, request);
    view.cancelAnimationFrame(frame);
    sections.stop();
    for (const stage of view.document.querySelectorAll<HTMLElement>('[data-motion-stage]')) {
      if (stage.hasAttribute('data-motion-manual')) continue;
      stage.style.removeProperty('--vc-progress');
      stage.removeAttribute('data-motion-live');
    }
  };
}

/** How far the page scrolls while one section hands over to the next, in window heights. */
const HANDOVER = 1.3;
/** The share of a handover, at each end, in which nothing moves, so every section comes to rest. */
const REST = 0.16;
/** A flow needs a wide window; below it the sections simply follow one another. */
const WIDE = '(min-width: 64rem)';
/** How far into the window a section's top comes before the section arrives. */
const ARRIVAL_LINE = 0.86;

/**
 * Where a flow stands after `scrolled` pixels: the section in the window, how far it has been read
 * (`read`, for a section taller than the window), and how far the next has taken over (0 to 1).
 * A section is always read to its end before the next one starts.
 */
export function flowPosition(overflows: readonly number[], handover: number, scrolled: number): { index: number; read: number; next: number } {
  let left = Math.max(0, scrolled);
  const last = overflows.length - 1;
  for (let index = 0; index < last; index += 1) {
    const overflow = overflows[index]!;
    if (left <= overflow) return { index, read: left, next: 0 };
    left -= overflow;
    if (left < handover) return { index, read: overflow, next: left / handover };
    left -= handover;
  }
  return { index: Math.max(0, last), read: Math.min(left, overflows[last] ?? 0), next: 0 };
}

/** How far to scroll a flow to have a section in the window, at its top. */
export function flowOffset(overflows: readonly number[], handover: number, index: number): number {
  return overflows.slice(0, index).reduce((sum, overflow) => sum + overflow + handover, 0);
}

interface Flow {
  element: HTMLElement;
  kind: string;
  track: HTMLElement;
  items: HTMLElement[];
  overflows: number[];
  handover: number;
  /** The position drawn, which follows the scroll with a short lag; null until first drawn. */
  drawn: number | null;
}

/**
 * An ordinary page's flow and arrivals. Everything it hides, it hides itself: the server's markup
 * shows every section, so a page without JavaScript, or with reduced motion, is complete.
 */
function sectionMotion(view: Window & typeof globalThis, reduced: boolean) {
  const wide = view.matchMedia(WIDE);
  let flows: Flow[] = [];
  let request = () => {};
  const waiting = new Set<HTMLElement>();
  const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => { measure(); request(); });

  const reset = () => {
    for (const { element, track, items } of flows) {
      element.removeAttribute('data-flow-live');
      for (const name of ['--flow-width', '--flow-content', 'height']) element.style.removeProperty(name);
      track.style.removeProperty('transform');
      for (const item of items) for (const name of ['--flow-item', 'transform', 'opacity', 'visibility']) item.style.removeProperty(name);
    }
  };

  const measure = () => {
    if (!flows.length) return;
    if (reduced || !wide.matches) { reset(); return; }
    const viewport = view.innerHeight;
    for (const flow of flows) {
      const { element, kind, items } = flow;
      const parent = element.parentElement!;
      const frame = view.getComputedStyle(parent);
      element.style.setProperty('--flow-width', `${view.document.documentElement.clientWidth}px`);
      element.style.setProperty('--flow-content', `${parent.clientWidth - parseFloat(frame.paddingLeft) - parseFloat(frame.paddingRight)}px`);
      element.setAttribute('data-flow-live', '');
      const heights = items.map((item) => item.offsetHeight);
      if (kind === 'stack') {
        items.forEach((item, index) => item.style.setProperty('--flow-item', `${heights[index]}px`));
        continue;
      }
      flow.overflows = heights.map((height) => Math.max(0, height - viewport));
      flow.handover = viewport * HANDOVER;
      element.style.height = `${viewport + flowOffset(flow.overflows, flow.handover, items.length - 1) + (flow.overflows.at(-1) ?? 0)}px`;
    }
  };

  const live = (flow: Flow) => flow.element.hasAttribute('data-flow-live');

  /** Draws a sideways or fading flow at its scroll position. True while it is still catching up. */
  const draw = (flow: Flow, elapsed: number): boolean => {
    const goal = -flow.element.getBoundingClientRect().top;
    const next = flow.drawn === null || Math.abs(goal - flow.drawn) > view.innerHeight * 2 ? goal : flow.drawn + (goal - flow.drawn) * (1 - Math.exp(-elapsed / 90));
    flow.drawn = Math.abs(goal - next) < 0.5 ? goal : next;
    const position = flowPosition(flow.overflows, flow.handover, flow.drawn);
    const moving = clamp((position.next - REST) / (1 - 2 * REST), 0, 1);
    const eased = moving * moving * (3 - 2 * moving);
    if (flow.kind === 'sideways') flow.track.style.transform = `translate3d(${(-(position.index + eased) * 100).toFixed(3)}%, 0, 0)`;
    flow.items.forEach((item, index) => {
      const read = index < position.index ? flow.overflows[index]! : index === position.index ? position.read : 0;
      item.style.transform = read ? `translate3d(0, ${-read}px, 0)` : '';
      if (flow.kind !== 'fade') return;
      const opacity = index === position.index ? 1 : index === position.index + 1 ? eased : 0;
      item.style.opacity = opacity === 1 ? '' : opacity.toFixed(3);
      item.toggleAttribute('data-flow-away', opacity < 0.5);
    });
    return flow.drawn !== goal;
  };

  const arrive = () => {
    if (!waiting.size) return;
    const viewport = view.innerHeight;
    const width = view.innerWidth;
    const ended = view.scrollY + viewport >= view.document.documentElement.scrollHeight - 2;
    for (const element of waiting) {
      const flow = flows.find((entry) => entry.kind !== 'stack' && live(entry) && entry.element.contains(element));
      const box = element.getBoundingClientRect();
      const item = flow?.kind === 'fade' ? element.closest('.site-flow-item') : null;
      const near = item ? !item.hasAttribute('data-flow-away') && box.top < viewport
        : flow ? box.top < viewport && box.left < width * 0.7
          : ended || box.top < viewport * ARRIVAL_LINE;
      if (!near) continue;
      waiting.delete(element);
      element.removeAttribute('data-waiting');
    }
  };

  /** Brings the section holding `target` into the window: a flow's own layout hides where it is from the browser. */
  const reveal = (target: Element | null) => {
    if (!target) return;
    const arriving = target.closest<HTMLElement>('[data-waiting]');
    if (arriving) { waiting.delete(arriving); arriving.removeAttribute('data-waiting'); }
    const flow = flows.find((entry) => live(entry) && entry.element.contains(target));
    const index = flow?.items.findIndex((item) => item.contains(target)) ?? -1;
    if (!flow || index < 0) return;
    const top = flow.element.getBoundingClientRect().top + view.scrollY;
    if (flow.kind === 'stack') {
      // A covered section keeps its place in the page: its own offset is the sum of those before it.
      const before = flow.items.slice(0, index).reduce((sum, item) => sum + item.offsetHeight, 0);
      const inside = Math.max(0, offsetWithin(target, flow.items[index]!) - view.innerHeight * 0.4);
      view.scrollTo({ top: top + before + Math.min(inside, Math.max(0, flow.items[index]!.offsetHeight - view.innerHeight)), behavior: 'instant' });
      return;
    }
    const inside = Math.min(flow.overflows[index]!, Math.max(0, offsetWithin(target, flow.items[index]!) - view.innerHeight * 0.4));
    view.scrollTo({ top: top + flowOffset(flow.overflows, flow.handover, index) + inside, behavior: 'instant' });
  };

  const onFocus = (event: FocusEvent) => {
    const target = event.target instanceof view.Element ? event.target : null;
    // Only a keyboard moves focus to something out of sight; a pointer is already on what it pressed.
    if (target?.matches(':focus-visible')) reveal(target);
  };
  const fromHash = () => {
    const name = decodeURIComponent(view.location.hash.slice(1));
    const target = name ? view.document.getElementById(name) : null;
    if (target?.closest('.site-flow, [data-waiting]')) reveal(target);
  };
  // The router moves to an anchor in its own time and announces nothing, and pressing a link to the
  // address already shown changes nothing: wait for the address, then correct where it landed.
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
  const onResize = () => { measure(); request(); };

  return {
    start(next: () => void) {
      request = next;
      flows = [...view.document.querySelectorAll<HTMLElement>('.site-flow')].map((element) => {
        const track = element.querySelector<HTMLElement>('.site-flow-track')!;
        return { element, kind: element.dataset.flow ?? '', track, items: [...track.children] as HTMLElement[], overflows: [], handover: 0, drawn: null };
      });
      measure();
      for (const flow of flows) for (const item of flow.items) sizes?.observe(item);
      if (!reduced) {
        for (const element of view.document.querySelectorAll<HTMLElement>('[data-arrives]')) {
          // What is already in the window stays: a page never hides what a visitor is reading.
          const box = element.getBoundingClientRect();
          if (box.top < view.innerHeight && box.left < view.innerWidth && !element.closest('.site-flow-item:not(:first-child)')) continue;
          element.setAttribute('data-waiting', '');
          waiting.add(element);
        }
      }
      wide.addEventListener('change', onResize);
      view.addEventListener('resize', onResize, { passive: true });
      view.addEventListener('hashchange', fromHash);
      view.document.addEventListener('focusin', onFocus);
      view.document.addEventListener('click', onClick);
      if (view.location.hash) fromHash();
    },
    update(elapsed: number): boolean {
      let following = false;
      for (const flow of flows) if (flow.kind !== 'stack' && live(flow) && draw(flow, elapsed)) following = true;
      arrive();
      return following;
    },
    stop() {
      sizes?.disconnect();
      wide.removeEventListener('change', onResize);
      view.removeEventListener('resize', onResize);
      view.removeEventListener('hashchange', fromHash);
      view.document.removeEventListener('focusin', onFocus);
      view.document.removeEventListener('click', onClick);
      reset();
      for (const element of waiting) element.removeAttribute('data-waiting');
      waiting.clear();
    },
  };
}

/** How far down its section a target is, whatever transforms the flow has applied. */
function offsetWithin(target: Element, item: HTMLElement): number {
  return target.getBoundingClientRect().top - item.getBoundingClientRect().top;
}
