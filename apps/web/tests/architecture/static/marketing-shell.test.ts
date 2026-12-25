import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import sitemap from '@/app/sitemap';
import robots from '@/app/robots';
import { isPublic } from '@/lib/route/access';
import { ACCOUNT_LINKS, BUILT_IN_FRAME, COMPANY_LINKS, HEADER_LINKS, LEGAL_LINKS, LINK_DESTINATIONS, marketingFrame, MARKETING_PATHS, PRODUCT_LINKS } from '@/lib/marketing/navigation';
import { SiteFrameSchema, THEME_ROLES } from '@/lib/domain/public-site/schema';
import { marketingThemeCss } from '@/features/marketing-site/frame';
import { BUILT_IN_THEME } from '@/features/studio/website/frame-inspector';

const APP = fileURLToPath(new URL('../../../app', import.meta.url));
const read = (relative: string) => readFileSync(fileURLToPath(new URL(`../../../${relative}`, import.meta.url)), 'utf8');

const NAVIGATED = [...PRODUCT_LINKS, ...COMPANY_LINKS, ...HEADER_LINKS, ...LEGAL_LINKS, ...ACCOUNT_LINKS].map((link) => link.href);

describe('the marketing header and footer have no dead links', () => {
  it('points every link at a page that exists', () => {
    for (const href of NAVIGATED) {
      const marketing = existsSync(`${APP}/(gildops-site)${href}/page.tsx`);
      const auth = existsSync(`${APP}/(sign-in)${href}/page.tsx`);
      expect(marketing || auth, `${href} has no page`).toBe(true);
    }
  });

  it('offers Studio only destinations that exist, and every built-in one', () => {
    for (const { href } of LINK_DESTINATIONS) {
      const path = href.split('#')[0]!;
      const page = path === '/' ? '' : path;
      expect(existsSync(`${APP}/(gildops-site)${page}/page.tsx`) || existsSync(`${APP}/(sign-in)${page}/page.tsx`), `${href} has no page`).toBe(true);
    }
    const offered = LINK_DESTINATIONS.map((link) => link.href);
    expect(new Set(offered).size).toBe(offered.length);
    for (const href of [...NAVIGATED, BUILT_IN_FRAME.header.action.href]) expect(offered).toContain(href);
  });

  it('keeps every marketing path public, crawlable and in the sitemap', () => {
    const listed = sitemap().map((entry) => new URL(entry.url).pathname);
    const policy = robots().rules;
    const rules = Array.isArray(policy) ? policy : [policy];
    const allowed = rules.flatMap((rule) => rule.allow ?? []);
    for (const path of MARKETING_PATHS) {
      expect(isPublic(path), `${path} is not public`).toBe(true);
      expect(listed).toContain(path);
      expect(allowed).toContain(path);
    }
  });

  it('carries the header links the brief names', () => {
    expect(HEADER_LINKS.map((link) => link.label)).toEqual(['How it works', 'Integrations', 'Pricing', 'Contact']);
    expect(PRODUCT_LINKS.map((link) => link.label)).toEqual(['All products', 'Dialer', 'Sales', 'Operations', 'Customer Service']);
  });
});

describe('the built-in frame is the default for everything Studio can change', () => {
  it('draws the built-in header and footer until a revision changes them, one part at a time', () => {
    expect(marketingFrame(undefined)).toEqual(BUILT_IN_FRAME);
    expect(marketingFrame(null)).toEqual(BUILT_IN_FRAME);
    const changed = marketingFrame({ header: { action: { label: 'Talk to us', href: '/demo' } } });
    expect(changed.header.action).toEqual({ label: 'Talk to us', href: '/demo' });
    expect(changed.header.links).toBe(BUILT_IN_FRAME.header.links);
    expect(changed.footer).toEqual(BUILT_IN_FRAME.footer);
    // An empty list is a choice, not an absence.
    expect(marketingFrame({ header: { links: [] } }).header.links).toEqual([]);
  });

  it('could itself be stored: every built-in part passes the rules for a changed one', () => {
    expect(SiteFrameSchema.safeParse({ header: { links: BUILT_IN_FRAME.header.links, action: BUILT_IN_FRAME.header.action }, footer: BUILT_IN_FRAME.footer, theme: BUILT_IN_THEME }).success).toBe(true);
  });

  it('shows Studio the colours the stylesheet has', () => {
    const css = read('app/globals.css');
    const start = css.indexOf('[data-marketing-site] {');
    const dark = css.indexOf('@media (prefers-color-scheme: dark)', start);
    const value = (block: string, name: string) => new RegExp(`${name}: (#[0-9a-f]{6});`).exec(block)![1];
    const properties = { page: '--background', text: '--foreground', panel: '--surface', band: '--secondary', quiet: '--muted', detail: '--subtle' };
    for (const role of THEME_ROLES) {
      expect(BUILT_IN_THEME.light[role], role).toBe(value(css.slice(start, dark), properties[role]));
      expect(BUILT_IN_THEME.dark[role], role).toBe(value(css.slice(dark), properties[role]));
    }
    expect(BUILT_IN_THEME.gold).toBe(value(css.slice(start, dark), '--marketing-gold'));
    expect(BUILT_IN_THEME.footer).toBe(value(css.slice(start, dark), '--marketing-dark'));
  });

  it('writes only the colours that were changed, and nothing that is not a colour', () => {
    expect(marketingThemeCss(undefined)).toBe('');
    const css = marketingThemeCss({ dark: { page: '#000011' } });
    expect(css).toBe('@media (prefers-color-scheme:dark){[data-marketing-site][data-marketing-site]{--background:#000011;}}');
    expect(marketingThemeCss({ gold: '#4477aa' })).toContain('--marketing-gold:#4477aa;');
    expect(marketingThemeCss({ footer: '#ffffff' })).toContain('color:#000000');
    expect(marketingThemeCss({ gold: 'red;}</style><script>' as string, light: { page: 'url(x)' } })).toBe('');
  });
});

describe('every marketing page shares one frame', () => {
  it('renders header and footer from the group layout alone, with one primary action and no fixed phone bar', () => {
    const layout = read('app/(gildops-site)/layout.tsx');
    const shell = read('components/marketing/marketing-shell.tsx');
    expect(layout).toContain('MarketingShell');
    expect(shell).toContain('MarketingHeader');
    expect(shell).toContain('MarketingFooter');
    // The header carries the consultation action on every width; a second, fixed copy along the
    // bottom of a phone repeated it and covered the page.
    expect(shell).not.toMatch(/MobileDemoCta|fixed inset-x-0 bottom-0/);
    expect(existsSync(fileURLToPath(new URL('../../../components/marketing/mobile-demo-cta.tsx', import.meta.url)))).toBe(false);
  });

  it('scopes the GildOps palette to the marketing frame, never to a tenant renderer', () => {
    const shell = read('components/marketing/marketing-shell.tsx');
    const css = read('app/globals.css');
    expect(shell).toContain('data-marketing-site');
    expect(css).toContain('[data-marketing-site] {');
    for (const file of ['features/public-site/section-renderers.tsx', 'features/public-site/site-view.tsx', 'app/(customer-pages)/layout.tsx']) {
      const path = fileURLToPath(new URL(`../../../${file}`, import.meta.url));
      if (existsSync(path)) expect(readFileSync(path, 'utf8'), file).not.toContain('data-marketing-site');
    }
  });

  it('gives every marketing page its own metadata', () => {
    for (const path of MARKETING_PATHS) {
      if (path === '/') continue;
      const page = read(`app/(gildops-site)${path}/page.tsx`);
      expect(page, `${path} lacks metadata`).toMatch(/export const metadata|generateMetadata/);
    }
  });

  it('never puts GOLD marketing chrome on a tenant customer page', () => {
    for (const file of ['app/(customer-pages)/layout.tsx']) {
      expect(read(file)).not.toMatch(/MarketingShell|MarketingHeader|MarketingFooter/);
    }
  });

  it('draws footer contact details only from the configured profile', () => {
    const footer = read('components/marketing/marketing-footer.tsx');
    expect(footer).toContain('contactEmail ?');
    expect(footer).toContain('contactPhone ?');
    expect(footer).not.toMatch(/mailto:[a-z0-9._-]+@/i);
  });
});

describe('the contact page is not the demo page', () => {
  it('enters GOLD through the shared intake, as a contact', () => {
    expect(read('features/marketing-site/contact-actions.ts')).toMatch(/kind: 'contact'/);
    expect(read('features/marketing-site/demo-actions.ts')).toMatch(/kind: 'demo'/);
  });
});
