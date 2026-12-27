'use client';

import { useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { Button } from '@/components/controls/button';
import { ErrorText } from '@/components/controls/inputs';
import { cx } from '@/components/class-names';
import {
  ASSEMBLY_ORDERS, COMPACT_MOTION, COMPOSITION_EASINGS, CONTENT_COMPONENTS, DEMO_ICONS, DEMO_VIEWS, PLACES_ACROSS, PLACES_DOWN, VISUAL_BREAKPOINTS, VISUAL_LIMITS,
  type ContentComponent, type DemoIcon, type DemoView, type Paint, type VisualContent, type VisualDocument, type VisualMaterial, type VisualPlace,
} from '@/lib/domain/public-site/visual-document';
import { swapPieces,
  GOLD_PRESETS, MATERIAL_PRESETS, joinKey, moveBorder, moveLayer, rebuilt, redraw, removeFragment, retimePiece, setSeamStyle, splitFragment,
  type Edited, type Side,
} from '@/features/visual-composition/authoring';
import type { Breakpoint } from '@/features/visual-composition/composition';
import { Choice, Colour, Group, Range, Text, Toggle } from './composition-controls';

/**
 * Edits one visual document: its pieces (layers), each piece's material, content, area and motion,
 * which of its joins at each width are gold and which are cracks, the materials themselves, the
 * shape of each width's arrangement, gold, light, motion behaviour, scroll and boundaries. Every change goes through the authoring tools or a bounded field, so the
 * editor can only produce what the document format accepts; a structural edit that cannot be made
 * (a piece too small to split, say) says why beside the control and changes nothing.
 *
 * Shared by Studio's website inspector and the development lab.
 */

const WIDTH_NAMES: Record<Breakpoint, string> = { wide: 'Wide', medium: 'Medium', compact: 'Narrow' };
const ORDER_NAMES: Record<string, string> = { 'outside-in': 'Outer pieces first', 'inside-out': 'Inner pieces first', reading: 'Reading order' };
const EASING_NAMES: Record<string, string> = { settle: 'Settle', firm: 'Firm', smooth: 'Smooth', linear: 'Even' };
const COMPACT_NAMES: Record<string, string> = { full: 'Full movement', reduced: 'Shorter movement', still: 'Shown whole' };
const COMPONENT_NAMES: Record<ContentComponent | 'none', string> = { none: 'None', intro: 'Heading and actions', link: 'Link', text: 'Text', demo: 'Product demonstration' };
const VIEW_NAMES: Record<DemoView, string> = { call: 'A call', board: 'A board of cards', steps: 'Steps of a rule', agenda: 'A day’s agenda', talk: 'A conversation', facts: 'A list of facts', wave: 'A voice on the line', chart: 'A chart', keypad: 'A telephone keypad' };
const ICON_NAMES: Record<DemoIcon | 'none', string> = {
  none: 'No symbol', phone: 'Phone', message: 'Message', person: 'Person', mail: 'Email', bolt: 'Trigger', job: 'Job',
  calendar: 'Calendar', invoice: 'Invoice', check: 'Done', clock: 'Time', list: 'List',
};
const SIDE_NAMES: Record<Side, string> = { left: 'Left', right: 'Right', up: 'Top', down: 'Bottom' };

const ACROSS_NAMES: Record<string, string> = { start: 'Left', center: 'Middle', end: 'Right', fill: 'Full width' };
const DOWN_NAMES: Record<string, string> = { start: 'Top', center: 'Middle', end: 'Bottom' };

/** Puts a piece's content somewhere else in it; the middle, where it stands by default, is not stored. */
function place(draft: VisualDocument, id: string, change: Partial<VisualPlace>) {
  const fragment = draft.fragments.find((entry) => entry.id === id)!;
  const next = { x: 'center', y: 'center', ...fragment.place, ...change } as VisualPlace;
  if (next.x === 'center' && next.y === 'center' && fragment.content?.component === 'demo') delete fragment.place;
  else fragment.place = next;
}

/** What the hollow says while a piece is away; without a title it says nothing. */
function missing(draft: VisualDocument, id: string, change: { title?: string; body?: string }) {
  const fragment = draft.fragments.find((entry) => entry.id === id)!;
  const next = { title: '', body: '', ...fragment.gap, ...change };
  if (next.title) fragment.gap = next;
  else delete fragment.gap;
}

const options = (values: readonly string[], names: Record<string, string>) => values.map((value) => ({ value, label: names[value] ?? value }));
const percent = (value: number) => `${Math.round(value * 100)}%`;

function blankContent(component: ContentComponent): VisualContent {
  switch (component) {
    case 'intro': return { component, label: '', heading: 'A heading', level: 2, body: '', actions: [] };
    case 'link': return { component, title: 'A link', body: '', href: '/' };
    case 'text': return { component, title: 'A title', body: '' };
    case 'demo': return { component, view: 'steps', title: 'A title', items: [{ text: 'A step', meta: '' }] };
  }
}

export function CompositionEditor({ document, onChange, piece, onPiece, only = false }: { document: VisualDocument; onChange: (document: VisualDocument) => void; piece?: string | null; onPiece?: (piece: string) => void; /** Only the chosen piece's own fields. */ only?: boolean }) {
  const [breakpoint, setBreakpoint] = useState<Breakpoint>('wide');
  const [ownId, setOwnId] = useState(document.fragments[0]!.id);
  const selectedId = piece ?? ownId;
  const setSelectedId = (id: string) => { setOwnId(id); onPiece?.(id); };
  const [materialId, setMaterialId] = useState(document.materials.find((material) => !material.ground)?.id ?? document.materials[0]!.id);
  const [problem, setProblem] = useState<string | null>(null);

  const selected = document.fragments.find((fragment) => fragment.id === selectedId) ?? document.fragments[0]!;
  const material = document.materials.find((entry) => entry.id === materialId) ?? document.materials[0]!;
  const layout = document.layouts[breakpoint];
  const track = document.motion.tracks.find((entry) => entry.fragment === selected.id);

  /** A plain field change: clone, change, done. */
  const set = (change: (draft: VisualDocument) => void) => {
    const draft = structuredClone(document);
    change(draft);
    setProblem(null);
    onChange(draft);
  };
  /** An authoring tool's result: applied, or its reason shown and nothing changed. */
  const apply = (result: Edited, then?: (document: VisualDocument) => void) => {
    if ('error' in result) { setProblem(result.error); return; }
    setProblem(null);
    onChange(result.document);
    then?.(result.document);
  };
  /** A change to the behaviour or to which pieces move: the tracks are written again. */
  const behave = (change: (draft: VisualDocument) => void) => {
    const draft = structuredClone(document);
    change(draft);
    apply(rebuilt(draft));
  };

  const [column, row, columns, rows] = layout.areas[selected.id]!;
  const materialOptions = document.materials.map((entry) => ({ value: entry.id, label: entry.label }));
  const surfaced = document.fragments.filter((fragment) => !document.materials.find((entry) => entry.id === fragment.material)?.ground);
  const connection = document.motion.behavior.mode === 'connect';
  // The selected piece's joins at this width: each neighbour once, gold unless every seam there is a crack.
  const joins = [...new Map(layout.seams.filter((seam) => seam.between.includes(selected.id)).map((seam) => {
    const other = seam.between[0] === selected.id ? seam.between[1] : seam.between[0];
    return [other, layout.seams.filter((entry) => joinKey(entry.between) === joinKey(seam.between)).every((entry) => entry.style === 'crack')] as const;
  }))];
  const labelOf = (id: string) => document.fragments.find((fragment) => fragment.id === id)?.label ?? id;

  return (
    <div className="grid gap-6">
      {only ? null : <>
      <Text id="vc-name" label="Name" value={document.name} onChange={(value) => set((draft) => { draft.name = value; })} />

      <Group title="Pieces">
        <Choice id="vc-width" label="Arrangement" value={breakpoint} options={VISUAL_BREAKPOINTS.map((value) => ({ value, label: WIDTH_NAMES[value] }))} onChange={(value) => setBreakpoint(value as Breakpoint)} />
        <ol className="grid grid-cols-[minmax(0,1fr)] gap-1" aria-label="Pieces, from the bottom layer">
          {document.fragments.map((fragment, index) => (
            <li key={fragment.id} className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setSelectedId(fragment.id)}
                aria-pressed={fragment.id === selected.id}
                className={cx('min-w-0 flex-1 truncate rounded-md px-2 py-1 text-left text-sm', fragment.id === selected.id ? 'bg-secondary font-medium' : 'hover:bg-secondary/60')}
              >
                {fragment.label}
              </button>
              <Button type="button" tone="text" size="small" aria-label={`Move ${fragment.label} down a layer`} disabled={index === 0} onClick={() => onChange(moveLayer(document, fragment.id, -1))}><ArrowDown aria-hidden size={14} /></Button>
              <Button type="button" tone="text" size="small" aria-label={`Move ${fragment.label} up a layer`} disabled={index === document.fragments.length - 1} onClick={() => onChange(moveLayer(document, fragment.id, 1))}><ArrowUp aria-hidden size={14} /></Button>
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap gap-2">
          <Button type="button" tone="secondary" size="small" disabled={document.fragments.length >= VISUAL_LIMITS.fragments} onClick={() => apply(splitFragment(document, selected.id), (next) => setSelectedId(next.fragments[next.fragments.findIndex((entry) => entry.id === selected.id) + 1]!.id))}>Split {selected.label}</Button>
          <Button type="button" tone="secondary" size="small" disabled={document.fragments.length <= 2} onClick={() => apply(removeFragment(document, selected.id), (next) => setSelectedId(next.fragments[0]!.id))}>Remove {selected.label}</Button>
        </div>
        <ErrorText>{problem}</ErrorText>
      </Group>

      </>}

      <Group title={selected.label}>
        {only ? <Choice id="vc-only-width" label="Arrangement" value={breakpoint} options={VISUAL_BREAKPOINTS.map((value) => ({ value, label: WIDTH_NAMES[value] }))} onChange={(value) => setBreakpoint(value as Breakpoint)} /> : null}
        <Text id="vc-piece-label" label="Label" value={selected.label} onChange={(value) => set((draft) => { draft.fragments.find((entry) => entry.id === selected.id)!.label = value; })} />
        <Choice id="vc-piece-material" label="Material" value={selected.material} options={materialOptions} onChange={(value) => behave((draft) => { draft.fragments.find((entry) => entry.id === selected.id)!.material = value; })} />
        <ContentFields
          content={selected.content}
          onChange={(content) => set((draft) => { draft.fragments.find((entry) => entry.id === selected.id)!.content = content; })}
        />
        {selected.content ? (
          <div className="grid grid-cols-2 gap-3">
            <Choice id="vc-place-x" label="Across the piece" value={selected.place?.x ?? 'center'} options={options(PLACES_ACROSS, ACROSS_NAMES)} onChange={(value) => set((draft) => { place(draft, selected.id, { x: value as VisualPlace['x'] }); })} />
            <Choice id="vc-place-y" label="Down the piece" value={selected.place?.y ?? 'center'} options={options(PLACES_DOWN, DOWN_NAMES)} onChange={(value) => set((draft) => { place(draft, selected.id, { y: value as VisualPlace['y'] }); })} />
          </div>
        ) : null}
        {track && selected.content ? (
          <>
            <Text id="vc-gap-title" label="While it is missing" value={selected.gap?.title ?? ''} onChange={(value) => set((draft) => { missing(draft, selected.id, { title: value }); })} />
            {selected.gap ? <Text id="vc-gap-body" label="And under that" value={selected.gap.body} onChange={(value) => set((draft) => { missing(draft, selected.id, { body: value }); })} /> : null}
          </>
        ) : null}
        <Choice
          id="vc-swap" label="Change places with" value=""
          options={document.fragments.filter((fragment) => fragment.id !== selected.id).map((fragment) => ({ value: fragment.id, label: fragment.label }))}
          onChange={(value) => apply(swapPieces(document, selected.id, value))}
        />
        <div className="grid gap-2">
          <p className="text-sm">{WIDTH_NAMES[breakpoint]}: columns {column + 1}–{column + columns}, rows {row + 1}–{row + rows} of {layout.columns} × {layout.rows}</p>
          <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1">
            {(['left', 'right', 'up', 'down'] as const).map((side) => (
              <div key={side} className="contents">
                <span className="text-sm text-muted">{SIDE_NAMES[side]} edge</span>
                <div className="flex gap-1">
                  <Button type="button" tone="secondary" size="small" aria-label={`Move the ${SIDE_NAMES[side].toLowerCase()} edge out`} onClick={() => apply(moveBorder(document, breakpoint, selected.id, side, true))}>Out</Button>
                  <Button type="button" tone="secondary" size="small" aria-label={`Move the ${SIDE_NAMES[side].toLowerCase()} edge in`} onClick={() => apply(moveBorder(document, breakpoint, selected.id, side, false))}>In</Button>
                </div>
              </div>
            ))}
          </div>
        </div>
        {joins.length ? (
          <div className="grid gap-2">
            {joins.map(([other, cracked]) => (
              <Toggle
                key={other}
                id={`vc-join-${other}`}
                label={`Gold with ${labelOf(other)}`}
                checked={!cracked}
                onChange={(value) => apply(setSeamStyle(document, breakpoint, [selected.id, other], value ? 'gold' : 'crack'))}
              />
            ))}
          </div>
        ) : null}
        {track ? (
          <div className="grid gap-3">
            <Range id="vc-track-start" label="Sets off" value={track.start} max={0.95} onChange={(value) => apply(retimePiece(document, selected.id, { start: Math.min(value, track.end - 0.05) }))} format={percent} />
            <Range id="vc-track-end" label="Arrives" value={track.end} min={0.05} onChange={(value) => apply(retimePiece(document, selected.id, { end: Math.max(value, track.start + 0.05) }))} format={percent} />
            <Range id="vc-track-dx" label={`Starts across (${WIDTH_NAMES[breakpoint].toLowerCase()})`} value={track.from[breakpoint].dx} min={-VISUAL_LIMITS.offset} max={VISUAL_LIMITS.offset} step={0.5} onChange={(value) => set((draft) => { draft.motion.tracks.find((entry) => entry.fragment === selected.id)!.from[breakpoint].dx = value; })} format={(value) => value.toFixed(1)} />
            <Range id="vc-track-dy" label={`Starts down (${WIDTH_NAMES[breakpoint].toLowerCase()})`} value={track.from[breakpoint].dy} min={-VISUAL_LIMITS.offset} max={VISUAL_LIMITS.offset} step={0.5} onChange={(value) => set((draft) => { draft.motion.tracks.find((entry) => entry.fragment === selected.id)!.from[breakpoint].dy = value; })} format={(value) => value.toFixed(1)} />
            <Range id="vc-track-rot" label={`Starts turned (${WIDTH_NAMES[breakpoint].toLowerCase()})`} value={track.from[breakpoint].rot} min={-VISUAL_LIMITS.turn} max={VISUAL_LIMITS.turn} step={0.5} onChange={(value) => set((draft) => { draft.motion.tracks.find((entry) => entry.fragment === selected.id)!.from[breakpoint].rot = value; })} format={(value) => `${value.toFixed(1)}°`} />
          </div>
        ) : null}
      </Group>

      {only ? <ErrorText>{problem}</ErrorText> : <>
      <Group title={`Shape at ${WIDTH_NAMES[breakpoint].toLowerCase()} width`}>
        <Range id="vc-rough-x" label="Roughness across" value={layout.roughness.x} max={0.3} onChange={(value) => { const draft = structuredClone(document); draft.layouts[breakpoint].roughness.x = value; apply(redraw(draft, [breakpoint])); }} />
        <Range id="vc-rough-y" label="Roughness down" value={layout.roughness.y} max={0.3} onChange={(value) => { const draft = structuredClone(document); draft.layouts[breakpoint].roughness.y = value; apply(redraw(draft, [breakpoint])); }} />
        <div>
          <Button type="button" tone="secondary" size="small" onClick={() => { const draft = structuredClone(document); draft.layouts[breakpoint].roughness.seed = nextSeed(layout.roughness.seed); apply(redraw(draft, [breakpoint])); }}>New breaks</Button>
        </div>
      </Group>

      <Group title="Materials">
        <Choice id="vc-material" label="Material" value={material.id} options={materialOptions} onChange={setMaterialId} />
        <MaterialFields
          key={material.id}
          material={material}
          onChange={(next) => set((draft) => { draft.materials = draft.materials.map((entry) => (entry.id === material.id ? next : entry)); })}
        />
        <div className="flex flex-wrap gap-2">
          <Choice
            id="vc-material-add"
            label="Add a material"
            value=""
            options={Object.values(MATERIAL_PRESETS).filter((preset) => !preset.ground).map((preset) => ({ value: preset.id, label: preset.label }))}
            onChange={(value) => {
              if (document.materials.length >= VISUAL_LIMITS.materials) { setProblem('A composition holds at most twelve materials.'); return; }
              const added = { ...structuredClone(MATERIAL_PRESETS[value]!), id: freeMaterialId(document, value) };
              set((draft) => { draft.materials.push(added); });
              setMaterialId(added.id);
            }}
          />
          <div className="self-end">
            <Button
              type="button" tone="secondary" size="small"
              disabled={document.fragments.some((fragment) => fragment.material === material.id) || document.materials.length <= 1}
              onClick={() => { set((draft) => { draft.materials = draft.materials.filter((entry) => entry.id !== material.id); }); setMaterialId(document.materials.find((entry) => entry.id !== material.id)!.id); }}
            >
              Remove {material.label}
            </Button>
          </div>
        </div>
      </Group>

      <Group title="Gold and light">
        <Choice
          id="vc-gold-finish"
          label="Finish"
          value={Object.entries(GOLD_PRESETS).find(([, preset]) => JSON.stringify(preset.light) === JSON.stringify(document.gold.light) && JSON.stringify(preset.dark) === JSON.stringify(document.gold.dark))?.[0] ?? 'own'}
          options={[...Object.entries(GOLD_PRESETS).map(([value, preset]) => ({ value, label: preset.label })), { value: 'own', label: 'Own colours' }]}
          onChange={(value) => { const preset = GOLD_PRESETS[value]; if (preset) set((draft) => { draft.gold.light = { ...preset.light }; draft.gold.dark = { ...preset.dark }; }); }}
        />
        <Colour id="vc-gold-metal" label="Metal" value={document.gold.light.metal} onChange={(value) => set((draft) => { draft.gold.light.metal = value; draft.gold.dark.metal = value; })} />
        <Colour id="vc-gold-shadow" label="Shadow" value={document.gold.light.shadow} onChange={(value) => set((draft) => { draft.gold.light.shadow = value; draft.gold.dark.shadow = value; })} />
        <Colour id="vc-gold-reflection" label="Reflection" value={document.gold.light.reflection} onChange={(value) => set((draft) => { draft.gold.light.reflection = value; draft.gold.dark.reflection = value; })} />
        <Range id="vc-gold-width" label="Seam width" value={document.gold.width} min={1} max={6} step={0.5} format={(value) => `${value}px`} onChange={(value) => set((draft) => { draft.gold.width = value; })} />
        <Range id="vc-gold-glow" label="Glow" value={document.gold.glow} onChange={(value) => set((draft) => { draft.gold.glow = value; })} />
        <Toggle id="vc-gold-shimmer" label="Glint when settled" checked={document.gold.shimmer} onChange={(value) => set((draft) => { draft.gold.shimmer = value; })} />
        <Range id="vc-light" label="Reflection strength" value={document.lighting.intensity} onChange={(value) => set((draft) => { draft.lighting.intensity = value; })} />
        <Range id="vc-light-angle" label="Light angle" value={document.lighting.angle} min={-45} max={45} step={1} format={(value) => `${value}°`} onChange={(value) => set((draft) => { draft.lighting.angle = value; })} />
        <Toggle id="vc-light-follow" label="Light follows the reader" checked={document.lighting.follow} onChange={(value) => set((draft) => { draft.lighting.follow = value; })} />
      </Group>

      <Group title="Motion">
        <Choice
          id="vc-mode"
          label="Behaviour"
          value={document.motion.behavior.mode}
          options={[
            { value: 'assembly', label: 'Assembly: pieces come together' },
            { value: 'repair', label: 'Repair: one piece returns' },
            { value: 'connect', label: 'Connection: gold runs out from one piece' },
          ]}
          onChange={(value) => behave((draft) => {
            const { behavior } = draft.motion;
            behavior.mode = value as VisualDocument['motion']['behavior']['mode'];
            if (value === 'connect') delete behavior.from;
            behavior.missing = value === 'repair' ? (surfaced.find((fragment) => fragment.id === selected.id) ?? surfaced[0])?.id ?? null : null;
            if (value === 'connect') behavior.origin = selected.id;
            else delete behavior.origin;
          })}
        />
        {document.motion.behavior.mode === 'repair' ? (
          <Choice id="vc-missing" label="Missing piece" value={document.motion.behavior.missing ?? ''} options={surfaced.map((fragment) => ({ value: fragment.id, label: fragment.label }))} onChange={(value) => behave((draft) => { draft.motion.behavior.missing = value; })} />
        ) : connection ? (
          <Choice id="vc-origin" label="Gold starts from" value={document.motion.behavior.origin ?? ''} options={document.fragments.map((fragment) => ({ value: fragment.id, label: fragment.label }))} onChange={(value) => behave((draft) => { draft.motion.behavior.origin = value; })} />
        ) : (
          <>
            <Choice id="vc-order" label="Arrival" value={document.motion.behavior.order} options={options(ASSEMBLY_ORDERS, ORDER_NAMES)} onChange={(value) => behave((draft) => { draft.motion.behavior.order = value as VisualDocument['motion']['behavior']['order']; })} />
            <Range id="vc-stagger" label="Stagger" value={document.motion.behavior.stagger} onChange={(value) => behave((draft) => { draft.motion.behavior.stagger = value; })} />
          </>
        )}
        {connection ? null : (
          <>
            <Choice id="vc-from" label="Pieces come from" value={document.motion.behavior.from ?? 'around'} options={[{ value: 'around', label: 'Around their places' }, { value: 'side', label: 'The sides, as sheets' }, { value: 'below', label: 'Below' }]} onChange={(value) => behave((draft) => { if (value === 'side' || value === 'below') draft.motion.behavior.from = value; else delete draft.motion.behavior.from; })} />
            <Range id="vc-distance" label="Separation" value={document.motion.behavior.distance} onChange={(value) => behave((draft) => { draft.motion.behavior.distance = value; })} />
            <Range id="vc-rotation" label="Turn" value={document.motion.behavior.rotation} onChange={(value) => behave((draft) => { draft.motion.behavior.rotation = value; })} />
          </>
        )}
        <Range id="vc-seam-fill" label="Gold fill time" value={document.motion.behavior.seamFill} min={0.05} max={0.5} onChange={(value) => behave((draft) => { draft.motion.behavior.seamFill = value; })} />
        {connection ? null : (
          <>
            <Choice id="vc-easing" label="Easing" value={document.motion.easing} options={options(COMPOSITION_EASINGS, EASING_NAMES)} onChange={(value) => set((draft) => { draft.motion.easing = value as VisualDocument['motion']['easing']; })} />
            <Range id="vc-lift" label="Lift while moving" value={document.motion.lift} onChange={(value) => set((draft) => { draft.motion.lift = value; })} />
          </>
        )}
        <Choice id="vc-anchor" label="Measured from" value={document.motion.scroll.anchor} options={[{ value: 'viewport', label: 'The window' }, { value: 'page-top', label: 'The top of the page' }]} onChange={(value) => set((draft) => {
          draft.motion.scroll = value === 'page-top' ? { ...draft.motion.scroll, anchor: 'page-top', start: 0, end: 0.8 } : { ...draft.motion.scroll, anchor: 'viewport', start: 0.9, end: 0.3 };
        })} />
        <Range id="vc-scroll-start" label={document.motion.scroll.anchor === 'page-top' ? 'Starts after (windows)' : 'Starts at line'} value={document.motion.scroll.start} max={document.motion.scroll.anchor === 'page-top' ? 2 : 1} onChange={(value) => set((draft) => { draft.motion.scroll.start = value; })} />
        <Range id="vc-scroll-end" label={document.motion.scroll.anchor === 'page-top' ? 'Whole after (windows)' : 'Whole at line'} value={document.motion.scroll.end} max={document.motion.scroll.anchor === 'page-top' ? 2 : 1} onChange={(value) => set((draft) => { draft.motion.scroll.end = value; })} />
        <Range id="vc-hold" label="Page waits while it lands (windows)" value={document.motion.scroll.hold ?? 1} max={4} step={0.05} onChange={(value) => set((draft) => { draft.motion.scroll.hold = value; })} />
        <Range id="vc-smoothing" label="Follow lag" value={document.motion.scroll.smoothing} onChange={(value) => set((draft) => { draft.motion.scroll.smoothing = value; })} />
      </Group>

      <Group title="Boundaries">
        <Range id="vc-max-width" label="Widest" value={document.canvas.maxWidth} min={VISUAL_LIMITS.maxWidth.min} max={VISUAL_LIMITS.maxWidth.max} step={20} format={(value) => `${value}px`} onChange={(value) => set((draft) => { draft.canvas.maxWidth = value; })} />
        <Range id="vc-row-min" label="Shortest row" value={document.canvas.rowMin} max={VISUAL_LIMITS.rowMin} step={0.5} format={(value) => `${value}rem`} onChange={(value) => set((draft) => { draft.canvas.rowMin = value; })} />
        <Choice id="vc-compact" label="Narrow screens" value={document.canvas.compact} options={options(COMPACT_MOTION, COMPACT_NAMES)} onChange={(value) => behave((draft) => { draft.canvas.compact = value as VisualDocument['canvas']['compact']; })} />
      </Group>
      </>}
    </div>
  );
}

function nextSeed(seed: string): string {
  const match = /^(.*?)-(\d+)$/.exec(seed);
  return match ? `${match[1]}-${Number(match[2]) + 1}`.slice(0, 40) : `${seed.slice(0, 36)}-2`;
}

function freeMaterialId(document: VisualDocument, base: string): string {
  const taken = new Set(document.materials.map((material) => material.id));
  if (!taken.has(base)) return base;
  for (let index = 2; ; index += 1) if (!taken.has(`${base}-${index}`)) return `${base}-${index}`;
}

function ContentFields({ content, onChange }: { content: VisualContent | null; onChange: (content: VisualContent | null) => void }) {
  return (
    <div className="grid gap-3">
      <Choice
        id="vc-content"
        label="Content"
        value={content?.component ?? 'none'}
        options={(['none', ...CONTENT_COMPONENTS] as const).map((value) => ({ value, label: COMPONENT_NAMES[value] }))}
        onChange={(value) => onChange(value === 'none' ? null : blankContent(value as ContentComponent))}
      />
      {content?.component === 'intro' ? (
        <>
          <Text id="vc-intro-label" label="Name above the heading" value={content.label} onChange={(value) => onChange({ ...content, label: value })} />
          <Text id="vc-intro-heading" label="Heading" value={content.heading} onChange={(value) => onChange({ ...content, heading: value })} />
          <Toggle id="vc-intro-level" label="Main heading of the page" checked={content.level === 1} onChange={(value) => onChange({ ...content, level: value ? 1 : 2 })} />
          <Text id="vc-intro-body" label="Body" multiline value={content.body} onChange={(value) => onChange({ ...content, body: value })} />
          <Toggle id="vc-intro-page-actions" label="The page’s own actions first" checked={content.pageActions === true} onChange={(value) => onChange({ ...content, pageActions: value || undefined })} />
          {content.actions.map((action, index) => (
            <div key={index} className="grid gap-2 border-l-2 border-border pl-3">
              <Text id={`vc-action-${index}-label`} label={index === 0 ? 'Main action' : 'Second action'} value={action.label} onChange={(value) => onChange({ ...content, actions: content.actions.map((entry, i) => (i === index ? { ...entry, label: value } : entry)) })} />
              <Text id={`vc-action-${index}-href`} label="Path or anchor" value={action.href} onChange={(value) => onChange({ ...content, actions: content.actions.map((entry, i) => (i === index ? { ...entry, href: value } : entry)) })} />
              <div><Button type="button" tone="text" size="small" onClick={() => onChange({ ...content, actions: content.actions.filter((_, i) => i !== index) })}>Remove this action</Button></div>
            </div>
          ))}
          {content.actions.length < 2 ? <div><Button type="button" tone="secondary" size="small" onClick={() => onChange({ ...content, actions: [...content.actions, { label: 'Contact us', href: '/contact' }] })}>Add an action</Button></div> : null}
        </>
      ) : content?.component === 'link' ? (
        <>
          <Text id="vc-link-title" label="Title" value={content.title} onChange={(value) => onChange({ ...content, title: value })} />
          <Text id="vc-link-body" label="Body" value={content.body} onChange={(value) => onChange({ ...content, body: value })} />
          <Text id="vc-link-href" label="Path or anchor" value={content.href} onChange={(value) => onChange({ ...content, href: value })} />
        </>
      ) : content?.component === 'text' ? (
        <>
          <Text id="vc-text-title" label="Title" value={content.title} onChange={(value) => onChange({ ...content, title: value })} />
          <Text id="vc-text-body" label="Body" multiline value={content.body} onChange={(value) => onChange({ ...content, body: value })} />
        </>
      ) : content?.component === 'demo' ? (
        <DemoFields content={content} onChange={onChange} />
      ) : null}
    </div>
  );
}

type DemoContent = Extract<VisualContent, { component: 'demo' }>;

/** A demonstration's view, title and items. A board puts its cards in columns named by their detail. */
function DemoFields({ content, onChange }: { content: DemoContent; onChange: (content: DemoContent) => void }) {
  const setItem = (index: number, change: Partial<DemoContent['items'][number]>) => onChange({
    ...content,
    items: content.items.map((item, i) => {
      if (i !== index) return item;
      const next = { ...item, ...change };
      if (!next.icon) delete next.icon;
      if (!next.marked) delete next.marked;
      return next;
    }),
  });
  return (
    <>
      <Choice id="vc-demo-view" label="Shown as" value={content.view} options={options(DEMO_VIEWS, VIEW_NAMES)} onChange={(value) => onChange({ ...content, view: value as DemoView })} />
      <Text id="vc-demo-title" label="Title" value={content.title} onChange={(value) => onChange({ ...content, title: value })} />
      {content.items.map((item, index) => (
        <div key={index} className="grid gap-2 border-l-2 border-border pl-3">
          <Text id={`vc-demo-${index}-text`} label={`Item ${index + 1}`} value={item.text} onChange={(value) => setItem(index, { text: value })} />
          <Text id={`vc-demo-${index}-meta`} label={content.view === 'board' ? 'Column' : content.view === 'agenda' ? 'Time' : 'Detail'} value={item.meta} onChange={(value) => setItem(index, { meta: value })} />
          <Choice id={`vc-demo-${index}-icon`} label="Symbol" value={item.icon ?? 'none'} options={options(['none', ...DEMO_ICONS], ICON_NAMES)} onChange={(value) => setItem(index, { icon: value === 'none' ? undefined : value as DemoIcon })} />
          <Toggle id={`vc-demo-${index}-marked`} label="Marked in gold" checked={item.marked === true} onChange={(value) => setItem(index, { marked: value })} />
          {content.items.length > 1 ? <div><Button type="button" tone="text" size="small" onClick={() => onChange({ ...content, items: content.items.filter((_, i) => i !== index) })}>Remove item {index + 1}</Button></div> : null}
        </div>
      ))}
      {content.items.length < VISUAL_LIMITS.demoItems ? <div><Button type="button" tone="secondary" size="small" onClick={() => onChange({ ...content, items: [...content.items, { text: 'An item', meta: '' }] })}>Add an item</Button></div> : null}
    </>
  );
}

const PAINT_FIELDS:{ key: Exclude<keyof Paint, 'reflectivity'>; label: string }[] = [
  { key: 'top', label: 'Top' }, { key: 'bottom', label: 'Bottom' }, { key: 'ink', label: 'Text' }, { key: 'muted', label: 'Quiet text' }, { key: 'sheen', label: 'Sheen' },
];

function MaterialFields({ material, onChange }: { material: VisualMaterial; onChange: (material: VisualMaterial) => void }) {
  const [scheme, setScheme] = useState<'light' | 'dark'>('light');
  if (material.ground) {
    return <Text id="vc-material-label" label="Label" value={material.label} onChange={(value) => onChange({ ...material, label: value })} />;
  }
  const paint = material[scheme];
  const setPaint = (next: Paint) => onChange({ ...material, [scheme]: next });
  return (
    <div className="grid gap-3">
      <Text id="vc-material-label" label="Label" value={material.label} onChange={(value) => onChange({ ...material, label: value })} />
      <Choice id="vc-material-scheme" label="Colours for" value={scheme} options={[{ value: 'light', label: 'Light pages' }, { value: 'dark', label: 'Dark pages' }]} onChange={(value) => setScheme(value as 'light' | 'dark')} />
      {PAINT_FIELDS.map(({ key, label }) => (
        <Colour key={key} id={`vc-paint-${key}`} label={label} value={paint[key]} onChange={(value) => setPaint({ ...paint, [key]: value })} />
      ))}
      <Range id="vc-paint-reflectivity" label="Takes the light" value={paint.reflectivity} onChange={(value) => setPaint({ ...paint, reflectivity: value })} />
    </div>
  );
}
