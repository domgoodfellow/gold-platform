// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { PagePanel, useWorkspaceRail, WorkspaceRailProvider } from '@/components/panels/workspace-right-rail';
import { HelpPanel } from '@/features/help/help-panel';
import { helpPanelAction, helpPanelArticleAction, type HelpPanelArticle } from '@/features/help/panel-actions';
import { parseMarkdown } from '@/lib/markdown/document';
import type { HelpIndexEntry } from '@/lib/help/article';

let pathname = '/organizations/org/crm/contacts';
vi.mock('next/navigation', () => ({ usePathname: () => pathname, useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }) }));
vi.mock('@/features/help/panel-actions', () => ({ helpPanelAction: vi.fn(), helpPanelArticleAction: vi.fn() }));

const entry = (slug: string, title: string, summary: string, text = ''): HelpIndexEntry => ({ slug, title, summary, category: 'crm', keywords: [], headings: [], text });
const INDEX = [
  entry('getting-started', 'Getting started', 'What a new business does first.'),
  entry('customers-and-crm', 'Customers and the CRM', 'Where relationships, stages and tasks live.'),
  entry('import-contacts', 'Import and review contacts', 'Bring contacts in from a CSV.', 'csv worksheet'),
  entry('invoices', 'Create and manage invoices', 'Issue an invoice and record payment.', 'invoice payment'),
];
const CONTACTS = { direct: ['import-contacts'], workspace: ['customers-and-crm'], general: [] };
const INVOICES = { direct: ['invoices'], workspace: [], general: [] };

function article(slug: string, overrides: Partial<HelpPanelArticle> = {}): HelpPanelArticle {
  const found = INDEX.find((item) => item.slug === slug)!;
  return {
    slug, title: found.title, summary: found.summary, reviewed: '2026-12-21',
    blocks: parseMarkdown('## Steps\n\n1. Choose a source.\n\nSee [Customers and the CRM](help:customers-and-crm).'),
    related: [{ slug: 'customers-and-crm', title: 'Customers and the CRM', summary: 'Where relationships, stages and tasks live.' }],
    open: { href: '/organizations/org/crm/contacts', label: 'Open Contacts' },
    ...overrides,
  };
}

/** Openers as plain buttons; the account menu's rows call the same functions. */
function OrganizationActivityTrigger() {
  const { showActivity, activityPanelId, toggleActivity } = useWorkspaceRail();
  return <button type="button" aria-label="Organization activity" aria-expanded={showActivity} aria-controls={activityPanelId} onClick={() => toggleActivity()} />;
}
function OrganizationHelpTrigger() {
  const { showHelp, helpPanelId, toggleHelp } = useWorkspaceRail();
  return <button type="button" aria-label="Help for this page" aria-expanded={showHelp} aria-controls={helpPanelId} onClick={() => toggleHelp()} />;
}

function shell() {
  return (
    <TooltipProvider>
      <WorkspaceRailProvider organizationActivity={<p>Activity feed</p>} organizationHelp={<HelpPanel organizationId="org" />}>
        <OrganizationActivityTrigger />
        <OrganizationHelpTrigger />
        <label>Draft<input aria-label="Draft" defaultValue="Keep this" /></label>
        <PagePanel />
      </WorkspaceRailProvider>
    </TooltipProvider>
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  pathname = '/organizations/org/crm/contacts';
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn().mockImplementation((query: string) => ({ matches: query.includes('768'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) });
  vi.mocked(helpPanelAction).mockImplementation(async (_organization, path, withIndex) => ({
    context: path.endsWith('/finance/invoices') ? INVOICES : CONTACTS,
    ...(withIndex ? { index: INDEX } : {}),
  }));
  vi.mocked(helpPanelArticleAction).mockImplementation(async (_organization, slug) => article(slug));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function openHelp() {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Help for this page' }));
  const panel = await screen.findByRole('dialog', { name: 'Help' });
  await within(panel).findByRole('button', { name: /Import and review contacts/ });
  return { user, panel };
}

describe('the header Help control', () => {
  it('loads nothing until opened, then lists the page\'s articles, its workspace\'s, and no general Help', async () => {
    render(shell());
    expect(helpPanelAction).not.toHaveBeenCalled();
    const { panel } = await openHelp();
    expect(helpPanelAction).toHaveBeenCalledWith('org', '/organizations/org/crm/contacts', true);
    expect(within(panel).getByRole('heading', { level: 2, name: 'Help for Contacts' })).toBeInTheDocument();
    expect(within(panel).getByRole('list', { name: 'Articles for Contacts' })).toHaveTextContent('Import and review contacts');
    expect(within(panel).getByRole('heading', { level: 3, name: 'More in CRM' })).toBeInTheDocument();
    expect(within(panel).queryByRole('heading', { name: 'Getting started' })).toBeNull();
    expect(within(panel).getByRole('link', { name: 'Open Help & documentation' })).toHaveAttribute('href', '/organizations/org/help');
    expect(screen.getByRole('button', { name: 'Help for this page' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('searches all of Help in the panel, with one empty state and a way to Support', async () => {
    render(shell());
    const { user, panel } = await openHelp();
    await user.type(within(panel).getByRole('searchbox', { name: 'Search help' }), 'invoice');
    expect(within(panel).getByRole('region', { name: 'Search results' })).toHaveTextContent('Create and manage invoices');
    await user.clear(within(panel).getByRole('searchbox', { name: 'Search help' }));
    await user.type(within(panel).getByRole('searchbox', { name: 'Search help' }), 'zzzz');
    const statuses = within(panel).getAllByRole('status');
    expect(statuses).toHaveLength(1);
    expect(statuses[0]).toHaveTextContent('Nothing in Help matches “zzzz”.');
    expect(within(statuses[0]).getByRole('link', { name: 'Contact GildOps Support' })).toHaveAttribute('href', '/organizations/org/help/contact?from=%2Forganizations%2Forg%2Fcrm%2Fcontacts');
    expect(screen.getByRole('textbox', { name: 'Draft' })).toHaveValue('Keep this');
  });

  it('reads an article in place, follows its links and related articles, and Back returns to the same results', async () => {
    render(shell());
    const { user, panel } = await openHelp();
    const search = within(panel).getByRole('searchbox', { name: 'Search help' });
    await user.type(search, 'contacts');
    await user.click(within(panel).getByRole('button', { name: /Import and review contacts/ }));
    expect(await within(panel).findByRole('heading', { level: 2, name: 'Import and review contacts' })).toHaveFocus();
    expect(within(panel).getByRole('heading', { level: 3, name: 'Steps' })).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: 'Open Contacts' })).toHaveAttribute('href', '/organizations/org/crm/contacts');
    expect(within(panel).getByRole('link', { name: 'Open full page' })).toHaveAttribute('href', '/organizations/org/help/import-contacts');
    expect(within(panel).getByRole('region', { name: 'Related articles' })).toHaveTextContent('Customers and the CRM');

    // A link in the article opens the other article here, never another page.
    await user.click(within(panel).getByRole('button', { name: /^Customers and the CRM$/ }));
    expect(await within(panel).findByRole('heading', { level: 2, name: 'Customers and the CRM' })).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Back to Import and review contacts' }));
    expect(await within(panel).findByRole('heading', { level: 2, name: 'Import and review contacts' })).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Back to help results' }));

    expect(within(panel).getByRole('searchbox', { name: 'Search help' })).toHaveValue('contacts');
    expect(within(panel).getByRole('button', { name: /Import and review contacts/ })).toHaveFocus();
    expect(helpPanelArticleAction).toHaveBeenCalledTimes(2);
  });

  it('offers the Open action only when the server grants one', async () => {
    vi.mocked(helpPanelArticleAction).mockImplementation(async (_organization, slug) => article(slug, { open: null }));
    render(shell());
    const { user, panel } = await openHelp();
    await user.click(within(panel).getByRole('button', { name: /Import and review contacts/ }));
    await within(panel).findByRole('heading', { level: 2, name: 'Import and review contacts' });
    expect(within(panel).queryByRole('link', { name: 'Open Contacts' })).toBeNull();
    expect(within(panel).getByRole('link', { name: 'Open full page' })).toBeInTheDocument();
  });

  it('shares one footprint with Activity: each replaces the other, and keeps its place', async () => {
    render(shell());
    const { user, panel } = await openHelp();
    await user.type(within(panel).getByRole('searchbox', { name: 'Search help' }), 'csv');
    await user.click(screen.getByRole('button', { name: 'Organization activity' }));
    expect(await screen.findByRole('dialog', { name: 'Organization activity' })).toHaveTextContent('Activity feed');
    expect(screen.queryByRole('dialog', { name: 'Help' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Help for this page' })).toHaveAttribute('aria-expanded', 'false');

    await user.click(screen.getByRole('button', { name: 'Help for this page' }));
    expect(screen.queryByRole('dialog', { name: 'Organization activity' })).toBeNull();
    expect(within(await screen.findByRole('dialog', { name: 'Help' })).getByRole('searchbox', { name: 'Search help' })).toHaveValue('csv');
  });

  it('closes with Escape, Close or its own control, returning focus to the control', async () => {
    render(shell());
    const { user, panel } = await openHelp();
    within(panel).getByRole('searchbox', { name: 'Search help' }).focus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Help' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Help for this page' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Help for this page' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Help' })).getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('button', { name: 'Help for this page' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Help for this page' }));
    await screen.findByRole('dialog', { name: 'Help' });
    await user.click(screen.getByRole('button', { name: 'Help for this page' }));
    expect(screen.queryByRole('dialog', { name: 'Help' })).toBeNull();
  });

  it('follows the page while the list is shown, but never replaces an article being read', async () => {
    const view = render(shell());
    const { user, panel } = await openHelp();
    await user.click(within(panel).getByRole('button', { name: /Import and review contacts/ }));
    await within(panel).findByRole('heading', { level: 2, name: 'Import and review contacts' });

    pathname = '/organizations/org/finance/invoices';
    view.rerender(shell());
    expect(within(panel).getByRole('heading', { level: 2, name: 'Import and review contacts' })).toBeInTheDocument();
    expect(helpPanelAction).toHaveBeenCalledTimes(1);

    await user.click(within(panel).getByRole('button', { name: 'Back to help results' }));
    expect(await within(panel).findByRole('heading', { level: 2, name: 'Help for Invoices' })).toBeInTheDocument();
    await waitFor(() => expect(helpPanelAction).toHaveBeenLastCalledWith('org', '/organizations/org/finance/invoices', false));
    expect(await within(panel).findByRole('list', { name: 'Articles for Invoices' })).toHaveTextContent('Create and manage invoices');
  });

  it('says so when Help cannot be read, and tries again', async () => {
    vi.mocked(helpPanelAction).mockRejectedValueOnce(new Error('offline'));
    render(shell());
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Help for this page' }));
    const panel = await screen.findByRole('dialog', { name: 'Help' });
    expect(await within(panel).findByText('Help is unavailable.')).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Try again' }));
    expect(await within(panel).findByRole('button', { name: /Import and review contacts/ })).toBeInTheDocument();
  });

  it('is fullscreen on a phone', async () => {
    const original = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    try {
      render(shell());
      const { panel } = await openHelp();
      expect(panel).toHaveAttribute('data-presentation', 'fullscreen');
      expect(within(panel).getByRole('button', { name: 'Close' })).toBeInTheDocument();
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: original });
    }
  });

  it('starts again for another business, asking again for everything', async () => {
    const view = render(shell());
    await openHelp();
    pathname = '/organizations/other/crm/contacts';
    await act(async () => {
      view.rerender(
        <TooltipProvider>
          <WorkspaceRailProvider organizationHelp={<HelpPanel key="other" organizationId="other" />}>
            <OrganizationHelpTrigger />
            <PagePanel />
          </WorkspaceRailProvider>
        </TooltipProvider>,
      );
    });
    await waitFor(() => expect(helpPanelAction).toHaveBeenLastCalledWith('other', '/organizations/other/crm/contacts', true));
  });
});
