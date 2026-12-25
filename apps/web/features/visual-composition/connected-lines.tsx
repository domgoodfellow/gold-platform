'use client';

import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { ConnectedDocument } from '@/lib/domain/public-site/connected-sections';
import { breakpointFor, resolveNetwork, segmentData, type Measurement, type Network, type Segment } from './connected-geometry';

/** The renderer's own marks inside a component, never authored: its divider and its item rows. */
const DIVIDER = '.vd-demo-title, .vd-item-heading';
const ITEM = '.vd-demo-item';

/** Where every component, divider, item row and section is, relative to the stage's top left. */
function measure(stage: HTMLElement): Measurement {
  const origin = stage.getBoundingClientRect();
  const components: Measurement['components'] = {};
  for (const element of stage.querySelectorAll<HTMLElement>('[data-cs-component]')) {
    const box = element.getBoundingClientRect();
    const divider = element.dataset.surface === 'panel' ? element.querySelector(DIVIDER) : null;
    components[element.dataset.csComponent!] = {
      box: { x: box.left - origin.left, y: box.top - origin.top, width: box.width, height: box.height },
      // The rule is the divider's bottom border: its middle, so a line drawn on it covers it.
      divider: divider ? divider.getBoundingClientRect().bottom - origin.top - 0.5 : null,
      items: [...element.querySelectorAll(ITEM)].map((item) => {
        const row = item.getBoundingClientRect();
        return row.top + row.height / 2 - origin.top;
      }),
    };
  }
  const bands: Measurement['bands'] = {};
  for (const element of stage.querySelectorAll<HTMLElement>('[data-cs-band]')) {
    const box = element.getBoundingClientRect();
    bands[element.dataset.csBand!] = { top: box.top - origin.top, bottom: box.bottom - origin.top };
  }
  return { width: origin.width, height: origin.height, components, bands };
}

/** Where a piece that reaches the page's edge fades: from the edge inwards, over at most 3rem. */
function edgeFade(segment: Segment, width: number): { from: number; to: number } | null {
  const reach = Math.min(48, Math.abs(segment.to.x - segment.from.x) * 0.8);
  for (const edge of [0, width]) {
    if (Math.abs(segment.from.x - edge) < 0.5 || Math.abs(segment.to.x - edge) < 0.5) {
      return { from: edge, to: edge === 0 ? reach : width - reach };
    }
  }
  return null;
}

/**
 * The network over connected sections, drawn in CSS pixels from the components' measured places.
 * It measures again whenever the stage or any component changes size (a new width, wrapped text,
 * loaded fonts), so the lines follow the layout rather than fixed coordinates. Every gold piece is
 * one SVG line whose drawn length follows `--kg-progress` in CSS, so nothing re-renders as the
 * reader scrolls; a bright head runs at the front of the gold while it travels.
 *
 * Until it has measured (and without JavaScript) nothing is drawn: the content stands on its own.
 */
export function ConnectedLines({ id, document }: { id: string; document: ConnectedDocument }) {
  const svg = useRef<SVGSVGElement>(null);
  const [drawn, setDrawn] = useState<{ width: number; height: number; network: Network } | null>(null);

  useLayoutEffect(() => {
    const stage = svg.current?.closest<HTMLElement>('[data-cs-stage]');
    if (!stage) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const rem = Number.parseFloat(getComputedStyle(window.document.documentElement).fontSize) || 16;
      const measurement = measure(stage);
      setDrawn({ width: measurement.width, height: measurement.height, network: resolveNetwork(document, measurement, breakpointFor(measurement.width, rem)) });
    };
    const request = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    // Where size changes cannot be watched, the window's own resizes still are.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(request);
    observer?.observe(stage);
    for (const element of stage.querySelectorAll('[data-cs-component], [data-cs-band]')) observer?.observe(element);
    if (!observer) window.addEventListener('resize', request);
    void window.document.fonts?.ready.then(request);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', request);
      window.cancelAnimationFrame(frame);
    };
  }, [document]);

  const segments = drawn?.network.segments ?? [];
  const fades = segments.map((segment) => edgeFade(segment, drawn?.width ?? 0));
  const masked = (index: number) => (fades[index] ? `url(#${id}-fade-${index})` : undefined);
  return (
    <svg
      ref={svg}
      className="cs-lines"
      width={drawn?.width ?? 0}
      height={drawn?.height ?? 0}
      viewBox={drawn ? `0 0 ${drawn.width} ${drawn.height}` : undefined}
      aria-hidden
      focusable="false"
      data-breakpoint={drawn?.network.breakpoint}
      data-cs-lines={id}
    >
      <defs>
        {/* A line that runs out to the page's edge fades into the page there; nothing else fades. */}
        {fades.map((fade, index) => (fade ? (
          <mask key={index} id={`${id}-fade-${index}`} maskUnits="userSpaceOnUse" x={0} y={0} width={drawn!.width} height={drawn!.height}>
            <linearGradient id={`${id}-fade-${index}-ramp`} gradientUnits="userSpaceOnUse" x1={fade.from} y1={0} x2={fade.to} y2={0}>
              <stop offset="0" stopColor="#fff" stopOpacity="0" />
              <stop offset="1" stopColor="#fff" />
            </linearGradient>
            <rect x={0} y={0} width={drawn!.width} height={drawn!.height} fill={`url(#${id}-fade-${index}-ramp)`} />
          </mask>
        ) : null))}
      </defs>
      <g className="cs-cracks">
        {/* Every line is a crack before the gold reaches it; a crack line stays one. */}
        {segments.map((segment, index) => <path key={index} d={segmentData(segment)} className="cs-crack" data-path={segment.path} mask={masked(index)} />)}
      </g>
      <g className="cs-gold">
        {segments.map((segment, index) => {
          if (segment.style !== 'gold') return null;
          const style = { '--s': segment.start, '--r': segment.rate, '--len': `${Math.round(segment.length * 100) / 100}px` } as CSSProperties;
          return (
            <g key={index} style={style} data-path={segment.path} mask={masked(index)}>
              <path d={segmentData(segment)} className="cs-gold-line" />
              <path d={segmentData(segment)} className="cs-gold-head" />
            </g>
          );
        })}
      </g>
    </svg>
  );
}
