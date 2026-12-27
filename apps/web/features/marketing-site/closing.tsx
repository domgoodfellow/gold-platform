import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { ButtonLink } from '@/components/controls/button';
import { consultationHref, pricingHref, purchasable, type Offering } from '@/lib/marketing/content';
import type { SectionOf } from '@/lib/domain/public-site/schema';
import type { FormSectionContext } from '@/features/public-site/form-section';
import { FragmentGroup } from '@/features/visual-composition/fragment-group';
import { CLOSING } from './compositions';
import { MarketingSection } from '@/components/marketing/marketing-page';

interface ClosingLink {
  href: string;
  label: string;
}

/**
 * The closing band's composition: one dominant dark region holding the call to action, entered by
 * a seam that splits off two quieter pieces at its edge. The homepage draws its published closing
 * section through this, and so does every other marketing page.
 */
export function ClosingComposition({ id, heading, body, primary, secondary, plain, stone }: {
  id: string;
  heading: string;
  body: string;
  primary?: ClosingLink;
  secondary?: ClosingLink;
  plain?: boolean;
  /** Set into the page's own stone, as one piece with nothing beside it that says nothing. */
  stone?: boolean;
}) {
  const words = (
    <>
      <h2 id={`${id}-heading`}>{heading}</h2>
      <p>{body}</p>
      {primary ? (
        <ButtonLink href={primary.href} className="ms-closing-action">
          {primary.label} <ArrowRight aria-hidden size={16} />
        </ButtonLink>
      ) : null}
      {secondary ? (
        <p className="ms-closing-secondary">
          <Link href={secondary.href}>{secondary.label}</Link>
        </p>
      ) : null}
    </>
  );
  if (stone) return <MarketingSection kind="cta"><section aria-labelledby={`${id}-heading`} data-slab={id} className="ms-closing ms-closing-stone">{words}</section></MarketingSection>;
  return (
    <MarketingSection kind="cta">
      <section aria-labelledby={`${id}-heading`}>
        <FragmentGroup
          id={id}
          composition={CLOSING}
          plain={plain}
          materials={{ main: 'charcoal', upper: 'graphite', lower: 'cobalt' }}
          cells={[{
            fragment: 'main',
            className: 'ms-closing',
            content: words,
          }]}
        />
      </section>
    </MarketingSection>
  );
}

/**
 * A closing action as every marketing page ends with it. On a product's page a section may lead
 * with the product's own actions: the plans that include it, with asking about it the quieter
 * link, or asking alone while it cannot be had (`purchasable`).
 */
export function ClosingSection({ section, offering, context }: { section: SectionOf<'cta'>; offering?: Pick<Offering, 'id' | 'inSentence' | 'availability'>; context?: Pick<FormSectionContext, 'linkBase' | 'look'> }) {
  const own = section.pageActions ? offering : undefined;
  const link = (authored: ClosingLink | undefined) => (authored && context?.linkBase !== undefined && authored.href.startsWith('/') ? { ...authored, href: `${context.linkBase}${authored.href}` } : authored);
  const ask = own ? { href: consultationHref(own), label: `Ask about ${own.inSentence}` } : undefined;
  const primary = own && ask ? (purchasable(own) ? { href: pricingHref(own), label: 'Get started' } : ask) : link(section.primaryCta);
  return (
    <ClosingComposition
      id={`closing-${section.id}`}
      heading={section.heading}
      body={section.body}
      primary={primary}
      plain={context?.look === 'plain'}
      stone={context?.look === 'mended'}
      secondary={link(section.secondaryCta) ?? (primary === ask ? undefined : ask)}
    />
  );
}
