'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

/** Asking the controller to measure again without a scroll (a stage was added or changed). */
export const MOTION_REFRESH_EVENT = 'composition-motion:refresh';

/** Longest follow delay, in milliseconds, at `smoothing` 1. */
const MAX_LAG_MS = 250;

/**
 * One driver for every motion stage on the page (`[data-motion-stage]`, from `DocumentStage`).
 * It reads the scroll position and writes each stage's `--kg-progress`; nothing re-renders, and the
 * page scrolls natively: no scroll is captured, slowed, snapped or pinned. Progress follows the
 * scroll with a short, critically damped lag (`smoothing`), so a flick still lands exactly where the
 * scroll position says, and scrolling back returns the same states in reverse.
 *
 * A stage with a manual progress (`data-motion-manual`) is left alone. With reduced motion every
 * stage is set whole and nothing is followed.
 */
export function CompositionMotion() {
  const pathname = usePathname();
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let stop = () => {};
    const start = () => {
      stop();
      stop = drive(reduced.matches);
    };
    start();
    reduced.addEventListener('change', start);
    return () => {
      reduced.removeEventListener('change', start);
      stop();
    };
  }, [pathname]);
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

function drive(reduced: boolean): () => void {
  const shown = new WeakMap<HTMLElement, number>();
  let frame = 0;
  let last = 0;

  const tick = (now: number) => {
    frame = 0;
    const elapsed = last ? Math.min(64, now - last) : 16;
    last = now;
    let following = false;
    for (const stage of document.querySelectorAll<HTMLElement>('[data-motion-stage]')) {
      if (stage.hasAttribute('data-motion-manual')) {
        shown.delete(stage);
        continue;
      }
      const { scrollAnchor, scrollStart, scrollEnd, scrollSmoothing } = stage.dataset;
      const goal = reduced ? 1 : scrollProgress(scrollAnchor, Number(scrollStart), Number(scrollEnd), {
        scrollY: window.scrollY,
        viewport: window.innerHeight,
        top: stage.getBoundingClientRect().top,
      });
      const lag = reduced ? 0 : Number(scrollSmoothing ?? 0) * MAX_LAG_MS;
      const previous = shown.get(stage);
      let next = previous === undefined || lag === 0 ? goal : previous + (goal - previous) * (1 - Math.exp(-elapsed / lag));
      if (Math.abs(goal - next) < 0.0005) next = goal;
      else following = true;
      shown.set(stage, next);
      stage.style.setProperty('--kg-progress', next.toFixed(4));
      stage.setAttribute('data-motion-live', '');
    }
    if (following) request();
    else last = 0;
  };

  const request = () => {
    if (!frame) frame = window.requestAnimationFrame(tick);
  };

  request();
  window.addEventListener('scroll', request, { passive: true });
  window.addEventListener('resize', request, { passive: true });
  window.addEventListener(MOTION_REFRESH_EVENT, request);
  return () => {
    window.removeEventListener('scroll', request);
    window.removeEventListener('resize', request);
    window.removeEventListener(MOTION_REFRESH_EVENT, request);
    window.cancelAnimationFrame(frame);
    for (const stage of document.querySelectorAll<HTMLElement>('[data-motion-stage]')) {
      if (stage.hasAttribute('data-motion-manual')) continue;
      stage.style.removeProperty('--kg-progress');
      stage.removeAttribute('data-motion-live');
    }
  };
}
