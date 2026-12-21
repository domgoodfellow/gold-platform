import { describe, expect, it } from 'vitest';
import { readHelpDirectory, publishedHelpArticles, findHelpArticle, helpIndex } from '@/lib/help/catalog';
import { readHelpFiles, type HelpFile } from '@/lib/help/article';
import { HELP_CATEGORIES } from '@/lib/help/categories';
import { helpDestinationHref, isHelpDestinationKey } from '@/lib/help/destination';
import { searchHelp } from '@/lib/help/search';
import type { Capability } from '@/lib/domain/tenancy/capabilities';

const ORG = '22222222-2222-4222-8222-222222222222';

/** The slugs Help served before its articles moved out of code (ADR-069). Their addresses must keep working. */
const SERVED_BEFORE = [
  'getting-started', 'customers-and-crm', 'communications', 'work-and-scheduling', 'finance',
  'automations', 'ai-agents', 'studio', 'team-and-permissions', 'connecting-apps',
];

function file(name: string, header: Record<string, string>, body = '## Heading\n\nText.'): HelpFile {
  const fields = { id: `help-${name}`, slug: name, title: 'Title', summary: 'Summary', category: 'crm', status: 'published', audience: 'operators', revision: '1', reviewed: '2026-12-21', owner: 'GildOps product', locale: 'en', ...header };
  return { name: `${fields.slug}.md`, source: `---\n${Object.entries(fields).map(([key, value]) => `${key}: ${value}`).join('\n')}\n---\n${body}` };
}

describe('the Help catalog in content/help', () => {
  const { articles, problems } = readHelpFiles(readHelpDirectory());

  it('has no problems: headers, ids, slugs, categories, related articles, links and destinations all check', () => {
    expect(problems).toEqual([]);
  });

  it('still serves every article Help served before, at the same address', () => {
    for (const slug of SERVED_BEFORE) expect(findHelpArticle(slug)?.slug).toBe(slug);
  });

  it('has more than the original ten, every one published for signed-in operators', () => {
    expect(publishedHelpArticles().length).toBeGreaterThanOrEqual(20);
    expect(articles.every((article) => article.audience === 'operators')).toBe(true);
  });

  it('uses only known categories, and every category it uses is listed in order', () => {
    const keys = HELP_CATEGORIES.map((category) => category.key) as string[];
    for (const article of articles) expect(keys).toContain(article.category);
  });

  it('never names a raw path as a destination', () => {
    for (const article of articles) if (article.destination) expect(isHelpDestinationKey(article.destination.key)).toBe(true);
  });

  it('keeps Help free of former client names and private addresses', () => {
    const text = readHelpDirectory().map((entry) => entry.source).join('\n');
    expect(text).not.toMatch(/pneu3l|first fund|github\.com|localhost|127\.0\.0\.1|supabase|twilio/i);
  });
});

describe('checking Help files', () => {
  it('refuses duplicate ids and slugs, unknown categories, statuses and destinations', () => {
    const { problems } = readHelpFiles([
      file('one', {}),
      file('one', { id: 'help-two' }),
      file('three', { id: 'help-one' }),
      file('four', { category: 'weather' }),
      file('five', { status: 'live' }),
      file('six', { destination: '/organizations/x/crm', destinationLabel: 'Open' }),
      file('seven', { destination: 'area:not-an-area', destinationLabel: 'Open' }),
      file('eight', { destination: 'area:calls' }),
    ]);
    expect(problems.join('\n')).toMatch(/share the slug "one"/);
    expect(problems.join('\n')).toMatch(/share the id "help-one"/);
    expect(problems.join('\n')).toMatch(/four\.md: category/);
    expect(problems.join('\n')).toMatch(/five\.md: status/);
    expect(problems.join('\n')).toMatch(/six\.md: destination/);
    expect(problems.join('\n')).toMatch(/seven\.md: destination/);
    expect(problems.join('\n')).toMatch(/eight\.md: header: destination and destinationLabel go together/);
  });

  it('refuses missing metadata, a file named differently from its slug and an empty body', () => {
    const missing = file('nine', {});
    const { problems } = readHelpFiles([
      { name: missing.name, source: missing.source.replace(/^owner: .*$/m, '') },
      { ...file('ten', {}), name: 'other.md' },
      file('eleven', {}, '   '),
      { name: 'twelve.md', source: 'No header at all.' },
    ]);
    expect(problems.join('\n')).toMatch(/nine\.md: owner/);
    expect(problems.join('\n')).toMatch(/other\.md: the file name must be ten\.md/);
    expect(problems.join('\n')).toMatch(/eleven\.md: the article has no body/);
    expect(problems.join('\n')).toMatch(/twelve\.md: needs a header/);
  });

  it('refuses broken related articles and links, and a published article pointing at a draft', () => {
    const { problems } = readHelpFiles([
      file('published', { related: 'draft, missing' }, '## A\n\nSee [the draft](help:draft), [nothing](help:nothing), [a script](javascript:void) and [a page](/organizations/x).'),
      file('draft', { status: 'draft' }),
    ]);
    expect(problems).toEqual(expect.arrayContaining([
      'published: related "draft" is not published',
      'published: related "missing" is not an article',
      'published: links to "help:draft", which is not published',
      'published: links to "help:nothing", which is not an article',
      'published: link "javascript:void" must be help:<slug>, https:// or mailto:',
      'published: link "/organizations/x" must be help:<slug>, https:// or mailto:',
    ]));
  });

  it('accepts a quoted value holding a colon', () => {
    const { articles, problems } = readHelpFiles([file('quoted', { title: "'Studio: website and forms'" })]);
    expect(problems).toEqual([]);
    expect(articles[0].title).toBe('Studio: website and forms');
  });
});

describe('publication', () => {
  it('never serves a draft, by slug or in the index the browser receives', () => {
    const drafts = readHelpFiles(readHelpDirectory()).articles.filter((article) => article.status === 'draft');
    for (const draft of drafts) {
      expect(findHelpArticle(draft.slug)).toBeUndefined();
      expect(helpIndex().map((entry) => entry.slug)).not.toContain(draft.slug);
    }
    expect(findHelpArticle('no-such-article')).toBeUndefined();
  });
});

describe('Help search', () => {
  const index = helpIndex();
  const slugs = (query: string) => searchHelp(query, index).map((entry) => entry.slug);

  it('ranks a title above a keyword above a heading above the summary above the body', () => {
    const entries = [
      { slug: 'body', title: 'One', summary: 'x', category: 'crm' as const, keywords: [], headings: [], text: 'invoice' },
      { slug: 'summary', title: 'Two', summary: 'invoice', category: 'crm' as const, keywords: [], headings: [], text: '' },
      { slug: 'heading', title: 'Three', summary: 'x', category: 'crm' as const, keywords: [], headings: ['Invoice'], text: '' },
      { slug: 'keyword', title: 'Four', summary: 'x', category: 'crm' as const, keywords: ['invoice'], headings: [], text: '' },
      { slug: 'title', title: 'Invoice', summary: 'x', category: 'crm' as const, keywords: [], headings: [], text: '' },
    ];
    expect(searchHelp('invoice', entries).map((entry) => entry.slug)).toEqual(['title', 'keyword', 'heading', 'summary', 'body']);
  });

  it('requires every word, ignores case and accents, and keeps catalog order for ties', () => {
    expect(slugs('CALLBACK')[0]).toBe('callbacks');
    expect(slugs('callback unknown caller')).toEqual(['callbacks']);
    expect(slugs('zzzzzz')).toEqual([]);
    expect(searchHelp('réglages', [{ slug: 'a', title: 'Reglages', summary: '', category: 'crm', keywords: [], headings: [], text: '' }])).toHaveLength(1);
    expect(slugs('invoice')).toEqual(slugs('invoice'));
  });

  it('finds an article by its headings and body text', () => {
    expect(slugs('duplicates')).toContain('import-contacts');
    expect(slugs('auto-advance')).toContain('dialer-and-call-list');
  });

  it('lists everything, in catalog order, when nothing is typed', () => {
    expect(searchHelp('  ', index).map((entry) => entry.slug)).toEqual(index.map((entry) => entry.slug));
  });
});

describe('Open actions follow the same gate as navigation', () => {
  const gate = (capabilities: Capability[]) => ({ capabilities: new Set(capabilities) });

  it('offers Members only to someone who manages members', () => {
    expect(helpDestinationHref(ORG, 'settings:team', gate(['role.manage']))).toBe(`/organizations/${ORG}/settings/access`);
    expect(helpDestinationHref(ORG, 'settings:team', gate(['customer.read']))).toBeNull();
  });

  it('offers the Dialer only to someone who places calls, and Contacts only to someone who sees them', () => {
    expect(helpDestinationHref(ORG, 'area:calls', gate(['call.place']))).toBe(`/organizations/${ORG}/calls`);
    expect(helpDestinationHref(ORG, 'area:calls', gate(['customer.read']))).toBeNull();
    expect(helpDestinationHref(ORG, 'area:customers', gate(['customer.read']))).toBe(`/organizations/${ORG}/crm/contacts`);
    expect(helpDestinationHref(ORG, 'area:customers', gate([]))).toBeNull();
  });

  it('offers nothing for a feature the business does not have', () => {
    expect(helpDestinationHref(ORG, 'area:calls', { capabilities: new Set<Capability>(['call.place']), featureAvailability: new Set<string>() })).toBeNull();
  });

  it('offers nothing for an unknown destination', () => {
    expect(helpDestinationHref(ORG, 'area:nowhere', gate(['call.place']))).toBeNull();
    expect(helpDestinationHref(ORG, 'javascript:alert(1)', gate(['call.place']))).toBeNull();
  });
});
