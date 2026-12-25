import type { VisualBreakpoint } from '@/lib/domain/public-site/visual-document';
import {
  anchorsOf, ConnectedDocumentSchema, type AnchorPoint, type ConnectedComponent, type ConnectedDocument, type NetworkPath, type Waypoint,
} from '@/lib/domain/public-site/connected-sections';

/**
 * The edits Studio's inspector makes to connected sections. Each returns the changed copy, or the
 * reason it cannot be made: an edit never leaves a document the schema (and the database) refuse.
 */

export type Edit = { document: ConnectedDocument } | { error: string };

function checked(next: ConnectedDocument): Edit {
  const parsed = ConnectedDocumentSchema.safeParse(next);
  return parsed.success ? { document: parsed.data } : { error: parsed.error.issues[0]?.message ?? 'That change cannot be made.' };
}

function change(document: ConnectedDocument, edit: (draft: ConnectedDocument) => void): Edit {
  const draft = structuredClone(document);
  edit(draft);
  return checked(draft);
}

const findComponent = (document: ConnectedDocument, id: string) => document.bands.flatMap((band) => band.components).find((component) => component.id === id);
const findPath = (document: ConnectedDocument, id: string) => document.network.paths.find((path) => path.id === id);

export function renameDocument(document: ConnectedDocument, name: string): Edit {
  return change(document, (draft) => { draft.name = name; });
}

/** Where the gold sets out from. A component moved to keeps its point if it has one, else its divider's left end, else its top left. */
export function setOrigin(document: ConnectedDocument, component: string, point?: AnchorPoint): Edit {
  const target = findComponent(document, component);
  if (!target) return { error: 'That component is not in these sections.' };
  const points = anchorsOf(target);
  const kept = point ?? document.motion.origin.point;
  const chosen = points.includes(kept) ? kept : points.includes('divider-start') ? 'divider-start' : 'top-left';
  return change(document, (draft) => { draft.motion.origin = { component, point: chosen }; });
}

export function setPathStyle(document: ConnectedDocument, path: string, style: NetworkPath['style']): Edit {
  return change(document, (draft) => { findPath(draft, path)!.style = style; });
}

/** Draw a line at one more width, or one fewer. A line is always drawn somewhere. */
export function setPathWidth(document: ConnectedDocument, path: string, breakpoint: VisualBreakpoint, drawn: boolean): Edit {
  const target = findPath(document, path);
  if (!target) return { error: 'That line is not in these sections.' };
  if (!drawn && target.widths.length === 1 && target.widths[0] === breakpoint) return { error: 'A line is drawn at one width at least.' };
  return change(document, (draft) => {
    const line = findPath(draft, path)!;
    const widths = new Set(line.widths);
    if (drawn) widths.add(breakpoint); else widths.delete(breakpoint);
    line.widths = (['compact', 'medium', 'wide'] as const).filter((width) => widths.has(width));
  });
}

/** How many of the twelve columns a component spans at medium or wide width. */
export function setSpan(document: ConnectedDocument, component: string, breakpoint: 'medium' | 'wide', columns: number): Edit {
  return change(document, (draft) => {
    const target = findComponent(draft, component)!;
    target.span[breakpoint] = columns;
  });
}

const POINT_NAMES: Record<string, string> = {
  'top-left': 'top left corner', top: 'top', 'top-right': 'top right corner', right: 'right side', 'bottom-right': 'bottom right corner',
  bottom: 'bottom', 'bottom-left': 'bottom left corner', left: 'left side', 'divider-start': 'divider, left end', 'divider-end': 'divider, right end',
};

/** A point's name in words: “divider, left end”, “row 2”. */
export function pointName(point: AnchorPoint): string {
  return POINT_NAMES[point] ?? `row ${point.slice(5)}`;
}

/** One waypoint in words, by the names the business gave its components, sections and lines. */
export function describeWaypoint(document: ConnectedDocument, waypoint: Waypoint): string {
  if ('at' in waypoint) return `${findComponent(document, waypoint.at.component)?.label ?? waypoint.at.component}, ${pointName(waypoint.at.point)}`;
  if ('edge' in waypoint) return waypoint.edge === 'left' ? 'Left edge of the page' : 'Right edge of the page';
  if ('band' in waypoint) return `${document.bands.find((band) => band.id === waypoint.band)?.label ?? waypoint.band}, ${waypoint.side}`;
  return `From “${findPath(document, waypoint.join.path)?.label ?? waypoint.join.path}”, point ${waypoint.join.point}`;
}

export const allComponents = (document: ConnectedDocument): ConnectedComponent[] => document.bands.flatMap((band) => band.components);
