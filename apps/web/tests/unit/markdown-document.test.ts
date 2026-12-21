import { describe, expect, it } from 'vitest';
import { isSafeExternalHref, markdownHeadings, markdownLinks, markdownText, parseMarkdown } from '@/lib/markdown/document';

describe('the Markdown subset', () => {
  it('reads headings, paragraphs, numbered and bulleted lists', () => {
    const blocks = parseMarkdown('# Top\n\n## Steps\n\nFirst line\ncontinues.\n\n1. One\n2. Two\n   still two\n\n- A\n* B\n\n### Small');
    expect(blocks.map((block) => block.kind)).toEqual(['heading', 'heading', 'paragraph', 'list', 'list', 'heading']);
    expect(blocks[0]).toMatchObject({ level: 2, id: 'top' });
    expect(blocks[5]).toMatchObject({ level: 3, id: 'small' });
    expect(markdownText([blocks[2]])).toBe('First line continues.');
    expect(blocks[3]).toMatchObject({ ordered: true, start: 1 });
    expect(markdownText([blocks[3]])).toBe('One Two still two');
    expect(blocks[4]).toMatchObject({ ordered: false });
  });

  it('keeps a numbered list starting where the author started it', () => {
    expect(parseMarkdown('3. Three\n4. Four')[0]).toMatchObject({ ordered: true, start: 3 });
  });

  it('gives repeated headings distinct ids', () => {
    expect(parseMarkdown('## Notes\n\n## Notes').map((block) => (block.kind === 'heading' ? block.id : ''))).toEqual(['notes', 'notes-2']);
  });

  it('reads bold, code and links, and lists every link target', () => {
    const blocks = parseMarkdown('Use **bold with `code`**, `x` and [a link](https://example.com) or [mail](mailto:a@example.com).');
    expect(blocks[0]).toMatchObject({ kind: 'paragraph' });
    expect(markdownText(blocks)).toBe('Use bold with code, x and a link or mail.');
    expect(markdownLinks(blocks)).toEqual(['https://example.com', 'mailto:a@example.com']);
  });

  it('keeps markup as text: there is no way to write HTML', () => {
    const blocks = parseMarkdown('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>');
    expect(markdownText(blocks)).toBe('<script>alert(1)</script>\n<img src=x onerror=alert(1)>');
  });

  it('follows only web and email addresses', () => {
    expect(isSafeExternalHref('https://example.com/a')).toBe(true);
    expect(isSafeExternalHref('mailto:someone@example.com')).toBe(true);
    for (const href of ['http://example.com', 'javascript:alert(1)', 'data:text/html,x', '/organizations/x', '//evil.example', 'vbscript:x']) {
      expect(isSafeExternalHref(href)).toBe(false);
    }
  });

  it('lists headings for search', () => {
    expect(markdownHeadings(parseMarkdown('## One\n\ntext\n\n### Two'))).toEqual(['One', 'Two']);
  });
});
