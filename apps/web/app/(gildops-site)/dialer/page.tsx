import type { Metadata } from 'next';
import { faqStructuredData } from '@/components/marketing/faq-section';
import { DialerOpening } from '@/features/marketing-site/dialer-page';
import { GildOpsPage } from '@/features/marketing-site/pages';
import { getPublishedGoldPage } from '@/lib/domain/public-site/cached';
import { DIALER } from '@/lib/marketing/content';
import { canonicalUrl } from '@/lib/seo/site';

/** Reads GildOps' published website, so never prerendered at build time (see the homepage route). */
export const dynamic = 'force-dynamic';

const DESCRIPTION = 'Make and take business calls in the browser, work through a call list, transfer calls and record how each one went. Use it on its own or with other GildOps products.';

/** The page's title and description: the published `dialer` page's, once GildOps has one. */
export async function generateMetadata(): Promise<Metadata> {
  const page = await getPublishedGoldPage('dialer');
  const title = page?.seoTitle ?? 'Dialer · GildOps';
  const description = page?.seoDescription ?? DESCRIPTION;
  return { title, description, alternates: { canonical: '/dialer' }, openGraph: { title, description, url: '/dialer' } };
}

/**
 * The Dialer. Its opening is GildOps' published `dialer` page, authored in Studio with its own
 * draft, preview, publication and history like the homepage; the rest is code-owned
 * (`features/marketing-site/dialer-page.tsx`). Until that page is published, the code opening
 * stands in. The page's actions follow the Dialer's catalogue availability either way.
 */
export default async function DialerPage() {
  const page = await getPublishedGoldPage('dialer');
  const structuredData = {
    '@context': 'https://schema.org',
    '@graph': [{ ...faqStructuredData(DIALER.faq), '@id': `${canonicalUrl('/dialer').toString()}#faq` }],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, '\\u003c') }}
      />
      <GildOpsPage
        slug="dialer"
        sections={page?.sections ?? null}
        presentation={page?.presentation}
        context={{ mode: 'live', forms: page?.forms ?? {}, composition: 'scroll' }}
        opening={<DialerOpening />}
      />
    </>
  );
}
