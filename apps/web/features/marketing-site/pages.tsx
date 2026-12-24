import { Fragment, type ReactNode } from 'react';
import type { SectionKind, WebsiteSection } from '@/lib/domain/public-site/schema';
import { opensPage } from '@/lib/domain/public-site/visual-document';
import { MarketingSection } from '@/components/marketing/marketing-page';
import { CompositionSection } from '@/features/public-site/composition-section';
import type { FormSectionContext } from '@/features/public-site/form-section';
import { SectionView, type SectionDecorator } from '@/features/public-site/section-renderers';
import { DialerActions, DialerRest } from './dialer-page';

/**
 * GildOps' own pages beyond the homepage that are drawn from its published website: the path, the
 * page's own actions (from its catalogue, never authored) and the code-owned part of the page after
 * its authored sections. `published_gold_page` serves exactly these paths; any other page of
 * GildOps' site is not served at the root.
 */
export const SERVED_PAGES = {
  dialer: { actions: <DialerActions />, rest: <DialerRest /> },
} satisfies Record<string, { actions: ReactNode; rest: ReactNode }>;

export type ServedPath = keyof typeof SERVED_PAGES;

export function servedPage(slug: string) {
  return Object.hasOwn(SERVED_PAGES, slug) ? SERVED_PAGES[slug as ServedPath] : null;
}

/** A composition as a section of a marketing page: the page's opening when it holds its main heading. */
export function CompositionBlock({ section, context }: { section: Extract<WebsiteSection, { kind: 'composition' }>; context: FormSectionContext }) {
  return (
    <MarketingSection kind={opensPage(section.document) ? 'hero' : 'composition'}>
      <CompositionSection section={section} context={context} />
    </MarketingSection>
  );
}

/** A marketing page's authored sections, in order, each in the page rhythm. */
export function MarketingPageSections({ sections, context, decorate }: { sections: WebsiteSection[]; context: FormSectionContext; decorate?: SectionDecorator }) {
  const seen = new Set<SectionKind>();
  return sections.map((section) => {
    const anchored = !seen.has(section.kind);
    seen.add(section.kind);
    const rendered = section.kind === 'composition'
      ? <CompositionBlock section={section} context={context} />
      : (
        <MarketingSection kind={section.kind}>
          <SectionView section={section} context={context} anchored={anchored} />
        </MarketingSection>
      );
    return <Fragment key={section.id}>{decorate ? decorate(section, rendered) : rendered}</Fragment>;
  });
}

/**
 * A page of GildOps' website other than the homepage, as its route and Studio both draw it: the
 * authored sections, with the page's own actions where a composition asks for them, then the
 * code-owned rest of a served page. `opening` stands in for the sections while none are published.
 */
export function GildOpsPage({ slug, sections, context, decorate, opening }: {
  slug: string;
  /** The page's published (or previewed) sections; null while the website has no such page. */
  sections: WebsiteSection[] | null;
  context: FormSectionContext;
  decorate?: SectionDecorator;
  opening?: ReactNode;
}) {
  const served = servedPage(slug);
  return (
    <div data-marketing-page>
      {sections ? <MarketingPageSections sections={sections} context={{ ...context, pageActions: served?.actions }} decorate={decorate} /> : opening}
      {served?.rest}
    </div>
  );
}
