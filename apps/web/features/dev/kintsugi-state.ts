import type { VisualDocument } from '@/lib/domain/public-site/visual-document';
import { startingDocument } from '@/lib/domain/public-site/visual-documents';

/** Message sources between the lab and its preview frame (same origin only). */
export const LAB_SOURCE = 'kintsugi-lab';
export const PREVIEW_SOURCE = 'kintsugi-preview';

/** What the preview draws: one visual document, at a fixed progress or following the scroll, or held whole. */
export type LabState = { document: VisualDocument; progress: number | null; still: boolean };

/** The preview's first state, from its address: `?mode=assembly|repair&progress=0.4&still=1`. */
export function initialLabState(query: { mode?: string; progress?: string; still?: string }): LabState {
  const mode = query.mode === 'repair' ? 'repair' : 'assembly';
  const value = query.progress === undefined ? Number.NaN : Number(query.progress);
  return {
    document: startingDocument(mode),
    progress: Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null,
    still: query.still === '1',
  };
}
