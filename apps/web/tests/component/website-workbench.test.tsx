// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SECTION_KINDS, WebsiteContentSchema, type SiteTemplate, type WebsiteContent, type WebsiteSection } from '@/lib/domain/public-site/schema';
import { PagePanel, WorkspaceRailProvider } from '@/components/panels/workspace-right-rail';
import { CreateWebsite } from '@/features/studio/website/create-website';
import { SectionEditor } from '@/features/studio/website/section-editors';
import { WebsiteWorkbench, type WebsiteFrame } from '@/features/studio/website/website-workbench';
import { newId } from '@/lib/domain/public-site/composition';
import { SECTION_REGISTRY } from '@/lib/domain/public-site/section-registry';
import { chooseOption } from '../support/select-field';
import type { EditorRevision, RevisionHistoryEntry } from '@/lib/domain/public-site/public-site';

const actions = vi.hoisted(() => {
  /** A server action as the form binds it: previous state and the submitted data in, a state out. */
  const action = <T,>(result: T) => vi.fn(async (...args: [unknown, FormData]) => { void args; return result; });
  const idle = { error: null };
  return {
    createWebsiteAction: action(idle), createDraftAction: action(idle), saveDraftAction: action({ error: null, success: 'Version saved.', versionId: 'r2' }),
    submitRevisionAction: action(idle), publishRevisionAction: action(idle), nameVersionAction: action(idle), shareAction: action(idle), saveClientDetailsAction: action(idle), handOverWebsiteAction: action(idle),
    saveCompositionTemplateAction: vi.fn(async () => ({ error: 'not in this test' })),
    compositionTemplateDocumentAction: vi.fn(async () => ({ error: 'not in this test' })),
  };
});
vi.mock('@/features/studio/website/actions', () => actions);
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const FORM = { id: '11111111-1111-4111-8111-111111111111', name: 'Quote', published: true };
const FRAME: WebsiteFrame = {
  experience: 'organization_website',
  profile: { displayName: 'Acme', tagline: null, intro: null, contactEmail: null, contactPhone: null, address: null },
  brand: { accent: null, headingFont: 'sans' as const, bodyFont: 'sans' as const, logoPath: null },
  logoSrc: null,
};

function revision(sections: WebsiteSection[] = [], overrides: Partial<EditorRevision> = {}): EditorRevision {
  return {
    id: 'r1', number: 1, status: 'draft', createdAt: '2026-01-01T00:00:00Z', createdSource: 'account',
    pages: [{ id: newId(), name: 'Home', slug: '', isHome: true, seoTitle: 'Home', seoDescription: 'Home', sections }],
    navigation: [], baseRevisionId: null, baseRevisionNumber: null, copiedFromRevisionId: null, copiedFromRevisionNumber: null, stale: false,
    ...overrides,
  };
}

function renderWorkbench(working: EditorRevision | null, extra: { hasWebsite?: boolean; templates?: SiteTemplate[]; published?: EditorRevision | null; history?: RevisionHistoryEntry[]; panel?: 'history'; frame?: WebsiteFrame; mayPublish?: boolean } = {}) {
  return render(
    <WorkspaceRailProvider>
      <WebsiteWorkbench
        organizationId="o1" timezone="America/Toronto" hasWebsite={extra.hasWebsite ?? true} frame={extra.frame ?? FRAME} working={working} published={extra.published ?? null} mayPublish={extra.mayPublish}
        history={extra.history ?? []} forms={[FORM]} initialPanel={extra.panel ?? null}
        siteTemplates={extra.templates ?? []} pageTemplates={[]} sectionPatterns={[]}
      />
      <PagePanel />
    </WorkspaceRailProvider>,
  );
}

const entry = (revision: EditorRevision, extra: Partial<RevisionHistoryEntry> = {}): RevisionHistoryEntry => ({
  id: revision.id, number: revision.number, status: revision.status, createdAt: revision.createdAt, createdSource: revision.createdSource,
  publishedAt: revision.publishedAt ?? null, archivedAt: null, discardedAt: null, copiedFromRevisionNumber: revision.copiedFromRevisionNumber, ...extra,
});

beforeEach(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
  Object.values(actions).forEach((mock) => mock.mockClear());
});
afterEach(cleanup);

const structure = () => screen.getByRole('navigation', { name: 'Website structure' });
const sectionRows = () => within(screen.getByRole('list', { name: /^Sections of/ })).getAllByRole('listitem').map((row) => row.querySelector('button')?.textContent).filter((text) => text && text !== 'Add section');

describe('the empty state', () => {
  it('offers to create a website, blank or from a starter, instead of a dead end', () => {
    const template = { key: 'local_service', name: 'Local service business', description: 'D', category: 'Service', pages: [{ name: 'Home', slug: '', isHome: true, seoTitle: 'x', seoDescription: 'y', sections: [] }], navigation: [] };
    renderWorkbench(null, { hasWebsite: false, templates: [template] });
    expect(screen.getByRole('button', { name: /Create blank website/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Use template: Local service business/ })).toBeTruthy();
    expect(screen.queryByText(/No website is configured/)).toBeNull();
  });

  it('submits the chosen starter\'s key and the organization, never a hostname', async () => {
    const user = userEvent.setup();
    render(<CreateWebsite organizationId="o1" templates={[]} />);
    await user.click(screen.getByRole('button', { name: /Create blank website/ }));
    const data = actions.createWebsiteAction.mock.calls[0]![1];
    expect(data.get('organizationId')).toBe('o1');
    expect(data.get('templateKey')).toBe('');
    expect([...data.keys()]).not.toContain('hostname');
  });
});

describe('composing a page', () => {
  it('adds a page, selects it, and marks the draft unsaved', async () => {
    const user = userEvent.setup();
    renderWorkbench(revision());
    expect(screen.getByText(/^Saved Dec 31/)).toBeTruthy();
    await user.click(within(structure()).getByRole('button', { name: 'Add page' }));
    await user.type(screen.getByLabelText('Page name'), 'About us');
    await user.click(within(structure()).getByRole('button', { name: 'Add page' }));
    expect(within(structure()).getByText('/about-us')).toBeTruthy();
    expect((screen.getByLabelText('Path') as HTMLInputElement).value).toBe('about-us');
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
  });

  it('removes and reorders sections with buttons, keeping the others', async () => {
    const user = userEvent.setup();
    const [a, b, c] = [SECTION_REGISTRY.hero.create(newId()), SECTION_REGISTRY.content.create(newId()), SECTION_REGISTRY.cta.create(newId())];
    renderWorkbench(revision([a, b, c]));
    expect(sectionRows()).toEqual(['Hero', 'Text', 'Closing action']);
    await user.click(within(structure()).getByRole('button', { name: 'Move Closing action up' }));
    expect(sectionRows()).toEqual(['Hero', 'Closing action', 'Text']);
    await user.click(within(structure()).getByRole('button', { name: 'Remove Text' }));
    expect(sectionRows()).toEqual(['Hero', 'Closing action']);
    await user.click(within(structure()).getByRole('button', { name: 'Duplicate Hero' }));
    expect(sectionRows()).toEqual(['Hero', 'Hero', 'Closing action']);
  });

  it('keeps unsaved edits when moving between pages', async () => {
    const user = userEvent.setup();
    renderWorkbench(revision([SECTION_REGISTRY.content.create(newId())]));
    await user.click(within(structure()).getByRole('button', { name: 'Add page' }));
    await user.click(within(structure()).getByRole('button', { name: 'Add page' }));
    await user.click(within(structure()).getByRole('button', { name: /^Home/ }));
    await user.click(within(structure()).getByRole('button', { name: 'Text' }));
    await user.clear(screen.getByLabelText('Heading'));
    await user.type(screen.getByLabelText('Heading'), 'Kept');
    await user.click(within(structure()).getByRole('button', { name: /^New page/ }));
    await user.click(within(structure()).getByRole('button', { name: /^Home/ }));
    // The canvas draws the page in an isolated frame, which jsdom does not load; what it draws is
    // proven in the browser (tests/browser/studio-website-revisions.spec.ts). The edit is still the section's content.
    await user.click(within(structure()).getByRole('button', { name: 'Text' }));
    expect((screen.getByLabelText('Heading') as HTMLInputElement).value).toBe('Kept');
  });

  it('saves one whole website: every page and the navigation, as valid content', async () => {
    const user = userEvent.setup();
    renderWorkbench(revision());
    await user.click(within(structure()).getByRole('button', { name: 'Add page' }));
    await user.click(within(structure()).getByRole('button', { name: 'Add page' }));
    await user.click(screen.getByRole('button', { name: 'Add to navigation' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const data = actions.saveDraftAction.mock.calls[0]![1];
    const content = JSON.parse(String(data.get('content'))) as WebsiteContent;
    expect(content.pages).toHaveLength(2);
    expect(content.navigation).toHaveLength(1);
    expect(WebsiteContentSchema.safeParse(content).success).toBe(true);
  });

  it('chooses how the page moves and how one section arrives, and saves only what was chosen', async () => {
    const text = SECTION_REGISTRY.content.create(newId()) as WebsiteSection;
    renderWorkbench(revision([text]));
    const pick = (field: string, option: string) => chooseOption(screen.getByRole('combobox', { name: field }), option);
    await pick('Between sections', 'Slide over the last');
    await pick('Sections arrive', 'Rise');
    await userEvent.click(within(structure()).getByRole('button', { name: /^Text/ }));
    await pick('Arrives', 'Without moving');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    const saved = JSON.parse(String(actions.saveDraftAction.mock.calls.at(-1)![1].get('content'))) as WebsiteContent;
    expect(WebsiteContentSchema.safeParse(saved).success).toBe(true);
    expect(saved.pages[0]).toMatchObject({ presentation: { flow: 'stack', entrance: 'rise' }, sections: [{ id: text.id, motion: { entrance: 'none' } }] });
  });

  it('says why a reserved path cannot be used', async () => {
    const user = userEvent.setup();
    renderWorkbench(revision());
    await user.click(within(structure()).getByRole('button', { name: 'Add page' }));
    await user.click(within(structure()).getByRole('button', { name: 'Add page' }));
    const path = screen.getByLabelText('Path');
    await user.clear(path);
    await user.type(path, 'portal');
    expect(screen.getByText(/\/portal is used by the platform/)).toBeTruthy();
    expect(path.getAttribute('aria-invalid')).toBe('true');
  });

  it('refuses to delete a page without being asked twice, and takes its navigation with it', async () => {
    const user = userEvent.setup();
    renderWorkbench(revision());
    await user.click(within(structure()).getByRole('button', { name: 'Add page' }));
    await user.click(within(structure()).getByRole('button', { name: 'Add page' }));
    await user.click(screen.getByRole('button', { name: 'Add to navigation' }));
    await user.click(screen.getByRole('button', { name: 'Delete page' }));
    expect(screen.getByRole('alert').textContent).toMatch(/navigation link goes with it/);
    await user.click(screen.getByRole('button', { name: 'Delete page' }));
    expect(within(structure()).queryByText('/new-page')).toBeNull();
  });

  it('offers publishing to who may publish, and review to who may not', async () => {
    const user = userEvent.setup();
    const { unmount } = renderWorkbench(revision());
    expect(screen.getByRole('button', { name: 'Publish' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send for review' })).toBeNull();
    unmount();
    renderWorkbench(revision(), { mayPublish: false });
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Send for review' }));
    expect(actions.submitRevisionAction.mock.calls[0]![1].get('revisionId')).toBe('r1');
  });

  it('keeps a version editable while it is in review', () => {
    renderWorkbench(revision([], { status: 'in_review' }), { mayPublish: false });
    expect(screen.getByText('Version 1 · In review')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'In review' }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(structure()).getByRole('button', { name: 'Add page' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('the header and footer every page shares', () => {
  it('edits the navigation in the Header inspector, as part of the draft', async () => {
    const user = userEvent.setup();
    renderWorkbench(revision());
    expect(screen.queryByRole('button', { name: 'Navigation' })).toBeNull();
    await user.click(within(structure()).getByRole('button', { name: 'Header' }));
    const navigation = screen.getByRole('group', { name: 'Navigation' });
    await user.click(within(navigation).getByRole('button', { name: 'Add external link' }));
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Edit logo and colours' }).getAttribute('href')).toBe('/organizations/o1/settings/branding');
  });

  it('shows the footer\'s contact details and where they are changed', async () => {
    const user = userEvent.setup();
    renderWorkbench(revision(), { frame: { ...FRAME, profile: { ...FRAME.profile, contactPhone: '+14165550100' } } });
    await user.click(within(structure()).getByRole('button', { name: 'Footer' }));
    expect(screen.getByText('(416)555-0100')).toBeTruthy();
    expect(screen.getAllByText('Not set')).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'Edit public profile' }).getAttribute('href')).toBe('/organizations/o1/settings/public-profile');
  });

  it('does not offer navigation that GildOps\' own header would not draw', async () => {
    const user = userEvent.setup();
    renderWorkbench(revision(), { frame: { ...FRAME, experience: 'gildops_marketing' } });
    await user.click(within(structure()).getByRole('button', { name: 'Header' }));
    expect(screen.queryByRole('group', { name: 'Navigation' })).toBeNull();
    // A database without the frame yet: said plainly, and nothing is offered that could not be saved.
    expect(screen.getByText(/cannot be changed yet/)).toBeTruthy();
    expect(within(structure()).queryByRole('button', { name: 'Look and material' })).toBeNull();
  });

  it('edits a built-in page of GildOps\' website from what it already says, and returns to it', async () => {
    const user = userEvent.setup();
    renderWorkbench(revision([], { frame: null }), { frame: { ...FRAME, experience: 'gildops_marketing' } });
    const saved = async () => {
      const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });
      const sent = save.form!.querySelector<HTMLInputElement>('input[name=content]')!.value;
      // Nothing to save while nothing has changed.
      if (!save.disabled) { await user.click(save); expect(actions.saveDraftAction.mock.calls.at(-1)![1].get('content')).toBe(sent); }
      const content = JSON.parse(sent) as WebsiteContent;
      expect(WebsiteContentSchema.safeParse(content).success).toBe(true);
      return content.pages.find((page) => page.slug === 'sales');
    };
    const builtIn = () => within(structure()).getByRole('list', { name: 'Built-in pages' });
    expect(await saved()).toBeUndefined();
    await user.click(within(builtIn()).getByRole('button', { name: 'Edit the built-in Sales page' }));
    expect(within(builtIn()).queryByRole('button', { name: 'Edit the built-in Sales page' })).toBeNull();

    await user.click(within(structure()).getByRole('button', { name: 'Questions' }));
    await user.clear(screen.getByLabelText('Question 1'));
    await user.type(screen.getByLabelText('Question 1'), 'Can we keep our phones?');
    await user.click(within(structure()).getByRole('button', { name: 'Hero' }));
    expect((screen.getByRole('checkbox', { name: 'Lead with the actions for Sales' }) as HTMLInputElement).checked).toBe(true);
    const page = (await saved())!;
    expect(page.complete).toBe(true);
    expect(page.sections.find((section) => section.kind === 'faq')).toMatchObject({ items: [{ question: 'Can we keep our phones?' }, {}, {}] });

    await user.click(within(structure()).getByRole('button', { name: /^Sales/ }));
    await user.click(screen.getByRole('button', { name: 'Use the built-in page' }));
    await user.click(screen.getByRole('button', { name: 'Use the built-in page' }));
    expect(await saved()).toBeUndefined();
    expect(within(builtIn()).getByRole('button', { name: 'Edit the built-in Sales page' })).toBeTruthy();
  });

  it('changes what GildOps\' website is made of without touching what it says, and back', async () => {
    const user = userEvent.setup();
    renderWorkbench(revision([], { frame: null }), { frame: { ...FRAME, experience: 'gildops_marketing' } });
    const saved = async () => {
      const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });
      const sent = save.form!.querySelector<HTMLInputElement>('input[name=content]')!.value;
      // Nothing to save while nothing has changed.
      if (!save.disabled) { await user.click(save); expect(actions.saveDraftAction.mock.calls.at(-1)![1].get('content')).toBe(sent); }
      return JSON.parse(sent) as WebsiteContent;
    };
    const before = await saved();
    const choose = async (name: string) => {
      await user.click(within(structure()).getByRole('button', { name: 'Look and material' }));
      await user.click(screen.getByRole('combobox', { name: 'Look' }));
      await user.click(await screen.findByRole('option', { name }));
    };
    await choose('Mended stone');
    // The page stands on stone, which has no closing band; the header and footer keep the website's colours.
    expect(screen.queryByText('Closing band')).toBeNull();
    expect(screen.getByText('On light screens')).toBeInTheDocument();
    expect(await saved()).toEqual({ ...before, frame: { look: 'mended' } });
    await choose('Porcelain and gold');
    expect(await saved()).toEqual(before);
  });

  it('starts GildOps\' homepage in one step, lists its pieces, times them, and undoes and redoes every change', async () => {
    const user = userEvent.setup();
    renderWorkbench(revision([], { frame: null }), { frame: { ...FRAME, experience: 'gildops_marketing' } });
    const saved = async () => {
      const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });
      const sent = save.form!.querySelector<HTMLInputElement>('input[name=content]')!.value;
      // Nothing to save while nothing has changed.
      if (!save.disabled) { await user.click(save); expect(actions.saveDraftAction.mock.calls.at(-1)![1].get('content')).toBe(sent); }
      return JSON.parse(sent) as WebsiteContent;
    };
    const before = await saved();
    const undo = screen.getByRole('button', { name: 'Undo' }) as HTMLButtonElement;
    expect(undo.disabled).toBe(true);
    // The timeline is always under the canvas; before anything arrives in pieces it says so.
    expect(within(screen.getByRole('region', { name: 'Arrivals' })).getByRole('button', { name: 'Play the arrivals' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Use the starting homepage' }));
    await user.click(screen.getByRole('button', { name: 'Replace sections' }));
    const started = await saved();
    expect(started.frame).toEqual({ look: 'mended' });
    expect(started.pages[0]!.presentation?.overview?.heading).toBe('One surface, end to end.');

    // A piece is chosen in Structure and worked on by itself.
    const opening = within(structure()).getByRole('group', { name: 'Pieces of Opening' });
    await user.click(within(opening).getByRole('button', { name: 'Invoices' }));
    expect((screen.getByLabelText('Label') as HTMLInputElement).value).toBe('Invoices');
    expect(screen.queryByLabelText('New template name')).toBeNull();

    const bar = () => within(screen.getByRole('region', { name: 'Arrivals' })).getByRole('button', { name: /^Invoices: / });
    const timing = bar().getAttribute('aria-label');
    bar().focus();
    await user.keyboard('{ArrowLeft}');
    expect(bar().getAttribute('aria-label')).not.toBe(timing);
    // Changes close together are one step; undoing it all returns to exactly the saved draft.
    while (!undo.disabled) await user.click(undo);
    expect(await saved()).toEqual(before);
    const redo = screen.getByRole('button', { name: 'Redo' }) as HTMLButtonElement;
    while (!redo.disabled) await user.click(redo);
    expect((await saved()).pages[0]!.sections).toHaveLength(6);
  });

  it('shows every page on the map, and opens the one chosen', async () => {
    const user = userEvent.setup();
    const working = revision([]);
    renderWorkbench({ ...working, pages: [...working.pages, { ...working.pages[0]!, id: newId(), name: 'About', slug: 'about', isHome: false }] });
    await user.click(screen.getByRole('button', { name: 'Map' }));
    expect(screen.getByRole('button', { name: 'Open Home' }).getAttribute('aria-current')).toBe('page');
    await user.click(screen.getByRole('button', { name: 'Open About' }));
    expect(screen.getByRole('button', { name: 'Edit' }).getAttribute('aria-pressed')).toBe('true');
    expect((screen.getByLabelText('Path') as HTMLInputElement).value).toBe('about');
    expect(screen.queryByText('Unsaved changes')).toBeNull();
  });

  it('offers built-in pages, products and working parts to no other website', () => {
    renderWorkbench(revision([]));
    expect(within(structure()).queryByRole('list', { name: 'Built-in pages' })).toBeNull();
  });

  it('starts GildOps\' header, footer and colours from the built-in ones and saves only what changed', async () => {
    const user = userEvent.setup();
    renderWorkbench(revision([], { frame: null }), { frame: { ...FRAME, experience: 'gildops_marketing' } });
    const saved = async () => {
      const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });
      const sent = save.form!.querySelector<HTMLInputElement>('input[name=content]')!.value;
      // Nothing to save while nothing has changed.
      if (!save.disabled) { await user.click(save); expect(actions.saveDraftAction.mock.calls.at(-1)![1].get('content')).toBe(sent); }
      const content = JSON.parse(sent) as WebsiteContent;
      expect(WebsiteContentSchema.safeParse(content).success).toBe(true);
      return content.frame;
    };
    await user.click(within(structure()).getByRole('button', { name: 'Header' }));
    expect((screen.getByLabelText('Main button label') as HTMLInputElement).value).toBe('Get started');
    await user.clear(screen.getByLabelText('Main button label'));
    await user.type(screen.getByLabelText('Main button label'), 'Talk to us');
    await user.click(screen.getByRole('checkbox', { name: 'Products menu' }));
    expect(await saved()).toEqual({ header: { products: false, action: { href: '/pricing', label: 'Talk to us' } } });

    await user.click(within(structure()).getByRole('button', { name: 'Look and material' }));
    fireEvent.change(screen.getByLabelText('Gold and main button'), { target: { value: '#4477aa' } });
    fireEvent.change(screen.getAllByLabelText('Text')[0]!, { target: { value: '#dddddd' } });
    expect(screen.getAllByText(/^Text on .* is hard to read/).length).toBeGreaterThan(0);
    expect(await saved()).toMatchObject({ header: { products: false }, theme: { gold: '#4477aa', light: { text: '#dddddd' } } });
    await user.click(screen.getByRole('button', { name: 'Use the built-in colours' }));

    await user.click(within(structure()).getByRole('button', { name: 'Footer' }));
    await user.click(screen.getAllByRole('button', { name: 'Remove column' })[0]!);
    expect((await saved())!.footer!.columns.map((column) => column.heading)).toEqual(['Company', 'Account', 'Legal']);
    await user.click(screen.getByRole('button', { name: 'Use the built-in columns' }));
    await user.click(within(structure()).getByRole('button', { name: 'Header' }));
    await user.click(screen.getByRole('button', { name: 'Use the built-in header' }));
    expect(await saved()).toBeNull();
  });
});

describe('a section\'s parts', () => {
  it('lists the selected section\'s parts in their own words and opens each one\'s field', async () => {
    const user = userEvent.setup();
    const cards = { ...SECTION_REGISTRY.capabilities.create(newId()), heading: 'What we do', items: [{ title: 'Repairs', body: 'Fixed fast.' }, { title: 'Installs', body: 'Done right.' }] };
    renderWorkbench(revision([cards]));
    await user.click(within(structure()).getByRole('button', { name: 'Services' }));
    const parts = within(structure()).getByRole('group', { name: 'Parts of Services' });
    expect(within(parts).getAllByRole('button').map((button) => button.textContent)).toEqual(['What we do', 'Repairs', 'Installs']);
    await user.click(within(parts).getByRole('button', { name: 'Installs' }));
    expect(document.activeElement).toBe(screen.getByLabelText('Card 2 title'));
  });
});

describe('editing a section', () => {
  it.each(SECTION_KINDS)('has an editor for %s that changes only what it shows', async (kind) => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const section = SECTION_REGISTRY[kind].create(newId(), { formId: FORM.id, name: FORM.name });
    render(<SectionEditor section={section} onChange={onChange} organizationId="o1" forms={[FORM]} />);
    // Connected sections hold no heading of their own; their own words are their name.
    // A working part has no words at all: only the name a link reaches it by.
    const heading = kind === 'connected' ? screen.getByLabelText('Name') : kind === 'live' ? screen.getByLabelText('Link name (optional)') : screen.getByLabelText('Heading');
    await user.type(heading, 'X');
    expect(onChange).toHaveBeenCalled();
    const changed = onChange.mock.calls.at(-1)![0] as WebsiteSection;
    expect(changed.id).toBe(section.id);
    expect(changed.kind).toBe(kind);
  });
});

describe('the versions of a website', () => {
  const published = revision([], { id: 'r7', number: 7, status: 'published', createdSource: 'migration', publishedAt: '2026-11-09T12:00:00Z' });
  const archived = revision([], { id: 'r3', number: 3, status: 'archived', publishedAt: '2026-09-01T12:00:00Z' });
  const stale = revision([], { id: 'r4', number: 4, createdAt: '2026-09-30T14:00:00Z', stale: true });
  const history = [entry(published), entry(stale), entry(archived, { archivedAt: '2026-11-08T12:00:00Z' })];

  it('names the version on screen and the live one apart, and warns when the live one is newer', () => {
    renderWorkbench(stale, { published, history });
    expect(screen.getByText('Version 4')).toBeTruthy();
    expect(screen.getByText('Version 7 is live')).toBeTruthy();
    expect(screen.getByText('The live website is newer than this version.')).toBeTruthy();
  });

  it('goes back to the live version only after confirming', async () => {
    const user = userEvent.setup();
    renderWorkbench(stale, { published, history });
    await user.click(screen.getByRole('button', { name: 'Edit version 7 instead' }));
    expect(actions.createDraftAction).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/Version 4 stays in history and can be opened again/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Open version 7' }));
    expect(actions.createDraftAction.mock.calls[0]![1].get('fromRevisionId')).toBe('r7');
  });

  it('opens on the live version when nothing is newer, with nothing to publish until it changes', async () => {
    const user = userEvent.setup();
    renderWorkbench(null, { published, history });
    expect(screen.getByText('Version 7 · Live')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Publish' }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(within(structure()).getByRole('button', { name: 'Add page' }));
    await user.click(within(structure()).getByRole('button', { name: 'Add page' }));
    await user.click(screen.getByRole('button', { name: 'Publish' }));
    // What is on screen goes with it, to be saved as a version first.
    const data = actions.publishRevisionAction.mock.calls[0]![1];
    expect(data.get('revisionId')).toBe('r7');
    expect((JSON.parse(String(data.get('content'))) as WebsiteContent).pages).toHaveLength(2);
    expect(data.get('replaceNewer')).toBeNull();
  });

  it('does not warn about a version that is current', () => {
    renderWorkbench(revision([], { id: 'r8', number: 8, baseRevisionId: 'r7', baseRevisionNumber: 7 }), { published, history });
    expect(screen.queryByText('The live website is newer than this version.')).toBeNull();
  });

  it('publishes over a newer live version only after confirming it replaces it', async () => {
    const user = userEvent.setup();
    renderWorkbench(stale, { published, history });
    await user.click(screen.getByRole('button', { name: 'Publish' }));
    expect(actions.publishRevisionAction).not.toHaveBeenCalled();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Replace version 7' }));
    const data = actions.publishRevisionAction.mock.calls[0]![1];
    expect(data.get('replaceNewer')).toBe('true');
    expect(data.get('revisionId')).toBe('r4');
  });

  it('lists every version from a link, and opens one whatever is being worked on', async () => {
    const user = userEvent.setup();
    renderWorkbench(stale, { published, history: [...history, entry({ ...stale, id: 'r2', number: 2, status: 'saved' }, { name: 'Spring', savedBy: 'Edie' })], panel: 'history' });
    const list = screen.getByRole('list', { name: 'Versions' });
    expect(within(list).getByText('Live')).toBeTruthy();
    expect(within(list).getByText('On screen')).toBeTruthy();
    expect(within(list).getByText('Spring')).toBeTruthy();
    expect(within(list).getByText(/^Saved by Edie, /)).toBeTruthy();
    expect(within(list).queryByRole('button', { name: 'Open version 4' })).toBeNull();
    await user.click(within(list).getByRole('button', { name: 'Open version 3' }));
    expect(actions.createDraftAction.mock.calls[0]![1].get('fromRevisionId')).toBe('r3');
  });

  it('names a version, and can list only the named and live ones', async () => {
    const user = userEvent.setup();
    renderWorkbench(stale, { published, history: [...history, entry({ ...stale, id: 'r2', number: 2, status: 'saved' })], panel: 'history' });
    await user.click(screen.getByRole('button', { name: 'Name version 2' }));
    await user.type(screen.getByRole('textbox', { name: 'Name for version 2' }), 'Before the move');
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    const data = actions.nameVersionAction.mock.calls[0]![1];
    expect([data.get('revisionId'), data.get('name')]).toEqual(['r2', 'Before the move']);
    await user.click(screen.getByRole('checkbox', { name: 'Only named and live versions' }));
    expect(screen.queryByText('Version 2')).toBeNull();
    expect(screen.getAllByText('Version 7').length).toBeGreaterThan(0);
  });
});
