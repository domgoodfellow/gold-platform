import type { LivePart, SectionOf, WebsitePage, WebsiteSection } from '@/lib/domain/public-site/schema';
import {
  DIALER, HOW_IT_WORKS_STEPS, OFFERINGS, OFFERING_GROUPS, PRODUCTS, offeringById, offeringHref, offeringsIn, purchasable,
  type Offering, type Product,
} from './content';

/**
 * The built-in page for every route of GildOps' own website besides the homepage, in the sections
 * Studio edits. A route draws the published page at its path once Studio has one, and this one
 * until then, so a website that changes nothing keeps working and any page can be returned to it.
 * `published_gold_page` serves exactly these paths.
 *
 * The words come from the inventory (`content.ts`), whose claims the catalogue checks; a page
 * edited in Studio starts as a copy and is the website's own from then on.
 */

type Draft<T> = T extends WebsiteSection ? Omit<T, 'id'> : never;
type BuiltInSection = Draft<WebsiteSection>;
type BuiltInPage = Pick<WebsitePage, 'name' | 'seoTitle' | 'seoDescription'> & { sections: BuiltInSection[] };

const hero = (fields: Omit<SectionOf<'hero'>, 'id' | 'kind' | 'variant' | 'eyebrow'> & Partial<Pick<SectionOf<'hero'>, 'variant' | 'eyebrow'>>): BuiltInSection => ({ kind: 'hero', variant: 'left', eyebrow: '', ...fields });
const details = (fields: Partial<SectionOf<'details'>> & Pick<SectionOf<'details'>, 'layout'>): BuiltInSection => ({ kind: 'details', heading: '', body: '', items: [], note: '', ...fields });
const live = (part: LivePart): BuiltInSection => ({ kind: 'live', part });
const START = { label: 'Get started', href: '/pricing' };
const TALK = { label: 'Talk to us', href: '/demo' };
const HOW = { label: 'See how it works', href: '/how-it-works' };
/** The closing band, leading to the plans with talking to GildOps beside it unless told otherwise. */
const closing = (heading: string, body: string, actions: Partial<SectionOf<'cta'>> = { primaryCta: START, secondaryCta: TALK }): BuiltInSection => ({ kind: 'cta', heading, body, ...actions });

const WORKS_WITH = ['sales', 'customer-service', 'ai-receptionist'].map((id) => offeringById(id)!);

const DIALER_PAGE: BuiltInPage = {
  name: 'Dialer',
  seoTitle: 'Dialer · GildOps',
  seoDescription: 'Make and take business calls in the browser, work through a call list, transfer calls and record how each one went. Use it on its own or with other GildOps products.',
  sections: [
    hero({ eyebrow: 'Dialer', heading: DIALER.heading, body: DIALER.body, pageActions: true, secondaryCta: { label: 'How it differs from the AI receptionist', href: '#compare' } }),
    details({ layout: 'stages', heading: 'What it does, call by call', items: DIALER.phases.map((phase) => ({ title: phase.name, body: '', points: phase.items })), note: DIALER.unanswered }),
    details({ layout: 'panel', heading: 'Who it is for, and what it takes to start', items: DIALER.facts }),
    details({
      layout: 'columns', anchor: 'compare', heading: DIALER.comparison.heading, note: DIALER.comparison.together,
      items: [{ title: 'Dialer', body: DIALER.comparison.dialer }, { title: 'AI receptionist', body: DIALER.comparison.receptionist }],
    }),
    {
      kind: 'capabilities', variant: 'list', eyebrow: '', heading: 'On its own, or with the rest',
      body: 'The Dialer comes with contacts, the call list and call history. Add other products when they help; the calls already made stay on the same customer records.',
      items: WORKS_WITH.map((offering) => ({ title: offering.name, body: offering.summary, href: offeringHref(offering) })),
    },
    { kind: 'faq', heading: 'Frequently asked', items: DIALER.faq },
    closing('Put your team\'s calls in one place.', 'Tell us how many people make calls and whether you need new numbers. We\'ll tell you what setting the Dialer up involves and what it costs.', { pageActions: true, secondaryCta: { label: 'See every product', href: '/products' } }),
  ],
};

/** A connected application's page: what it is for, its workflows and features, and what it works with. */
function productPage(product: Product): BuiltInPage {
  const offered = purchasable(offeringById(product.slug)!);
  return {
    name: product.name,
    seoTitle: `${product.name} · GildOps`,
    seoDescription: product.tagline,
    sections: [
      hero({ eyebrow: product.name, heading: product.tagline, body: product.problem, pageActions: true }),
      details({ layout: 'columns', heading: 'Key workflows', items: product.workflows }),
      details({ layout: 'plain', items: product.featureGroups.map((group) => ({ title: group.title, body: '', points: group.items.map((body) => ({ title: '', body })) })) }),
      details({ layout: 'beside', heading: `How ${product.name} works with other GildOps products`, items: product.connectsTo.map((body) => ({ title: '', body })) }),
      details({ layout: 'columns', heading: 'Relevant integrations', body: `Works with ${product.integrations.join(' and ')}.`, link: { label: 'See every integration', href: '/integrations' } }),
      ...(product.faq.length ? [{ kind: 'faq', heading: 'Frequently asked', items: product.faq } as const] : []),
      closing(
        offered ? `Start with ${product.name}.` : `Talk to us about ${product.name}.`,
        offered
          ? 'See the plans that include it, and talk to us about the one that fits and what it costs.'
          : `Tell us how your business works today. We'll say what setting up ${product.name} involves and what it costs.`,
        { pageActions: true, ...(offered ? {} : { secondaryCta: HOW }) },
      ),
    ],
  };
}

const offeringWords = ({ id: product, summary, needs, worksWith }: Offering) => ({ product, summary, needs, worksWith });

export const BUILT_IN_PAGES = {
  products: {
    name: 'Products',
    seoTitle: 'Products · GildOps',
    seoDescription: 'Every GildOps product: tools you can use on their own, AI and automation set up with you, and connected applications. What each does and what you need to start.',
    sections: [
      hero({ heading: 'Use one tool, or several together.', body: 'Every product below works on its own. Each shows what you need to start, and what it works with if you add more later.' }),
      ...OFFERING_GROUPS.map((group): BuiltInSection => ({ kind: 'offerings', anchor: group.key, heading: group.name, body: group.summary, items: offeringsIn(group.key).map(offeringWords) })),
      closing('Not sure which fits?', 'Compare the plans, or tell us the task you want help with and we\'ll say which fits.'),
    ],
  },
  dialer: DIALER_PAGE,
  sales: productPage(PRODUCTS[0]!),
  operations: productPage(PRODUCTS[1]!),
  'customer-service': productPage(PRODUCTS[2]!),
  'how-it-works': {
    name: 'How it works',
    seoTitle: 'How it works · GildOps',
    seoDescription: 'How buying and setting up GildOps actually goes, from a first conversation to launch.',
    sections: [
      hero({ eyebrow: 'How it works', heading: 'You review every step before it goes live.', body: 'Nothing in GildOps is switched on for your business without you seeing it set up first.' }),
      details({ layout: 'steps', items: HOW_IT_WORKS_STEPS }),
      closing('Ready to set it up for your own business?', 'Tell us how you run today and we’ll agree a plan with you. Then describe your business and check the setup GildOps drafts.'),
    ],
  },
  integrations: {
    name: 'Integrations',
    seoTitle: 'Integrations · GildOps',
    seoDescription: 'The tools GildOps connects to, organized by what they do for your business.',
    sections: [
      hero({ eyebrow: 'Integrations', heading: 'Connects to the tools you already run on.', body: 'GildOps is built to connect rather than replace everything on day one.' }),
      live('integrations'),
      closing('Don\'t see what you use?', 'Tell us what you\'re running today — we\'ll tell you plainly whether it connects.', { primaryCta: TALK, secondaryCta: HOW }),
    ],
  },
  pricing: {
    name: 'Pricing',
    seoTitle: 'Pricing · GildOps',
    seoDescription: 'GildOps plans and what each includes. Talk to us about the one that fits and what it costs.',
    sections: [
      hero({ heading: 'GildOps plans', body: 'Every plan is priced with you, for how your business runs.' }),
      live('plans'),
      closing('Find the plan that fits', 'Tell us how you run today and we’ll say which plan fits and what it costs.', { primaryCta: TALK, secondaryCta: HOW }),
    ],
  },
  contact: {
    name: 'Contact',
    seoTitle: 'Contact · GildOps',
    seoDescription: 'Send GildOps a question about sales, an existing account, billing or a partnership.',
    sections: [
      hero({ variant: 'panel', eyebrow: 'Contact', heading: 'Questions? Send us a message.', body: 'For a general question, an existing account, billing or a partnership. Want GildOps for your own business?', secondaryCta: { label: 'See the plans', href: '/pricing' } }),
      live('contact_form'),
      closing('Want to see GildOps on your business?', 'Tell us how you run and we’ll show you the parts that fit, and what they cost.'),
    ],
  },
  demo: {
    name: 'Talk to us',
    seoTitle: 'Talk to us · GildOps',
    seoDescription: 'Call GildOps, or leave your details and we’ll call you to work out what to set up and what it costs.',
    sections: [
      hero({ heading: 'Talk to us', body: 'Leave your details and we’ll call you. We’ll work out with you what to set up and what it costs. Asking does not create an account or a business in GildOps.' }),
      live('consultation_form'),
    ],
  },
} satisfies Record<string, BuiltInPage>;

/** What the homepage form's own place says until the form arrives, unless the page says something else. */
export const FORM_GAP = { title: 'The piece only you know.', body: 'What you use, and where it breaks.' };

export type ServedPath = keyof typeof BUILT_IN_PAGES;
export const SERVED_PATHS = Object.keys(BUILT_IN_PAGES) as ServedPath[];

export function isServedPath(slug: string): slug is ServedPath {
  return Object.hasOwn(BUILT_IN_PAGES, slug);
}

/** Stable ids for a page nobody has saved: the built-in page is drawn, never stored. */
const builtInId = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
const identified = (sections: BuiltInSection[], from: number, id: (index: number) => string) =>
  sections.map((section, index) => ({ ...section, id: id(from + index) }) as WebsiteSection);

export function builtInPage(slug: ServedPath, id: (index: number) => string = builtInId): WebsitePage {
  const { sections, ...page }: BuiltInPage = BUILT_IN_PAGES[slug];
  return { id: id(0), slug, isHome: false, ...page, sections: identified(sections, 1, id), complete: true };
}

/** What follows the opening of a built-in page. */
export function builtInRest(slug: ServedPath, id: (index: number) => string = builtInId): WebsiteSection[] {
  return builtInPage(slug, id).sections.slice(1);
}

/**
 * What a route adds after a page's own sections. The Dialer's opening could be authored before the
 * rest of its page could, so a page that is not complete is followed by the built-in rest. A
 * complete page is whole, except that a working part its route exists for (the form on /demo) is
 * never lost with the section that placed it.
 */
export function addedSections(page: Pick<WebsitePage, 'slug' | 'sections' | 'complete'>): WebsiteSection[] {
  if (!isServedPath(page.slug)) return [];
  if (!page.complete) return page.slug === 'dialer' ? builtInRest(page.slug) : [];
  const placed = new Set(page.sections.flatMap((section) => (section.kind === 'live' ? [section.part] : [])));
  return builtInRest(page.slug).filter((section) => section.kind === 'live' && !placed.has(section.part));
}

/** Whether a page in a revision is what visitors get at its path once that revision is published. */
export function servedFromWebsite(page: Pick<WebsitePage, 'slug' | 'complete'>): boolean {
  return isServedPath(page.slug) && (page.slug === 'dialer' || page.complete === true);
}

/** The product a page is about, whose catalogue availability decides the page's actions. */
export function pageOffering(slug: string): Offering | undefined {
  return OFFERINGS.find((offering) => offering.page === `/${slug}`);
}
