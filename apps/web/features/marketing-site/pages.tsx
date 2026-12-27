import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import type { SectionKind, SectionOf, WebsitePage, WebsiteSection } from '@/lib/domain/public-site/schema';
import { opensPage } from '@/lib/domain/public-site/visual-document';
import { DemoForm } from './demo-form';
import { LIVE_PART_LABELS } from '@/lib/domain/public-site/section-registry';
import { FOCUS_RING, cx } from '@/components/class-names';
import { MarketingSection } from '@/components/marketing/marketing-page';
import { CompositionSection } from '@/features/public-site/composition-section';
import type { FormSectionContext } from '@/features/public-site/form-section';
import { SectionFlow, SectionPlace, SectionView, type SectionDecorator } from '@/features/public-site/section-renderers';
import { consultationHref, offeringById, pricingHref, purchasable, type Offering } from '@/lib/marketing/content';
import { addedSections, pageOffering } from '@/lib/marketing/pages';
import { ClosingSection } from './closing';
import { StartActions } from './start-actions';

/** A composition as a section of a marketing page: the page's opening when it holds its main heading. */
export function CompositionBlock({ section, context }: { section: SectionOf<'composition'>; context: FormSectionContext }) {
  return (
    <MarketingSection kind={opensPage(section.document) ? 'hero' : 'composition'}>
      <CompositionSection section={section} context={context} />
    </MarketingSection>
  );
}

/** Where an authored path leads from here: inside a private preview, to the preview's own page. */
const within = (href: string, context: FormSectionContext) => (context.linkBase !== undefined && href.startsWith('/') ? `${context.linkBase}${href}` : href);

/**
 * Products, one row each: read for what each needs and what it works with, which is a comparison
 * down a page rather than a grid to scan across. The words are the section's; the name and the
 * actions are the inventory's, so one that cannot be had yet is only asked about, and a product
 * the inventory no longer has is not drawn.
 */
function Offerings({ section, context }: { section: SectionOf<'offerings'>; context: FormSectionContext }) {
  const entries = section.items.flatMap((item) => { const offering = offeringById(item.product); return offering ? [{ item, offering }] : []; });
  return (
    <section aria-labelledby={`${section.id}-heading`}>
      <div className="flex max-w-2xl flex-col gap-3">
        <h2 id={`${section.id}-heading`} className="text-balance text-2xl font-semibold tracking-tight sm:text-3xl">{section.heading}</h2>
        {section.body ? <p className="text-pretty text-muted">{section.body}</p> : null}
      </div>
      <div data-slab={section.id} className="mt-10 border-b border-border">
        {entries.map(({ item, offering }) => (
          <article
            key={offering.id}
            data-slab-cell
            id={offering.id}
            aria-labelledby={`${offering.id}-name`}
            className="grid scroll-mt-24 gap-6 border-t border-border py-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] lg:gap-16"
          >
            <div className="flex flex-col items-start gap-3">
              <h3 id={`${offering.id}-name`} className="text-xl font-semibold tracking-tight">{offering.name}</h3>
              <p className="text-pretty leading-relaxed text-muted">{item.summary}</p>
              <div className="mt-1 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm font-medium">
                {offering.page ? (
                  <Link href={within(offering.page, context)} className={cx('group inline-flex items-center gap-1.5 rounded', FOCUS_RING)}>
                    More about {offering.inSentence}
                    <ArrowRight aria-hidden size={14} className="transition-transform motion-safe:group-hover:translate-x-0.5" />
                  </Link>
                ) : null}
                {purchasable(offering) ? (
                  <Link href={pricingHref(offering)} className={cx('rounded font-medium underline underline-offset-4', FOCUS_RING)}>
                    Get started
                  </Link>
                ) : null}
                <Link href={consultationHref(offering)} className={cx('rounded text-muted underline underline-offset-4 hover:text-foreground', FOCUS_RING)}>
                  Ask about {offering.inSentence}
                </Link>
              </div>
            </div>
            <dl className="grid gap-6 text-sm sm:grid-cols-2 sm:gap-8">
              {([['What you need', item.needs], ['Works with', item.worksWith]] as const).map(([term, words]) => (words ? (
                <div key={term} className="border-t-2 border-foreground pt-3">
                  <dt className="font-semibold">{term}</dt>
                  <dd className="mt-2 leading-relaxed text-muted">{words}</dd>
                </div>
              ) : null))}
            </dl>
          </article>
        ))}
      </div>
    </section>
  );
}

/** A working part, or its name where it does not run: the Studio canvas, and the forms in a preview. */
function Live({ section, context }: { section: SectionOf<'live'>; context: FormSectionContext }) {
  const part = context.live?.[section.part];
  if (part) return context.bare || section.part === 'plans' || section.part === 'integrations' ? <>{part}</> : <div data-slab={section.id} className="ms-form ms-form-alone">{part}</div>;
  if (context.mode === 'live') return null;
  // The form as visitors see it, but not one that can be sent from here.
  if (section.part === 'consultation_form') return <div inert {...(context.bare ? {} : { 'data-slab': section.id, className: 'ms-form ms-form-alone' })}><DemoForm initialProduct={null} /></div>;
  return <p className="rounded-xl border border-dashed border-border bg-surface px-6 py-12 text-center text-sm text-muted">{LIVE_PART_LABELS[section.part]}</p>;
}

/** One section of a GildOps page: its own kinds here, every other as any website draws it. */
export function MarketingSectionView({ section, context, anchored, offering, after }: {
  section: WebsiteSection;
  context: FormSectionContext;
  anchored: boolean;
  /** The product the page is about, for a section that leads with the page's own actions. */
  offering?: Offering;
  /** Drawn under the section, inside its spacing. */
  after?: ReactNode;
}) {
  const named = (rendered: ReactNode, anchor?: string) => (anchor ? <div id={anchor} className="scroll-mt-24">{rendered}</div> : rendered);
  switch (section.kind) {
    case 'composition': return <CompositionBlock section={section} context={context} />;
    case 'cta': return named(<ClosingSection section={section} offering={offering} context={context} />, section.anchor);
    case 'offerings': return <MarketingSection kind="capabilities">{named(<Offerings section={section} context={context} />, section.anchor)}</MarketingSection>;
    case 'live': return <MarketingSection kind="content">{named(<Live section={section} context={context} />, section.anchor)}</MarketingSection>;
    default:
      return (
        <MarketingSection kind={section.kind}>
          <SectionView section={section} context={context} anchored={anchored} />
          {after}
        </MarketingSection>
      );
  }
}

/** The groups of products a page lists, as links under its opening; nothing for a page that lists one or none. */
function OfferingGroups({ sections }: { sections: WebsiteSection[] }) {
  const groups = sections.flatMap((section) => (section.kind === 'offerings' && section.anchor ? [{ anchor: section.anchor, heading: section.heading }] : []));
  if (groups.length < 2) return null;
  return (
    <nav aria-label="Product groups" className="mt-6 flex flex-wrap gap-2 text-sm">
      {groups.map((group) => (
        <a
          key={group.anchor}
          href={`#${group.anchor}`}
          className={cx('rounded-full border border-border px-3 py-1.5 text-muted transition-colors hover:border-foreground/40 hover:text-foreground', FOCUS_RING)}
        >
          {group.heading}
        </a>
      ))}
    </nav>
  );
}

/** Pricing opened from a product: the plans that include it, with a way back to every plan, and talking to GildOps about it. */
function aboutTopic(section: WebsiteSection, topic: Offering, opening: boolean): WebsiteSection {
  if (section.kind === 'hero' && opening) return { ...section, heading: `Plans with ${topic.inSentence}`, secondaryCta: { label: 'See every plan', href: '/pricing' } };
  if (section.kind === 'cta' && section.primaryCta?.href === '/demo') return { ...section, primaryCta: { ...section.primaryCta, href: consultationHref(topic) } };
  return section;
}

/**
 * A page of GildOps' website other than the homepage, as its route and Studio both draw it: the
 * page's sections, the product's own actions where a section asks for them, then whatever the
 * route adds (`addedSections`), which Studio shows and cannot select.
 */
export function GildOpsPage({ page, context, decorate, topic }: {
  page: Pick<WebsitePage, 'slug' | 'sections' | 'presentation' | 'complete'>;
  context: FormSectionContext;
  decorate?: SectionDecorator;
  /** The product a visitor to Pricing came from. */
  topic?: Offering;
}) {
  const offering = pageOffering(page.slug);
  const drawing: FormSectionContext = { ...context, pageActions: offering ? <StartActions offering={offering} /> : undefined };
  const added = addedSections(page);
  const sections = [...page.sections, ...added];
  const opening = sections.find((section) => section.kind === 'hero');
  const seen = new Set<SectionKind>();
  return (
    <div data-marketing-page data-page={page.slug} data-stone={page.presentation?.stone ? JSON.stringify(page.presentation.stone) : undefined}>
      <SectionFlow presentation={page.presentation} context={drawing}>
        {sections.map((section) => {
          const anchored = !seen.has(section.kind);
          seen.add(section.kind);
          const rendered = (
            <MarketingSectionView
              section={topic && page.slug === 'pricing' ? aboutTopic(section, topic, section === opening) : section}
              context={drawing} anchored={anchored} offering={offering}
              after={section === opening ? <OfferingGroups sections={sections} /> : undefined}
            />
          );
          return (
            <SectionPlace key={section.id} section={section} presentation={page.presentation} context={drawing}>
              {decorate && !added.includes(section) ? decorate(section, rendered) : rendered}
            </SectionPlace>
          );
        })}
      </SectionFlow>
    </div>
  );
}
