import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WebsiteSectionSchema, type WebsiteSection } from '@/lib/domain/public-site/schema';
import { MarketingHomepage } from '@/features/marketing-site/homepage';
import { ProductLanding } from '@/features/marketing-site/product-landing';
import { StartActions } from '@/features/marketing-site/start-actions';
import { CtaBand } from '@/features/marketing-site/closing';
import ProductsPage from '@/app/(gildops-site)/products/page';
import { DialerOpening } from '@/features/marketing-site/dialer-page';
import { GildOpsPage } from '@/features/marketing-site/pages';
import { startingDocument } from '@/lib/domain/public-site/visual-documents';
import { connectableConnectors, type PublishedConnector } from '@/lib/domain/integrations/published';
import { INQUIRY_TOPICS, inquiryTopic } from '@/lib/marketing/inquiry';
import { OFFERINGS, PRODUCTS, consultationHref, offeringHref, pricingHref, purchasable } from '@/lib/marketing/content';

/**
 * Public marketing describes capabilities and outcomes; internal implementation and testing status
 * stay internal (owner decision, 2026-12-23, `docs/public-web.md`). Each product's commercial
 * availability is still recorded (`marketing-availability.test.ts` checks it against the catalogue)
 * and still decides its actions: a product that cannot be had yet is only asked about. What changes
 * is presentation: no page draws a readiness label or explains readiness in its copy.
 */

const MIGRATIONS = fileURLToPath(new URL('../../../../../supabase/migrations', import.meta.url));
const MARKETING = fileURLToPath(new URL('../../../app/(gildops-site)', import.meta.url));

/** GildOps' homepage as the latest seed publishes it; see marketing-homepage.test.ts. */
const seedFile = readdirSync(MIGRATIONS)
  .filter((file) => file.endsWith('.sql'))
  .sort()
  .filter((file) => readFileSync(`${MIGRATIONS}/${file}`, 'utf8').includes('function app.default_gold_homepage_sections()'))
  .at(-1)!;
const seeded = JSON.parse(/select \$json\$([\s\S]*?)\$json\$::jsonb/.exec(readFileSync(`${MIGRATIONS}/${seedFile}`, 'utf8'))![1]!) as Record<string, unknown>[];
const homeSections: WebsiteSection[] = seeded.map((section, index) => WebsiteSectionSchema.parse({ ...section, id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}` }));

const html = (element: ReactElement) => renderToStaticMarkup(element);
const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, '\'').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

/** Product readiness, as a label or as prose. Scheduling words ("a free time", "times already taken") are not readiness. */
const READINESS = [
  /\bavailable\b/i,
  /\bunavailable\b/i,
  /\bavailability\b/i,
  /\bin testing\b/i,
  /\bstill being tested\b/i,
  /\bnot yet\b/i,
  /\bcoming soon\b/i,
  /\bbeta\b/i,
  /\bexperimental\b/i,
  /\bunder development\b/i,
  /\bpartially implemented\b/i,
  /\bwhen it can be (set up|ready)\b/i,
  /\bwhat is ready\b/i,
  /\bon the way\b/i,
];

function expectNoReadiness(markup: string, where: string) {
  const visible = text(markup);
  for (const pattern of READINESS) expect(visible, `${where}: ${pattern}`).not.toMatch(pattern);
}

const PAGES: [string, string][] = [
  ['/', html(createElement(MarketingHomepage, { sections: homeSections, context: { mode: 'live', forms: {} } }))],
  ['/products', html(createElement(ProductsPage))],
  // The Dialer as served before GildOps publishes its own `dialer` page, and with one whose opening
  // is the Studio composition the Dialer starts from.
  ['/dialer', html(createElement(GildOpsPage, { slug: 'dialer', sections: null, context: { mode: 'live', forms: {} }, opening: createElement(DialerOpening) }))],
  ['/dialer (authored opening)', html(createElement(GildOpsPage, {
    slug: 'dialer',
    sections: [{ id: '00000000-0000-4000-8000-000000000001', kind: 'composition', document: startingDocument('repair'), source: null, overrides: [] }],
    context: { mode: 'live', forms: {} },
  }))],
  ...PRODUCTS.map((product): [string, string] => [product.href, html(createElement(ProductLanding, { product }))]),
];

describe('public marketing shows no product readiness', () => {
  it.each(PAGES)('%s draws no readiness label or readiness prose', (where, markup) => {
    expectNoReadiness(markup, where);
  });

  it('keeps no readiness label component or readiness wording in the marketing source', () => {
    const sources = [
      '../../../lib/marketing/content.ts',
      '../../../lib/marketing/inquiry.ts',
      '../../../features/marketing-site/homepage.tsx',
      '../../../features/marketing-site/product-landing.tsx',
      '../../../app/(gildops-site)/products/page.tsx',
      '../../../app/(gildops-site)/dialer/page.tsx',
      '../../../features/marketing-site/dialer-page.tsx',
      '../../../app/(gildops-site)/integrations/page.tsx',
    ].map((relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8'));
    for (const source of sources) {
      expect(source).not.toMatch(/AvailabilityLabel|ms-availability|STATUS_WORD/);
      expect(source).not.toMatch(/'(Not yet available|In testing|Coming soon|Beta)'/);
    }
  });

  it('draws the published homepage text for every product, matched to the inventory by destination', () => {
    const [, markup] = PAGES[0]!;
    for (const section of homeSections) {
      if (section.kind !== 'capabilities') continue;
      for (const item of section.items) {
        expect(OFFERINGS.some((offering) => offeringHref(offering) === item.href), item.href).toBe(true);
        const link = new RegExp(`<a[^>]*href="${item.href!.replace(/[#/]/g, '\\$&')}"[^>]*>([\\s\\S]*?)</a>`).exec(markup)?.[1] ?? '';
        expect(text(link).trim()).toBe(`${item.title} ${item.body}`);
      }
    }
  });
});

describe('commercial availability still governs every action', () => {
  it('records an availability for every product, and only one not yet available is held back from the plans', () => {
    for (const offering of OFFERINGS) {
      expect(['available', 'testing', 'not_yet'], offering.id).toContain(offering.availability);
      expect(purchasable(offering), offering.id).toBe(offering.availability !== 'not_yet');
    }
  });

  it('gives a product that cannot be had yet no Get started or plan link, only a consultation', () => {
    for (const offering of OFFERINGS) {
      for (const markup of [
        html(createElement(StartActions, { offering })),
        html(createElement(CtaBand, { heading: 'Heading', body: 'Body', product: offering })),
      ]) {
        expect(markup, offering.id).toContain(`href="${consultationHref(offering)}"`);
        expect(markup.includes(`href="${pricingHref(offering)}"`), offering.id).toBe(purchasable(offering));
        expect(markup.includes('Get started'), offering.id).toBe(purchasable(offering));
      }
    }
  });

  it('lists every product on /products with its consultation link, and a plan link only when it can be had', () => {
    const [, markup] = PAGES[1]!;
    for (const offering of OFFERINGS) {
      const article = new RegExp(`<article[^>]*id="${offering.id}"[^>]*>([\\s\\S]*?)</article>`).exec(markup)?.[1] ?? '';
      expect(article, offering.id).toContain(offering.summary.replace(/'/g, '&#x27;'));
      expect(article, offering.id).toContain(`href="/demo?product=${offering.id}"`);
      expect(article.includes(`href="/pricing?product=${offering.id}"`), offering.id).toBe(purchasable(offering));
    }
  });

  it.each([2, 3])('keeps the Dialer page on a consultation while the Dialer cannot be had (%s)', (index) => {
    const [, markup] = PAGES[index]!;
    const dialer = OFFERINGS.find((offering) => offering.id === 'dialer')!;
    expect(markup).toContain('href="/demo?product=dialer"');
    expect(markup.includes('href="/pricing?product=dialer"')).toBe(purchasable(dialer));
  });

  it('gives an authored Dialer opening the Dialer’s own actions, with the authored ones as plain links after them', () => {
    const [, markup] = PAGES[3]!;
    const actions = /<div class="vd-actions">([\s\S]*?)<\/div>/.exec(markup)?.[1] ?? '';
    expect(actions.indexOf('href="/demo?product=dialer"')).toBeGreaterThanOrEqual(0);
    expect(actions.indexOf('href="/demo?product=dialer"')).toBeLessThan(actions.indexOf('href="#compare"'));
    expect(actions).toContain('href="#compare" class="vd-secondary"');
    expect(markup.match(/<h1/g)).toHaveLength(1);
  });

  it('lets a visitor ask about every product, whatever its availability', () => {
    for (const offering of OFFERINGS) {
      expect(INQUIRY_TOPICS.some((topic) => topic.offering === offering), offering.id).toBe(true);
      expect(inquiryTopic(new URL(consultationHref(offering), 'https://x.test').searchParams.get('product'))?.offering).toBe(offering);
    }
  });

  it('points every product at a page that exists, or at its entry on /products', () => {
    const [, products] = PAGES[1]!;
    for (const offering of OFFERINGS) {
      const [path, anchor] = offeringHref(offering).split('#');
      expect(readdirSync(MARKETING).includes(path!.slice(1)), offering.id).toBe(true);
      if (anchor) expect(products, offering.id).toContain(`id="${anchor}"`);
    }
  });

  it('keeps scheduling wording, which is not product readiness', () => {
    const booking = OFFERINGS.find((offering) => offering.id === 'booking')!;
    expect(booking.summary).toMatch(/free time/);
    expect(booking.catalogue).toContain('studio.public_booking.availability_display');
    expect(text(PAGES[1]![1])).toContain('times already taken are not offered');
  });
});

describe('the public Integrations page lists only what a business can connect', () => {
  const connector = (key: string, status: PublishedConnector['status']): PublishedConnector => ({
    key, name: key, category: 'Payments', suite: null, status, slug: null, summary: '', description: '', logoUrl: null, apps: [],
  });

  it('leaves planned connectors out and keeps live and beta ones, in catalogue order', () => {
    const listed = connectableConnectors([connector('a', 'live'), connector('b', 'planned'), connector('c', 'beta')]);
    expect(listed.map((entry) => entry.key)).toEqual(['a', 'c']);
  });
});
