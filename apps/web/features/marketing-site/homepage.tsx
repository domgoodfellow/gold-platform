import { ArrowRight } from 'lucide-react';
import type { PagePresentation, WebsiteSection } from '@/lib/domain/public-site/schema';
import { ButtonLink } from '@/components/controls/button';
import { ClosingComposition } from './closing';
import { MarketingSection } from '@/components/marketing/marketing-page';
import { SectionFlow, SectionPlace, SectionView, type SectionDecorator } from '@/features/public-site/section-renderers';
import type { FormSectionContext } from '@/features/public-site/form-section';
import { FragmentGroup, type FragmentCell } from '@/features/visual-composition/fragment-group';
import { HERO } from './compositions';
import { homepageBlocks, type HomepageBlock } from './homepage-model';
import { CompositionBlock } from './pages';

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
  return (
    <div data-marketing-home data-marketing-page>
      <SectionFlow presentation={presentation} context={context}>
        {homepageBlocks(sections).map((block) => {
          const rendered = renderBlock(block, context);
          return (
            <SectionPlace key={block.section.id} section={block.section} presentation={presentation} context={context}>
              {decorate ? decorate(block.section, rendered) : rendered}
            </SectionPlace>
          );
        })}
      </SectionFlow>
    </div>
  );
}

function renderBlock(block: HomepageBlock, context: FormSectionContext) {
  switch (block.kind) {
    case 'hero': return <Hero block={block} />;
    case 'products': return <ProductGroup block={block} context={context} />;
    case 'process': return <Plain section={block.section} context={context} />;
    case 'trust': return <Plain section={block.section} context={context} />;
    case 'composition':
      return <CompositionBlock section={block.section} context={context} />;
    case 'closing': {
      const { section } = block;
      return (
        <ClosingComposition
          id={`closing-${section.id}`}
          heading={section.heading}
          body={section.body}
          primary={section.primaryCta}
          secondary={section.secondaryCta}
        />
      );
    }
    default:
      return (
        <MarketingSection kind={block.section.kind}>
          <SectionView section={block.section} context={context} anchored={block.anchored} />
        </MarketingSection>
      );
  }
}

function Hero({ block: { section, groups } }: { block: Block<'hero'> }) {
  const cells: FragmentCell[] = [
    {
      fragment: 'copy',
      className: 'ms-hero-copy',
      content: (
        <>
          <h1>{section.heading}</h1>
          <p>{section.body}</p>
          <div className="ms-hero-actions">
            <ButtonLink href={section.primaryCta.href} tone="primary">{section.primaryCta.label}</ButtonLink>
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
