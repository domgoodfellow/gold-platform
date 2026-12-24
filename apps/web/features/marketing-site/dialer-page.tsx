import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { MarketingSection } from '@/components/marketing/marketing-page';
import { FaqSection } from '@/components/marketing/faq-section';
import { FOCUS_RING, cx } from '@/components/class-names';
import { DIALER, OFFERINGS, offeringById, offeringHref } from '@/lib/marketing/content';
import { CtaBand } from './closing';
import { StartActions } from './start-actions';

/*
 * The Dialer, offered on its own. Everything here is something the Dialer in the application does
 * (`features/communications/voice`). The catalogue does not list it as available, so its actions
 * lead to a consultation (`StartActions`, `CtaBand`). Nothing is shown as a picture of a screen,
 * because a made-up screen is not what the visitor would get. The page answers, in order: what it
 * does, who it is for and what it takes to start, how it differs from the AI receptionist, and what
 * it works with.
 *
 * Its opening is GildOps' published `dialer` page, authored in Studio, once there is one
 * (`pages.tsx`); `DialerOpening` stands in only until then. The rest of the page is code-owned.
 */

/** The products the Dialer is most often used with, each linking to where it is described. */
const WORKS_WITH = ['sales', 'customer-service', 'ai-receptionist'].map((id) => OFFERINGS.find((offering) => offering.id === id)!);

export const DIALER_OFFERING = offeringById('dialer')!;

/** The page's own actions, from the Dialer's catalogue availability; never authored. */
export function DialerActions() {
  return <StartActions offering={DIALER_OFFERING} />;
}

/** The opening drawn while GildOps' website has no published `dialer` page. */
export function DialerOpening() {
  return (
    <MarketingSection kind="hero">
      <section className="flex max-w-3xl flex-col items-start gap-6">
        <p className="text-sm font-medium text-muted">Dialer</p>
        <h1 className="text-balance text-4xl font-semibold leading-[1.04] tracking-tight sm:text-6xl">{DIALER.heading}</h1>
        <p className="max-w-xl text-pretty text-lg leading-relaxed text-muted">{DIALER.body}</p>
        <div className="mt-2 flex flex-col gap-4 sm:flex-row sm:items-center">
          <DialerActions />
          <a href="#compare" className={cx('rounded text-sm font-medium text-muted hover:text-foreground', FOCUS_RING)}>
            How it differs from the AI receptionist
          </a>
        </div>
      </section>
    </MarketingSection>
  );
}

/** Everything after the opening: code-owned. */
export function DialerRest() {
  return (
    <>
      <MarketingSection kind="content">
        <section aria-labelledby="dialer-what">
          <h2 id="dialer-what" className="text-2xl font-semibold tracking-tight sm:text-3xl">What it does, call by call</h2>
          <ol className="mt-10 grid gap-x-10 gap-y-12 md:grid-cols-3">
            {DIALER.phases.map((phase, index) => (
              <li key={phase.name} className="flex flex-col gap-6 border-t-2 border-foreground pt-4">
                <h3 className="flex items-baseline gap-3 text-lg font-semibold tracking-tight">
                  <span aria-hidden className="font-mono text-sm text-subtle">{String(index + 1).padStart(2, '0')}</span>
                  {phase.name}
                </h3>
                <ul className="flex flex-col gap-5">
                  {phase.items.map((item) => (
                    <li key={item.title}>
                      <h4 className="text-sm font-semibold">{item.title}</h4>
                      <p className="mt-1.5 text-pretty text-sm leading-relaxed text-muted">{item.body}</p>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
          <p className="mt-10 max-w-2xl text-pretty text-sm leading-relaxed text-muted">{DIALER.unanswered}</p>
        </section>
      </MarketingSection>

      <MarketingSection kind="content">
        <section aria-labelledby="dialer-start" className="-mx-2 rounded-2xl bg-secondary px-6 py-12 sm:px-12 sm:py-16">
          <h2 id="dialer-start" className="max-w-xl text-balance text-2xl font-semibold tracking-tight sm:text-3xl">Who it is for, and what it takes to start</h2>
          <dl className="mt-10 grid gap-x-12 gap-y-8 sm:grid-cols-2">
            {DIALER.facts.map((fact) => (
              <div key={fact.title}>
                <dt className="font-semibold">{fact.title}</dt>
                <dd className="mt-2 text-pretty text-sm leading-relaxed text-muted">{fact.body}</dd>
              </div>
            ))}
          </dl>
        </section>
      </MarketingSection>

      <MarketingSection kind="content">
        <section id="compare" aria-labelledby="dialer-compare" className="scroll-mt-24">
          <h2 id="dialer-compare" className="max-w-2xl text-balance text-2xl font-semibold tracking-tight sm:text-3xl">{DIALER.comparison.heading}</h2>
          <div className="mt-10 grid gap-x-12 gap-y-8 md:grid-cols-2">
            <div className="border-t-2 border-foreground pt-4">
              <h3 className="font-semibold">Dialer</h3>
              <p className="mt-2 text-pretty text-sm leading-relaxed text-muted">{DIALER.comparison.dialer}</p>
            </div>
            <div className="border-t-2 border-foreground pt-4">
              <h3 className="font-semibold">AI receptionist</h3>
              <p className="mt-2 text-pretty text-sm leading-relaxed text-muted">{DIALER.comparison.receptionist}</p>
            </div>
          </div>
          <p className="mt-8 max-w-2xl text-pretty leading-relaxed">{DIALER.comparison.together}</p>
        </section>
      </MarketingSection>

      <MarketingSection kind="content">
        <section aria-labelledby="dialer-with" className="grid gap-8 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-16">
          <div className="flex max-w-md flex-col gap-3">
            <h2 id="dialer-with" className="text-balance text-2xl font-semibold tracking-tight sm:text-3xl">On its own, or with the rest</h2>
            <p className="text-pretty text-muted">
              The Dialer comes with contacts, the call list and call history. Add other products when they help;
              the calls already made stay on the same customer records.
            </p>
          </div>
          <ul className="border-t border-border">
            {WORKS_WITH.map((offering) => (
              <li key={offering.id} className="border-b border-border">
                <Link
                  href={offeringHref(offering)}
                  className={cx('group -mx-3 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-1 rounded-md px-3 py-5 transition-colors hover:bg-secondary', FOCUS_RING)}
                >
                  <span className="text-lg font-semibold tracking-tight">{offering.name}</span>
                  <span className="col-start-1 text-pretty text-sm leading-relaxed text-muted">{offering.summary}</span>
                  <ArrowRight aria-hidden size={18} className="col-start-2 row-span-2 row-start-1 text-muted transition-transform group-hover:text-foreground motion-safe:group-hover:translate-x-1" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </MarketingSection>

      <MarketingSection kind="content">
        <FaqSection items={DIALER.faq} />
      </MarketingSection>

      <CtaBand
        heading="Put your team's calls in one place."
        body="Tell us how many people make calls and whether you need new numbers. We'll tell you what setting the Dialer up involves and what it costs."
        product={DIALER_OFFERING}
        secondaryHref="/products"
        secondaryLabel="See every product"
      />
    </>
  );
}
