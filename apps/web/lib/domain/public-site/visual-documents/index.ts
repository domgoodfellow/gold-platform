import { VisualDocumentSchema, type CompositionMode, type VisualDocument } from '@/lib/domain/public-site/visual-document';

/** The behaviours a new composition can start from. A connection is made from one of these in Studio. */
export type StartingMode = Exclude<CompositionMode, 'connect'>;
import homepageAssembly from './homepage-assembly.json';
import dialerRepair from './dialer-repair.json';
import connectedSections from './connected-sections.json';
import { ConnectedDocumentSchema, type ConnectedDocument } from '@/lib/domain/public-site/connected-sections';

/**
 * The documents a new composition starts from, one per behaviour: GildOps' homepage opening (its
 * pieces come together) and the Dialer's opening (one piece returns). They were converted from the
 * code compositions the development lab first drew, and are now plain data: a composition made from
 * one is an independent copy that Studio edits, and nothing reads these files at render time.
 */
export const STARTING_DOCUMENTS: Record<StartingMode, VisualDocument> = {
  assembly: VisualDocumentSchema.parse(homepageAssembly),
  repair: VisualDocumentSchema.parse(dialerRepair),
};

/** A fresh copy of a starting document, never the shared object. */
export function startingDocument(mode: StartingMode): VisualDocument {
  return structuredClone(STARTING_DOCUMENTS[mode]);
}

/**
 * What new connected sections start from: two sections whose panels share one network of lines
 * (continuity experiment 2). Like the others, a copy; nothing reads this file at render time.
 */
const CONNECTED = ConnectedDocumentSchema.parse(connectedSections);

export function startingConnectedDocument(): ConnectedDocument {
  return structuredClone(CONNECTED);
}
