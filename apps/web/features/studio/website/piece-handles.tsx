'use client';

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { VisualBreakpoint, VisualDocument } from '@/lib/domain/public-site/visual-document';
import { cx, FOCUS_RING } from '@/components/class-names';
import { moveBorder, neighbourOf, removeFragment, swapPieces, type Edited, type Side } from '@/features/visual-composition/authoring';

const KEYS: Record<string, Side> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
const SIDES: readonly Side[] = ['left', 'right', 'up', 'down'];
const percent = (value: number, of: number) => `${(value / of) * 100}%`;

type Box = { left: number; top: number; width: number; height: number };
type Drag = { piece: string; side: Side | null; from: [number, number]; by: [number, number]; over: string | null; document: VisualDocument; steps: number };

/**
 * Handles over the selected composition on the canvas, one for each piece where the page draws it.
 * Dragging a piece onto another changes their places, at every width; dragging a border moves it a
 * grid line at a time at the width shown. The arrow keys do the same: alone they change places with
 * the piece on that side, with Shift they move that border out, with Alt in. Delete removes the piece. Everything goes through
 * the authoring tools, so a move that cannot be made leaves the composition as it was.
 */
export function PieceHandles({ document, onChange, selected, onSelect }: {
  document: VisualDocument;
  onChange: (document: VisualDocument) => void;
  selected: string | null;
  onSelect: (piece: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [breakpoint, setBreakpoint] = useState<VisualBreakpoint>('wide');
  const [drag, setDrag] = useState<Drag | null>(null);
  const [said, setSaid] = useState('');

  // Where the page drew the composition: the handles sit exactly on it, whatever its width.
  useEffect(() => {
    const element = host.current;
    const group = element?.parentElement?.querySelector<HTMLElement>('.fg');
    const view = element?.ownerDocument.defaultView;
    if (!element || !group || !view) return undefined;
    const measure = () => {
      const [outer, inner] = [element.parentElement!.getBoundingClientRect(), group.getBoundingClientRect()];
      const rem = parseFloat(view.getComputedStyle(element.ownerDocument.documentElement).fontSize) || 16;
      setBox({ left: inner.left - outer.left, top: inner.top - outer.top, width: inner.width, height: inner.height });
      setBreakpoint(inner.width >= 64 * rem ? 'wide' : inner.width >= 40 * rem ? 'medium' : 'compact');
    };
    measure();
    const observer = new view.ResizeObserver(measure);
    observer.observe(group);
    observer.observe(element.parentElement!);
    return () => observer.disconnect();
  }, []);

  const layout = document.layouts[breakpoint];
  const labelOf = (id: string) => document.fragments.find((fragment) => fragment.id === id)?.label ?? id;
  const apply = (result: Edited, done: string) => {
    if ('error' in result) { setSaid(result.error); return false; }
    setSaid(done);
    onChange(result.document);
    return true;
  };

  const begin = (event: PointerEvent<HTMLElement>, piece: string, side: Side | null) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    onSelect(piece);
    setSaid('');
    setDrag({ piece, side, from: [event.clientX, event.clientY], by: [0, 0], over: null, document, steps: 0 });
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    if (!drag || !box) return;
    const by: [number, number] = [event.clientX - drag.from[0], event.clientY - drag.from[1]];
    if (!drag.side) {
      const bounds = host.current!.getBoundingClientRect();
      const [x, y] = [((event.clientX - bounds.left) / box.width) * layout.columns, ((event.clientY - bounds.top) / box.height) * layout.rows];
      const over = Object.entries(layout.areas).find(([id, [c, r, w, h]]) => id !== drag.piece && x >= c && x < c + w && y >= r && y < r + h)?.[0] ?? null;
      setDrag({ ...drag, by, over });
      return;
    }
    // A border goes a line at a time from where the drag began, as far as its neighbour allows.
    const across = drag.side === 'left' || drag.side === 'right';
    const line = across ? box.width / layout.columns : box.height / layout.rows;
    const outward = drag.side === 'right' || drag.side === 'down' ? 1 : -1;
    const steps = Math.round(((across ? by[0] : by[1]) * outward) / line);
    if (steps === drag.steps) return;
    let next = drag.document;
    let taken = 0;
    for (; taken < Math.abs(steps); taken += 1) {
      const result = moveBorder(next, breakpoint, drag.piece, drag.side, steps > 0);
      if ('error' in result) { setSaid(result.error); break; }
      next = result.document;
    }
    if (taken) setSaid('');
    setDrag({ ...drag, by, steps });
    onChange(next);
  };
  const end = () => {
    if (drag && !drag.side && drag.over) apply(swapPieces(document, drag.piece, drag.over), `${labelOf(drag.piece)} and ${labelOf(drag.over)} changed places.`);
    setDrag(null);
  };
  const press = (event: KeyboardEvent<HTMLElement>, piece: string) => {
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      event.stopPropagation();
      if (document.fragments.length <= 2) setSaid('A composition keeps at least two pieces.');
      else apply(removeFragment(document, piece), `Removed ${labelOf(piece)}. A neighbour took its place.`);
      return;
    }
    const side = KEYS[event.key];
    if (!side) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.shiftKey || event.altKey) { apply(moveBorder(document, breakpoint, piece, side, event.shiftKey), `Moved the border of ${labelOf(piece)}.`); return; }
    const other = neighbourOf(document, breakpoint, piece, side);
    if (other) apply(swapPieces(document, piece, other), `${labelOf(piece)} and ${labelOf(other)} changed places.`);
    else setSaid('Nothing stands on that side.');
  };

  return (
    <div ref={host} className="absolute z-20" style={box ? { ...box } : { visibility: 'hidden' }} data-piece-handles>
      {document.fragments.map(({ id, label }) => {
        const [c, r, w, h] = layout.areas[id]!;
        const held = drag?.piece === id && !drag.side;
        const chosen = selected === id;
        return (
          <div
            key={id}
            className={cx('absolute', held && 'z-10')}
            style={{ left: percent(c, layout.columns), top: percent(r, layout.rows), width: percent(w, layout.columns), height: percent(h, layout.rows), translate: held ? `${drag.by[0]}px ${drag.by[1]}px` : undefined }}
          >
            <button
              type="button"
              aria-label={`${label}. Drag onto another piece, or use the arrow keys, to change places. Delete removes it.`}
              aria-pressed={chosen}
              onClick={(event) => { event.stopPropagation(); onSelect(id); }}
              onPointerDown={(event) => begin(event, id, null)}
              onPointerMove={move}
              onPointerUp={end}
              onPointerCancel={() => setDrag(null)}
              onKeyDown={(event) => press(event, id)}
              className={cx(
                'absolute inset-1 cursor-grab touch-none rounded-md border-2 border-transparent hover:border-sky-500/60 active:cursor-grabbing', FOCUS_RING,
                chosen && 'border-sky-500', held && 'bg-sky-500/15', drag?.over === id && 'border-dashed border-sky-500 bg-sky-500/20',
              )}
            >
              {chosen || held ? <span className="absolute left-2 top-2 rounded bg-sky-600 px-1.5 py-0.5 text-xs font-medium text-white">{label}</span> : null}
            </button>
            {chosen && !held ? SIDES.map((side) => {
              const across = side === 'left' || side === 'right';
              return (
                <span
                  key={side}
                  aria-hidden="true"
                  data-border={side}
                  onPointerDown={(event) => begin(event, id, side)}
                  onPointerMove={move}
                  onPointerUp={end}
                  onPointerCancel={() => setDrag(null)}
                  className={cx('absolute z-10 grid touch-none place-items-center', across ? 'inset-y-6 w-4 cursor-ew-resize' : 'inset-x-6 h-4 cursor-ns-resize')}
                  style={{ [side === 'up' ? 'top' : side === 'down' ? 'bottom' : side]: '-0.5rem' }}
                >
                  <span className={cx('rounded-full bg-sky-500 ring-2 ring-white', across ? 'h-8 w-1.5' : 'h-1.5 w-8')} />
                </span>
              );
            }) : null}
          </div>
        );
      })}
      <p role="status" className={cx('pointer-events-none absolute left-1/2 top-full z-20 mt-2 w-max max-w-full -translate-x-1/2 rounded bg-neutral-900 px-2 py-1 text-xs text-white', !said && 'sr-only')}>{said}</p>
    </div>
  );
}
