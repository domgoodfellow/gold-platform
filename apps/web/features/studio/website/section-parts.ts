import type { WebsiteSection } from '@/lib/domain/public-site/schema';

/** One part of a section as Structure lists it: the key the inspector marks with `data-part`, and its words. */
export type SectionPart = { key: string; label: string };

const clip = (text: string, length = 48) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > length ? `${flat.slice(0, length - 1)}…` : flat;
};

/**
 * A section's parts in the order the inspector edits them — heading, repeated items, actions —
 * each named by its own words, so Structure reads like the page rather than a list of kinds.
 */
export function sectionParts(section: WebsiteSection): SectionPart[] {
  if (section.kind === 'composition') {
    return [{ key: 'composition', label: clip(section.document.name) || 'Composition' }];
  }
  if (section.kind === 'connected') {
    return [{ key: 'connected', label: clip(section.document.name) || 'Connected sections' }];
  }
  const parts: SectionPart[] = [{ key: 'heading', label: clip(section.heading) || 'Heading' }];
  switch (section.kind) {
    case 'problem':
    case 'content':
      section.paragraphs.forEach((paragraph, index) => parts.push({ key: `item-${index}`, label: clip(paragraph) || `Paragraph ${index + 1}` }));
      break;
    case 'capabilities':
    case 'trust':
      section.items.forEach((item, index) => parts.push({ key: `item-${index}`, label: clip(item.title) || `Item ${index + 1}` }));
      break;
    case 'process':
      section.items.forEach((item, index) => parts.push({ key: `item-${index}`, label: clip(`${item.step} ${item.title}`) }));
      break;
    case 'hero':
    case 'cta':
      parts.push({ key: 'primaryCta', label: clip(section.primaryCta.label) || 'Primary action' });
      if (section.secondaryCta) parts.push({ key: 'secondaryCta', label: clip(section.secondaryCta.label) || 'Secondary action' });
      break;
    case 'form':
      parts.push({ key: 'form', label: 'Form' });
      break;
  }
  return parts;
}
