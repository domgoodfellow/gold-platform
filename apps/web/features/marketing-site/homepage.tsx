import { Fragment } from 'react';
import { FORM_GAP } from '@/lib/marketing/pages';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import type { PagePresentation, WebsiteSection } from '@/lib/domain/public-site/schema';
import { ButtonLink } from '@/components/controls/button';
import { ClosingSection } from './closing';
import { MarketingSection } from '@/components/marketing/marketing-page';
import { SectionFlow, SectionPlace, SectionView, type SectionDecorator } from '@/features/public-site/section-renderers';
import type { FormSectionContext } from '@/features/public-site/form-section';
import { FragmentGroup, type FragmentCell } from '@/features/visual-composition/fragment-group';
import { HERO } from './compositions';
import { homepageBlocks, type HomepageBlock } from './homepage-model';
import { CompositionBlock, MarketingSectionView } from './pages';

type Block<K extends HomepageBlock['kind']> = Extract<HomepageBlock, { kind: K }>;

/**
 * GildOps' homepage: its published sections, in published order. The opening and the closing are
 * compositions; the product groups, the process and the trust statements are plain sections drawn by
 * the shared renderer, so gold is left to the compositions that show a repair. Each product group
 * keeps its anchor, which the opening links to. The words, links and order come from the published
 * revision.
 */
export function MarketingHomepage({ sections, presentation, context, decorate }: {
  sections: WebsiteSection[];
  presentation?: PagePresentation;
  context: FormSectionContext;
  /** Authoring chrome around each section's composition (the Studio canvas); never on the live page. */
  decorate?: SectionDecorator;
}) {
  const blocks = homepageBlocks(sections);
  const overview = presentation?.overview;
  // The page is seen whole once its last composition has been read, before whatever closes it.
  const last = blocks.findLastIndex((block) => block.kind === 'composition');
  // A closing followed by a form is one thing: its words beside the form, which is what they ask for.
  const asks = blocks.findIndex((block, index) => block.kind === 'closing' && isForm(blocks[index + 1]));
  return (
    <div data-marketing-home data-marketing-page data-page="" data-stone={presentation?.stone ? JSON.stringify(presentation.stone) : undefined}>
      <SectionFlow presentation={presentation} context={context}>
        {blocks.map((block, index) => {
          if (asks >= 0 && index === asks + 1) return null;
          const rendered = index === asks ? <ClosingWords section={(block as Block<'closing'>).section} /> : renderBlock(block, context);
          const place = (
            <SectionPlace key={block.section.id} section={block.section} presentation={presentation} context={context}>
              {decorate ? decorate(block.section, rendered) : rendered}
            </SectionPlace>
          );
          if (index === asks) {
            const form = blocks[index + 1]!.section;
            const gap = (form.kind === 'live' ? form.gap : undefined) ?? FORM_GAP;
            const mended = context.look === 'mended';
            const drawn = (
              <div className="ms-form-place">
                {mended ? <span className="fg-gap" aria-hidden="true"><b>{gap.title}</b>{gap.body ? <span>{gap.body}</span> : null}</span> : null}
                <div data-slab={form.id} data-slab-arrives={mended ? '' : undefined} className="ms-form">{renderBlock(blocks[index + 1]!, { ...context, bare: true })}</div>
              </div>
            );
            // The last piece of the page comes in like the others, and the page stops for it.
            const arrival = mended ? { 'data-motion-stage': 'slab', 'data-scroll-anchor': 'viewport', 'data-scroll-start': 0.7, 'data-scroll-end': 0.2, 'data-scroll-smoothing': 0.5, ...(context.composition === 'scroll' ? {} : { 'data-motion-still': '' }) } : {};
            return <div key={block.section.id} className="ms-ask" {...arrival}>{place}<SectionPlace section={form} presentation={presentation} context={context}>{decorate ? decorate(form, drawn) : drawn}</SectionPlace></div>;
          }
          return overview && index === last ? <Fragment key={block.section.id}>{place}<Overview {...overview} /></Fragment> : place;
        })}
      </SectionFlow>
    </div>
  );
}

const isForm = (block: HomepageBlock | undefined) => block?.section.kind === 'live' && block.section.part.endsWith('_form');

/** A closing whose form is right beside it: no button to go and find one. */
function ClosingWords({ section }: { section: Block<'closing'>['section'] }) {
  return (
    <section className="ms-ask-words" aria-labelledby={`${section.id}-heading`}>
      <h2 id={`${section.id}-heading`}>{section.heading}</h2>
      <p>{section.body}</p>
      {section.secondaryCta ? <Link href={section.secondaryCta.href} className="vd-secondary">{section.secondaryCta.label}</Link> : null}
    </section>
  );
}

/**
 * The page from further away (`presentation.overview`). In the mended look, on a wide window, the
 * surface draws back over it while the visitor scrolls (`MendedSurface`); everywhere else it is two
 * lines of words between two sections.
 */
function Overview({ heading, body }: NonNullable<PagePresentation['overview']>) {
  return (
    <section className="ms-overview" data-overview>
      <div className="ms-overview-words"><h2>{heading}</h2>{body ? <p>{body}</p> : null}</div>
    </section>
  );
}

function renderBlock(block: HomepageBlock, context: FormSectionContext) {
  switch (block.kind) {
    case 'hero': return <Hero block={block} plain={context.look === 'plain'} />;
    case 'products': return <ProductGroup block={block} context={context} />;
    case 'process': return <Plain section={block.section} context={context} />;
    case 'trust': return <Plain section={block.section} context={context} />;
    case 'composition':
      return <CompositionBlock section={block.section} context={context} />;
    case 'closing': return <ClosingSection section={block.section} context={{ look: context.look }} />;
    default: return <MarketingSectionView section={block.section} context={context} anchored={block.anchored} />;
  }
}

function Hero({ block: { section, groups }, plain }: { block: Block<'hero'>; plain: boolean }) {
  const cells: FragmentCell[] = [
    {
      fragment: 'copy',
      className: 'ms-hero-copy',
      content: (
        <>
          <h1>{section.heading}</h1>
          <p>{section.body}</p>
          <div className="ms-hero-actions">
            {section.primaryCta ? <ButtonLink href={section.primaryCta.href} tone="primary">{section.primaryCta.label}</ButtonLink> : null}
            {section.secondaryCta ? <a href={section.secondaryCta.href} className="ms-hero-secondary">{section.secondaryCta.label}</a> : null}
          </div>
        </>
      ),
    },
    ...groups.map((group, index): FragmentCell => ({
      fragment: (['first', 'second', 'third'] as const)[index]!,
      href: `#${group.key}`,
      className: 'ms-hero-group',
      content: (
        <>
          <span className="ms-hero-group-heading">{group.heading} <ArrowRight aria-hidden size={16} /></span>
          <span className="ms-hero-group-products">{group.products.join(' · ')}</span>
        </>
      ),
    })),
  ];
  return (
    <MarketingSection kind="hero">
      <FragmentGroup
        id={`hero-${section.id}`}
        composition={HERO}
        plain={plain}
        cells={cells}
        materials={{ copy: 'ground', first: 'porcelain', second: 'cobalt', third: 'mist', accent: 'mist', base: 'porcelain' }}
      />
    </MarketingSection>
  );
}

/** A product group as an ordinary section, under the anchor the opening points to. */
function ProductGroup({ block: { section, group }, context }: { block: Block<'products'>; context: FormSectionContext }) {
  return (
    <MarketingSection kind="capabilities">
      <div id={group.key} className="ms-anchor">
        <SectionView section={section} context={context} anchored={false} />
      </div>
    </MarketingSection>
  );
}

function Plain({ section, context }: { section: WebsiteSection; context: FormSectionContext }) {
  return (
    <MarketingSection kind={section.kind}>
      <SectionView section={section} context={context} anchored />
    </MarketingSection>
  );
}
