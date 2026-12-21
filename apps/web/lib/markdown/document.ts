/**
 * The one Markdown subset GildOps reads (ADR-069): product Help files and organization Knowledge
 * articles both pass through here. It is deliberately small — headings, paragraphs, numbered and
 * bulleted lists, bold, inline code and links — and it produces a plain tree, never HTML, so
 * nothing an author writes can become markup or script. Anything outside the subset is kept as
 * the text it is.
 */

export type MarkdownInline =
  | { kind: 'text'; text: string }
  | { kind: 'strong'; children: MarkdownInline[] }
  | { kind: 'code'; text: string }
  | { kind: 'link'; href: string; children: MarkdownInline[] };

export type MarkdownBlock =
  | { kind: 'heading'; level: 2 | 3; id: string; children: MarkdownInline[] }
  | { kind: 'paragraph'; children: MarkdownInline[] }
  | { kind: 'list'; ordered: boolean; start: number; items: MarkdownInline[][] };

const HEADING = /^(#{1,3})\s+(.+?)\s*#*\s*$/;
const ORDERED = /^(\d{1,3})[.)]\s+(.*)$/;
const BULLET = /^[-*]\s+(.*)$/;

/** Reads `source` into blocks. Never throws: text that is not one of the shapes is a paragraph. */
export function parseMarkdown(source: string): MarkdownBlock[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  const ids = new Map<string, number>();
  let paragraph: string[] = [];
  let list: { ordered: boolean; start: number; items: string[] } | null = null;

  const flushParagraph = () => {
    if (paragraph.length) blocks.push({ kind: 'paragraph', children: parseInline(paragraph.join(' ')) });
    paragraph = [];
  };
  const flushList = () => {
    if (list) blocks.push({ kind: 'list', ordered: list.ordered, start: list.start, items: list.items.map(parseInline) });
    list = null;
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    const trimmed = line.trim();
    if (!trimmed) { flushParagraph(); flushList(); continue; }

    const heading = HEADING.exec(trimmed);
    if (heading && !raw.startsWith(' ')) {
      flushParagraph(); flushList();
      // A page has one title of its own, so an article's `#` is read as a section heading.
      const level = heading[1].length === 3 ? 3 : 2;
      blocks.push({ kind: 'heading', level, id: uniqueId(slugify(heading[2]), ids), children: parseInline(heading[2]) });
      continue;
    }

    const ordered = ORDERED.exec(trimmed);
    const bullet = ordered ? null : BULLET.exec(trimmed);
    if ((ordered || bullet) && !/^\s{2,}/.test(raw)) {
      flushParagraph();
      const isOrdered = Boolean(ordered);
      if (!list || list.ordered !== isOrdered) {
        flushList();
        list = { ordered: isOrdered, start: ordered ? Number(ordered[1]) : 1, items: [] };
      }
      list.items.push((ordered ? ordered[2] : bullet![1]).trim());
      continue;
    }

    // An indented line under a list item continues that item; any other line continues the paragraph.
    if (list && /^\s{2,}/.test(raw)) { list.items[list.items.length - 1] += ` ${trimmed}`; continue; }
    flushList();
    paragraph.push(trimmed);
  }
  flushParagraph();
  flushList();
  return blocks;
}

const INLINE = /(\*\*([^*]+?)\*\*)|(`([^`]+?)`)|(\[([^\]]+?)\]\(([^)\s]+?)\))/g;

/** Bold, code and links within one line of text; a link's or bold's own text may hold code. */
export function parseInline(text: string, depth = 0): MarkdownInline[] {
  const out: MarkdownInline[] = [];
  let at = 0;
  for (const match of text.matchAll(INLINE)) {
    const index = match.index ?? 0;
    if (index > at) out.push({ kind: 'text', text: text.slice(at, index) });
    if (match[1]) out.push({ kind: 'strong', children: depth ? [{ kind: 'text', text: match[2] }] : parseInline(match[2], depth + 1) });
    else if (match[3]) out.push({ kind: 'code', text: match[4] });
    else out.push({ kind: 'link', href: match[7], children: depth ? [{ kind: 'text', text: match[6] }] : parseInline(match[6], depth + 1) });
    at = index + match[0].length;
  }
  if (at < text.length) out.push({ kind: 'text', text: text.slice(at) });
  return out;
}

export function inlineText(inline: readonly MarkdownInline[]): string {
  return inline.map((part) => (part.kind === 'text' || part.kind === 'code' ? part.text : inlineText(part.children))).join('');
}

/** The words a reader sees, without the Markdown around them: what search reads. */
export function markdownText(blocks: readonly MarkdownBlock[]): string {
  return blocks.map((block) => (block.kind === 'list' ? block.items.map(inlineText).join(' ') : inlineText(block.children))).join('\n');
}

export function markdownHeadings(blocks: readonly MarkdownBlock[]): string[] {
  return blocks.flatMap((block) => (block.kind === 'heading' ? [inlineText(block.children)] : []));
}

/** Every link target written in the document, in order: what validation checks. */
export function markdownLinks(blocks: readonly MarkdownBlock[]): string[] {
  const walk = (inline: readonly MarkdownInline[]): string[] =>
    inline.flatMap((part) => (part.kind === 'link' ? [part.href, ...walk(part.children)] : part.kind === 'strong' ? walk(part.children) : []));
  return blocks.flatMap((block) => (block.kind === 'list' ? block.items.flatMap(walk) : walk(block.children)));
}

/** A web or email address an author may link to. Everything else is not followed. */
export function isSafeExternalHref(href: string): boolean {
  return /^https:\/\/[^\s]+$/i.test(href) || /^mailto:[^\s@]+@[^\s@]+$/i.test(href);
}

function slugify(text: string): string {
  return text.toLowerCase().replace(/[`*[\]()]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'section';
}

function uniqueId(base: string, seen: Map<string, number>): string {
  const count = seen.get(base) ?? 0;
  seen.set(base, count + 1);
  return count ? `${base}-${count + 1}` : base;
}
