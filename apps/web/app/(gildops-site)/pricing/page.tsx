import { ServedPage, servedMetadata } from '@/features/marketing-site/served-page';

/** Reads GildOps' published website, so never prerendered at build time (see the homepage route). */
export const dynamic = 'force-dynamic';

export const generateMetadata = () => servedMetadata('pricing');

/** `?product=` narrows the plans to those that include the product the visitor came from. */
export default async function PricingPage({ searchParams }: { searchParams: Promise<{ product?: string | string[] }> }) {
  return <ServedPage slug="pricing" product={(await searchParams).product} />;
}
