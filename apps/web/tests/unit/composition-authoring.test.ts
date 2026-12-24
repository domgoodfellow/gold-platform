import { describe, expect, it } from 'vitest';
import { BREAKPOINTS } from '@/features/visual-composition/composition';
import { moveEdge, moveLayer, rebuilt, rebuildMotion, redraw, removeFragment, splitFragment, type Edited } from '@/features/visual-composition/authoring';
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
    const out = done(moveEdge(document, 'wide', 'p1', 'down', true));
    expect(out.layouts.wide.areas.p1).toEqual([6, 0, 2, 3]);
    expect(out.layouts.wide.areas.p4).toEqual([6, 3, 2, 1]);
    expect(out.layouts.medium).toEqual(document.layouts.medium);
    const back = done(moveEdge(out, 'wide', 'p1', 'down', false));
    expect(back.layouts.wide.areas).toEqual(document.layouts.wide.areas);
    expect(moveEdge(document, 'wide', 'copy', 'left', true)).toEqual({ error: expect.any(String) });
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
