/** A form the website may place: one the business owns and has not archived. */
export type FormOption = { id: string; name: string; published: boolean };

/**
 * What the inspector shows: the current page, the header, footer or colours every page shares, the page's cracks, or one
 * section of the page — optionally one part of it (`part`, a key from `sectionParts`), which the
 * inspector brings into view.
 */
export type Selection = 'page' | 'header' | 'footer' | 'colours' | 'cracks' | { sectionId: string; part?: string };

export function isSection(selection: Selection): selection is { sectionId: string; part?: string } {
  return typeof selection === 'object';
}
