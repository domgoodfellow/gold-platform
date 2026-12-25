import { ServedPage, servedMetadata } from '@/features/marketing-site/served-page';

/** Reads GildOps' published website, so never prerendered at build time (see the homepage route). */
export const dynamic = 'force-dynamic';

export const generateMetadata = () => servedMetadata('demo');

/**
 * Talking to GildOps before buying, the funnel beside Pricing: every "Ask about" and "Talk to us"
 * link leads here. `?product=` names the product the visitor came from.
 */
export default async function DemoPage({ searchParams }: { searchParams: Promise<{ product?: string | string[] }> }) {
  return <ServedPage slug="demo" product={(await searchParams).product} />;
}
