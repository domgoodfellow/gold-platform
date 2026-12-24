// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BREAKPOINTS, resolveComposition, type Composition } from '@/features/visual-composition/composition';
import { FragmentGroup } from '@/features/visual-composition/fragment-group';
import { planMotion } from '@/features/visual-composition/motion';
import { movingFragments } from '@/features/visual-composition/authoring';
import { documentMaterials } from '@/features/visual-composition/document';
import { DocumentStage } from '@/features/visual-composition/document-stage';
import { HERO } from '@/features/marketing-site/compositions';
import { CompositionEditor } from '@/features/studio/website/composition-editor';
import { CompositionSection } from '@/features/public-site/composition-section';
import { VisualDocumentSchema, type VisualDocument } from '@/lib/domain/public-site/visual-document';
import { STARTING_DOCUMENTS, startingDocument } from '@/lib/domain/public-site/visual-documents';

afterEach(cleanup);

/** The Dialer repair drawing as the lab first drew it in code: the conversion's input. */
const PRODUCT_REPAIR: Composition = {
  name: 'product-repair',
  shimmer: 2,
  layouts: {
    wide: { columns: 12, rows: 4, irregularity: { x: 0.24, y: 0.17, seed: 'repair-wide' }, areas: { copy: [0, 0, 6, 4], p1: [6, 0, 2, 2], p2: [8, 0, 4, 1], piece: [8, 1, 2, 2], p3: [10, 1, 2, 2], p4: [6, 2, 2, 2], p5: [8, 3, 4, 1] } },
    medium: { columns: 6, rows: 3, irregularity: { x: 0.18, y: 0.14, seed: 'repair-medium' }, areas: { copy: [0, 0, 4, 2], p1: [4, 0, 2, 1], p2: [4, 1, 1, 1], piece: [5, 1, 1, 2], p3: [4, 2, 1, 1], p4: [0, 2, 2, 1], p5: [2, 2, 2, 1] } },
    compact: { columns: 3, rows: 6, irregularity: { x: 0.16, y: 0.12, seed: 'repair-compact' }, areas: { copy: [0, 0, 3, 3], p1: [0, 3, 1, 1], p2: [1, 3, 2, 1], piece: [1, 4, 1, 1], p3: [2, 4, 1, 2], p4: [0, 4, 1, 2], p5: [1, 5, 1, 1] } },
  },
};

/**
 * The engine path the lab drew before documents: geometry derived from the code composition at
 * render time and motion planned from the behaviour, with pieces in the document's layer order.
 */
function enginePath(code: Composition, document: VisualDocument) {
  const order = document.fragments.map((fragment) => fragment.id);
  const composition: Composition = {
    ...code,
    layouts: Object.fromEntries(BREAKPOINTS.map((breakpoint) => [breakpoint, {
      ...code.layouts[breakpoint],
      areas: Object.fromEntries(order.map((id) => [id, code.layouts[breakpoint].areas[id]!])),
    }])) as Composition['layouts'],
  };
  const resolved = resolveComposition(composition);
  const { behavior } = document.motion;
  const motion = planMotion({
    seed: behavior.seed,
    layouts: Object.fromEntries(BREAKPOINTS.map((breakpoint) => [breakpoint, {
      columns: composition.layouts[breakpoint].columns, rows: composition.layouts[breakpoint].rows,
      areas: composition.layouts[breakpoint].areas, seamPairs: resolved[breakpoint].geometry.seamPairs,
    }])) as never,
  }, { ...behavior, easing: document.motion.easing, compact: document.canvas.compact }, movingFragments(document));
  return { composition, motion };
}

describe('the renderer reconstructs both lab compositions from their documents', () => {
  it.each([
    ['homepage assembly', HERO, STARTING_DOCUMENTS.assembly],
    ['Dialer repair', PRODUCT_REPAIR, STARTING_DOCUMENTS.repair],
  ] as const)('%s: the stored document draws exactly what the engine drew from code', (_name, code, document) => {
    const { materials, paints } = documentMaterials(document);
    const { composition, motion } = enginePath(code, document);
    const engine = renderToStaticMarkup(
      <FragmentGroup id="parity" composition={composition} cells={[]} materials={materials} paints={paints} motion={motion} lit={document.lighting.follow} />,
    );
    // The same document with its words taken away, so both sides have the same (no) cells.
    const bare = { ...document, fragments: document.fragments.map((fragment) => ({ ...fragment, content: null })) };
    const stage = renderToStaticMarkup(<DocumentStage id="parity" document={bare} />);
    expect(engine.length).toBeGreaterThan(1000);
    expect(stage).toContain(engine);
  });

  it.each(['assembly', 'repair'] as const)('%s: draws the same after its keys are reordered, as PostgreSQL stores them', (mode) => {
    const document = STARTING_DOCUMENTS[mode];
    // jsonb orders object keys by length, then bytes; reversing them is a harder case still.
    const reversed = (value: unknown): unknown => Array.isArray(value)
      ? value.map(reversed)
      : value && typeof value === 'object'
        ? Object.fromEntries(Object.entries(value).reverse().map(([key, entry]) => [key, reversed(entry)]))
        : value;
    const stored = reversed(document) as VisualDocument;
    expect(Object.keys(stored.layouts.wide.edges)).not.toEqual(Object.keys(document.layouts.wide.edges));
    expect(renderToStaticMarkup(<DocumentStage id="keys" document={stored} />)).toBe(renderToStaticMarkup(<DocumentStage id="keys" document={document} />));
  });
});

describe('a composition section', () => {
  it('draws its words as text, its heading at the level it names, and its links inside the site', () => {
    const document = startingDocument('assembly');
    document.fragments[0]!.content = { component: 'intro', label: '', heading: '<img src=x onerror=alert(1)>', level: 1, body: 'Plain & simple', actions: [{ label: 'Start', href: '/pricing' }] };
    const html = renderToStaticMarkup(<DocumentStage id="words" document={document} />);
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;</h1>');
    expect(html).not.toContain('<img');
    expect(html).toContain('href="/pricing"');
    expect(html).toContain('Plain &amp; simple');
  });

  it('puts the hosting page\'s own actions first where its words ask, with the authored ones as links after them', () => {
    const document = startingDocument('repair');
    const hosted = renderToStaticMarkup(<DocumentStage id="actions" document={document} pageActions={<a href="/demo?product=dialer">Ask</a>} />);
    expect(hosted).toMatch(/<div class="vd-actions"><a href="\/demo\?product=dialer">Ask<\/a><a href="#compare" class="vd-secondary">/);
    // Where the page has none, the first authored action is the main one.
    const alone = renderToStaticMarkup(<DocumentStage id="actions" document={document} />);
    expect(alone).not.toContain('product=dialer');
    expect(alone).toMatch(/<div class="vd-actions"><a[^>]*href="#compare"/);
    expect(alone).not.toContain('class="vd-secondary"');
  });

  it('is shown whole unless it follows the scroll or is held at a point', () => {
    const section = { id: '11111111-1111-4111-8111-111111111111', kind: 'composition' as const, document: startingDocument('repair'), source: null, overrides: [] };
    const still = renderToStaticMarkup(<CompositionSection section={section} context={{ mode: 'live', forms: {} }} />);
    const scrolling = renderToStaticMarkup(<CompositionSection section={section} context={{ mode: 'live', forms: {}, composition: 'scroll' }} />);
    const held = renderToStaticMarkup(<CompositionSection section={section} context={{ mode: 'canvas', forms: {}, composition: { progress: 0.25 } }} />);
    expect(still).toContain('data-motion-still=""');
    expect(scrolling).not.toContain('data-motion-still');
    expect(scrolling).not.toContain('data-motion-manual');
    expect(held).toContain('data-motion-manual=""');
    expect(held).toContain('--kg-progress:0.25');
  });
});

describe('the composition editor', () => {
  function Harness({ start, seen }: { start: VisualDocument; seen: (document: VisualDocument) => void }) {
    const [document, setDocument] = useState(start);
    return <CompositionEditor document={document} onChange={(next) => { seen(next); setDocument(next); }} />;
  }

  function setup(mode: 'assembly' | 'repair') {
    const seen = vi.fn<(document: VisualDocument) => void>();
    render(<Harness start={startingDocument(mode)} seen={seen} />);
    const last = () => seen.mock.calls.at(-1)![0];
    return { seen, last };
  }

  it('adds and removes pieces, and every result is a valid document', () => {
    const { last } = setup('assembly');
    fireEvent.click(screen.getByRole('button', { name: 'Words' }));
    fireEvent.click(screen.getByRole('button', { name: 'Split Words' }));
    expect(last().fragments).toHaveLength(7);
    expect(VisualDocumentSchema.safeParse(last()).success).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /^Remove Words \(2\)$/ }));
    expect(last().fragments).toHaveLength(6);
    expect(VisualDocumentSchema.safeParse(last()).success).toBe(true);
  });

  it('moves a piece\'s edge at the chosen width and reorders layers', () => {
    const { last } = setup('repair');
    fireEvent.click(screen.getByRole('button', { name: 'Upper left' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move the bottom edge out' }));
    expect(last().layouts.wide.areas.p1).toEqual([6, 0, 2, 3]);
    fireEvent.click(screen.getByRole('button', { name: 'Move Upper left up a layer' }));
    expect(last().fragments.map((fragment) => fragment.id).indexOf('p1')).toBe(2);
  });

  it('says why an edit cannot be made, and changes nothing', () => {
    const { seen } = setup('repair');
    fireEvent.click(screen.getByRole('button', { name: 'Words' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move the left edge out' }));
    expect(seen).not.toHaveBeenCalled();
    expect(screen.getByText(/No single neighbour spans that whole side/)).toBeTruthy();
  });

  it('edits a piece\'s starting position, the motion, the boundaries and a material colour', () => {
    const { last } = setup('assembly');
    fireEvent.click(screen.getByRole('button', { name: 'Individual tools' }));
    fireEvent.change(screen.getByLabelText('Starts across (wide)'), { target: { value: '-20' } });
    expect(last().motion.tracks.find((track) => track.fragment === 'first')!.from.wide.dx).toBe(-20);
    const before = last().motion.tracks;
    fireEvent.change(screen.getByLabelText('Separation'), { target: { value: '0.9' } });
    expect(last().motion.behavior.distance).toBe(0.9);
    expect(last().motion.tracks).not.toEqual(before);
    fireEvent.change(screen.getByLabelText('Widest'), { target: { value: '1600' } });
    expect(last().canvas.maxWidth).toBe(1600);
    fireEvent.change(screen.getByLabelText('Top'), { target: { value: '#ff' } });
    expect(last().canvas.maxWidth).toBe(1600);
    fireEvent.change(screen.getByLabelText('Top'), { target: { value: '#123456' } });
    expect(last().materials.find((material) => !material.ground && material.light.top === '#123456')).toBeTruthy();
    expect(VisualDocumentSchema.safeParse(last()).success).toBe(true);
  });
});
