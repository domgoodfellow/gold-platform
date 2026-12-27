'use client';

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { MOST_CRACKS, type Crack, type CrackWeight, type Fractures, type Stone } from '@/lib/domain/public-site/schema';
import { Button } from '@/components/controls/button';
import { FieldLabel, Hint } from '@/components/controls/inputs';
import { SelectField } from '@/components/controls/select-field';
import { placeAlong, pointAlong, type Pt } from '@/features/visual-composition/mended-geometry';
import { CRACKS_EVENT, type SurfaceCracks, type SurfacePage } from '@/features/visual-composition/mended-surface';

/**
 * A page's stone in Studio: every crack can be taken hold of where it is drawn, moved, added and
 * removed, and so can each small break that leaves one. Cracks stay attached to the pieces and
 * cracks they start from, so whatever is moved on the page takes them along. Until something is
 * changed the page works its own cracks out; the first change keeps the ones on screen.
 */

const WEIGHTS: { value: CrackWeight; label: string }[] = [{ value: 'seam', label: 'Wide gold' }, { value: 'fine', label: 'Fine gold' }, { value: 'hairline', label: 'Hairline' }];
const FRACTURE_OPTIONS: { value: Fractures | 'placed'; label: string }[] = [{ value: 'none', label: 'None' }, { value: 'few', label: 'A few' }, { value: 'many', label: 'Many' }];
/** How near an end must be let go to hold on to something, in screen pixels. */
const REACH = 22;

type Laid = SurfaceCracks['cracks'][number];
type Drag = { id: string | null; end: 'from' | 'to' | 'both'; at: Pt; from: Pt; to: Pt; /** How far the pointer has gone: a click moves nothing. */ far: number };

const isBreak = (crack: Crack) => 'crack' in crack.from;
/** A crack and every small break that leaves it. */
function withBreaks(cracks: readonly Crack[], id: string): Set<string> {
  const found = new Set([id]);
  for (let before = 0; before !== found.size;) {
    before = found.size;
    for (const { id: own, from } of cracks) if ('crack' in from && found.has(from.crack)) found.add(own);
  }
  return found;
}

/** The page's cracks as they stand: the ones somebody placed, and whatever was worked out beside them. */
function standing(laid: SurfaceCracks | null, stone: Stone | undefined): Crack[] {
  const placed = stone?.cracks ?? [];
  if (stone?.cracks && stone.fractures === 'none') return placed;
  const known = new Set(placed.map((crack) => crack.id));
  const found = (laid?.cracks ?? []).filter((crack) => !known.has(crack.id)).map(({ id, from, to, weight }): Crack => ({ id, from, to, weight }));
  return [...placed, ...found].slice(0, MOST_CRACKS);
}
/** Kept as they are: nothing is worked out for them any more. */
const kept = (stone: Stone | undefined, cracks: Crack[]): Stone => ({ ...stone, fractures: 'none', cracks });

const round = (value: number) => Math.round(value * 10000) / 10000;

export function useStone(stone: Stone | undefined, onChange: (stone: Stone | undefined) => void) {
  const [laid, setLaid] = useState<SurfaceCracks | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [drawing, setDrawing] = useState<CrackWeight | null>(null);
  const cracks = standing(laid, stone);
  const save = (next: Crack[]) => onChange(kept(stone, next));
  return {
    stone, onChange, laid, setLaid, chosen, setChosen, drawing, setDrawing, cracks, save,
    remove: (id: string) => { const gone = withBreaks(cracks, id); save(cracks.filter((crack) => !gone.has(crack.id))); setChosen(null); },
  };
}
export type StoneStudio = ReturnType<typeof useStone>;

/** Laid over the whole page on the canvas, in the page's own frame. */
export function CrackHandles({ studio, scale }: { studio: StoneStudio; /** How small the canvas is drawn, so handles keep their size on screen. */ scale: number }) {
  const { laid, setLaid, chosen, setChosen, drawing, setDrawing, cracks, save, remove } = studio;
  const host = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: 0, top: 0 });
  const [drag, setDrag] = useState<Drag | null>(null);
  const px = 1 / scale;

  useEffect(() => {
    const around = host.current?.parentElement;
    if (!around) return undefined;
    const read = () => {
      const page = around.querySelector<SurfacePage>('[data-marketing-site]');
      if (!page) return;
      const [outer, inner] = [around.getBoundingClientRect(), page.getBoundingClientRect()];
      setPlace({ left: inner.left - outer.left, top: inner.top - outer.top });
      setLaid(page.surfaceCracks ?? null);
    };
    read();
    around.addEventListener(CRACKS_EVENT, read);
    return () => around.removeEventListener(CRACKS_EVENT, read);
  }, [setLaid]);

  const here = (event: PointerEvent<SVGElement>): Pt => { const box = (event.currentTarget.ownerSVGElement ?? event.currentTarget).getBoundingClientRect(); return [event.clientX - box.left, event.clientY - box.top]; };
  const nearestPiece = (point: Pt) => (laid?.pieces ?? []).map(({ name, outline }) => ({ piece: name, outline, ...placeAlong(outline, point) })).sort((a, b) => a.away - b.away)[0];

  /** Where a crack from one point to another would hold: its start always on a piece or a crack, its end on a piece if one is near. */
  const settle = (from: Pt, to: Pt, own: string | null): { from: Crack['from']; to: Crack['to']; start: Pt; end: Pt } | null => {
    if (!laid) return null;
    const outside = own ? withBreaks(cracks, own) : new Set<string>();
    const piece = nearestPiece(from);
    const crack = laid.cracks.filter((entry) => !outside.has(entry.id)).map((entry) => ({ entry, ...placeAlong(entry.points, from, false) })).sort((a, b) => a.away - b.away)[0];
    // The edge of a piece wins where a crack meets it.
    const leaves = crack && (!piece || crack.away + 4 * px < piece.away) ? crack : null;
    if (!leaves && !piece) return null;
    const start = leaves ? pointAlong(leaves.entry.points, leaves.at, false) : pointAlong(piece!.outline, piece!.at);
    const held = leaves ? undefined : nearestPiece(to);
    const lands = held && held.away < REACH * px ? held : null;
    const end = lands ? pointAlong(lands.outline, lands.at) : to;
    const share = (value: number) => Math.min(120, Math.max(-120, Math.round((value / laid.width) * 10000) / 100));
    return {
      from: leaves ? { crack: leaves.entry.id, at: round(leaves.at) } : { piece: piece!.piece, at: round(piece!.at) },
      to: lands ? { piece: lands.piece, at: round(lands.at) } : { away: [share(end[0] - start[0]), share(end[1] - start[1])] },
      start, end,
    };
  };

  const begin = (event: PointerEvent<SVGElement>, next: Omit<Drag, 'at' | 'far'>) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ ...next, at: here(event), far: 0 });
  };
  const moved = (event: PointerEvent<SVGElement>): Drag | null => {
    if (!drag) return null;
    const [x, y] = here(event);
    const by: Pt = [x - drag.at[0], y - drag.at[1]];
    const shift = (point: Pt, on: boolean): Pt => (on ? [point[0] + by[0], point[1] + by[1]] : point);
    return { ...drag, at: [x, y], far: drag.far + Math.hypot(...by), from: shift(drag.from, drag.end !== 'to'), to: shift(drag.to, drag.end !== 'from') };
  };
  const onMove = (event: PointerEvent<SVGElement>) => { const next = moved(event); if (next) setDrag(next); };
  const finish = () => {
    const done = drag;
    setDrag(null);
    if (!done || done.far < 4 * px) return;
    const settled = settle(done.from, done.to, done.id);
    if (!settled || Math.hypot(settled.end[0] - settled.start[0], settled.end[1] - settled.start[1]) < 14) return;
    if (done.id === null) {
      if (cracks.length >= MOST_CRACKS) return;
      const id = `crack-${crypto.randomUUID().slice(0, 8)}`;
      save([...cracks, { id, from: settled.from, to: settled.to, weight: drawing ?? 'fine' }]);
      setChosen(id);
      setDrawing(null);
      return;
    }
    save(cracks.map((crack) => (crack.id === done.id ? { ...crack, from: settled.from, to: settled.to } : crack)));
  };
  const press = (event: KeyboardEvent, crack: Laid) => {
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); remove(crack.id); return; }
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setChosen(crack.id); return; }
    if (event.key === 'Escape') { setChosen(null); setDrawing(null); return; }
    const step = ({ ArrowLeft: [-12, 0], ArrowRight: [12, 0], ArrowUp: [0, -12], ArrowDown: [0, 12] } as Record<string, Pt>)[event.key];
    if (!step) return;
    event.preventDefault();
    const [from, to] = [crack.points[0]!, crack.points.at(-1)!];
    const both = event.shiftKey;
    const settled = settle(both ? [from[0] + step[0], from[1] + step[1]] : from, [to[0] + step[0], to[1] + step[1]], crack.id);
    if (settled) save(cracks.map((entry) => (entry.id === crack.id ? { ...entry, from: settled.from, to: settled.to } : entry)));
  };

  const preview = drag && drag.far > 0 ? settle(drag.from, drag.to, drag.id) : null;
  const line = (points: readonly Pt[]) => points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const selected = laid?.cracks.find((crack) => crack.id === chosen);
  return (
    <div ref={host} className="absolute z-30" style={{ ...place, width: laid?.width ?? 0, height: laid?.height ?? 0 }} data-crack-handles>
      {laid ? (
        <svg
          width={laid.width} height={laid.height} className="absolute inset-0 touch-none select-none outline-none" style={{ cursor: drawing ? 'crosshair' : 'default' }}
          onPointerDown={(event) => { if (drawing) { const at = here(event); begin(event, { id: null, end: 'to', from: at, to: at }); } else setChosen(null); }}
          onPointerMove={onMove} onPointerUp={finish} onPointerCancel={() => setDrag(null)}
        >
          {laid.pieces.map(({ name, outline }) => <polygon key={name} points={line(outline)} fill="none" stroke="#0ea5e9" strokeOpacity={drawing || drag ? 0.55 : 0} strokeWidth={1.5 * px} />)}
          {laid.cracks.map((crack, index) => (
            <g key={crack.id} data-crack={crack.id} data-break={isBreak(crack) ? '' : undefined} className="group outline-none" style={{ pointerEvents: drawing ? 'none' : undefined }}
              role="button" tabIndex={0} aria-pressed={chosen === crack.id} aria-label={`${isBreak(crack) ? 'Small fracture' : 'Crack'} ${index + 1}, ${WEIGHTS.find((entry) => entry.value === crack.weight)!.label.toLowerCase()}. Arrow keys move its end, with Shift all of it; Delete removes it.`}
              onKeyDown={(event) => press(event, crack)}
              onPointerDown={(event) => { event.currentTarget.focus({ preventScroll: true }); setChosen(crack.id); begin(event, { id: crack.id, end: 'both', from: crack.points[0]!, to: crack.points.at(-1)! }); }}
            >
              <polyline points={line(crack.points)} fill="none" stroke="transparent" strokeWidth={(isBreak(crack) ? 12 : 18) * px} style={{ cursor: 'move' }} />
              <polyline points={line(crack.points)} fill="none" stroke="#0ea5e9" strokeWidth={2.5 * px} strokeLinejoin="round" className={chosen === crack.id ? '' : 'opacity-0 group-hover:opacity-80 group-focus-visible:opacity-100'} />
            </g>
          ))}
          {preview ? <line x1={preview.start[0]} y1={preview.start[1]} x2={preview.end[0]} y2={preview.end[1]} stroke="#0ea5e9" strokeWidth={3 * px} strokeDasharray={`${8 * px} ${5 * px}`} pointerEvents="none" /> : null}
          {selected && !drawing ? (['from', 'to'] as const).map((end) => {
            const own = drag?.id === selected.id && preview ? (end === 'from' ? preview.start : preview.end) : end === 'from' ? selected.points[0]! : selected.points.at(-1)!;
            const holds = end === 'from' || 'piece' in (drag?.id === selected.id && preview ? preview.to : selected.to);
            return (
              <circle
                key={end} data-end={end} cx={own[0]} cy={own[1]} r={7 * px} fill={holds ? '#0ea5e9' : '#fff'} stroke={holds ? '#fff' : '#0ea5e9'} strokeWidth={2.5 * px} style={{ cursor: 'grab' }}
                onPointerDown={(event) => begin(event, { id: selected.id, end, from: selected.points[0]!, to: selected.points.at(-1)! })}
              />
            );
          }) : null}
        </svg>
      ) : null}
    </div>
  );
}

/** What the inspector says while the page's cracks are being worked on. */
export function StoneInspector({ studio, onDone }: { studio: StoneStudio; onDone: () => void }) {
  const { stone, onChange, laid, chosen, setChosen, drawing, setDrawing, cracks, save, remove } = studio;
  const crack = cracks.find((entry) => entry.id === chosen);
  const breaks = cracks.filter(isBreak).length;
  const amount = stone?.cracks && stone.fractures === 'none' && breaks ? 'placed' : stone?.fractures ?? 'few';
  if (!laid) return <Hint>Cracks are edited at desktop width, in a browser that can draw them.</Hint>;
  return (
    <div className="grid gap-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold">Cracks</h2>
        <Button type="button" tone="secondary" size="small" onClick={onDone}>Done</Button>
      </div>

      <div className="grid gap-2">
        {drawing ? (
          <div className="grid gap-2 rounded-md border border-border p-3">
            <p className="text-sm">Drag from a piece’s edge to add a crack, or from a crack to add a small fracture.</p>
            <div><Button type="button" tone="secondary" size="small" onClick={() => setDrawing(null)}>Cancel</Button></div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="small" tone="secondary" disabled={cracks.length >= MOST_CRACKS} onClick={() => { setChosen(null); setDrawing('fine'); }}>Add a crack</Button>
            <Button type="button" size="small" tone="secondary" disabled={cracks.length >= MOST_CRACKS} onClick={() => { setChosen(null); setDrawing('hairline'); }}>Add a small fracture</Button>
          </div>
        )}
      </div>

      {!crack && !drawing ? <Hint>Select a crack to drag its line or its ends. An end let go near a piece holds on to it. Phones and tablets work out their own.</Hint> : null}
      {crack ? (
        <div className="grid gap-3 border-t border-border pt-4" data-chosen-crack={crack.id}>
          <h3 className="text-sm font-medium">{isBreak(crack) ? 'Selected small fracture' : 'Selected crack'}</h3>
          <FieldLabel className="grid gap-1 text-sm">
            Mended with
            <SelectField value={crack.weight} onValueChange={(weight) => save(cracks.map((entry) => (entry.id === crack.id ? { ...entry, weight: weight as CrackWeight } : entry)))} options={WEIGHTS} />
          </FieldLabel>
          <div><Button type="button" tone="danger" size="small" onClick={() => remove(crack.id)}>{isBreak(crack) ? 'Remove fracture' : 'Remove crack'}</Button></div>
        </div>
      ) : null}

      <div className="grid gap-3 border-t border-border pt-4">
        <FieldLabel className="grid gap-1 text-sm">
          Small fractures
          <SelectField
            value={amount}
            onValueChange={(next) => {
              if (next === 'placed') return;
              const rest = stone?.cracks ? { cracks: cracks.filter((entry) => !isBreak(entry)) } : {};
              onChange({ ...stone, ...rest, fractures: next as Fractures });
              setChosen(null);
            }}
            options={amount === 'placed' ? [{ value: 'placed', label: 'As placed' }, ...FRACTURE_OPTIONS] : FRACTURE_OPTIONS}
          />
        </FieldLabel>
        <div className="flex flex-wrap gap-2">
          <Button type="button" tone="secondary" size="small" onClick={() => { setChosen(null); onChange({ cut: crypto.randomUUID().slice(0, 8), ...(stone?.fractures && !stone.cracks ? { fractures: stone.fractures } : {}) }); }}>Break it another way</Button>
          {stone ? <Button type="button" tone="secondary" size="small" onClick={() => { setChosen(null); onChange(undefined); }}>Back to automatic</Button> : null}
        </div>
      </div>
    </div>
  );
}
