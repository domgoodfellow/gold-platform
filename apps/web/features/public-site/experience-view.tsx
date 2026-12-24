import type { ReactNode } from 'react';
import type { PublicWebsiteSnapshot, SiteExperience, WebsitePage } from '@/lib/domain/public-site/schema';
import { MarketingFrame } from '@/features/marketing-site/frame';
import { MarketingHomepage } from '@/features/marketing-site/homepage';
import { GildOpsPage } from '@/features/marketing-site/pages';
import type { FormSectionContext } from './form-section';
import type { SectionDecorator } from './section-renderers';
import { SiteView } from './site-view';

export type ExperienceSite = Pick<PublicWebsiteSnapshot, 'pages' | 'navigation' | 'profile' | 'brand'>;

/**
 * One page of a website revision as its experience draws it — the one choice of renderer for every
 * private surface: the revision preview, the Studio thumbnail, the Studio canvas and template
 * previews. The live hostname and GildOps' root use the same components (`SiteView`; the marketing
 * layout's `MarketingFrame` with `MarketingHomepage`), so the same revision, experience, brand and
 * width render the same content everywhere, apart from authoring chrome added through `decorate`.
 *
 * - `organization_website`: the business's own frame (`SiteView`).
 * - `gildops_marketing`: GildOps' marketing frame; the homepage through its code-owned compositions,
 *   every other page through `GildOpsPage`, as its route draws it: the pages GildOps serves from its
 *   website (`/dialer`) with their code-owned rest, any other page with its sections alone.
 *
 * `standalone` is the experience owning a browser window (the revision preview route); inside a
 * preview frame it is false.
 */
export function ExperienceView({ experience, site, page, context, logoSrc = null, linkBase = '', banner, decorate, standalone = false }: {
  experience: SiteExperience;
  site: ExperienceSite;
  page: WebsitePage;
  context: FormSectionContext;
  logoSrc?: string | null;
  linkBase?: string;
  banner?: ReactNode;
  decorate?: SectionDecorator;
  standalone?: boolean;
}) {
  if (experience === 'gildops_marketing') {
    // A marketing frame that owns its window runs the motion controller, so compositions follow
    // the scroll there; inside a preview frame they keep whatever the caller asked for.
    const playing: FormSectionContext = standalone ? { ...context, composition: context.composition ?? 'scroll' } : context;
    return (
      <>
        {banner}
        <MarketingFrame brand={site.brand} profile={site.profile} logoUrl={logoSrc} standalone={standalone}>
          {page.isHome ? (
            <MarketingHomepage sections={page.sections} context={playing} decorate={decorate} />
          ) : (
            <GildOpsPage slug={page.slug} sections={page.sections} context={{ ...playing, linkBase: linkBase || undefined }} decorate={decorate} />
          )}
        </MarketingFrame>
      </>
    );
  }
  return <SiteView site={site} page={page} context={context} logoSrc={logoSrc} linkBase={linkBase} banner={banner} decorate={decorate} />;
}
