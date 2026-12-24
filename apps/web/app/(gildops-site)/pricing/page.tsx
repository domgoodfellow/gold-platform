import Link from 'next/link';
import type { Metadata } from 'next';
import { ButtonLink } from '@/components/controls/button';
import { MarketingPage, MarketingSection } from '@/components/marketing/marketing-page';
import { CtaBand } from '@/features/marketing-site/closing';
import { getPublicDb } from '@/lib/db/public';
import { publicPlanCatalog, type PublicPlan, type PublicPlanQuota } from '@/lib/domain/catalogue/public-catalog';
import { consultationHref, offeringById, planIncludesOffering, type Offering } from '@/lib/marketing/content';

export const metadata: Metadata = {
  title: 'Pricing · GildOps',
  description: 'GildOps plans and what each includes. Talk to us about the one that fits and what it costs.',
  alternates: { canonical: '/pricing' },
  openGraph: {
    title: 'Pricing · GildOps',
    description: 'GildOps plans and what each includes. Talk to us about the one that fits and what it costs.',
    url: '/pricing',
  },
};

/**
 * GildOps' plans and add-ons from `public_plan_catalog`, so the page lists only what Finance
 * offers. No plan is bought here and no price is shown (owner decision, 2026-12-23: public
 * self-service purchasing is off until commercial pricing is reviewed): each plan is talked
 * through. Nothing on this page writes anything, so prefetching or opening it records no
 * purchase intent. `?product=` narrows the plans to those that include a product page's product.
 */
export default async function PricingPage({ searchParams }: { searchParams: Promise<{ product?: string }> }) {
  const query = await searchParams;
  const catalog = await publicPlanCatalog(getPublicDb());
  const offering = query.product ? offeringById(query.product) : undefined;

  const plans = catalog.filter((plan) => plan.kind === 'plan' && (!offering || planIncludesOffering(plan, offering)));
  const addons = catalog.filter((plan) => plan.kind === 'addon' && !plan.requiresContactSales);

  return (
    <MarketingPage>
      <MarketingSection kind="hero">
        <div className="flex flex-col gap-4">
          <h1 className="max-w-2xl text-4xl font-semibold leading-[1.04] tracking-tight sm:text-5xl">
            {offering ? `Plans with ${offering.inSentence}` : 'GildOps plans'}
          </h1>
          <p className="max-w-xl text-lg leading-relaxed text-muted">
            Every plan is priced with you, for how your business runs.
          </p>
          {offering ? (
            <Link href="/pricing" className="w-fit text-sm text-muted underline underline-offset-4 hover:text-foreground">See every plan</Link>
          ) : null}
        </div>
      </MarketingSection>

      <MarketingSection kind="content">
        {plans.length === 0 ? (
          <p className="max-w-xl text-muted">
            No plan is sold on its own for this yet. <Link href={consultationHref(offering)} className="underline underline-offset-4">Talk to us</Link>.
          </p>
        ) : (
          <ol className="grid gap-x-8 gap-y-12 sm:grid-cols-2 xl:grid-cols-4">
            {plans.map((plan) => <PlanColumn key={plan.key} plan={plan} offering={offering} />)}
          </ol>
        )}
      </MarketingSection>

      {addons.length > 0 ? (
        <MarketingSection kind="content">
          <section>
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Add-ons</h2>
            <ul className="mt-6 divide-y divide-border border-y border-border">
              {addons.map((addon) => (
                <li key={addon.key} className="py-3 font-medium">{addon.label}</li>
              ))}
            </ul>
          </section>
        </MarketingSection>
      ) : null}

      <CtaBand
        heading="Find the plan that fits"
        body="Tell us how you run today and we’ll say which plan fits and what it costs."
        primaryHref={consultationHref(offering)}
        primaryLabel="Talk to us"
      />
    </MarketingPage>
  );
}

function PlanColumn({ plan, offering }: { plan: PublicPlan; offering?: Offering }) {
  return (
    <li className="flex flex-col gap-5 border-t-2 border-foreground pt-4">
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
