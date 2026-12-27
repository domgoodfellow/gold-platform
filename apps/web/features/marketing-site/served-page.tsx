import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { Mail, Phone } from 'lucide-react';
import { ButtonLink } from '@/components/controls/button';
import { faqStructuredData } from '@/components/marketing/faq-section';
import { getPublicDb } from '@/lib/db/public';
import { formatPhoneForDisplay } from '@/lib/display/phone';
import { publicPlanCatalog, type PublicPlan, type PublicPlanQuota } from '@/lib/domain/catalogue/public-catalog';
import { connectableConnectors, groupByCategory } from '@/lib/domain/integrations/published';
import { getPublishedConnectors } from '@/lib/domain/integrations/published-cache';
import { getPublishedGoldHomepage, getPublishedGoldPage } from '@/lib/domain/public-site/cached';
import type { LivePart, PublicWebsiteSnapshot, WebsitePage } from '@/lib/domain/public-site/schema';
import { consultationHref, offeringById, planIncludesOffering, type Offering } from '@/lib/marketing/content';
import { inquiryTopic } from '@/lib/marketing/inquiry';
import { addedSections, builtInPage, type ServedPath } from '@/lib/marketing/pages';
import { canonicalUrl } from '@/lib/seo/site';
import { sendContactAction } from './contact-actions';
import { ContactForm } from './contact-form';
import { requestDemoAction } from './demo-actions';
import { DemoForm } from './demo-form';
import { mendedPage } from './home-starter';
import { GildOpsPage } from './pages';

/**
 * A route of GildOps' website: the page published at its path in Studio, or the built-in one
 * (`lib/marketing/pages.ts`) until there is one. Every route besides the homepage and the legal
 * pages is this component, so each reads, titles and draws its page the same way.
 */

async function currentPage(slug: ServedPath) {
  const published = await getPublishedGoldPage(slug);
  // The look is the website's, whether or not this page has been edited.
  const look = (published ?? await getPublishedGoldHomepage()).frame?.look;
  const builtIn = mendedPage(builtInPage(slug), look);
  const page: WebsitePage = published
    ? { ...builtIn, sections: published.sections, seoTitle: published.seoTitle, seoDescription: published.seoDescription, presentation: published.presentation, complete: published.complete }
    : builtIn;
  return { page, look, forms: published?.forms ?? {} };
}

export async function servedMetadata(slug: ServedPath): Promise<Metadata> {
  const { page: { seoTitle: title, seoDescription: description } } = await currentPage(slug);
  return { title, description, alternates: { canonical: `/${slug}` }, openGraph: { title, description, url: `/${slug}` } };
}

/** `product` is the product the visitor came from (`?product=`); an unknown one is ignored rather than shown. */
export async function ServedPage({ slug, product }: { slug: ServedPath; product?: string | string[] }) {
  const { page, look, forms } = await currentPage(slug);
  const topic = offeringById((Array.isArray(product) ? product[0] : product) ?? '');
  const sections = [...page.sections, ...addedSections(page)];
  const questions = sections.flatMap((section) => (section.kind === 'faq' ? section.items : []));
  const structuredData = { '@context': 'https://schema.org', '@graph': [{ ...faqStructuredData(questions), '@id': `${canonicalUrl(`/${slug}`).toString()}#faq` }] };
  return (
    <>
      {questions.length ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, '\\u003c') }} /> : null}
      <GildOpsPage page={page} topic={topic} context={{ mode: 'live', forms, composition: 'scroll', look, live: await liveParts(page, { topic, product }) }} />
    </>
  );
}

/**
 * The working parts a page places, by name. A private preview gets the ones that only read; the
 * forms are left out there, because sending one would file a real enquiry.
 */
export async function liveParts(page: Pick<WebsitePage, 'slug' | 'sections' | 'complete'>, { topic, product, preview = false }: { topic?: Offering; product?: string | string[]; preview?: boolean } = {}): Promise<Partial<Record<LivePart, ReactNode>>> {
  const placed = new Set([...page.sections, ...addedSections(page)].flatMap((section) => (section.kind === 'live' ? [section.part] : [])));
  const parts: Partial<Record<LivePart, ReactNode>> = {};
  if (placed.has('plans')) parts.plans = <Plans catalog={await publicPlanCatalog(getPublicDb())} offering={topic} />;
  if (placed.has('integrations')) parts.integrations = <Integrations groups={groupByCategory(connectableConnectors(await getPublishedConnectors()))} />;
  if (!preview && (placed.has('contact_form') || placed.has('consultation_form'))) {
    const { profile } = await getPublishedGoldHomepage();
    parts.contact_form = <Contact profile={profile} />;
    parts.consultation_form = <Consultation phone={profile.contactPhone} product={inquiryTopic(Array.isArray(product) ? product[0] : product)?.value ?? null} />;
  }
  return parts;
}

/**
 * GildOps' plans and add-ons from `public_plan_catalog`, so the page lists only what Finance
 * offers. No plan is bought here and no price is shown (owner decision, 2026-12-23: public
 * self-service purchasing is off until commercial pricing is reviewed): each plan is talked
 * through. Nothing here writes anything, so prefetching or opening it records no purchase intent.
 * A product narrows the plans to those that include it.
 */
function Plans({ catalog, offering }: { catalog: PublicPlan[]; offering?: Offering }) {
  const plans = catalog.filter((plan) => plan.kind === 'plan' && (!offering || planIncludesOffering(plan, offering)));
  const addons = catalog.filter((plan) => plan.kind === 'addon' && !plan.requiresContactSales);
  return (
    <div className="grid gap-14 sm:gap-20">
      {plans.length === 0 ? (
        <p className="max-w-xl text-muted">
          No plan is sold on its own for this yet. <Link href={consultationHref(offering)} className="underline underline-offset-4">Talk to us</Link>.
        </p>
      ) : (
        <ol data-slab="plans" className="grid gap-x-8 gap-y-12 sm:grid-cols-2 xl:grid-cols-4">
          {plans.map((plan) => <PlanColumn key={plan.key} plan={plan} offering={offering} />)}
        </ol>
      )}
      {addons.length > 0 ? (
        <section>
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Add-ons</h2>
          <ul className="mt-6 divide-y divide-border border-y border-border">
            {addons.map((addon) => (
              <li key={addon.key} className="py-3 font-medium">{addon.label}</li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function PlanColumn({ plan, offering }: { plan: PublicPlan; offering?: Offering }) {
  return (
    <li data-slab-cell className="flex flex-col gap-5 border-t-2 border-foreground pt-4">
      <div className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">{plan.label}</h2>
        {plan.description ? <p className="text-sm leading-relaxed text-muted">{plan.description}</p> : null}
      </div>
      <ButtonLink href={consultationHref(offering)} tone="primary" className="w-full sm:w-fit">Talk to us</ButtonLink>
      {plan.products.length > 0 ? (
        <ul className="flex flex-col gap-1 text-sm">
          {plan.products.map((product) => <li key={product.key}>{product.label}</li>)}
        </ul>
      ) : null}
      {plan.quotas.length > 0 ? (
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 border-t border-border pt-3 text-sm">
          {plan.quotas.map((quota) => (
            <div key={quota.allowanceKey} className="contents">
              <dt className="text-muted">{quota.label}</dt>
              <dd className="text-end tabular-nums">{quantityWords(quota)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </li>
  );
}

function quantityWords(quota: PublicPlanQuota): string {
  const amount = quota.unit === 'byte'
    ? `${new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 }).format(quota.includedQuantity / 1e9)} GB`
    : new Intl.NumberFormat('en-GB').format(quota.includedQuantity);
  return quota.period === 'month' ? `${amount} a month` : amount;
}

/** What a business can connect, by what it does, from the published connector catalogue. */
function Integrations({ groups }: { groups: ReturnType<typeof groupByCategory> }) {
  return (
    <div data-slab="integrations" className="grid gap-10 sm:grid-cols-2">
      {groups.map((group) => (
        <div key={group.category} data-slab-cell>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-subtle">{group.category}</h2>
          <div className="mt-4 flex flex-col gap-4">
            {group.items.map((item) => (
              <div key={item.key} className="border-t-2 border-foreground pt-3">
                <div className="flex min-w-0 items-center gap-2">
                  {item.logoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={item.logoUrl} alt="" className="h-5 w-5 shrink-0 object-contain" />
                  ) : null}
                  <h3 className="font-semibold">{item.name}</h3>
                </div>
                <p className="mt-1 text-sm leading-relaxed text-muted">{item.summary}</p>
                {item.apps.length > 0 ? <p className="mt-1 text-xs text-subtle">{item.apps.join(' · ')}</p> : null}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function Contact({ profile }: { profile: PublicWebsiteSnapshot['profile'] }) {
  // Only channels GOLD has actually configured; nothing is filled in on its behalf.
  const methods = [
    profile.contactEmail ? { icon: Mail, label: 'Email', value: profile.contactEmail, href: `mailto:${profile.contactEmail}` } : null,
    profile.contactPhone ? { icon: Phone, label: 'Phone', value: formatPhoneForDisplay(profile.contactPhone), href: `tel:${profile.contactPhone.replace(/[^\d+]/g, '')}` } : null,
  ].filter((method) => method !== null);

  return (
    <div className="grid gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
      {methods.length > 0 ? (
        <section aria-labelledby="reach-us" className="flex flex-col gap-4">
          <h2 id="reach-us" className="text-xl font-semibold tracking-tight">Reach us directly</h2>
          <ul className="flex flex-col gap-3">
            {methods.map(({ icon: Icon, label, value, href }) => (
              <li key={label}>
                <a href={href} className="flex items-center gap-4 rounded-xl border border-border bg-surface p-4 shadow-sm transition-colors hover:border-foreground/40">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-foreground text-background"><Icon aria-hidden size={18} /></span>
                  <span className="flex min-w-0 flex-col">
                    <span className="text-xs text-subtle">{label}</span>
                    <span className="truncate font-medium">{value}</span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="send-message" className={methods.length > 0 ? '' : 'lg:col-span-2 lg:max-w-2xl'}>
        <h2 id="send-message" className="mb-6 text-xl font-semibold tracking-tight">Send a message</h2>
        <ContactForm action={sendContactAction} />
      </section>
    </div>
  );
}

/** GildOps' own phone number, when its public profile has one, comes first; the form asks GildOps to call back. */
function Consultation({ phone, product }: { phone: string | null; product: string | null }) {
  return (
    <div className="flex max-w-md flex-col gap-10">
      {phone ? (
        <p>
          <span className="text-muted">Call us now</span>
          <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className="mt-1 block w-fit text-2xl font-semibold tabular-nums underline underline-offset-4">
            {formatPhoneForDisplay(phone)}
          </a>
        </p>
      ) : null}
      <DemoForm action={requestDemoAction} initialProduct={product} />
    </div>
  );
}
