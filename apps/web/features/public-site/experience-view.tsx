import type { ReactNode } from 'react';
import type { PublicWebsiteSnapshot, SiteExperience, WebsitePage } from '@/lib/domain/public-site/schema';
import { MarketingFrame } from '@/features/marketing-site/frame';
import { MarketingHomepage } from '@/features/marketing-site/homepage';
import { GildOpsPage } from '@/features/marketing-site/pages';
import type { FormSectionContext } from './form-section';
import { pageMoves, type SectionDecorator } from './section-renderers';
import { CompositionMotion, MotionWindow } from '@/features/visual-composition/motion-controller';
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
 *   every other page through `GildOpsPage`, as its route draws it, with whatever the route adds.
 *
 * `standalone` is the experience owning a browser window (the revision preview route); inside a
 * preview frame it is false.
 */
export function ExperienceView({ experience, site, page, context, logoSrc = null, linkBase = '', banner, decorate, standalone = false, surface, scrolls }: {
  experience: SiteExperience;
  site: ExperienceSite;
  page: WebsitePage;
  context: FormSectionContext;
  logoSrc?: string | null;
  linkBase?: string;
  banner?: ReactNode;
  decorate?: SectionDecorator;
  standalone?: boolean;
  surface?: boolean;
  /** The window whose scroll the page follows, where it is not the one it is rendered from (Studio playing a draft in a frame). */
  scrolls?: (Window & typeof globalThis) | null;
}) {
  // A page that owns its window follows the scroll there; inside a preview frame it keeps whatever
  // the caller asked for, which is standing still.
  const playing: FormSectionContext = { ...context, ...(standalone ? { composition: context.composition ?? 'scroll' } : {}) };
  const drawn = draw();
  return scrolls ? <MotionWindow.Provider value={scrolls}>{drawn}</MotionWindow.Provider> : drawn;

  function draw() {
    if (experience === 'gildops_marketing') {
      playing.look = site.frame?.look;
      return (
        <>
          {banner}
          <MarketingFrame brand={site.brand} profile={site.profile} logoUrl={logoSrc} frame={site.frame} standalone={standalone} surface={surface}>
            {page.isHome ? (
              <MarketingHomepage sections={page.sections} presentation={page.presentation} context={playing} decorate={decorate} />
            ) : (
              <GildOpsPage page={page} context={{ ...playing, linkBase: linkBase || undefined }} decorate={decorate} />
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
}
