import { describe, expect, it } from 'vitest';
import {
  anchorsOf, ConnectedDocumentSchema, exportConnectedDocument, importConnectedDocument, readConnectedDocument, type ConnectedDocument,
} from '@/lib/domain/public-site/connected-sections';
import { startingConnectedDocument } from '@/lib/domain/public-site/visual-documents';
import { describeWaypoint, setOrigin, setPathStyle, setPathWidth, setSpan, type Edit } from '@/features/visual-composition/connected-authoring';
import { withJson, type JsonPath } from '@/tests/support/json-edit';

const refusal = (document: unknown) => {
  const parsed = ConnectedDocumentSchema.safeParse(document);
  return parsed.success ? null : parsed.error.issues[0]?.message ?? 'refused';
};

const done = (edit: Edit): ConnectedDocument => {
  if ('error' in edit) throw new Error(edit.error);
  expect(ConnectedDocumentSchema.safeParse(edit.document).success).toBe(true);
  return edit.document;
};

const path = (document: ConnectedDocument, id: string) => document.network.paths.find((entry) => entry.id === id)!;
const indexOf = (id: string) => startingConnectedDocument().network.paths.findIndex((entry) => entry.id === id);

describe('the connected sections format', () => {
  it('accepts the starting document, and a file of it opens as the same document', () => {
    const document = startingConnectedDocument();
    expect(refusal(document)).toBeNull();
    const reopened = importConnectedDocument(exportConnectedDocument(document));
    expect(reopened).toEqual({ document });
    expect(readConnectedDocument(document)).toEqual(document);
  });

  it('gives each component the anchors its content has', () => {
    const [customer] = startingConnectedDocument().bands[0]!.components;
    expect(anchorsOf(customer!)).toEqual(['top-left', 'top', 'top-right', 'right', 'bottom-right', 'bottom', 'bottom-left', 'left', 'divider-start', 'divider-end', 'item-1', 'item-2']);
    expect(anchorsOf({ ...customer!, surface: 'plain' })).not.toContain('divider-start');
    expect(anchorsOf({ ...customer!, content: { component: 'intro', label: '', heading: 'A heading', level: 2, body: '', actions: [] } })).toEqual(['top-left', 'top', 'top-right', 'right', 'bottom-right', 'bottom', 'bottom-left', 'left']);
  });

  it('refuses anything outside its vocabulary, and every reference that leads nowhere', () => {
    const down = indexOf('down');
    const branch = indexOf('branch');
    const cases: [string, readonly (readonly [JsonPath, unknown])[], RegExp][] = [
      ['a selector', [[['network', 'paths', 0, 'points', 1], { selector: '.vd-demo-title' }]], /./],
      ['a style', [[['bands', 0, 'components', 0, 'style'], 'position:fixed']], /./],
      ['a script link', [[['bands', 0, 'components', 0, 'content'], { component: 'link', title: 'A link', body: '', href: 'javascript:alert(1)' }]], /./],
      ['a colour that is CSS', [[['gold', 'light', 'metal'], 'red;background:url(x)']], /colour/],
      ['an unknown tone', [[['bands', 1, 'tone'], 'photo']], /./],
      ['a point the component does not have', [[['network', 'paths', 0, 'points', 1, 'at', 'point'], 'item-5']], /no such point/],
      ['a divider on a plain component', [[['bands', 0, 'components', 0, 'surface'], 'plain']], /no such point/],
      ['a component that does not exist', [[['network', 'paths', 0, 'points', 1, 'at', 'component'], 'nobody']], /does not exist/],
      ['a section that does not exist', [[['network', 'paths', 0, 'points', 0], { band: 'nowhere', side: 'top' }]], /section that does not exist/],
      ['a branch from no line', [[['network', 'paths', branch, 'points', 0, 'join', 'path'], 'nothing']], /does not exist/],
      ['a branch from a point the line lacks', [[['network', 'paths', branch, 'points', 0, 'join', 'point'], 9]], /does not have/],
      ['a branch from a branch', [[['network', 'paths', branch, 'points', 0, 'join'], { path: 'down', point: 1 }]], /itself a branch/],
      ['a branch at a width its line is not drawn', [[['network', 'paths', down, 'widths'], ['wide']]], /not drawn/],
      ['two free points side by side', [[['network', 'paths', 0, 'points', 1], { edge: 'right' }]], /neighbour/],
      ['a width twice', [[['network', 'paths', 0, 'widths'], ['wide', 'wide']]], /twice/],
      ['no width', [[['network', 'paths', 0, 'widths'], []]], /./],
      ['shared component ids', [[['bands', 1, 'components', 0, 'id'], 'customer']], /share an id/],
      ['a component past the twelfth column', [[['bands', 0, 'components', 1, 'span', 'wide'], 7]], /twelfth/],
      ['the page\'s main heading', [[['bands', 0, 'components', 0, 'content'], { component: 'intro', label: '', heading: 'A heading', level: 1, body: '', actions: [] }]], /main heading/],
      ['an origin no component has', [[['motion', 'origin', 'point'], 'item-6']], /no such point/],
      ['a scroll window backwards', [[['motion', 'scroll', 'end'], 0.9]], /above/],
      ['a content width beyond its limit', [[['canvas', 'contentWidth'], 1600]], /./],
      ['too many sections', [[['bands'], [...startingConnectedDocument().bands, ...startingConnectedDocument().bands]]], /./],
    ];
    for (const [name, edits, message] of cases) {
      expect(refusal(withJson(startingConnectedDocument(), ...edits)), name).toMatch(message);
    }
  });

  it('turns away a file that is not connected sections, or another version, before reading it', () => {
    expect(importConnectedDocument('not json')).toEqual({ error: 'This file is not valid JSON.' });
    expect(importConnectedDocument(JSON.stringify({ format: 'gildops.visual-document', version: 1 }))).toEqual({ error: 'This file is not a GildOps connected sections file.' });
    expect(importConnectedDocument(JSON.stringify({ ...startingConnectedDocument(), version: 2 }))).toEqual({ error: 'This file was made for a different version and cannot be opened.' });
  });
});

describe('editing connected sections', () => {
  it('makes a line a crack or gold', () => {
    const next = done(setPathStyle(startingConnectedDocument(), 'through', 'crack'));
    expect(path(next, 'through').style).toBe('crack');
    expect(path(done(setPathStyle(next, 'through', 'gold')), 'through').style).toBe('gold');
  });

  it('draws a line at a width or not, never at none, and never so a branch loses its line', () => {
    const wider = done(setPathWidth(startingConnectedDocument(), 'ground', 'compact', true));
    expect(path(wider, 'ground').widths).toEqual(['compact', 'medium', 'wide']);
    const only = done(setPathWidth(startingConnectedDocument(), 'ground', 'medium', false));
    expect(path(only, 'ground').widths).toEqual(['wide']);
    expect(setPathWidth(only, 'ground', 'wide', false)).toEqual({ error: 'A line is drawn at one width at least.' });
    expect(setPathWidth(startingConnectedDocument(), 'down', 'medium', false)).toMatchObject({ error: expect.stringMatching(/not drawn/) });
  });

  it('moves where the gold starts, keeping the point where the component has it', () => {
    const next = done(setOrigin(startingConnectedDocument(), 'schedule'));
    expect(next.motion.origin).toEqual({ component: 'schedule', point: 'divider-start' });
    expect(done(setOrigin(next, 'schedule', 'item-3')).motion.origin).toEqual({ component: 'schedule', point: 'item-3' });
    expect(setOrigin(next, 'nobody')).toEqual({ error: 'That component is not in these sections.' });
  });

  it('changes a component\'s columns only where it still fits', () => {
    expect(done(setSpan(startingConnectedDocument(), 'customer', 'wide', 5)).bands[0]!.components[0]!.span.wide).toBe(5);
    expect(setSpan(startingConnectedDocument(), 'activity', 'wide', 7)).toMatchObject({ error: expect.stringMatching(/twelfth/) });
  });

  it('reads a route back in words, by the names the document gives', () => {
    const document = startingConnectedDocument();
    expect(path(document, 'down').points.map((waypoint) => describeWaypoint(document, waypoint))).toEqual([
      'From “Through both dividers”, point 4', 'Activity, bottom left corner', 'Workflow, top right corner', 'Workflow, divider, right end', 'Workflow, divider, left end', 'Left edge of the page',
    ]);
    expect(describeWaypoint(document, { at: { component: 'schedule', point: 'item-2' } })).toBe('Schedule, row 2');
  });
});
