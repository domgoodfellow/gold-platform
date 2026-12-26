'use client';

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Pause, Play } from 'lucide-react';
import type { SectionOf, WebsitePage, WebsiteSection } from '@/lib/domain/public-site/schema';
import { cx, FOCUS_RING } from '@/components/class-names';
import { retimePiece } from '@/features/visual-composition/authoring';
import { editedComposition } from './composition-section-editor';

/** Where the page is held: a composition, and how far through its movement. */
export type Playhead = { section: string; progress: number };

const SECONDS = 2.4;
const STEP = 0.02;
const between = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** The page's compositions whose pieces arrive, in order. */
export function movingCompositions(page: WebsitePage): SectionOf<'composition'>[] {
  return page.sections.filter((section): section is SectionOf<'composition'> => section.kind === 'composition' && section.document.motion.tracks.length > 0);
}

/**
 * When each piece lands, one composition after another as the page is scrolled. Dragging across the
 * lane holds the page at that moment, Play runs through it, and dragging a bar changes when its
 * piece travels; its gold is timed again to match. The arrow keys move a bar, and with Shift its end.
 */
export function Arrivals({ page, playhead, onPlayhead, selected, piece, onPiece, onSection }: {
  page: WebsitePage;
  playhead: Playhead | null;
  /** null: every composition whole. */
  onPlayhead: (playhead: Playhead | null) => void;
  /** The section selected, and the piece of it. */
  selected: string | null;
  piece: string | null;
  onPiece: (section: string, piece: string) => void;
  /** Absent while the draft cannot be edited. */
  onSection?: (section: WebsiteSection) => void;
}) {
  const sections = movingCompositions(page);
  const [playing, setPlaying] = useState(false);
  const lane = useRef<HTMLDivElement>(null);
  const drag = useRef<{ section: SectionOf<'composition'>; fragment: string; x: number; width: number; start: number; end: number } | null>(null);
  const at = playhead ? sections.findIndex((section) => section.id === playhead.section) : -1;
  const position = at < 0 ? null : at + playhead!.progress;
  const move = useRef({ onPlayhead, sections, position });
  useEffect(() => { move.current = { onPlayhead, sections, position }; });

  useEffect(() => {
    if (!playing) return undefined;
    let last = performance.now();
    let place = move.current.position ?? 0;
    let frame = window.requestAnimationFrame(function step(now: number) {
      const { sections: list, onPlayhead: hold } = move.current;
      place += (now - last) / 1000 / SECONDS;
      last = now;
      if (place >= list.length) { hold(null); setPlaying(false); return; }
      const index = Math.floor(place);
      hold({ section: list[index]!.id, progress: place - index });
      frame = window.requestAnimationFrame(step);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [playing]);

  const hold = (event: PointerEvent<HTMLElement>) => {
    const box = lane.current!.getBoundingClientRect();
    const place = between(((event.clientX - box.left) / box.width) * sections.length, 0, sections.length - 0.0001);
    const index = Math.floor(place);
    setPlaying(false);
    onPlayhead({ section: sections[index]!.id, progress: Math.round((place - index) * 1000) / 1000 });
  };
  const retime = (section: SectionOf<'composition'>, fragment: string, start: number, end: number) => {
    const result = retimePiece(section.document, fragment, { start: Math.round(start * 1000) / 1000, end: Math.round(end * 1000) / 1000 });
    if ('document' in result) onSection?.(editedComposition(section, result.document));
  };
  const press = (event: KeyboardEvent, section: SectionOf<'composition'>, fragment: string, start: number, end: number) => {
    const by = event.key === 'ArrowRight' ? STEP : event.key === 'ArrowLeft' ? -STEP : 0;
    if (!by) return;
    event.preventDefault();
    if (event.shiftKey) { retime(section, fragment, start, between(end + by, start + 0.05, 1)); return; }
    const shift = between(by, -start, 1 - end);
    retime(section, fragment, start + shift, end + shift);
  };

  return (
    <section aria-label="Arrivals" className="shrink-0 border-t border-border bg-surface px-4 pb-3 pt-2">
      <div className="flex items-center gap-2 text-xs">
        <button
          type="button" disabled={!sections.length} aria-label={playing ? 'Pause' : 'Play the arrivals'} onClick={() => { if (!playing && position === null) onPlayhead({ section: sections[0]!.id, progress: 0 }); setPlaying(!playing); }}
          className={cx('grid size-7 place-items-center rounded-md hover:bg-hover disabled:pointer-events-none disabled:opacity-40', FOCUS_RING)}
        >
          {playing ? <Pause aria-hidden className="size-3.5" /> : <Play aria-hidden className="size-3.5" />}
        </button>
        <h2 className="font-semibold">Arrivals</h2>
        <button type="button" disabled={position === null} onClick={() => { setPlaying(false); onPlayhead(null); }} className={cx('ml-auto shrink-0 rounded px-2 py-1 font-medium hover:bg-hover disabled:pointer-events-none disabled:opacity-40', FOCUS_RING)}>Show finished</button>
      </div>
      {sections.length ? <div className="relative mt-1" ref={lane}>
        <div title="Drag across to scrub. Drag a bar to change when its piece lands." className="flex cursor-col-resize touch-none border-t border-border" onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); hold(event); }} onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) hold(event); }}>
          {sections.map((section) => <span key={section.id} className="min-w-0 flex-1 select-none truncate border-l border-border py-1 pl-1.5 text-xs text-muted">{section.document.name}</span>)}
        </div>
        <div className="flex max-h-24 overflow-y-auto">
          {sections.map((section) => {
            const tracks = [...section.document.motion.tracks].sort((a, b) => a.start - b.start);
            const names = new Map(section.document.fragments.map((fragment) => [fragment.id, fragment.label]));
            return (
              <div key={section.id} className="relative min-w-0 flex-1 border-l border-border" style={{ height: `${Math.min(3, tracks.length) * 1.5 + 0.25}rem` }}>
                {tracks.map((track, index) => {
                  const name = names.get(track.fragment)!;
                  return (
                    <button
                      key={track.fragment} type="button" disabled={!onSection}
                      aria-label={`${name}: sets off at ${Math.round(track.start * 100)}%, lands at ${Math.round(track.end * 100)}%`}
                      aria-pressed={selected === section.id && piece === track.fragment}
                      onClick={() => onPiece(section.id, track.fragment)}
                      onKeyDown={(event) => press(event, section, track.fragment, track.start, track.end)}
                      onPointerDown={(event) => {
                        event.currentTarget.setPointerCapture(event.pointerId);
                        drag.current = { section, fragment: track.fragment, x: event.clientX, width: event.currentTarget.parentElement!.clientWidth, start: track.start, end: track.end };
                      }}
                      onPointerMove={(event) => {
                        const from = drag.current;
                        if (!from) return;
                        const shift = between((event.clientX - from.x) / from.width, -from.start, 1 - from.end);
                        if (Math.abs(event.clientX - from.x) > 2) retime(section, from.fragment, from.start + shift, from.end + shift);
                      }}
                      onPointerUp={() => { drag.current = null; }}
                      onPointerCancel={() => { drag.current = null; }}
                      className={cx('absolute h-5 cursor-grab touch-none truncate rounded border border-[#c99a4e] bg-[#ecdcc0] px-1.5 text-left text-xs leading-none text-[#2a1b05] active:cursor-grabbing aria-pressed:bg-[#d3a963]', FOCUS_RING)}
                      style={{ left: `${track.start * 100}%`, width: `${(track.end - track.start) * 100}%`, top: `${(index % 3) * 1.5 + 0.25}rem` }}
                    >
                      {name}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
        {position !== null ? <span aria-hidden className="pointer-events-none absolute inset-y-0 w-0.5 bg-foreground" style={{ left: `${(position / sections.length) * 100}%` }} /> : null}
      </div> : <p className="pb-1 text-sm">Nothing on this page arrives in pieces yet. Add a composition to it from Structure.</p>}
    </section>
  );
}
