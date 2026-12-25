import { describe, expect, it } from 'vitest';
import { BREAKPOINTS } from '@/features/visual-composition/composition';
import { swapPieces, neighbourOf, joinKey, moveBorder, moveLayer, rebuilt, rebuildMotion, redraw, removeFragment, setSeamStyle, splitFragment, type Edited } from '@/features/visual-composition/authoring';
import { homeStarter } from '@/features/marketing-site/home-starter';
import { WebsiteContentSchema } from '@/lib/domain/public-site/schema';
import continuity from '@/features/dev/composition-continuity.json';
import { VisualDocumentSchema, type VisualDocument } from '@/lib/domain/public-site/visual-document';
import { STARTING_DOCUMENTS, startingDocument } from '@/lib/domain/public-site/visual-documents';

function done(result: Edited): VisualDocument {
  if ('error' in result) throw new Error(result.error);
  // Every edit leaves a document the format accepts: tiled, drawn, referenced, bounded.
  expect(VisualDocumentSchema.safeParse(result.document).success).toBe(true);
  return result.document;
}

describe('editing a composition', () => {
  it('splits any piece large enough into two, at every width, and gives the new one motion', () => {
    const document = startingDocument('assembly');
    for (const fragment of document.fragments) {
      const result = splitFragment(document, fragment.id);
      if ('error' in result) { expect(result.error).toMatch(/one cell/); continue; }
      const next = done(result);
      expect(next.fragments).toHaveLength(document.fragments.length + 1);
      const created = next.fragments[next.fragments.findIndex((entry) => entry.id === fragment.id) + 1]!;
      for (const breakpoint of BREAKPOINTS) expect(next.layouts[breakpoint].areas[created.id]).toBeDefined();
      expect(next.motion.tracks.some((track) => track.fragment === created.id)).toBe(true);
    }
  });

  it('removes a piece only where a neighbour can take its place at every width', () => {
    const document = startingDocument('assembly');
    const split = done(splitFragment(document, 'first'));
    const created = split.fragments.find((fragment) => !document.fragments.some((entry) => entry.id === fragment.id))!;
    const removed = done(removeFragment(split, created.id));
    expect(removed.fragments.map((fragment) => fragment.id)).toEqual(document.fragments.map((fragment) => fragment.id));
    expect(removed.layouts.wide.areas).toEqual(document.layouts.wide.areas);
  });

  it('keeps the missing piece of a repair, and keeps two pieces at least', () => {
    expect(removeFragment(startingDocument('repair'), 'piece')).toEqual({ error: expect.stringMatching(/missing piece/) });
    let document = startingDocument('assembly');
    for (const fragment of [...document.fragments].reverse()) {
      const result = removeFragment(document, fragment.id);
      if (!('error' in result)) document = done(result);
    }
    expect(document.fragments.length).toBeGreaterThanOrEqual(2);
  });

  it('moves an edge by one grid line, out and back, at one width only', () => {
    const document = startingDocument('repair');
    const out = done(moveBorder(document, 'wide', 'p1', 'down', true));
    expect(out.layouts.wide.areas.p1).toEqual([6, 0, 2, 3]);
    expect(out.layouts.wide.areas.p4).toEqual([6, 3, 2, 1]);
    expect(out.layouts.medium).toEqual(document.layouts.medium);
    const back = done(moveBorder(out, 'wide', 'p1', 'down', false));
    expect(back.layouts.wide.areas).toEqual(document.layouts.wide.areas);
    expect(moveBorder(document, 'wide', 'copy', 'left', true)).toEqual({ error: expect.any(String) });
  });

  it('moves a whole line where several pieces stand against it, and no further than the thinnest allows', () => {
    const id = () => crypto.randomUUID();
    const opening = homeStarter(id)[0]!;
    if (opening.kind !== 'composition') throw new Error('The starting homepage opens with a composition.');
    const { document } = opening;
    const lower = done(moveBorder(document, 'wide', 'call', 'down', true));
    // The invoice and the day under it give up a line together, and the record beside the call takes one.
    expect(lower.layouts.wide.areas).toMatchObject({ call: [5, 0, 4, 4], record: [9, 0, 3, 4], day: [5, 4, 3, 2], invoice: [8, 4, 4, 2], words: [0, 0, 5, 6] });
    expect(lower.layouts.medium.areas).toEqual(document.layouts.medium.areas);
    const again = done(moveBorder(lower, 'wide', 'call', 'down', true));
    expect(moveBorder(again, 'wide', 'call', 'down', true)).toEqual({ error: expect.stringMatching(/too thin/) });
    expect(done(moveBorder(lower, 'wide', 'call', 'down', false)).layouts.wide.areas).toEqual(document.layouts.wide.areas);
    expect(moveBorder(document, 'wide', 'call', 'up', true)).toEqual({ error: expect.stringMatching(/edge of the composition/) });
  });

  it('changes the places of two pieces with everything they hold, at every width', () => {
    const document = startingDocument('assembly');
    const next = done(swapPieces(document, 'first', 'base'));
    for (const breakpoint of BREAKPOINTS) {
      expect(next.layouts[breakpoint].areas.first).toEqual(document.layouts[breakpoint].areas.base);
      expect(next.layouts[breakpoint].areas.base).toEqual(document.layouts[breakpoint].areas.first);
    }
    expect(next.fragments).toEqual(document.fragments);
    expect(done(swapPieces(next, 'first', 'base'))).toEqual(done(rebuilt(document)));
    expect(swapPieces(document, 'first', 'first')).toEqual({ error: expect.any(String) });
    expect(neighbourOf(document, 'wide', 'first', 'right')).toBe('accent');
    expect(neighbourOf(document, 'wide', 'copy', 'left')).toBeNull();
  });

  it('starts a homepage from documents Studio could have made, each at every width', () => {
    const sections = homeStarter(() => crypto.randomUUID());
    expect(sections.map((section) => section.kind)).toEqual(['composition', 'composition', 'composition', 'composition', 'cta']);
    const content = { pages: [{ id: crypto.randomUUID(), name: 'Home', slug: '', isHome: true, seoTitle: 'Home', seoDescription: 'Home', sections }], navigation: [], frame: { look: 'mended' } };
    expect(WebsiteContentSchema.safeParse(content).success).toBe(true);
    for (const frame of [{ look: 'porcelain' }, { look: null }]) expect(WebsiteContentSchema.safeParse({ ...content, frame }).success).toBe(false);
  });

  it('redraws new breaks from a new seed without moving any area', () => {
    const document = startingDocument('assembly');
    const draft = structuredClone(document);
    draft.layouts.wide.roughness.seed = 'another';
    const next = done(redraw(draft, ['wide']));
    expect(next.layouts.wide.areas).toEqual(document.layouts.wide.areas);
    expect(next.layouts.wide.outlines).not.toEqual(document.layouts.wide.outlines);
    expect(next.layouts.compact).toEqual(document.layouts.compact);
  });

  it('reorders layers without touching geometry', () => {
    const document = startingDocument('assembly');
    const next = moveLayer(document, 'first', 1);
    expect(next.fragments.map((fragment) => fragment.id).slice(1, 3)).toEqual(['accent', 'first']);
    expect(next.layouts).toEqual(document.layouts);
    expect(moveLayer(document, document.fragments[0]!.id, -1)).toBe(document);
  });

  it('rebuilds the same tracks from the same behaviour, and different ones when the behaviour changes', () => {
    expect(rebuildMotion(startingDocument('repair'))).toEqual(STARTING_DOCUMENTS.repair);
    const draft = startingDocument('assembly');
    draft.motion.behavior.distance = 1;
    const next = done(rebuilt(draft));
    expect(next.motion.tracks).not.toEqual(STARTING_DOCUMENTS.assembly.motion.tracks);
  });

  it('switches a repair to another missing piece', () => {
    const draft = startingDocument('repair');
    draft.motion.behavior.missing = 'p3';
    const next = done(rebuilt(draft));
    expect(next.motion.tracks.map((track) => track.fragment)).toEqual(['p3']);
    expect(next.motion.socket).toBe('p3');
  });
});

describe('a connection and its joins', () => {
  const connection = () => VisualDocumentSchema.parse(structuredClone(continuity));
  const window = (document: VisualDocument, breakpoint: (typeof BREAKPOINTS)[number], pair: [string, string]) =>
    document.layouts[breakpoint].seams.find((seam) => joinKey(seam.between) === joinKey(pair))!.fill;

  it('moves nothing and fills the gold from the starting piece outward, nearest seams first', () => {
    const document = done(rebuilt(connection()));
    expect(document.motion.tracks).toEqual([]);
    expect(document.motion.socket).toBeNull();
    const near = window(document, 'wide', ['customer', 'activity']);
    const between = window(document, 'wide', ['p4', 'p5']);
    const far = window(document, 'wide', ['workflow', 'schedule']);
    expect(near.start).toBe(0);
    expect(between.start).toBeGreaterThan(near.start);
    expect(far.start).toBeGreaterThan(between.start);
    expect(far.end).toBeLessThanOrEqual(1);
    for (const breakpoint of BREAKPOINTS) {
      for (const seam of document.layouts[breakpoint].seams.filter((entry) => entry.style === 'crack')) expect(seam.fill).toEqual({ start: -1, end: 0 });
    }
  });

  it('starts the gold elsewhere when the starting piece changes', () => {
    const draft = connection();
    draft.motion.behavior.origin = 'schedule';
    const document = done(rebuilt(draft));
    expect(window(document, 'wide', ['workflow', 'schedule']).start).toBe(0);
    expect(window(document, 'wide', ['customer', 'activity']).start).toBeGreaterThan(0);
  });

  it('makes a join a crack or gold at one width, and times the gold again', () => {
    const cracked = done(setSeamStyle(connection(), 'wide', ['schedule', 'workflow'], 'crack'));
    const seam = cracked.layouts.wide.seams.find((entry) => joinKey(entry.between) === 'schedule|workflow')!;
    expect(seam).toMatchObject({ style: 'crack', fill: { start: -1, end: 0 } });
    expect(cracked.layouts.medium).toEqual(connection().layouts.medium);
    const gold = done(setSeamStyle(cracked, 'wide', ['workflow', 'schedule'], 'gold'));
    expect(gold.layouts.wide).toEqual(connection().layouts.wide);
    expect(setSeamStyle(connection(), 'wide', ['customer', 'schedule'], 'gold')).toEqual({ error: expect.stringMatching(/do not meet/) });
  });

  it('keeps every join\'s style when a width is redrawn, and never puts a glint on a crack', () => {
    const draft = startingDocument('assembly');
    const plain = draft.layouts.wide.seams.findIndex((_, index) => !draft.layouts.wide.shimmer.includes(index));
    const pair = draft.layouts.wide.seams[plain]!.between;
    const marked = done(setSeamStyle(draft, 'wide', pair, 'crack'));
    marked.layouts.wide.roughness.seed = 'another-seed';
    const redrawn = done(redraw(marked, ['wide']));
    for (const seam of redrawn.layouts.wide.seams) expect(seam.style === 'crack', joinKey(seam.between)).toBe(joinKey(seam.between) === joinKey(pair));
    for (const index of redrawn.layouts.wide.shimmer) expect(redrawn.layouts.wide.seams[index]!.style).toBeUndefined();
  });

  it('gives a split piece its parent\'s joins, and a new join between the halves is gold', () => {
    // Splitting a piece of the page gives the new half a surface, so the halves are a new gold join.
    const page = done(splitFragment(connection(), 'p10'));
    for (const breakpoint of BREAKPOINTS) {
      for (const seam of page.layouts[breakpoint].seams.filter((entry) => entry.between.includes('p10-2'))) {
        expect(seam.style, joinKey(seam.between)).toBe(seam.between.includes('p10') ? undefined : 'crack');
      }
    }
    const schedule = done(splitFragment(connection(), 'schedule'));
    expect(schedule.layouts.wide.seams.filter((seam) => joinKey(seam.between) === 'schedule-2|workflow').every((seam) => !seam.style)).toBe(true);
  });
});
