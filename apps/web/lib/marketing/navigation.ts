import type { SiteFrame } from '@/lib/domain/public-site/schema';
import { OFFERINGS, offeringHref } from './content';

/**
 * Every link the marketing header and footer draw, in one list. `marketing-shell.test.ts` proves
 * each one resolves to a page in `app/(gildops-site)`, is publicly reachable, and is in the sitemap
 * and crawl policy — so a link added here cannot be dead, uncrawlable, or behind sign-in.
 */
export const COMPANY_LINKS = [
  { href: '/how-it-works', label: 'How it works' },
  { href: '/integrations', label: 'Integrations' },
  { href: '/pricing', label: 'Pricing' },
  { href: '/contact', label: 'Contact' },
] as const;

/** The header's plain links, after the Products menu. */
export const HEADER_LINKS = COMPANY_LINKS;

export const LEGAL_LINKS = [
  { href: '/privacy', label: 'Privacy' },
  { href: '/terms', label: 'Terms' },
] as const;

export const ACCOUNT_LINKS = [
  { href: '/login', label: 'Log in' },
  { href: '/pricing', label: 'Get started' },
  { href: '/demo', label: 'Talk to us' },
] as const;

/** The overview of everything GildOps offers; the Products menu and the footer both lead to it. */
export const PRODUCTS_OVERVIEW = { href: '/products', label: 'All products' } as const;

/** Products with a page of their own. Everything else is an entry on `/products`. */
export const PRODUCT_PAGES = OFFERINGS.filter((offering) => offering.page).map((offering) => ({
  href: offering.page!,
  label: offering.name,
}));

/** The footer's Products column: the overview, then every product page. */
export const PRODUCT_LINKS = [PRODUCTS_OVERVIEW, ...PRODUCT_PAGES];

/** Every crawlable marketing path, in sitemap order. */
export const MARKETING_PATHS = [
  '/',
  PRODUCTS_OVERVIEW.href,
  ...PRODUCT_PAGES.map((page) => page.href),
  '/how-it-works',
  '/integrations',
  '/pricing',
  '/contact',
  '/demo',
  '/privacy',
  '/terms',
] as const;

export interface FrameLink { href: string; label: string }

/**
 * The built-in header and footer: what GildOps' website draws for every part its published
 * revision has not changed, and what a page that cannot read one (sign-in during an outage) draws.
 */
export const BUILT_IN_FRAME: { header: { products: boolean; links: readonly FrameLink[]; action: FrameLink }; footer: { columns: readonly { heading: string; links: readonly FrameLink[] }[] } } = {
  header: { products: true, links: HEADER_LINKS, action: { href: '/pricing', label: 'Get started' } },
  footer: {
    columns: [
      { heading: 'Products', links: PRODUCT_LINKS },
      { heading: 'Company', links: COMPANY_LINKS },
      { heading: 'Account', links: ACCOUNT_LINKS },
      { heading: 'Legal', links: LEGAL_LINKS },
    ],
  },
};
export type MarketingFrameContent = typeof BUILT_IN_FRAME;

/** The header and footer to draw: what the revision changed, over the built-in ones. */
export function marketingFrame(frame: SiteFrame | null | undefined): MarketingFrameContent {
  return {
    header: { ...BUILT_IN_FRAME.header, ...frame?.header },
    footer: { ...BUILT_IN_FRAME.footer, ...frame?.footer },
  };
}

/** Everywhere a link in the frame can lead: pages this site serves, so none can be dead. */
export const LINK_DESTINATIONS: readonly FrameLink[] = [
  { href: '/', label: 'Home' },
  ...PRODUCT_LINKS,
  ...OFFERINGS.filter((offering) => !offering.page).map((offering) => ({ href: offeringHref(offering), label: `${offering.name} (on All products)` })),
  ...COMPANY_LINKS,
  { href: '/demo', label: 'Request a consultation' },
  { href: '/login', label: 'Log in' },
  ...LEGAL_LINKS,
];
