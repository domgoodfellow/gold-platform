import type { ReactNode } from 'react';
import type { PublicWebsiteSnapshot, SiteExperience, WebsitePage } from '@/lib/domain/public-site/schema';
import { MarketingFrame } from '@/features/marketing-site/frame';
import { MarketingHomepage } from '@/features/marketing-site/homepage';
import { GildOpsPage } from '@/features/marketing-site/pages';
import type { FormSectionContext } from './form-section';
import { pageMoves, type SectionDecorator } from './section-renderers';
import { CompositionMotion } from '@/features/visual-composition/motion-controller';
import { SiteView } from './site-view';

export type ExperienceSite = Pick<PublicWebsiteSnapshot, 'pages' | 'navigation' | 'profile' | 'brand' | 'frame'>;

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
  // A page that owns its window follows the scroll there; inside a preview frame it keeps whatever
  // the caller asked for, which is standing still.
  const playing: FormSectionContext = standalone ? { ...context, composition: context.composition ?? 'scroll' } : context;
  if (experience === 'gildops_marketing') {
    return (
      <>
        {banner}
        <MarketingFrame brand={site.brand} profile={site.profile} logoUrl={logoSrc} frame={site.frame} standalone={standalone}>
          {page.isHome ? (
            <MarketingHomepage sections={page.sections} presentation={page.presentation} context={playing} decorate={decorate} />
          ) : (
            <GildOpsPage slug={page.slug} sections={page.sections} presentation={page.presentation} context={{ ...playing, linkBase: linkBase || undefined }} decorate={decorate} />
          )}
        </MarketingFrame>
      </>
    );
  }
  return (
    <>
      <SiteView site={site} page={page} context={playing} logoSrc={logoSrc} linkBase={linkBase} banner={banner} decorate={decorate} />
      {standalone && pageMoves(page) ? <CompositionMotion /> : null}
    </>
  );
}
