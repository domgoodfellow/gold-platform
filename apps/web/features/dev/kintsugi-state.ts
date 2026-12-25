import { VisualDocumentSchema, type VisualDocument } from '@/lib/domain/public-site/visual-document';
import { startingDocument } from '@/lib/domain/public-site/visual-documents';
import continuity from './kintsugi-continuity.json';

/** Message sources between the lab and its preview frame (same origin only). */
export const LAB_SOURCE = 'kintsugi-lab';
export const PREVIEW_SOURCE = 'kintsugi-preview';
/** The network lab and its preview frame. */
export const NETWORK_LAB_SOURCE = 'kintsugi-network-lab';
export const NETWORK_PREVIEW_SOURCE = 'kintsugi-network-preview';

/**
 * The documents the lab opens: the two starting documents, and the structural continuity
 * experiment (a connection, kept here in the lab only; no page or Studio starting point reads it).
 */
export const LAB_DOCUMENTS = ['assembly', 'repair', 'continuity'] as const;
export type LabDocument = (typeof LAB_DOCUMENTS)[number];
const CONTINUITY = VisualDocumentSchema.parse(continuity);

/** A fresh copy of one of the lab's documents. */
export function labDocument(slot: LabDocument): VisualDocument {
  return slot === 'continuity' ? structuredClone(CONTINUITY) : startingDocument(slot);
}

/** The slot an imported document opens in, by its behaviour. */
export function labSlot(document: VisualDocument): LabDocument {
  const { mode } = document.motion.behavior;
  return mode === 'connect' ? 'continuity' : mode;
}

/** What the preview draws: one visual document, at a fixed progress or following the scroll, or held whole. */
export type LabState = { document: VisualDocument; progress: number | null; still: boolean };

/** The preview's first state, from its address: `?mode=assembly|repair|continuity&progress=0.4&still=1`. */
export function initialLabState(query: { mode?: string; progress?: string; still?: string }): LabState {
  const mode: LabDocument = query.mode === 'repair' || query.mode === 'continuity' ? query.mode : 'assembly';
  const value = query.progress === undefined ? Number.NaN : Number(query.progress);
  return {
    document: labDocument(mode),
    progress: Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null,
    still: query.still === '1',
  };
}
