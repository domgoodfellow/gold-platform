import { describe, expect, it } from 'vitest';
import { PAGE_FLOWS, SECTION_ENTRANCES, WebsiteContentSchema, WebsiteSectionSchema, SECTION_KINDS, type WebsiteContent, type WebsiteSection } from '@/lib/domain/public-site/schema';
import { addedSections, builtInPage, SERVED_PATHS, servedFromWebsite } from '@/lib/marketing/pages';
import {
  addNavigationPage, addPage, addSection, blankPage, duplicatePage, duplicateSection, moveNavigationItem,
  moveSection, newId, removePage, removeSection, setHomepage, takesEntrance, updateFrame, updatePage, completePage, updateSection, withEntrance, withPresentation,
} from '@/lib/domain/public-site/composition';
import { availableSlug, isServablePageSlug, pageForSlug, slugFromName } from '@/lib/domain/public-site/paths';
import { ENTRANCE_OPTIONS, FLOW_OPTIONS, SECTION_REGISTRY } from '@/lib/domain/public-site/section-registry';

const FORM_ID = '11111111-1111-4111-8111-111111111111';

function site(): WebsiteContent {
  const home = { id: newId(), name: 'Home', slug: '', isHome: true, seoTitle: 'Home', seoDescription: 'Home', sections: [] };
  return { pages: [home], navigation: [] };
}

function sectionOf(kind: (typeof SECTION_KINDS)[number]) {
  return SECTION_REGISTRY[kind].create(newId(), { formId: FORM_ID, name: 'Quote' });
}

describe('the section registry', () => {
  it.each(SECTION_KINDS)('makes a valid %s section from its defaults', (kind) => {
    expect(WebsiteSectionSchema.safeParse(sectionOf(kind)).success).toBe(true);
  });

  it('registers exactly the kinds the vocabulary has', () => {
    expect(Object.keys(SECTION_REGISTRY).sort()).toEqual([...SECTION_KINDS].sort());
  });
});

describe('website content', () => {
  it('accepts a valid multi-page site', () => {
    let content = site();
    content = addPage(content, { ...blankPage(content, 'About'), slug: 'about' });
    content = addPage(content, { ...blankPage(content, 'Services'), slug: 'services' });
    expect(WebsiteContentSchema.safeParse(content).success).toBe(true);
  });

  it('refuses duplicate page ids, duplicate paths and reserved paths', () => {
    const base = site();
    const about = { ...blankPage(base, 'About'), slug: 'about' };
    expect(WebsiteContentSchema.safeParse({ ...base, pages: [...base.pages, about, { ...about }] }).success).toBe(false);
    expect(WebsiteContentSchema.safeParse({ ...base, pages: [...base.pages, about, { ...about, id: newId() }] }).success).toBe(false);
    for (const slug of ['portal', 'forms', 'api', 'book']) {
      expect(WebsiteContentSchema.safeParse({ ...base, pages: [...base.pages, { ...about, slug }] }).success).toBe(false);
    }
  });

  it('needs exactly one homepage, with no path of its own', () => {
    const base = site();
    expect(WebsiteContentSchema.safeParse({ ...base, pages: [{ ...base.pages[0]!, isHome: false, slug: 'x' }] }).success).toBe(false);
    expect(WebsiteContentSchema.safeParse({ ...base, pages: [{ ...base.pages[0]!, slug: 'home' }] }).success).toBe(false);
    expect(WebsiteContentSchema.safeParse({ ...base, pages: [...base.pages, { ...blankPage(base), isHome: true, slug: '' }] }).success).toBe(false);
  });

  it('refuses unknown kinds, raw html, component names and external section links', () => {
    expect(WebsiteSectionSchema.safeParse({ id: newId(), kind: 'html', heading: '<script>' }).success).toBe(false);
    expect(WebsiteSectionSchema.safeParse({ ...sectionOf('content'), html: '<b>x</b>' }).success).toBe(false);
    expect(WebsiteSectionSchema.safeParse({ ...sectionOf('content'), component: 'Evil' }).success).toBe(false);
    expect(WebsiteSectionSchema.safeParse({ ...sectionOf('cta'), primaryCta: { label: 'Leave', href: 'https://example.test' } }).success).toBe(false);
    expect(WebsiteSectionSchema.safeParse({ ...sectionOf('hero'), heading: '' }).success).toBe(false);
  });

  it('lets a link name an anchor on another page of the website, and nothing outside it', () => {
    const cta = sectionOf('cta');
    for (const href of ['/products#booking', '/services', '#contact', '/']) {
      expect(WebsiteSectionSchema.safeParse({ ...cta, primaryCta: { label: 'Go', href } }).success, href).toBe(true);
    }
    for (const href of ['/products#', '/products#1x', '//evil.test', 'javascript:alert(1)', '/a b', '/x#y#z']) {
      expect(WebsiteSectionSchema.safeParse({ ...cta, primaryCta: { label: 'Go', href } }).success, href).toBe(false);
    }
  });

  it('lets a services card link inside the website, and a services section choose cards or a list', () => {
    const services = sectionOf('capabilities');
    const linked = { ...services, variant: 'list', items: [{ title: 'Repairs', body: 'We fix it.', href: '/services#repairs' }] };
    expect(WebsiteSectionSchema.safeParse(linked).success).toBe(true);
    // A section saved before layouts existed has neither field, and stays valid.
    expect(WebsiteSectionSchema.safeParse(services).success).toBe(true);
    expect(WebsiteSectionSchema.safeParse({ ...linked, variant: 'grid' }).success).toBe(false);
    expect(WebsiteSectionSchema.safeParse({ ...linked, items: [{ title: 'Away', body: 'Elsewhere.', href: 'https://example.test' }] }).success).toBe(false);
    expect(WebsiteSectionSchema.safeParse({ ...linked, items: [{ title: 'Odd', body: 'Extra.', icon: 'star' }] }).success).toBe(false);
  });

  it('keeps navigation pointing at pages that exist', () => {
    const base = site();
    const withNav = addNavigationPage(base, base.pages[0]!.id);
    expect(WebsiteContentSchema.safeParse(withNav).success).toBe(true);
    const dangling = { ...withNav, navigation: [{ ...withNav.navigation[0]!, target: { type: 'page' as const, pageId: newId() } }] };
    expect(WebsiteContentSchema.safeParse(dangling).success).toBe(false);
    const external = { ...base, navigation: [{ id: newId(), label: 'Shop', target: { type: 'external' as const, href: 'https://shop.example.test' } }] };
    expect(WebsiteContentSchema.safeParse(external).success).toBe(true);
    expect(WebsiteContentSchema.safeParse({ ...base, navigation: [{ ...external.navigation[0]!, target: { type: 'external', href: 'javascript:alert(1)' } }] }).success).toBe(false);
  });
});

describe('composing sections', () => {
  it('adds, moves and removes sections without changing their identity', () => {
    let content = site();
    const pageId = content.pages[0]!.id;
    const hero = sectionOf('hero');
    const cta = sectionOf('cta');
    const text = sectionOf('content');
    for (const section of [hero, cta, text]) content = addSection(content, pageId, section);
    expect(content.pages[0]!.sections.map((s) => s.id)).toEqual([hero.id, cta.id, text.id]);

    content = moveSection(content, pageId, text.id, 'up');
    expect(content.pages[0]!.sections.map((s) => s.id)).toEqual([hero.id, text.id, cta.id]);
    content = moveSection(content, pageId, hero.id, 'up');
    expect(content.pages[0]!.sections.map((s) => s.id)).toEqual([hero.id, text.id, cta.id]);

    content = removeSection(content, pageId, text.id);
    expect(content.pages[0]!.sections.map((s) => s.id)).toEqual([hero.id, cta.id]);
    expect(WebsiteContentSchema.safeParse(content).success).toBe(true);
  });

  it('keeps a section\'s id when its heading changes, and gives a duplicate a new one', () => {
    let content = site();
    const pageId = content.pages[0]!.id;
    const text = sectionOf('content');
    content = addSection(content, pageId, text);
    content = updateSection(content, pageId, { ...text, heading: 'Changed' } as typeof text);
    expect(content.pages[0]!.sections[0]).toMatchObject({ id: text.id, heading: 'Changed' });
    const result = duplicateSection(content, pageId, text.id);
    expect(result.content.pages[0]!.sections).toHaveLength(2);
    expect(result.section!.id).not.toBe(text.id);
    expect(WebsiteContentSchema.safeParse(result.content).success).toBe(true);
  });

  it('allows a page with no hero and several of one kind', () => {
    let content = site();
    const pageId = content.pages[0]!.id;
    content = addSection(addSection(content, pageId, sectionOf('content')), pageId, sectionOf('content'));
    expect(WebsiteContentSchema.safeParse(content).success).toBe(true);
  });
});

describe('composing pages', () => {
  it('gives a new page a free path and keeps navigation on the page when the path changes', () => {
    let content = site();
    content = addPage(content, blankPage(content, 'Services'));
    content = addPage(content, blankPage(content, 'Services'));
    expect(content.pages.map((p) => p.slug)).toEqual(['', 'services', 'services-2']);
    const services = content.pages[1]!;
    content = addNavigationPage(content, services.id);
    content = updatePage(content, services.id, { slug: 'what-we-do' });
    expect(content.navigation[0]!.target).toEqual({ type: 'page', pageId: services.id });
    expect(WebsiteContentSchema.safeParse(content).success).toBe(true);
  });

  it('removes the navigation that pointed at a deleted page, and never the homepage', () => {
    let content = site();
    content = addPage(content, blankPage(content, 'About'));
    const about = content.pages[1]!;
    content = addNavigationPage(addNavigationPage(content, about.id), content.pages[0]!.id);
    const removal = removePage(content, about.id);
    expect(removal.content.pages).toHaveLength(1);
    expect(removal.removedNavigation).toHaveLength(1);
    expect(removal.content.navigation).toHaveLength(1);
    expect(WebsiteContentSchema.safeParse(removal.content).success).toBe(true);
    expect(removePage(content, content.pages[0]!.id).content).toBe(content);
  });

  it('moves the homepage to another page and gives the old one a path', () => {
    let content = site();
    content = addPage(content, blankPage(content, 'Welcome'));
    content = setHomepage(content, content.pages[1]!.id);
    expect(content.pages.map((p) => [p.name, p.isHome, p.slug])).toEqual([['Home', false, 'home'], ['Welcome', true, '']]);
    expect(WebsiteContentSchema.safeParse(content).success).toBe(true);
  });

  it('duplicates a page with new ids throughout', () => {
    let content = site();
    content = addSection(content, content.pages[0]!.id, sectionOf('content'));
    const result = duplicatePage(content, content.pages[0]!.id);
    const copy = result.page!;
    expect(copy.isHome).toBe(false);
    expect(copy.id).not.toBe(content.pages[0]!.id);
    expect(copy.sections[0]!.id).not.toBe(content.pages[0]!.sections[0]!.id);
    expect(WebsiteContentSchema.safeParse(result.content).success).toBe(true);
  });

  it('reorders navigation', () => {
    let content = site();
    content = addPage(addPage(content, blankPage(content, 'A')), blankPage(content, 'B'));
    content = addNavigationPage(addNavigationPage(content, content.pages[1]!.id), content.pages[2]!.id);
    const [first, second] = content.navigation;
    content = moveNavigationItem(content, second!.id, 'up');
    expect(content.navigation.map((i) => i.id)).toEqual([second!.id, first!.id]);
  });
});

describe('how a page moves', () => {
  const moving = (presentation: unknown) => {
    const base = site();
    return WebsiteContentSchema.safeParse({ ...base, pages: [{ ...base.pages[0]!, presentation }] }).success;
  };

  it('accepts every flow and arrival, alone or together, and nothing else', () => {
    for (const flow of PAGE_FLOWS) expect(moving({ flow }), flow).toBe(true);
    for (const entrance of SECTION_ENTRANCES) expect(moving({ entrance }), entrance).toBe(true);
    expect(moving({ flow: 'stack', entrance: 'rise' })).toBe(true);
    // A default is the absence of a choice, so it is never stored as one.
    for (const refused of [{}, null, 'stack', { flow: 'scroll' }, { flow: 'spin' }, { entrance: 'none' }, { flow: 'stack', speed: 2 }, { flow: null }]) {
      expect(moving(refused), JSON.stringify(refused)).toBe(false);
    }
  });

  it('lets every ordinary section say how it arrives, and leaves compositions their own motion', () => {
    for (const kind of SECTION_KINDS) {
      const section = sectionOf(kind);
      for (const entrance of ['none', ...SECTION_ENTRANCES]) {
        expect(WebsiteSectionSchema.safeParse({ ...section, motion: { entrance } }).success, `${kind} ${entrance}`).toBe(takesEntrance(section));
      }
      expect(WebsiteSectionSchema.safeParse({ ...section, motion: { entrance: 'explode' } }).success, kind).toBe(false);
      expect(WebsiteSectionSchema.safeParse({ ...section, motion: {} }).success, kind).toBe(false);
    }
    expect(SECTION_KINDS.filter((kind) => !takesEntrance(sectionOf(kind)))).toEqual(['composition', 'connected']);
  });

  it('offers exactly the choices the schema has, with the default first', () => {
    expect(FLOW_OPTIONS.map((option) => option.value)).toEqual(['', ...PAGE_FLOWS]);
    expect(ENTRANCE_OPTIONS.map((option) => option.value)).toEqual(['', ...SECTION_ENTRANCES]);
  });

  it('stores only what was chosen, and nothing once every choice is undone', () => {
    let content = site();
    const id = content.pages[0]!.id;
    const before = content.pages[0]!;
    content = updatePage(content, id, { presentation: withPresentation(undefined, { flow: 'sideways' }) });
    content = updatePage(content, id, { presentation: withPresentation(content.pages[0]!.presentation, { entrance: 'grow' }) });
    expect(content.pages[0]!.presentation).toEqual({ flow: 'sideways', entrance: 'grow' });
    content = updatePage(content, id, { name: 'Welcome' });
    expect(content.pages[0]!.presentation).toEqual({ flow: 'sideways', entrance: 'grow' });
    content = updatePage(content, id, { presentation: withPresentation(content.pages[0]!.presentation, { flow: undefined }) });
    expect(content.pages[0]!.presentation).toEqual({ entrance: 'grow' });
    expect(withPresentation(content.pages[0]!.presentation, { stone: { fractures: 'many' } })).toEqual({ entrance: 'grow', stone: { fractures: 'many' } });
    content = updatePage(content, id, { name: before.name, presentation: withPresentation(content.pages[0]!.presentation, { entrance: undefined }) });
    expect(Object.keys(content.pages[0]!)).toEqual(Object.keys(before));
  });

  it('keeps a page\'s and a section\'s motion when they are copied', () => {
    let content = site();
    const id = content.pages[0]!.id;
    const text = sectionOf('content');
    if (!takesEntrance(text)) throw new Error('A text section arrives.');
    const own = withEntrance(text, 'wipe');
    content = updatePage(addSection(content, id, own), id, { presentation: { flow: 'fade' } });
    expect(duplicateSection(content, id, own.id).section).toMatchObject({ motion: { entrance: 'wipe' } });
    expect(duplicatePage(content, id).page).toMatchObject({ presentation: { flow: 'fade' }, sections: [{ motion: { entrance: 'wipe' } }] });
    expect(withEntrance(own, null)).toEqual(text);
  });
});

describe('GildOps\' built-in pages', () => {
  const page = (slug: Parameters<typeof builtInPage>[0]) => builtInPage(slug, () => crypto.randomUUID());

  it('are each a page Studio could save, at the path of the route they stand in for', () => {
    for (const slug of SERVED_PATHS) {
      const content = addPage(site(), page(slug));
      const parsed = WebsiteContentSchema.safeParse(content);
      expect(parsed.success, `${slug}: ${JSON.stringify(parsed.error?.issues)}`).toBe(true);
      expect(page(slug)).toMatchObject({ slug, isHome: false, complete: true });
      // Drawn the same way every time: the same ids, whoever asks.
      expect(builtInPage(slug)).toEqual(builtInPage(slug));
    }
  });

  it('are followed by nothing once complete, and never lose the working part their route exists for', () => {
    const demo = page('demo');
    expect(addedSections(demo)).toEqual([]);
    const without = { ...demo, sections: demo.sections.filter((section) => section.kind !== 'live') };
    expect(addedSections(without).map((section) => section.kind === 'live' && section.part)).toEqual(['consultation_form']);
    // A page made by hand at one of the paths is not the route's page and gains nothing.
    expect(addedSections({ slug: 'sales', sections: [] })).toEqual([]);
    expect(servedFromWebsite({ slug: 'sales' })).toBe(false);
    expect(servedFromWebsite({ slug: 'sales', complete: true })).toBe(true);
    expect(servedFromWebsite({ slug: 'about', complete: true })).toBe(false);
  });

  it('keep the rest of the Dialer page under an opening authored before the rest could be', () => {
    const opening = { ...page('dialer').sections[0]! };
    const old = { ...page('dialer'), sections: [opening] };
    delete old.complete;
    expect(servedFromWebsite(old)).toBe(true);
    expect(addedSections(old).map((section) => section.kind)).toEqual(['details', 'details', 'details', 'capabilities', 'faq', 'cta']);
    const whole = completePage(addPage(site(), old), old.id, addedSections(old)).pages.at(-1)!;
    expect(whole.sections).toHaveLength(7);
    expect(whole.sections[0]).toEqual(opening);
    expect(addedSections(whole)).toEqual([]);
    // A link name already taken stays with the section that has it.
    const named = { ...old, sections: [{ ...opening, anchor: 'compare' } as WebsiteSection] };
    expect(completePage(addPage(site(), named), named.id, addedSections(named)).pages.at(-1)!.sections.filter((section) => 'anchor' in section && section.anchor === 'compare')).toHaveLength(1);
  });

  it('copy into an ordinary page: a copy is not the built-in page and repeats no link name', () => {
    const content = addPage(site(), page('dialer'));
    const source = content.pages.at(-1)!;
    expect(duplicatePage(content, source.id).page!.complete).toBeUndefined();
    const compared = source.sections.find((section) => 'anchor' in section && section.anchor === 'compare')!;
    const twice = duplicateSection(content, source.id, compared.id);
    expect(twice.section).not.toHaveProperty('anchor');
    expect(WebsiteContentSchema.safeParse(twice.content).success).toBe(true);
    const clash = { ...twice.section!, anchor: 'compare' } as WebsiteSection;
    expect(WebsiteContentSchema.safeParse(updateSection(twice.content, source.id, clash)).success).toBe(false);
    expect(setHomepage(content, source.id).pages.find((entry) => entry.isHome)).not.toHaveProperty('complete');
  });
});

describe('the frame around GildOps\' pages', () => {
  const save = (frame: unknown) => WebsiteContentSchema.safeParse({ ...site(), frame }).success;

  it('stores what was changed and refuses what says nothing or is not in the vocabulary', () => {
    const link = { label: 'Pricing', href: '/pricing' };
    for (const frame of [undefined, null, { header: { products: false } }, { header: { links: [] } }, { header: { links: [link], action: link } }, { footer: { columns: [] } }, { footer: { columns: [{ heading: 'Company', links: [link] }] } }, { theme: { gold: '#d6ac43' } }, { theme: { light: { page: '#ffffff' }, dark: { quiet: '#aaaaaa' }, footer: '#000000' } }]) {
      expect(save(frame), JSON.stringify(frame)).toBe(true);
    }
    for (const frame of [{}, { header: {} }, { header: { products: true } }, { header: { action: { label: 'Out', href: 'https://example.test' } } }, { header: { links: Array.from({ length: 9 }, () => link) } }, { footer: { columns: [{ heading: 'Empty', links: [] }] } }, { theme: {} }, { theme: { light: {} } }, { theme: { gold: 'red' } }, { theme: { gold: '#D6AC43' } }, { theme: { light: { border: '#ffffff' } } }, { script: 'x' }]) {
      expect(save(frame), JSON.stringify(frame)).toBe(false);
    }
  });

  it('returns to the built-in one, one value or one part at a time, and never drops the rest', () => {
    let content: WebsiteContent = { ...site(), frame: null };
    content = updateFrame(content, 'theme', { gold: '#4477aa' });
    content = updateFrame(content, 'theme', { light: { page: '#ffffff' } });
    content = updateFrame(content, 'header', { products: false });
    expect(content.frame).toEqual({ theme: { gold: '#4477aa', light: { page: '#ffffff' } }, header: { products: false } });
    content = updateFrame(content, 'theme', { light: { page: undefined } });
    expect(content.frame).toEqual({ theme: { gold: '#4477aa' }, header: { products: false } });
    content = updateFrame(content, 'header', { products: undefined });
    expect(content.frame).toEqual({ theme: { gold: '#4477aa' } });
    // Changing pages leaves the frame alone.
    const added = addPage(content, blankPage(content, 'About'));
    expect(removePage(added, added.pages[1]!.id).content.frame).toEqual({ theme: { gold: '#4477aa' } });
    expect(updateFrame(content, 'theme', undefined).frame).toBeNull();
  });
});

describe('paths', () => {
  it('serves only a segment that could name a page and is not the platform\'s', () => {
    expect(isServablePageSlug('about')).toBe(true);
    expect(isServablePageSlug('our-services')).toBe(true);
    for (const reserved of ['forms', 'f', 'embed', 'portal', 'book', 'proposal', 'preview', 'api']) expect(isServablePageSlug(reserved)).toBe(false);
    expect(isServablePageSlug('About')).toBe(false);
    expect(isServablePageSlug('a/b')).toBe(false);
  });

  it('finds the homepage with no segment and any other page by its path', () => {
    const pages = [{ isHome: true, slug: '' }, { isHome: false, slug: 'about' }];
    expect(pageForSlug(pages, null)).toBe(pages[0]);
    expect(pageForSlug(pages, 'about')).toBe(pages[1]);
    expect(pageForSlug(pages, 'nonsense')).toBeNull();
  });

  it('makes paths from names and avoids taken and reserved ones', () => {
    expect(slugFromName('Our Services & Prices!')).toBe('our-services-prices');
    expect(slugFromName('***')).toBe('page');
    expect(availableSlug('about', ['about'])).toBe('about-2');
    expect(availableSlug('portal', [])).toBe('portal-2');
  });
});

describe('one main heading per page', () => {
  const composition = (variant: 'assembly' | 'repair', level: 1 | 2 = 1) => {
    const section = SECTION_REGISTRY.composition.create(newId(), undefined, variant);
    const intro = section.document.fragments.find((fragment) => fragment.content?.component === 'intro')!.content as { level: 1 | 2 };
    intro.level = level;
    return section;
  };
  const withSections = (...sections: ReturnType<typeof sectionOf>[]) => {
    const content = site();
    content.pages[0]!.sections = sections;
    return WebsiteContentSchema.safeParse(content);
  };

  it('lets a composition that opens the page take the place of its hero', () => {
    expect(withSections(composition('repair'), sectionOf('process')).success).toBe(true);
  });

  it('refuses an opening composition beside a hero, or a second one, and says why', () => {
    for (const result of [withSections(sectionOf('hero'), composition('repair')), withSections(composition('assembly'), composition('repair'))]) {
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.message).toMatch(/more than one main heading/);
    }
  });

  it('allows any number of compositions whose words do not open the page', () => {
    expect(withSections(sectionOf('hero'), composition('repair', 2), composition('assembly', 2)).success).toBe(true);
  });
});
