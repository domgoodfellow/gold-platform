import { describe, expect, it } from 'vitest';
import { publishedHelpArticles } from '@/lib/help/catalog';
import { readHelpFiles, type HelpArticle, type HelpFile } from '@/lib/help/article';
import { GENERAL_HELP_CATEGORY, helpForLocation, helpPathname, helpPlace, helpPlaceLabel, type HelpRelevance } from '@/lib/help/context';
import { helpDestinationHref } from '@/lib/help/destination';
import { LOCATION_NODES, resolveLocation } from '@/lib/route/page-location';
import type { BusinessProfile } from '@/lib/domain/tenancy/business-profile';

const ORG = '22222222-2222-4222-8222-222222222222';
const at = (path: string) => resolveLocation({ pathname: `/organizations/${ORG}/${path}` });

function file(name: string, header: Record<string, string>): HelpFile {
  const fields = { id: `help-${name}`, slug: name, title: 'Title', summary: 'Summary', category: 'crm', status: 'published', audience: 'operators', revision: '1', reviewed: '2026-12-21', owner: 'GildOps product', locale: 'en', ...header };
  return { name: `${name}.md`, source: `---\n${Object.entries(fields).map(([key, value]) => `${key}: ${value}`).join('\n')}\n---\n## Heading\n\nText.` };
}

function article(id: string, fields: Partial<HelpRelevance> = {}): HelpRelevance & { slug: string } {
  return { id, slug: id, category: 'crm', pages: [], ...fields };
}

describe('an article says which pages it is for', () => {
  it('accepts registered areas, settings targets and Library sections, and keeps them in order', () => {
    const { articles, problems } = readHelpFiles([file('one', { destination: 'area:calls', destinationLabel: 'Open Dialer', pages: 'settings:phone-numbers, library:knowledge , area:comms-inbox' })]);
    expect(problems).toEqual([]);
    expect(articles[0].pages).toEqual(['settings:phone-numbers', 'library:knowledge', 'area:comms-inbox']);
  });

  it('has no pages when the header names none', () => {
    expect(readHelpFiles([file('two', {})]).articles[0].pages).toEqual([]);
  });

  it('refuses unknown, malformed, empty, repeated and destination-repeating keys', () => {
    const { articles, problems } = readHelpFiles([
      file('unknown', { pages: 'area:not-an-area' }),
      file('path', { pages: '/organizations/x/crm' }),
      file('library', { pages: 'library:attic' }),
      file('empty', { pages: 'area:calls,,area:work' }),
      file('trailing', { pages: 'area:calls,' }),
      file('blank', { pages: '' }),
      file('twice', { pages: 'area:calls, area:calls' }),
      file('repeat', { destination: 'area:calls', destinationLabel: 'Open Dialer', pages: 'area:calls' }),
    ]);
    const text = problems.join('\n');
    expect(text).toMatch(/unknown\.md: pages: "area:not-an-area" is not/);
    expect(text).toMatch(/path\.md: pages: "\/organizations\/x\/crm" is not/);
    expect(text).toMatch(/library\.md: pages: "library:attic" is not/);
    expect(text).toMatch(/empty\.md: pages: pages must be destination keys separated by commas, with none empty/);
    expect(text).toMatch(/trailing\.md: pages: pages must be/);
    expect(text).toMatch(/blank\.md: pages: pages must be/);
    expect(text).toMatch(/twice\.md: pages: "area:calls" is listed twice/);
    expect(text).toMatch(/repeat\.md: pages: pages repeats the destination/);
    // An article that fails a check is never served half-right.
    expect(articles).toEqual([]);
  });
});

describe('a page names itself by its location', () => {
  it('a destination is its own key, under its workspace', () => {
    expect(helpPlace(at('crm/contacts'))).toEqual({ keys: ['area:customers'], workspace: 'crm' });
  });

  it('a record page answers for the destination it belongs to', () => {
    expect(helpPlace(at('crm/contacts/c-1'))).toEqual(helpPlace(at('crm/contacts')));
    expect(helpPlace(at('support/cases/s-1')).keys).toEqual(['area:support-cases']);
    expect(helpPlace(at('library/knowledge/a-1/edit')).keys).toEqual(['library:knowledge', 'area:library']);
  });

  it('reads only the path: an inspector held in the query is its destination', () => {
    const location = resolveLocation({ pathname: `/organizations/${ORG}/finance/invoices?invoice=i-1#top` });
    expect(helpPlace(location).keys).toEqual(['area:finance-invoices']);
  });

  it('a configuration target comes before its workspace, whose home counts as the workspace', () => {
    expect(helpPlace(at('comms/configuration/numbers/n-1'))).toEqual({ keys: ['settings:phone-numbers'], workspace: 'communications' });
  });

  it('a workspace landing is that workspace home', () => {
    expect(helpPlace(at('crm'))).toEqual({ keys: ['area:sales'], workspace: 'crm' });
  });

  it('Settings pages answer with their target and no workspace', () => {
    expect(helpPlace(at('settings/access/members'))).toEqual({ keys: ['settings:team'] });
  });

  it('nothing for an unknown address, Administration or nothing at all', () => {
    expect(helpPlace(at('nowhere/at/all'))).toEqual({ keys: [] });
    expect(helpPlace(at('administration'))).toEqual({ keys: [] });
    expect(helpPlace(null)).toEqual({ keys: [] });
  });

  it('is named for the destination in the business\'s own words, never a record or "Dashboard"', () => {
    const vocabulary = { labels: { customers: 'Clients' }, nouns: {} } as unknown as BusinessProfile;
    expect(helpPlaceLabel(resolveLocation({ pathname: `/organizations/${ORG}/crm/contacts/c-1`, vocabulary, records: { contactId: { state: 'ready', label: 'Ada Lovelace' } } }))).toBe('Clients');
    expect(helpPlaceLabel(at('crm'))).toBe('CRM');
    expect(helpPlaceLabel(at('library/knowledge/a-1/edit'))).toBe('Knowledge');
    expect(helpPlaceLabel(at('help'))).toBeNull();
    expect(helpPlaceLabel(at('nowhere/at/all'))).toBeNull();
  });
});

describe('which articles a page gets, and in what order', () => {
  const articles = [
    article('general', { category: GENERAL_HELP_CATEGORY }),
    article('workspace-only', { destination: { key: 'area:sales', label: 'Open CRM' } }),
    article('listed', { pages: ['area:customers'] }),
    article('exact', { destination: { key: 'area:customers', label: 'Open Contacts' } }),
    article('library-exact', { destination: { key: 'library:knowledge', label: 'Open Knowledge' } }),
    article('library-area', { destination: { key: 'area:library', label: 'Open Library' } }),
    article('both', { destination: { key: 'area:customers', label: 'Open' }, pages: ['area:sales'] }),
    article('elsewhere', { destination: { key: 'area:calls', label: 'Open Dialer' } }),
  ];
  const ids = (list: { id: string }[]) => list.map((entry) => entry.id);

  it('orders exact destination, then listed pages, then the workspace, each article once', () => {
    const result = helpForLocation(at('crm/contacts/c-1'), articles);
    expect(ids(result.direct)).toEqual(['exact', 'both', 'listed']);
    expect(ids(result.workspace)).toEqual(['workspace-only']);
    expect(result.general).toEqual([]);
  });

  it('ranks the page\'s more specific key first', () => {
    expect(ids(helpForLocation(at('library/knowledge'), articles).direct)).toEqual(['library-exact', 'library-area']);
  });

  it('falls back to general Help only when nothing matched', () => {
    for (const path of ['nowhere/at/all', 'home', 'administration/providers']) {
      const result = helpForLocation(at(path), articles);
      expect(ids(result.direct)).toEqual([]);
      expect(ids(result.general)).toEqual(['general']);
    }
    expect(ids(helpForLocation(null, articles).general)).toEqual(['general']);
  });

  it('is the same answer every time, in catalog order within a group', () => {
    const first = helpForLocation(at('crm/contacts'), articles);
    expect(helpForLocation(at('crm/contacts'), [...articles])).toEqual(first);
  });
});

describe('only a path inside this business reaches Help', () => {
  it('keeps the path and drops query values and fragments', () => {
    expect(helpPathname(ORG, `/organizations/${ORG}/finance/invoices?invoice=secret#x`)).toBe(`/organizations/${ORG}/finance/invoices`);
    expect(helpPathname(ORG, `/organizations/${ORG}`)).toBe(`/organizations/${ORG}`);
  });

  it('refuses another business, Administration, lookalikes and anything that is not a short string', () => {
    expect(helpPathname(ORG, '/organizations/someone-else/crm')).toBeNull();
    expect(helpPathname(ORG, `/organizations/${ORG}-x/crm`)).toBeNull();
    expect(helpPathname(ORG, `/organizations/${ORG}/administration/providers`)).toBeNull();
    expect(helpPathname(ORG, 'https://example.com/')).toBeNull();
    expect(helpPathname(ORG, { pathname: '/x' })).toBeNull();
    expect(helpPathname(ORG, `/organizations/${ORG}/${'a'.repeat(2100)}`)).toBeNull();
  });
});

describe('the real catalog', () => {
  const catalog = publishedHelpArticles();
  /** Every key some page answers to: each recognized location, with its dynamic segments filled in. */
  const reachable = new Set(LOCATION_NODES.flatMap((node) => {
    if (node.pattern === null || node.scope === 'platform' || node.scope === 'personal') return [];
    return helpPlace(at(node.pattern.replace(/\[\w+\]/g, 'x'))).keys;
  }));

  it('lists only keys a page answers to, and every article appears on some page', () => {
    for (const entry of catalog) {
      for (const key of entry.pages) expect(reachable, `${entry.slug}: ${key}`).toContain(key);
      if (entry.destination) expect([entry.destination.key, ...entry.pages].some((key) => reachable.has(key)), `${entry.slug} is on no page`).toBe(true);
    }
  });

  it.each([
    ['crm/contacts', 'import-contacts'],
    ['crm/contacts/c-1', 'import-contacts'],
    ['calls', 'callbacks'],
    ['calls/k-1', 'callbacks'],
    ['comms/inbox', 'conversations'],
    ['comms/configuration/numbers', 'business-phone-numbers'],
    ['work/w-1', 'create-work-item'],
    ['calendar', 'calendar-and-schedule'],
    ['schedule', 'calendar-and-schedule'],
    ['finance/invoices', 'invoices'],
    ['finance/quotes', 'quote-to-delivery'],
    ['support/cases/s-1', 'support-cases'],
    ['marketing/campaigns/m-1', 'marketing-campaigns'],
    ['library/knowledge/a-1/edit', 'knowledge-articles'],
    ['ai/agents/g-1', 'ai-agents'],
    ['automations/workflows/r-1', 'automations'],
    ['studio/website', 'studio'],
    ['studio/forms/f-1', 'studio'],
  ])('%s has its own article first (%s), not general Help', (path, slug) => {
    const result = helpForLocation(at(path), catalog);
    expect((result.direct[0] as HelpArticle | undefined)?.slug).toBe(slug);
    expect(result.general).toEqual([]);
  });
});

describe('the Open action follows the navigation gate', () => {
  it('opens a Library section by Library\'s own gate', () => {
    expect(helpDestinationHref(ORG, 'library:knowledge', { capabilities: new Set() })).toBe(`/organizations/${ORG}/library/knowledge`);
  });
});
