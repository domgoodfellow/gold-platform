// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HelpBrowser } from '@/features/help/help-browser';
import { MarkdownDocument } from '@/components/display/markdown-document';
import { parseMarkdown } from '@/lib/markdown/document';
import type { HelpIndexEntry } from '@/lib/help/article';

const actions = vi.hoisted(() => ({
  createKnowledgeArticleAction: vi.fn(async () => ({ error: null })),
  saveKnowledgeDraftAction: vi.fn(async () => ({ error: null, version: 3, savedAt: 1 })),
  publishKnowledgeDraftAction: vi.fn(async () => ({ error: null })),
}));
vi.mock('@/features/library/knowledge/actions', () => actions);
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { KnowledgeArticleEditor } = await import('@/features/library/knowledge/article-editor');

afterEach(cleanup);

const entry = (slug: string, title: string, category: HelpIndexEntry['category'], extra: Partial<HelpIndexEntry> = {}): HelpIndexEntry =>
  ({ slug, title, summary: `${title} summary`, category, keywords: [], headings: [], text: '', ...extra });

describe('Help & documentation index', () => {
  const entries = [
    entry('getting-started', 'Getting started', 'getting-started'),
    entry('callbacks', 'Schedule and work callbacks', 'communications', { text: 'Unknown caller' }),
    entry('dialer', 'The Dialer and the call list', 'communications'),
  ];

  it('lists articles under their categories, leaving out categories with none', () => {
    render(<HelpBrowser organizationId="org" entries={entries} />);
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toEqual(['Getting started', 'Communications']);
    const communications = screen.getByRole('region', { name: 'Communications' });
    expect(within(communications).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/organizations/org/help/callbacks', '/organizations/org/help/dialer',
    ]);
    expect(screen.queryByRole('heading', { name: 'Finance' })).toBeNull();
  });

  it('searches as you type, says how many match, and offers Support when nothing does', async () => {
    const user = userEvent.setup();
    render(<HelpBrowser organizationId="org" entries={entries} />);
    await user.type(screen.getByRole('searchbox', { name: 'Search help' }), 'unknown caller');
    expect(screen.getByRole('status')).toHaveTextContent('1 article matches.');
    expect(screen.getByRole('link', { name: /Schedule and work callbacks/ })).toHaveAttribute('href', '/organizations/org/help/callbacks');
    await user.clear(screen.getByRole('searchbox', { name: 'Search help' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search help' }), 'zzzz');
    // One message: the empty state, inside the live region, with the way to a person.
    expect(screen.getByRole('status')).toHaveTextContent('Nothing in Help matches “zzzz”.');
    expect(screen.queryByText(/No articles match/)).toBeNull();
    expect(within(screen.getByRole('status')).getByRole('link', { name: 'contact GildOps Support' })).toHaveAttribute('href', '/organizations/org/help/contact');
  });
});

describe('a Markdown document', () => {
  it('draws headings from h2, numbered steps and safe links only', () => {
    render(<MarkdownDocument blocks={parseMarkdown('## Steps\n\n1. Open [Help](https://example.com).\n2. Not [this](javascript:alert)\n\n<script>alert(1)</script>')} />);
    expect(screen.getByRole('heading', { level: 2, name: 'Steps' })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'Help' })).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.queryByRole('link', { name: 'this' })).toBeNull();
    expect(screen.getByText('<script>alert(1)</script>')).toBeInTheDocument();
    expect(document.querySelector('script')).toBeNull();
  });
});

describe('the Knowledge article editor', () => {
  const props = {
    organizationId: 'org', articleId: 'article', version: 2, mayPublish: true, publishedBefore: true, cancelHref: '/back',
    initial: { title: 'Customer handover', summary: '', category: 'Operations', body: '## Handover\n\n1. Walk through.', changeNote: '' },
  };

  it('previews the body with the reader’s renderer and keeps it when switching back', async () => {
    const user = userEvent.setup();
    render(<KnowledgeArticleEditor {...props} />);
    await user.click(screen.getByRole('tab', { name: 'Preview' }));
    expect(within(screen.getByRole('region', { name: 'Preview' })).getByRole('heading', { name: 'Handover' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Write' }));
    expect(screen.getByRole('textbox', { name: /Body/ })).toHaveValue('## Handover\n\n1. Walk through.');
  });

  it('offers Save draft only once something changed, and says so', async () => {
    const user = userEvent.setup();
    render(<KnowledgeArticleEditor {...props} />);
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeDisabled();
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    await user.type(screen.getByRole('textbox', { name: 'Title' }), ' procedure');
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeEnabled();
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /Change note/ })).toBeInTheDocument();
  });

  it('keeps what was typed and offers a reload when someone else saved first', async () => {
    actions.saveKnowledgeDraftAction.mockResolvedValueOnce({ error: 'Someone else changed this article. Reload it, then apply your changes again.', stale: true } as never);
    const user = userEvent.setup();
    render(<KnowledgeArticleEditor {...props} />);
    await user.type(screen.getByRole('textbox', { name: 'Title' }), ' v2');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Someone else changed this article.');
    expect(screen.getByRole('link', { name: 'Reload the latest version' })).toHaveAttribute('href', '/organizations/org/library/knowledge/article/edit');
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('Customer handover v2');
  });

  it('offers Publish only to someone who may publish', () => {
    render(<KnowledgeArticleEditor {...props} mayPublish={false} />);
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
  });
});
