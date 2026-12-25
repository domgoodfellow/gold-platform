import { describe, expect, it } from 'vitest';
import {
  applyOverrides, changedUnits, exportVisualDocument, importVisualDocument, readVisualDocument, VISUAL_IMPORT_LIMIT, VISUAL_LIMITS,
  VisualDocumentSchema, type VisualDocument,
} from '@/lib/domain/public-site/visual-document';
import { STARTING_DOCUMENTS, startingDocument } from '@/lib/domain/public-site/visual-documents';
import { WebsiteSectionSchema } from '@/lib/domain/public-site/schema';
import { withJson, type JsonPath } from '@/tests/support/json-edit';
import { removeFragment } from '@/features/visual-composition/authoring';
import continuity from '@/features/dev/composition-continuity.json';

/** A starting document with paths set, as a file might arrive. */
const changed = (mode: 'assembly' | 'repair', ...edits: (readonly [JsonPath, unknown])[]) => withJson(STARTING_DOCUMENTS[mode], ...edits);

const refused = (value: unknown) => VisualDocumentSchema.safeParse(value).success === false;

describe('a visual document', () => {
  it('is what both starting documents are, and both survive export and import unchanged', () => {
    for (const document of Object.values(STARTING_DOCUMENTS)) {
      expect(VisualDocumentSchema.safeParse(document).success).toBe(true);
      const file = exportVisualDocument(document);
      const imported = importVisualDocument(file);
      expect(imported).toEqual({ document });
      // A file names no business, template or revision: only the document.
      expect(Object.keys(JSON.parse(file)).sort()).toEqual(['canvas', 'format', 'fragments', 'gold', 'layouts', 'lighting', 'materials', 'motion', 'name', 'version']);
    }
  });

  it('holds its words as text: markup in a heading is kept as characters, never read as markup', () => {
    const document = changed('assembly', [['fragments', 0, 'content', 'heading'], '<img src=x onerror=alert(1)>']);
    expect(readVisualDocument(document)?.fragments[0]?.content).toMatchObject({ heading: '<img src=x onerror=alert(1)>' });
  });

  const many = Array.from({ length: VISUAL_LIMITS.fragments + 1 }, (_, index) => ({ id: `p${index}`, label: 'P', material: 'porcelain', content: null }));
  const wide = STARTING_DOCUMENTS.assembly.layouts.wide;
  it.each<[string, ...(readonly [JsonPath, unknown])[]]>([
    ['an unknown field', [['fragments', 1, 'style'], 'color: red']],
    ['an unknown top-level field', [['script'], 'alert(1)']],
    ['a component outside the registry', [['fragments', 0, 'content', 'component'], 'html']],
    ['a link to another site', [['fragments', 0, 'content', 'actions', 0, 'href'], 'https://example.com']],
    ['a script link', [['fragments', 0, 'content', 'actions', 0, 'href'], 'javascript:alert(1)']],
    ['CSS where a colour belongs', [['materials', 1, 'light', 'top'], 'red; background: url(x)']],
    ['a material that does not exist', [['fragments', 1, 'material'], 'velvet']],
    ['two pieces with one id', [['fragments', 2, 'id'], STARTING_DOCUMENTS.assembly.fragments[1]!.id]],
    ['two main headings', [['fragments', 1, 'content'], STARTING_DOCUMENTS.assembly.fragments[0]!.content]],
    ['overlapping areas', [['layouts', 'wide', 'areas', 'first'], [0, 0, 2, 2]]],
    ['a gap in the grid', [['layouts', 'wide', 'columns'], wide.columns + 1]],
    ['a point outside the grid', [['layouts', 'medium', 'seams', 0, 'points', 0], [999, 0]]],
    ['a seam between a piece and itself', [['layouts', 'compact', 'seams', 0, 'between'], ['first', 'first']]],
    ['a glint on a seam that does not exist', [['layouts', 'wide', 'shimmer'], [999]]],
    ['a start beyond the offset limit', [['motion', 'tracks', 0, 'from', 'wide', 'dx'], VISUAL_LIMITS.offset + 1]],
    ['a piece arriving before it sets off', [['motion', 'tracks', 0, 'end'], STARTING_DOCUMENTS.assembly.motion.tracks[0]!.start]],
    ['an animation of a piece that does not exist', [['motion', 'tracks', 0, 'fragment'], 'ghost']],
    ['a width beyond the composition ceiling', [['canvas', 'maxWidth'], 2400]],
    ['scroll lines the wrong way round', [['motion', 'scroll', 'end'], 0.95]],
    ['a repair with no missing piece', [['motion', 'behavior', 'mode'], 'repair'], [['motion', 'behavior', 'missing'], null]],
    ['too many pieces', [['fragments'], many]],
  ])('refuses %s', (_name, ...edits) => {
    expect(refused(changed('assembly', ...edits))).toBe(true);
  });

  it('refuses a document over the size limit', () => {
    const document = changed('assembly', ...(['compact', 'medium', 'wide'] as const).map((breakpoint) => [
      ['layouts', breakpoint, 'seams'],
      Array.from({ length: VISUAL_LIMITS.seams }, () => ({ ...STARTING_DOCUMENTS.assembly.layouts[breakpoint].seams[0]!, points: Array.from({ length: 120 }, () => [0.123456789, 0.123456789]) })),
    ] as const));
    expect(JSON.stringify(document).length).toBeGreaterThan(VISUAL_LIMITS.bytes);
    expect(VisualDocumentSchema.safeParse(document).error?.issues[0]?.message).toMatch(/too large/);
  });

  it('turns away a file that is not a composition, before reading it as one', () => {
    expect(importVisualDocument('not json')).toEqual({ error: expect.stringMatching(/not valid JSON/) });
    expect(importVisualDocument('{"format":"something-else"}')).toEqual({ error: expect.stringMatching(/not a GildOps composition/) });
    expect(importVisualDocument(JSON.stringify({ ...STARTING_DOCUMENTS.assembly, version: 2 }))).toEqual({ error: expect.stringMatching(/different version/) });
    expect(importVisualDocument(' '.repeat(VISUAL_IMPORT_LIMIT + 1))).toEqual({ error: expect.stringMatching(/too large/) });
    expect(importVisualDocument(JSON.stringify(changed('repair', [['motion', 'behavior', 'missing'], 'ghost'])))).toEqual({ error: expect.any(String) });
  });

  it('is what a composition section holds, with the template version it came from and its own changes', () => {
    const section = { id: '11111111-1111-4111-8111-111111111111', kind: 'composition', document: startingDocument('repair'), source: null, overrides: [] };
    expect(WebsiteSectionSchema.safeParse(section).success).toBe(true);
    expect(WebsiteSectionSchema.safeParse({ ...section, source: { templateId: '22222222-2222-4222-8222-222222222222', version: 3 }, overrides: ['motion'] }).success).toBe(true);
    expect(WebsiteSectionSchema.safeParse({ ...section, overrides: ['script'] }).success).toBe(false);
    expect(WebsiteSectionSchema.safeParse({ ...section, document: { ...section.document, version: 2 } }).success).toBe(false);
  });
});

describe('templates and instances', () => {
  const template = startingDocument('assembly');

  it('records exactly the parts an instance changed', () => {
    const instance = structuredClone(template);
    instance.canvas.maxWidth = 1600;
    instance.fragments[0]!.content = { component: 'text', title: 'Our own words', body: '' };
    expect(changedUnits(template, instance)).toEqual(['canvas', 'content']);
    expect(changedUnits(template, template)).toEqual([]);
  });

  it('takes a new version for every part the instance left alone, and keeps every part it changed', () => {
    const instance = structuredClone(template);
    instance.canvas.maxWidth = 1600;
    instance.fragments[0]!.content = { component: 'text', title: 'Our own words', body: '' };
    const next: VisualDocument = structuredClone(template);
    next.gold.width = 4;
    next.canvas.maxWidth = 1200;
    next.fragments[0]!.label = 'Words';

    const result = applyOverrides(next, instance, ['canvas', 'content']);
    if ('error' in result) throw new Error(result.error);
    expect(result.document.gold.width).toBe(4);
    expect(result.document.fragments[0]!.label).toBe('Words');
    expect(result.document.canvas.maxWidth).toBe(1600);
    expect(result.document.fragments[0]!.content).toEqual({ component: 'text', title: 'Our own words', body: '' });
  });

  it('reports a new version that no longer fits the instance, rather than applying part of it', () => {
    const instance = structuredClone(template);
    instance.fragments = instance.fragments.slice(0, 3);
    const result = applyOverrides(template, instance, ['fragments']);
    expect(result).toEqual({ error: expect.stringMatching(/no longer fits/) });
  });

  it('never shares an object with the template it was applied over', () => {
    const result = applyOverrides(template, template, ['gold']);
    if ('error' in result) throw new Error(result.error);
    result.document.gold.width = 6;
    expect(template.gold.width).not.toBe(6);
  });
});

describe('updating an instance to a newer template version', () => {
  const v1 = startingDocument('assembly');
  const words = (document: VisualDocument, id: string) => document.fragments.find((fragment) => fragment.id === id)?.content;
  const without = (document: VisualDocument, id: string) => {
    const result = removeFragment(document, id);
    if ('error' in result) throw new Error(result.error);
    return result.document;
  };

  it('keeps only the words changed here and takes the new version’s words for every other piece', () => {
    const instance = structuredClone(v1);
    instance.fragments.find((fragment) => fragment.id === 'first')!.content = { component: 'link', title: 'Ours', body: '', href: '#tools' };
    const v2 = structuredClone(v1);
    v2.fragments.find((fragment) => fragment.id === 'third')!.content = { component: 'link', title: 'New in version 2', body: '', href: '#connected' };
    const result = applyOverrides(v2, instance, ['content'], v1);
    if ('error' in result) throw new Error(result.error);
    expect(words(result.document, 'first')).toMatchObject({ title: 'Ours' });
    expect(words(result.document, 'third')).toMatchObject({ title: 'New in version 2' });
  });

  it('refuses a version that removes a piece whose words were changed here, and names it', () => {
    const instance = structuredClone(v1);
    const second = instance.fragments.find((fragment) => fragment.id === 'second')!;
    second.content = { component: 'link', title: 'Ours', body: '', href: '#ai' };
    const result = applyOverrides(without(v1, 'second'), instance, ['content'], v1);
    expect(result).toEqual({ error: expect.stringContaining(`“${second.label}”`) });
  });

  it('takes a version that removes a piece whose words this instance never changed', () => {
    const instance = structuredClone(v1);
    instance.fragments.find((fragment) => fragment.id === 'first')!.content = { component: 'link', title: 'Ours', body: '', href: '#tools' };
    const result = applyOverrides(without(v1, 'second'), instance, ['content'], v1);
    if ('error' in result) throw new Error(result.error);
    expect(result.document.fragments.some((fragment) => fragment.id === 'second')).toBe(false);
    expect(words(result.document, 'first')).toMatchObject({ title: 'Ours' });
  });

  it('without the version it came from, treats every piece’s words as its own and still refuses to drop them', () => {
    const instance = structuredClone(v1);
    expect(applyOverrides(without(v1, 'second'), instance, ['content'])).toEqual({ error: expect.stringMatching(/removes/) });
  });
});

describe('an intro asking for the page’s own actions', () => {
  it('is a yes or no, and nothing else', () => {
    expect(VisualDocumentSchema.safeParse(changed('repair', [['fragments', 0, 'content', 'pageActions'], true])).success).toBe(true);
    expect(refused(changed('repair', [['fragments', 0, 'content', 'pageActions'], '<StartActions />']))).toBe(true);
    expect(STARTING_DOCUMENTS.repair.fragments[0]!.content).toMatchObject({ component: 'intro', pageActions: true });
  });
});

describe('a demonstration and a crack', () => {
  const demo = { component: 'demo', view: 'board', title: 'Pipeline', items: [{ text: 'Kitchen refit', meta: 'Quoted', icon: 'job', marked: true }, { text: 'Boiler service', meta: 'New' }] };

  it('are part of the format: a demonstration as a piece’s words, a crack as a seam’s style', () => {
    const document = changed('assembly', [['fragments', 1, 'content'], demo], [['layouts', 'wide', 'seams', 0, 'style'], 'crack']);
    expect(readVisualDocument(document)?.fragments[1]?.content).toEqual(demo);
    expect(readVisualDocument(document)?.layouts.wide.seams[0]?.style).toBe('crack');
    expect(importVisualDocument(exportVisualDocument(readVisualDocument(document)!))).toEqual({ document: readVisualDocument(document) });
  });

  it('refuse anything outside their closed vocabulary', () => {
    const cases: unknown[] = [
      { ...demo, view: 'screenshot' },
      { ...demo, items: [] },
      { ...demo, items: Array.from({ length: 7 }, () => ({ text: 'An item', meta: '' })) },
      { ...demo, items: [{ text: 'An item', meta: '', icon: 'https://example.com/icon.svg' }] },
      { ...demo, items: [{ text: 'An item', meta: '', html: '<b>bold</b>' }] },
      { ...demo, items: [{ text: 'An item', meta: '', marked: 'yes' }] },
      { ...demo, title: '' },
    ];
    for (const content of cases) expect(refused(changed('assembly', [['fragments', 1, 'content'], content]))).toBe(true);
    expect(refused(changed('assembly', [['layouts', 'wide', 'seams', 0, 'style'], 'dashed']))).toBe(true);
  });

  it('never lets a crack carry a glint: only gold catches the light', () => {
    const glinting = STARTING_DOCUMENTS.assembly.layouts.wide.shimmer[0]!;
    expect(refused(changed('assembly', [['layouts', 'wide', 'seams', glinting, 'style'], 'crack']))).toBe(true);
  });
});

describe('a connection', () => {
  const connection = () => structuredClone(continuity) as unknown as VisualDocument;

  it('is part of the format: nothing moves, and the gold runs out from one piece', () => {
    const document = readVisualDocument(connection());
    expect(document?.motion.behavior).toMatchObject({ mode: 'connect', origin: 'customer' });
    expect(document?.motion.tracks).toEqual([]);
    expect(importVisualDocument(exportVisualDocument(document!))).toEqual({ document });
    // The other behaviours need no origin, as before.
    expect(STARTING_DOCUMENTS.assembly.motion.behavior).not.toHaveProperty('origin');
  });

  it('needs the piece its gold runs out from, and has no animated pieces', () => {
    const track = STARTING_DOCUMENTS.assembly.motion.tracks[0]!;
    const cases: [string, readonly (readonly [JsonPath, unknown])[]][] = [
      ['no origin', [[['motion', 'behavior', 'origin'], null]]],
      ['an origin that is not a piece', [[['motion', 'behavior', 'origin'], 'nowhere']]],
      ['an origin that is not an id', [[['motion', 'behavior', 'origin'], 7]]],
      ['a moving piece', [[['motion', 'tracks'], [{ ...track, fragment: 'customer' }]]]],
      ['an unknown behaviour', [[['motion', 'behavior', 'mode'], 'scatter']]],
    ];
    for (const [name, edits] of cases) expect(refused(withJson(connection(), ...edits)), name).toBe(true);
  });
});
